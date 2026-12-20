/**
 * Monte Carlo orchestrator.
 *
 * Runs N stochastic paths + 1 deterministic baseline,
 * then aggregates percentile statistics per year.
 */

import { SimulationParams, MonteCarloResult, YearResult, SelectedPathDetails } from "../types";
import { createPathRunner } from "./simulation";
import { getSurvivalProbability, supportsSurvivalReference, SURVIVAL_REFERENCE_ID } from "./mortality";
import { createSeed, Mulberry32Rng, pathSeedAt,RNG_VERSION } from "./rng";
import {collectMonteCarloSamples,validateMonteCarloSamples,type MonteCarloSamples} from "./monteCarloSamples";
import { assertValidRun, parameterHash, SCENARIO_VERSION,MODEL_VERSION } from "../utils/scenario";
import { assertValidResult } from "./resultContract";
import { successInterval, distributionSummary } from "./statistics";
import { prepareMarketTape, marketProvenance, type MarketTape } from "./marketTape";
import { freezeScenario } from "../utils/accountHistory";
import {BUILD_IDENTITY,ASSUMPTION_SPEC_ID,executionArtifact} from "../utils/buildIdentity";
import {MONEY_TOLERANCE} from "./ledger";

export interface MonteCarloProfile {
  version:"production-phases-v1";
  paths:number;snapshotsPerPath:number;seed:number;modelVersion:string;
  retainedPathBytes:number;auxiliaryArrayBytes:number;baselineArrayBytes:number;
  phasesMs:Record<string,number>;totalMs:number;
}
export interface MonteCarloOptions {marketTape?:MarketTape;onProfile?:(profile:MonteCarloProfile)=>void}

/**
 * Linearly interpolate a percentile from a sorted array.
 * Matches NumPy's default "linear" method for smooth results at any N.
 */
const interpolatePercentile = (sorted: Float64Array, p: number): number => {
  const n = sorted.length;
  const idx = p * (n - 1);
  const lo = Math.floor(idx);
  const hi = Math.min(lo + 1, n - 1);
  const frac = idx - lo;
  return sorted[lo] + frac * (sorted[hi] - sorted[lo]);
};

const getPercentiles = (arr: Float64Array, sortBuffer: Float64Array, priceIndices:Float64Array) => {
  sortBuffer.set(arr);
  sortBuffer.sort();

  // Use the ledger's nominal one-cent depletion tolerance. Pair each unsorted
  // real wealth observation with its own CPI, rather than counting float dust.
  let survivors = 0;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] > MONEY_TOLERANCE / priceIndices[i]) survivors++;
  }

  return {
    p5: interpolatePercentile(sortBuffer, 0.05),
    p10: interpolatePercentile(sortBuffer, 0.1),
    p25: interpolatePercentile(sortBuffer, 0.25),
    median: interpolatePercentile(sortBuffer, 0.5),
    p75: interpolatePercentile(sortBuffer, 0.75),
    p90: interpolatePercentile(sortBuffer, 0.9),
    p95: interpolatePercentile(sortBuffer, 0.95),
    survivors,
  };
};

const getAverage = (arr: Float64Array) => {
  if (arr.length === 0) return 0;
  let sum = 0;
  // Loop unrolling for sum
  const len = arr.length;
  let i = 0;
  for (; i <= len - 4; i += 4) {
    sum += arr[i] + arr[i + 1] + arr[i + 2] + arr[i + 3];
  }
  for (; i < len; i++) sum += arr[i];
  return sum / len;
};

const runMonteCarloCore = (
  inputParams: SimulationParams,
  numSimulations: number = 20000,
  seed?: number,
  options: MonteCarloOptions = {},
  providedSamples?:MonteCarloSamples,
): MonteCarloResult => {
  const started=options.onProfile ? performance.now() : 0;
  let lastMark=started;const phasesMs:Record<string,number>={};
  const mark=(name:string)=>{if(options.onProfile){const now=performance.now();phasesMs[name]=now-lastMark;lastMark=now;}};
  assertValidRun(inputParams, numSimulations);
  const params=freezeScenario(inputParams);
  if (seed !== undefined && (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)) {
    throw new Error("Seed must be an unsigned 32-bit integer");
  }
  const duration = Math.max(1, params.deathAge - params.currentAge + 1);
  const marketTape = options.marketTape ? prepareMarketTape(options.marketTape, duration - 1) : undefined;
  const runValidatedPath = createPathRunner(params, { marketTape });
  mark("validateAndSnapshot");

  const actualSeed = seed ?? createSeed();
  const samples=providedSamples ?? collectMonteCarloSamples(params,numSimulations,actualSeed,0,marketTape,mark);
  if(providedSamples) {validateMonteCarloSamples(params,providedSamples);mark("allocateAndPrepare");mark("financialPaths");}
  const {buffers,failures,failuresByAge,pathSeeds,estateValues,realShortfalls,shortfallDurations,realConsumption,realPortfolioTax,
    realSpendingCuts,spendingCutYears,maximumRealSpendingReduction,realEssentialSpendingShortfall,firstShortfallAges,firstDepletionAges,marketCrashCounts}=samples;
  if(samples.startPath!==0||samples.count!==numSimulations||samples.seed!==actualSeed)throw new Error("Incomplete or mismatched path samples");
  const survivalReferenceAvailable = supportsSurvivalReference(params.currentAge,params.deathAge);

  // 3. Run Deterministic (Baseline) in isolation using 1 size buffer
  const detBuffers = {
    path: new Float64Array(duration),
    salary: new Float64Array(duration),
    annualContrib: new Float64Array(duration),
    totalWithdrawal: new Float64Array(duration),
    taxPaid: new Float64Array(duration),
    annualInvestmentGain: new Float64Array(duration),
    taxablePath: new Float64Array(duration),
    deferredPath: new Float64Array(duration),
    deferredEquityPath: new Float64Array(duration),
    deferredBondPath: new Float64Array(duration),
    rothPath: new Float64Array(duration),
    hsaPath: new Float64Array(duration),
    cashPath: new Float64Array(duration),
    inflationPath: new Float64Array(duration),
  };
  const baseline=runValidatedPath(true,detBuffers);
  const deterministicEstateApproximation=baseline.estateValue;
  const baselineRecords=baseline.annualRecords!;
  mark("baseline");

  // 4. Aggregate Data transversally via zero-cost subarrays
  const data: YearResult[] = [];
  const sortBuffer = new Float64Array(numSimulations);

  let cumulativeMortalityWeightedFailuresPerYear = 0;
  let cumulativeFailures = 0;

  for (let year = 0; year < duration; year++) {
    const age = params.currentAge + year;

    // Slice out the continuous block representing all simulations for THIS year
    const startIdx = year * numSimulations;
    const endIdx = startIdx + numSimulations;

    const yearWealth = buffers.path.subarray(startIdx, endIdx);
    const wealthStats = getPercentiles(yearWealth, sortBuffer, buffers.inflationPath.subarray(startIdx,endIdx));
    const averageWealth = getAverage(yearWealth);
    const failuresThisYear = failuresByAge[year];
    cumulativeFailures += failuresThisYear;
    const survivalProb = survivalReferenceAvailable ? getSurvivalProbability(params.currentAge, age) : 1;

    cumulativeMortalityWeightedFailuresPerYear +=
      failuresThisYear * survivalProb;

    const positiveWealthRate = (wealthStats.survivors / numSimulations) * 100;
    const adequacyThroughRate = (numSimulations - cumulativeFailures) / numSimulations * 100;
    const mortalityWeightedSuccessRate =
      ((numSimulations - cumulativeMortalityWeightedFailuresPerYear) /
        numSimulations) *
      100;

    data.push({
      age,
      p5: wealthStats.p5,
      p10: wealthStats.p10,
      p25: wealthStats.p25,
      median: wealthStats.median,
      average: averageWealth,
      p75: wealthStats.p75,
      p90: wealthStats.p90,
      p95: wealthStats.p95,
      deterministic: detBuffers.path[year],

      detTaxable: detBuffers.taxablePath[year],
      detDeferred: detBuffers.deferredPath[year],
      detRoth: detBuffers.rothPath[year],
      detHsa: detBuffers.hsaPath[year],
      detCash: detBuffers.cashPath[year],
      detInflationMultiplier: detBuffers.inflationPath[year],

      survivalRate: positiveWealthRate, // Legacy alias; never label this as adequacy.
      positiveWealthRate,
      adequacyThroughRate,
      mortalityWeightedSuccessRate: survivalReferenceAvailable ? mortalityWeightedSuccessRate : undefined,
    });
  }

  const lastYearData = data[data.length - 1];
  mark("marginalAggregation");

  // --- 4. Extract Scrubber Percentile Paths ---
  // Reconstruct longitudinal paths from the transverse strided arrays for the 99 target paths
  // 1st step: reconstruct the final terminal balances to sort
  const finalYearOffset = (duration - 1) * numSimulations;
  const terminalWealths = buffers.path.subarray(
    finalYearOffset,
    finalYearOffset + numSimulations,
  );

  // Select one actual order-statistic path. Ties use path ID, never a synthetic
  // cohort average. Selection and interpolation of marginal quantiles differ.
  const sortedIndices = new Int32Array(numSimulations);
  for (let i = 0; i < numSimulations; i++) sortedIndices[i] = i;
  sortedIndices.sort((a, b) => terminalWealths[a] - terminalWealths[b] || a - b);
  const percentilePaths: Record<number, number[]> = {};
  const percentileDetails: Record<number, SelectedPathDetails> = {};
  for (let p = 1; p <= 99; p++) {
    const rank = Math.round((numSimulations - 1) * p / 100);
    const id = sortedIndices[rank];
    const wealth = Array.from({ length: duration }, (_, year) => buffers.path[year * numSimulations + id]);
    let peak = 0, maxDrawdown = 0;
    for (const value of wealth) {
      peak = Math.max(peak, value);
      if (peak > 0) maxDrawdown = Math.max(maxDrawdown, (peak - value) / peak);
    }
    const closingIndex = buffers.inflationPath[(duration - 1) * numSimulations + id];
    percentilePaths[p] = wealth;
    percentileDetails[p] = {
      pathId: id, pathSeed: pathSeeds[id], rank: rank + 1,
      crashes: marketCrashCounts[id], maxDrawdown,
      avgInflation: duration > 1 ? Math.pow(closingIndex, 1 / (duration - 1)) - 1 : 0,
      depletionAge: firstDepletionAges[id] < 0 ? null : firstDepletionAges[id],
      firstShortfallAge: firstShortfallAges[id] < 0 ? null : firstShortfallAges[id],
      estateApproximation: estateValues[id],
    };
  }
  const eventAges = (ages: Int16Array) => {
    const observed = Float64Array.from(ages).filter(age => age >= 0);
    return { count: observed.length, ages: observed.length ? distributionSummary(observed) : null };
  };
  mark("actualPathSelection");

  const result: MonteCarloResult = {
    scenario:params,
    provenance: {
      schemaVersion: SCENARIO_VERSION, modelVersion: MODEL_VERSION, calibrationVersion: ASSUMPTION_SPEC_ID,
      build:BUILD_IDENTITY,executionArtifact:executionArtifact(),simulationsRun:numSimulations,
      rngVersion: RNG_VERSION, seed: actualSeed, parameterHash: parameterHash(params, numSimulations),
      qualification: "provisional", timelineVersion: "annual-opening-closing-v1",
      baseTaxYear: params.baseTaxYear, birthYear: params.baseTaxYear - params.currentAge,
      taxModel: `${params.advancedTaxEnabled ? params.federalTaxVariant : "flat"}/${params.taxCalculation}`,
      accountAccessMode:params.accountAccessMode,
      marketSource: marketProvenance(marketTape),
      approximations: [`Annual planning from ${params.baseTaxYear}; interactive scenarios use the current calendar year; age on December 31; no partial-year timing`,
        params.taxCalculation==="automatic"
          ? "Automatic annual net cash-flow funding uses plan-derived income-band tax estimates with verified liability and bounded corrections; small surplus withdrawals are reinvested. Retirement wrappers use scalar balances and a shared growth factor at the common allocation. Summary access retains Roth clocks until qualification and validated HSA credit as a running balance; audit histories remain detailed. Nonzero brokerage-cost scenarios retain detailed brokerage books. Annual federal liability, eligibility and market compounding remain modeled."
          : "Detailed annual planning solves withdrawal funding and preferred conversion room to tight numerical tolerances; the federal subset remains a planning approximation.",
        "Equity/bond target applies proportionally within brokerage, pretax, Roth and HSA; annual nonfinal closing rebalancing",
        `Annual fund NAV costs ${(params.annualFundFee*100).toFixed(2)}%; market growth multiplied by one minus this rate once per year; zero for already-net return assumptions; cash excluded`,
        `Taxable annual equity/bond yields ${(params.taxableEquityYield*100).toFixed(2)}%/${(params.taxableBondYield*100).toFixed(2)}% of pre-return holdings; qualified stock dividends and ordinary bond income are part of total return, reinvested with added basis; zero omits these distributions; no intra-year qualification or municipal-bond treatment`,
        params.cashBufferEnabled ? "Explicit headless cash reserve scenario; reserve is excluded from invested allocation"
          : "Fully invested planning: opening cash adds full brokerage principal; surplus benefits/RMDs buy before returns, closing refunds buy after returns; no idle reserve",
        "Aggregate basis is tracked per taxable asset; all realized brokerage gains/losses use long-term planning treatment; annual rebalancing and withdrawal sales can realize taxable gains; no simulated tax-loss-harvesting strategy; interactive planning adds no blanket annual brokerage tax drag",
        "2026 single-filer federal subset with supplied opening bracket index and future CPI indexing",
        `Assumed aggregate taxable basis: ${(params.taxableBasisRatio * 100).toFixed(2)}% of opening value; interactive planning assumes brokerage has doubled from principal (50% basis); new contributions add full basis; no purchase date or tax-lot optimization`,
        `Single-owner Uniform Lifetime RMD table; ${params.deferredRmdRule}; first distribution in required year; 1959 cohort: ${params.rmd1959Rule}`,
        `Social Security ${params.socialSecurityBenefitBasis}; cohort factors; full annual claim payments and CPI COLA proxy; no monthly timing; ${params.accountAccessMode==="historyBased" && params.accountHistory.birthMonthDay ? "supplied January 1 birthdays use SSA's preceding birth cohort" : "no January 1 birth adjustment without an applied supplied birthday"}`,
        "Social Security annual earnings test uses wages only, CPI-indexed 2026 limits, uniform earnings in a fractional FRA year and whole withheld-month credits at FRA; no first-year monthly test or historical withholding credits",
        "Interactive SS estimate assumes work from 26, 6.9% historic nominal pay growth, the selected future pay growth, top 35 years with zero years, estimated credits and the 2026 PIA/cap formula; CPI proxies wage indexing, personal SSA records and post-claim earnings recomputations are not modeled",
        "Spousal/survivor benefits, inherited deferred accounts and younger-spouse RMD table are unsupported",
        params.accountAccessMode==="legacyUnqualified" ? "Legacy unqualified access: Roth draws assumed tax-free and deferred early additional tax omitted; supplied history is not applied"
          : "History-based Roth IRA ordering/clocks, paid HSA credit and documented pretax IRA/employer-plan access; unsupported account/exception types are rejected",
        params.accountAccessMode==="historyBased" && params.accountHistory.birthMonthDay===null
          ? "Unknown birthday: account-access tests use the youngest possible boundary age; precise eligibility may be earlier"
          : "Account eligibility uses January 1 and December 31 distribution boundaries; no intra-year optimization",
        params.accountAccessMode==="historyBased"
          ? `Opening Roth history: ${params.accountHistory.roth.mode}; first verified tax year ${params.accountHistory.roth.firstVerifiedTaxYear ?? "unknown"}; known regular basis $${params.accountHistory.roth.regularContributionBasis}; ${params.accountHistory.roth.conversions.length} conversion entries`
          : "Account history does not authorize tax treatment in legacy illustrative mode",
        params.accountAccessMode==="historyBased"
          ? `HSA history: ${params.accountHistory.hsa.mode}; ${params.accountHistory.hsa.expenses.length} paid expense entries; declared annual qualified medical subset $${params.accountHistory.qualifiedMedicalAnnualBase}; opening balance/projected deposits prove existence only by their modeled date`
          : "Legacy HSA distributions use the annual attained-age approximation",
        params.accountAccessMode==="historyBased"
          ? `Deferred type ${params.accountHistory.deferred.planType}; voluntary availability ${params.accountHistory.deferred.access}; confirmed ${params.accountHistory.deferred.accessDocumented}; rollover eligibility ${params.accountHistory.deferred.rolloverEligible}`
          : "Legacy deferred distribution availability is unverified",
        params.contributionLimitPolicy === "annualLimits"
          ? "Regular 2026 single-person contribution dollar limits and IRA/HSA age catch-ups are held constant in real terms; employee excess goes to brokerage, employer excess is excluded. Eligibility is assumed: Roth MAGI, HDHP/Medicare, multiple plans and Roth 401(k) catch-ups are not determined; only enter eligible deposits. Savings are externally funded, not deducted from portfolio wages."
          : "Unconstrained externally funded deposits are an explicit headless financial fixture; statutory eligibility and limits are not enforced",
        "Dynamic spending success is conditional on the selected cuts. Essential-spending floor excludes separate healthcare; zero floor permits the policy to cut spending to zero.",
        params.deferredRolloverAtRetirement ? "For unconfirmed employer-plan funds, assume an eligible direct traditional-IRA rollover at retirement; same deferred assets/holdings, no rollover tax, IRA early-withdrawal rules and taxable Roth conversion clocks thereafter; supplied confirmed plan facts take precedence"
          : "Automatic retirement rollover disabled; supplied plan access controls voluntary distributions and conversions",
        params.jumpDiffusionEnabled || params.copulaEnabled
          ? "Unfitted experimental equity jumps retain signed Gaussian base innovations. Clayton, when selected, overrides Gaussian asset/CPI correlations with lower-tail asset dependence and independent CPI innovations; all CPI streams remain separately seeded. No calibrated stress-model forecast."
          : "Joint Gaussian stock/bond log returns and stationary log-CPI growth, with signed innovation correlations. No fitted tail, regime, valuation or labor/market dependence; historical assessment does not establish future probabilities.",
        "Care-event parameters are explicit scenarios, independent of mortality and markets; medical spending excludes Medicare premium surcharges/IRMAA, insurance and geography-specific modeling",
        params.capitalLossPolicy==="noBenefitStress" ? "Headless counterfactual denies aggregate capital-loss tax deductions/offsets/carry; not exact wash-sale compliance" : "Aggregate realized capital losses receive modeled federal offsets/carry; individual-security repurchase and wash-sale eligibility are not verified",
        ...(marketTape ? ["Supplied annual market tape overrides generated returns and CPI; projected tax years/law remain selected scenario years, not historical tax law",
          "Cash tape is deposit interest; bill yields/mark-to-market total returns are unsupported; existing taxable total-return drag and account-allocation approximations remain"] : [])],
    },
    data,
    successRate: ((numSimulations - failures) / numSimulations) * 100,
    successCount: numSimulations - failures,
    successInterval: successInterval(numSimulations - failures, numSimulations),
    mortalityWeightedSuccessRate: survivalReferenceAvailable ?
      ((numSimulations - cumulativeMortalityWeightedFailuresPerYear) /
        numSimulations) *
      100 : undefined,
    medianTerminalWealth: lastYearData.median,
    worstCaseTerminalWealth: lastYearData.p10,
    deterministicTerminalWealth: lastYearData.deterministic,
    terminalEstateApproximation: distributionSummary(estateValues),
    deterministicEstateApproximation,
    outcomeDistributions: {
      realShortfall: distributionSummary(realShortfalls), shortfallYears: distributionSummary(shortfallDurations),
      realConsumption: distributionSummary(realConsumption), realPortfolioTax: distributionSummary(realPortfolioTax),
      realSpendingCuts: distributionSummary(realSpendingCuts), spendingCutYears: distributionSummary(spendingCutYears),
      maximumRealSpendingReduction: distributionSummary(maximumRealSpendingReduction),
      realEssentialSpendingShortfall: distributionSummary(realEssentialSpendingShortfall),
      firstShortfall: eventAges(firstShortfallAges), firstDepletion: eventAges(firstDepletionAges),
    },
    baselineRecords,
    metricDefinitions: {
      fixedHorizonSuccess: "All required consumption and portfolio taxes funded in every modeled period; exact asset depletion may succeed",
      adequacyThroughRate: "No first shortfall through completed periods at this snapshot; opening snapshot has no completed periods",
      positiveWealthRate: "Liquid investment wealth above the ledger's $0.01 nominal depletion tolerance at this snapshot; legacy survivalRate is an alias, not spending adequacy",
      wealth: "Gross liquid account wealth in opening-year real dollars at opening/closing boundaries",
      estate: "Approximate after-tax horizon estate in real dollars, with selected basis step-up and fixed heir haircut; no beneficiary distribution schedule or estate tax",
      selectedPaths: "Actual path at nearest terminal-wealth order rank; ties use path ID; marginal quantiles may interpolate between paths",
      crashes: "Count of annual modeled equity total returns at or below -15%; independent of wealth withdrawals",
      maxDrawdown: "Peak-to-trough real liquid wealth drawdown including contributions, spending and taxes; not a pure investment return drawdown",
      inflation: "Geometric annualized realized price-index change over completed periods",
      realConsumption: "Funded consumption divided by each period opening price index",
      realShortfall: "Unfunded consumption at opening price index plus unpaid closing tax at closing price index",
      realPortfolioTax: "Portfolio settlement at opening or closing price index according to payment timing, including refunds",
      realSpendingCuts: "Cumulative target spending below the initial-retirement real target, before funding shortfalls and excluding healthcare",
      spendingCutYears: "Number of retirement periods with a real target reduction exceeding one opening-year cent",
      maximumRealSpendingReduction: "Largest proportional reduction in the real target relative to the initial-retirement real target; not a funding shortfall",
      realEssentialSpendingShortfall: "Unfunded essential-spending floor in opening-year dollars, excluding separately modeled healthcare",
      mortalityAdjusted: `${SURVIVAL_REFERENCE_ID}: first-failure closing-age weighting, 50/50 conditional male/female SSA period-table reference through the planning horizon. Independent of markets/care; not a cohort forecast or household lifetime adequacy probability; unavailable beyond age 120.`,
      baselineLedger: "One baseline nominal tax-year ledger (supplied market tape when selected); salary is tax context, not an additional account deposit; closing stocks reconcile with recorded external flows",
      allocation:"Proportional equity/bond targets within each invested account, excluding cash; closing holdings include market drift and tax funding; final horizon avoids a next-period rebalance; undefined shares at zero assets are blank",
      rebalance:"Brokerage rebalance sales are gross one-sided notional at December 31; purchases reinvest net proceeds after both trade costs; costs are external uses and gains enter full annual liability; aggregate long-term planning treatment; exact execution/wash-sale replication is outside scope",
      brokerageTradingCost:"Proportional brokerage purchase and sale expenses included once in external uses; rebalance cost is a subset; acquisition expenses enter basis and selling expenses reduce proceeds",
    },
    simulationsRun: numSimulations,
    percentilePaths,
    percentileDetails,
  };
  mark("outcomeAggregation");
  assertValidResult(result);
  mark("resultValidation");
  if(options.onProfile) options.onProfile({version:"production-phases-v1",paths:numSimulations,snapshotsPerPath:duration,
    seed:actualSeed,modelVersion:result.provenance.modelVersion,
    retainedPathBytes:Object.values(buffers).reduce((sum,array)=>sum+array.byteLength,0),
    auxiliaryArrayBytes:[failuresByAge,pathSeeds,estateValues,realShortfalls,shortfallDurations,realConsumption,realPortfolioTax,
      realSpendingCuts,spendingCutYears,maximumRealSpendingReduction,realEssentialSpendingShortfall,
      firstShortfallAges,firstDepletionAges,marketCrashCounts,sortedIndices,sortBuffer].reduce((sum,array)=>sum+array.byteLength,0),
    baselineArrayBytes:Object.values(detBuffers).reduce((sum,array)=>sum+array.byteLength,0),
    phasesMs,totalMs:lastMark-started});
  return result;
};

/** Public serial engine; browser orchestration can use the same raw-sample aggregator. */
export function runMonteCarlo(params:SimulationParams,count=20000,seed?:number,options:MonteCarloOptions={}):MonteCarloResult {
  return runMonteCarloCore(params,count,seed,options);
}
/** Internal worker boundary: full ordered raw samples, never merged quantiles. */
export function aggregateMonteCarloSamples(params:SimulationParams,samples:MonteCarloSamples):MonteCarloResult {
  return runMonteCarloCore(params,samples.count,samples.seed,{},samples);
}

/** Regenerate a detailed actual path from its original root/path stream identity. */
export function regenerateSelectedPath(params: SimulationParams, rootSeed: number, count: number, pathId: number, options: { marketTape?: MarketTape } = {}) {
  assertValidRun(params, count);
  if (!Number.isInteger(pathId) || pathId < 0 || pathId >= count) throw new Error("Selected path ID is outside the original run");
  return createPathRunner(params, options)(false, undefined, 0, 1, new Mulberry32Rng(pathSeedAt(rootSeed, pathId),true));
}
