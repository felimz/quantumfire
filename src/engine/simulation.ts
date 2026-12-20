/**
 * Single-path simulator for the retirement model.
 *
 * Runs one timeline (deterministic or stochastic) from currentAge → deathAge,
 * tracking three account buckets (taxable, deferred, Roth), contributions,
 * withdrawals, and RMDs.
 */

import { SimulationParams } from "../types";
import { Rng,PathRandomStreams } from "./rng";
import { assertValidRun, MAX_SIMULATIONS, MAX_RUN_BYTES, estimateRunBytes } from "../utils/scenario";
import { AnnualLedger,prepareAnnualPeriod, ACCOUNT_NAMES, MONEY_TOLERANCE, type AccountBalances, type AnnualLedgerRecord } from "./ledger";
import { createTimeline,type AnnualPeriod } from "./timeline";
import { prepareMarketTape, type MarketTape } from "./marketTape";
import { freezeScenario } from "../utils/accountHistory";
import { AccountAccessState } from "./accountAccess";
import { ssaBirthCohort } from "./accountCalendar";
import {AnnualSocialSecurity} from "./socialSecurity";
import {planContributions, type ContributionPlan} from "./contributions";
import type { RothHistory } from "./rothAccess";
import type { HsaHistory } from "./hsaAccess";
import { calculateAnnualTax, calculateWageWithholding, freezeOwnedAnnualTaxContext, createPlanningTaxContext, emptyIncome, type AnnualIncome, type AnnualTaxContext, type AnnualTaxResult } from "./annualTax";
import { planAnnualFunding, commitAnnualFunding, tryAnnualCashFunding, type FundingPolicy } from "./cashFlow";
import {
  gaussianRandom,
  poissonRandom,
  getGeometricRate,
} from "./math";
import { generateCorrelatedShocks2D } from "./dependence";
import {jointCorrelationFactor,correlateJointNormals,stationaryLogInflationMean} from "./jointMarket";
import { getRMDDivisor } from "./rmd";
import { TwoAssetHoldings,TwoAssetTaxableAccount,type AssetPositions,type AllocationRebalanceQuote } from "./assetAllocation";
import {ScalarAnnualHoldings,AnnualTaxableHoldings} from "./annualHoldings";
import {PlanTaxEstimates} from "./annualCashFlow";
import {prepareTradeDate,openingTaxablePurchaseDate,type PreparedTradeDate} from "./tradeDate";
import {getGlidepathEquityRatio} from "./allocationPolicy";
export {getGlidepathEquityRatio} from "./allocationPolicy";
import {
  SpendingPolicy,
  FixedRealSpending,
  GuytonKlingerSpending,
  VanguardDynamicSpending,
} from "./spending";

const defaultFixedSpending = new FixedRealSpending();
const INVESTED_RETIREMENT_ACCOUNTS = ["deferred","roth","hsa"] as const;
import { HealthEngine } from "./healthcare";
import {
  CASH_BUFFER_REPLENISH_THRESHOLD,
  CASH_BUFFER_TARGET_YEARS,
} from "./constants";

export interface SimulationBuffers {
  path: Float64Array;
  salary: Float64Array;
  annualContrib: Float64Array;
  totalWithdrawal: Float64Array;
  taxPaid: Float64Array;
  annualInvestmentGain: Float64Array;
  taxablePath: Float64Array;
  deferredPath: Float64Array;
  deferredEquityPath: Float64Array;
  deferredBondPath: Float64Array;
  rothPath: Float64Array;
  hsaPath: Float64Array;
  cashPath: Float64Array;
  inflationPath: Float64Array;
}

/** Monte Carlo retains wealth/CPI; detailed runs retain accounts and flows. */
export type RunBuffers = Pick<SimulationBuffers, "path" | "inflationPath"> & Partial<Omit<SimulationBuffers, "path" | "inflationPath">>;

export interface PathResult {
  isBankrupt: boolean;
  bankruptcyAge: number | null;
  estateValue: number; // Terminal value after inherited taxes and step-up basis
  totalShortfall: number;
  totalRealShortfall: number;
  totalRealConsumption: number;
  totalRealPortfolioTax: number;
  totalRealSpendingCuts?: number;
  spendingCutYears?: number;
  maximumRealSpendingReduction?: number;
  totalRealEssentialSpendingShortfall?: number;
  marketCrashes: number;
  shortfallYears: number;
  firstDepletionAge: number | null;
  closingAccessHistory?:{roth:Readonly<RothHistory>;hsa:Readonly<HsaHistory>};
  annualRecords?: (AnnualLedgerRecord & { income: AnnualIncome; tax: AnnualTaxResult; taxContext: AnnualTaxContext; conversion: number; capOverride: string | null; solverIterations: number; equityMarketReturn: number; bondMarketReturn: number; cashInterestRate: number; inflationRate: number; sourceMarketYear: number | null;
    deferredRollover:number;fundCostsNominal:number;
    contributions?: ContributionPlan;
    spending?: { referenceReal: number; targetReal: number; cutReal: number; essentialFloorReal: number; essentialShortfallReal: number };
    allocation:{policy:"proportionalByAccount";targetEquity:number;closingTargetEquity:number;
      opening:Record<"taxable"|"deferred"|"roth"|"hsa",Readonly<AssetPositions>>;
      preReturn:Record<"taxable"|"deferred"|"roth"|"hsa",Readonly<AssetPositions>>;
      closing:Record<"taxable"|"deferred"|"roth"|"hsa",Readonly<AssetPositions>>;
      taxableRebalance:Readonly<AllocationRebalanceQuote>|null;retirementRebalanceTurnover:number;},
    accountDistributions:{rothGross:number;rothRegularBasis:number;rothTaxableConversionBasis:number;rothNontaxableConversionBasis:number;rothEarnings:number;rothQualified:number;rothLegacyTaxFree:number;hsaGross:number;hsaQualified:number;hsaNonmedical:number} })[];
}
type RetirementHoldings=Record<"deferred"|"roth"|"hsa",Pick<TwoAssetHoldings,keyof TwoAssetHoldings> & {applyGrowth:(equity:number,bonds:number,sharedFactor?:number)=>void}>;

// ── Helpers to eliminate duplicated patterns inside runPath ──



const runPathUnchecked = <TBuffers extends RunBuffers = SimulationBuffers>(
  params: SimulationParams,
  isDeterministic: boolean = false,
  buffers?: TBuffers,
  simIndex: number = 0,
  numSimulations: number = 1,
  rng?: Rng,
  reusableTracker?: TwoAssetTaxableAccount,
  reusableHealth?: HealthEngine,
  reusableSpending?: SpendingPolicy,
  reusableCopulaBuffer?: Float64Array,
  outResult?: PathResult,
  marketTape?: Readonly<MarketTape>,
  accountState?:AccountAccessState,
  retirementHoldings?:RetirementHoldings,
  preparedTimeline?:readonly AnnualPeriod[],
  preparedTrades?:readonly {opening:Readonly<PreparedTradeDate>;closing:Readonly<PreparedTradeDate>}[],
  preparedPurchase?:Readonly<PreparedTradeDate>,
  preparedStreams?:PathRandomStreams,
  preparedFundingPolicy?:FundingPolicy,
  preparedAnnualTaxable?:AnnualTaxableHoldings,
  preparedTaxContext?:ReturnType<typeof createPlanningTaxContext>,
  planTaxEstimates?:PlanTaxEstimates,
): PathResult & TBuffers => {
  accountState?.restart();
  const random=preparedStreams ?? new PathRandomStreams();
  if(!isDeterministic) random.resetPath(rng);
  const {
    currentAge,
    retirementAge,
    deathAge,
    salaryGrowth,
    inflationRate,
    contribution401k,
    contributionRoth,
    contributionBrokerage,
    companyMatchRate,
    companyDiscretionaryRate,
    retirementSpendReplacement,
    initialWithdrawalRate,
    withdrawalStrategy,
    spendingPolicy,
    meanReturn,
    volatility,
    taxRateIncome,
    taxRateCapGains,
    taxDragBrokerage,

    socialSecurityMonthly,
    socialSecurityAge,
    pensionEnabled,
    pensionMonthly,
    pensionStartAge,
    pensionInflationAdjusted,

    realEstateDownsizeEnabled,
    realEstateDownsizeAge,
    realEstateDownsizeNetProceeds,

    healthcareEnabled,
    healthcareAnnualBaseCost,
    healthcareInflationRate,
    ltcShockEnabled,
    ltcShockLifetimeProbability,
    ltcShockAnnualCost,
    ltcShockDuration,
    ltcShockStartAge,

    gkCapitalPreservationThreshold,
    gkProsperityThreshold,
    gkAdjustmentRate,

    vanguardCeilingPct,
    vanguardFloorPct,

    cashBufferEnabled,
    cashBufferTargetYield,
    cashBufferEquityDropTrigger,

    rothConversionEnabled,
    rothConversionAmount,
    rothConversionEndAge,

    stochasticInflationEnabled,
    inflationReversionSpeed,
    inflationVolatility,

    jumpDiffusionEnabled,
    jumpIntensity,
    jumpMean,
    jumpVol,

    copulaEnabled,
    copulaTheta,

    bondAllocation,
    bondMeanReturn,
    bondVolatility,
    glidepathEnabled,

    advancedTaxEnabled,
    stepUpInBasisEnabled,
    heirTaxRate,

    taxAwareBracketFill,
    taxAwareBracketCap,
    proportionalWithdrawals,
  } = params;

  // When glidepath is enabled, interpolate target equity ratio based on current age;
  // when disabled, use static bondAllocation.
  const initialEquityPct = glidepathEnabled
    ? getGlidepathEquityRatio(currentAge, retirementAge, bondAllocation)
    : 1 - bondAllocation;
  const fundingPolicy=preparedFundingPolicy ?? {priorityCash:0,proportional:proportionalWithdrawals};
  const purchase=preparedPurchase ?? openingTaxablePurchaseDate(params.taxablePurchaseYear,params.baseTaxYear,params.taxablePurchaseDate);
  // Imported opening cash is already invested at the opening boundary, with
  // full principal basis. It never receives the brokerage's legacy gain ratio.
  const openingTaxable=params.taxable+(cashBufferEnabled ? 0 : params.cashBuffer);
  const openingBasisRatio=openingTaxable>0
    ? (params.taxable*params.taxableBasisRatio+(cashBufferEnabled ? 0 : params.cashBuffer))/openingTaxable : params.taxableBasisRatio;
  const taxableLots=preparedAnnualTaxable ?? reusableTracker ?? new TwoAssetTaxableAccount(openingTaxable,openingBasisRatio,purchase,initialEquityPct,params.brokeragePurchaseCostRate,params.brokerageSaleCostRate,true);
  if(preparedAnnualTaxable)preparedAnnualTaxable.restart(openingTaxable,openingBasisRatio,initialEquityPct);
  else if(reusableTracker) reusableTracker.reset(openingTaxable,openingBasisRatio,purchase,initialEquityPct,params.brokeragePurchaseCostRate,params.brokerageSaleCostRate,true);
  const holdings=retirementHoldings ?? {deferred:new TwoAssetHoldings(params.deferred,initialEquityPct),roth:new TwoAssetHoldings(params.roth,initialEquityPct),hsa:new TwoAssetHoldings(params.hsa,initialEquityPct)};
  for(let i=0;i<INVESTED_RETIREMENT_ACCOUNTS.length;i++) {
    const account=INVESTED_RETIREMENT_ACCOUNTS[i];holdings[account].reset(params[account],initialEquityPct);
  }
  let taxable=openingTaxable;
  let roth = params.roth;
  let cashBuffer = cashBufferEnabled ? params.cashBuffer : 0;
  let hsa = params.hsa; // HSA: triple-tax advantaged, grows tax-free, funds medical tax-free

  let currentSalary = params.salary;
  const socialSecurity=new AnnualSocialSecurity(socialSecurityAge,
    ssaBirthCohort(params.baseTaxYear-params.currentAge,accountState ? params.accountHistory.birthMonthDay : null),params.socialSecurityBenefitBasis==="claimAmount");
  let current401kContrib = contribution401k;
  let currentRothContrib = contributionRoth;
  let currentBrokerageContrib = contributionBrokerage;
  let currentHSAContrib = params.contributionHSA;

  let initialWithdrawalRateBaseline = 0;
  let cumulativeInflation = 1.0;
  let cumulativeHealthcareInflation = 1.0;
  let currentInflationRate = inflationRate;

  const duration = Math.max(1, deathAge - currentAge + 1);

  // We are now writing directly to pre-allocated strided 1D buffers passed from runMonteCarlo
  // Data layout: values for a given year are contiguous (e.g. year 0 is 0 -> numSimulations-1)

  // If buffers are not provided (e.g., in unit tests), create a local set
  const actualBuffers = buffers || {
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

  // Previous year's withdrawal for dynamic spending policies
  let previousNominalWithdrawal = 0;
  let initialPortfolioValue = 0;
  let retirementHasStarted = false;

  let isBankrupt = false;
  let bankruptcyAge: number | null = null;
  let totalShortfall = 0;
  let shortfallYears = 0;
  let firstDepletionAge: number | null = null;

  // The modeled instrument has one return law across every account wrapper.
  const deferredEqMean = meanReturn;
  const deferredEqVol = volatility;

  // Precomputed market parameters (computed once per path rather than every year)
  let detDeferredEqFactor = 0;
  let detBondFactor = 0;

  let driftDeferredEq = 0;
  let driftBond = 0;

  if (isDeterministic) {
    detDeferredEqFactor = getGeometricRate(deferredEqMean, deferredEqVol,
      jumpDiffusionEnabled ? jumpIntensity : 0,jumpMean,jumpVol);
    detBondFactor = getGeometricRate(bondMeanReturn, bondVolatility);
  } else if (jumpDiffusionEnabled) {
    const jumpCompensator =
      jumpIntensity > 0
        ? jumpIntensity * (Math.exp(jumpMean + 0.5 * jumpVol * jumpVol) - 1)
        : 0;
    const muEq = Math.log(1 + deferredEqMean) - jumpCompensator;
    driftDeferredEq = muEq - 0.5 * (deferredEqVol * deferredEqVol);

    const muBond = Math.log(1 + bondMeanReturn);
    driftBond = muBond - 0.5 * (bondVolatility * bondVolatility);

  } else {
    driftDeferredEq =
      Math.log(1 + deferredEqMean) - 0.5 * (deferredEqVol * deferredEqVol);
    driftBond =
      Math.log(1 + bondMeanReturn) - 0.5 * (bondVolatility * bondVolatility);
  }

  const copulaBuffer = reusableCopulaBuffer ?? new Float64Array(3);
  const jointBuffer = copulaBuffer.length>=3 ? copulaBuffer : new Float64Array(3);
  const jointMarket = !copulaEnabled;
  const jointFactor = jointMarket ? jointCorrelationFactor(params.stockBondCorrelation,params.stockInflationCorrelation,params.bondInflationCorrelation) : undefined;
  const logInflationMean = stochasticInflationEnabled
    ? stationaryLogInflationMean(inflationRate,inflationReversionSpeed,inflationVolatility) : 0;
  let logInflationState = Math.log1p(inflationRate);

  // Initialize or reset HealthEngine (determines if and when LTC shock hits this path)
  let healthEngine: HealthEngine;
  if (reusableHealth) {
    reusableHealth.reset(
      ltcShockEnabled,
      ltcShockLifetimeProbability,
      ltcShockAnnualCost,
      ltcShockDuration,
      ltcShockStartAge,
      isDeterministic,
      random.care,
    );
    healthEngine = reusableHealth;
  } else {
    healthEngine = new HealthEngine(
      ltcShockEnabled,
      ltcShockLifetimeProbability,
      ltcShockAnnualCost,
      ltcShockDuration,
      ltcShockStartAge,
      isDeterministic,
      random.care,
    );
  }

  // Initialize or reuse the specific spending policy
  let spendingEngine: SpendingPolicy;
  if (reusableSpending) {
    spendingEngine = reusableSpending;
  } else if (spendingPolicy === "guytonKlinger") {
    spendingEngine = new GuytonKlingerSpending(
      gkCapitalPreservationThreshold,
      gkProsperityThreshold,
      gkAdjustmentRate,
    );
  } else if (spendingPolicy === "vanguardDynamic") {
    spendingEngine = new VanguardDynamicSpending(
      vanguardCeilingPct,
      vanguardFloorPct,
    );
  } else {
    spendingEngine = defaultFixedSpending;
  }

  // Each snapshot is an opening boundary; exactly one reconciled record lies
  // between successive snapshots. Salary/contributions are externally funded.
  const timeline = preparedTimeline ?? createTimeline(currentAge, deathAge, params.baseTaxYear);
  const annualRecords: PathResult["annualRecords"] = !buffers || isDeterministic ? [] : undefined;
  let lossCarry = { shortTerm: 0, longTerm: 0 };
  let priorEquityReturn = 0;
  let prevYearNominalContrib = 0, prevYearNominalWithdrawal = 0;
  let prevYearNominalTaxPaid = 0, prevYearNominalInvestmentGain = 0;
  let totalRealShortfall = 0, totalRealConsumption = 0, totalRealPortfolioTax = 0, marketCrashes = 0;
  let referenceRealSpending = 0, totalRealSpendingCuts = 0, spendingCutYears = 0;
  let maximumRealSpendingReduction = 0, totalRealEssentialSpendingShortfall = 0;
  let currentEquityTarget=initialEquityPct;
  const positions=() => ({taxable:taxableLots.positions(),deferred:holdings.deferred.snapshot(),roth:holdings.roth.snapshot(),hsa:holdings.hsa.snapshot()});
  const balances = (): AccountBalances => ({ taxable, deferred: holdings.deferred.getTotalValue(), roth, hsa, cash: cashBuffer });
  const investSurplus = (ledger: AnnualLedger, date: Readonly<PreparedTradeDate>) => {
    if(cashBufferEnabled || ledger.balance("cash")<=0) return;
    const surplus=ledger.balance("cash");
    const cost=taxableLots.addContribution(surplus,date);
    ledger.transfer("cash","taxable",surplus,"rebalance");
    if(cost>0) ledger.external("taxable",-cost,"fee");
  };
  const sync = (ledger: AnnualLedger) => {
    for(let i=0;i<INVESTED_RETIREMENT_ACCOUNTS.length;i++) {
      const account=INVESTED_RETIREMENT_ACCOUNTS[i];
      const change=ledger.balance(account)-holdings[account].getTotalValue();
      if(change>0) holdings[account].contribute(change,currentEquityTarget);
      else if(change<0) holdings[account].withdraw(-change,currentEquityTarget);
    }
    taxable = taxableLots.getTotalValue();
    roth = ledger.balance("roth"); hsa = ledger.balance("hsa"); cashBuffer = ledger.balance("cash");
  };
  let periodLedger:AnnualLedger|undefined;

  for (let year = 0; year < duration; year++) {
    const age = currentAge + year;
    const deferredTotal = holdings.deferred.getTotalValue();
    const totalNetWorthStart = taxable + deferredTotal + roth + hsa + cashBuffer;
    const idx = year * numSimulations + simIndex;
    actualBuffers.path[idx] = totalNetWorthStart / cumulativeInflation;
    if (actualBuffers.salary) actualBuffers.salary[idx] = currentSalary / cumulativeInflation;
    if (actualBuffers.annualContrib) actualBuffers.annualContrib[idx] = prevYearNominalContrib / cumulativeInflation;
    if (actualBuffers.totalWithdrawal) actualBuffers.totalWithdrawal[idx] = prevYearNominalWithdrawal / cumulativeInflation;
    if (actualBuffers.taxPaid) actualBuffers.taxPaid[idx] = prevYearNominalTaxPaid / cumulativeInflation;
    if (actualBuffers.annualInvestmentGain) actualBuffers.annualInvestmentGain[idx] = prevYearNominalInvestmentGain / cumulativeInflation;
    if (actualBuffers.taxablePath) actualBuffers.taxablePath[idx] = taxable / cumulativeInflation;
    if (actualBuffers.cashPath) actualBuffers.cashPath[idx] = cashBuffer / cumulativeInflation;
    if (actualBuffers.deferredPath) actualBuffers.deferredPath[idx] = deferredTotal / cumulativeInflation;
    if (actualBuffers.deferredEquityPath || actualBuffers.deferredBondPath) {
      const deferredPositions=holdings.deferred.snapshot();
      if (actualBuffers.deferredEquityPath) actualBuffers.deferredEquityPath[idx] = deferredPositions.equity / cumulativeInflation;
      if (actualBuffers.deferredBondPath) actualBuffers.deferredBondPath[idx] = deferredPositions.bonds / cumulativeInflation;
    }
    if (actualBuffers.rothPath) actualBuffers.rothPath[idx] = roth / cumulativeInflation;
    if (actualBuffers.hsaPath) actualBuffers.hsaPath[idx] = hsa / cumulativeInflation;
    actualBuffers.inflationPath[idx] = cumulativeInflation;
    if (totalNetWorthStart <= MONEY_TOLERANCE && firstDepletionAge === null) firstDepletionAge = age;
    if (year === duration - 1) break;
    const trades=preparedTrades?.[year] ?? {opening:prepareTradeDate(`${timeline[year].taxYear}-01-01`),closing:prepareTradeDate(`${timeline[year].taxYear}-12-31`)};

    currentEquityTarget=glidepathEnabled ? getGlidepathEquityRatio(age,retirementAge,bondAllocation) : 1-bondAllocation;
    taxableLots.setTargetEquity(currentEquityTarget);
    const openingPositions=annualRecords ? positions() : undefined;
    if(periodLedger) periodLedger.restart(timeline[year],balances(),cumulativeInflation);
    else periodLedger=new AnnualLedger(timeline[year],balances(),cumulativeInflation,annualRecords!==undefined);
    const ledger=periodLedger;
    let income = emptyIncome();
    let contributions: ContributionPlan | undefined;
    const retired = age >= retirementAge;
    income.wages = retired ? 0 : currentSalary;
    prevYearNominalContrib = 0;
    if (realEstateDownsizeEnabled && age === realEstateDownsizeAge) {
      const proceeds = realEstateDownsizeNetProceeds * cumulativeInflation;
      const cost=taxableLots.addContribution(proceeds, trades.opening);
      ledger.external("taxable", proceeds, "housing");
      if(cost>0) ledger.external("taxable",-cost,"fee");
    }
    if (!retired) {
      const contributionIndex=params.baseTaxBracketIndex*cumulativeInflation;
      const requestedCompany=currentSalary*(companyMatchRate+companyDiscretionaryRate);
      const eligibleCompany=(params.contributionLimitPolicy==="annualLimits" ? Math.min(currentSalary,360000*contributionIndex) : currentSalary)*(companyMatchRate+companyDiscretionaryRate);
      contributions = planContributions(age,contributionIndex,currentSalary,
        current401kContrib,eligibleCompany,currentRothContrib,currentHSAContrib,
        currentBrokerageContrib,params.contributionLimitPolicy);
      contributions.excludedEmployerDeposit+=requestedCompany-eligibleCompany;
      const company = contributions.employerDeferred;
      ledger.external("deferred", contributions.employeeDeferred, "contribution");
      ledger.external("deferred", company, "employerContribution");
      ledger.external("roth", contributions.roth, "contribution");
      ledger.external("hsa", contributions.hsa, "contribution");
      holdings.deferred.contribute(contributions.employeeDeferred+company,currentEquityTarget);
      holdings.roth.contribute(contributions.roth,currentEquityTarget);
      holdings.hsa.contribute(contributions.hsa,currentEquityTarget);
      ledger.external("taxable", contributions.brokerage, "contribution");
      const cost=taxableLots.addContribution(contributions.brokerage, trades.opening);
      if(cost>0) ledger.external("taxable",-cost,"fee");
      income.deductions = contributions.employeeDeferred + contributions.hsa;
      prevYearNominalContrib = contributions.employeeDeferred + company + contributions.roth + contributions.hsa + contributions.brokerage;
      accountState?.recordContributions(contributions.roth,contributions.hsa,timeline[year].taxYear);
    }
    // Annual claim-age illustration: PIA and an already adjusted award are
    // distinct, avoiding a second actuarial adjustment of a supplied award.
    if (age >= socialSecurityAge && socialSecurityMonthly > 0) {
      income.socialSecurity = socialSecurity.payment(age,socialSecurityMonthly,income.wages,cumulativeInflation);
      ledger.external("cash", income.socialSecurity, "benefit");
    }
    if (pensionEnabled && age >= pensionStartAge) {
      income.pension = pensionMonthly * 12 * (pensionInflationAdjusted ? cumulativeInflation : 1);
      ledger.external("cash", income.pension, "pension");
    }
    const rmdDivisor = params.deferredRmdRule === "employerPlanStillWorking" && !retired ? 0
      : getRMDDivisor(age, params.baseTaxYear - params.currentAge, params.rmd1959Rule);
    const rmd = rmdDivisor > 0 ? Math.min(ledger.balance("deferred"), deferredTotal / rmdDivisor) : 0;
    if (rmd > 0) { ledger.transfer("deferred", "cash", rmd, "rmd"); income.deferred += rmd; }
    const deferredRollover=accountState?.rolloverAmount(timeline[year].taxYear,ledger.balance("deferred")) ?? 0;

    let retirementSpend = 0, healthNeed = 0;
    if (retired) {
      const portfolio = taxable + deferredTotal + roth + cashBuffer;
      if (!retirementHasStarted) {
        retirementHasStarted = true; initialPortfolioValue = portfolio;
        const initialNominalSpend = withdrawalStrategy === "amount" ? params.retirementAnnualSpending*cumulativeInflation
          : withdrawalStrategy === "percentage" ? portfolio * initialWithdrawalRate : currentSalary * retirementSpendReplacement;
        initialWithdrawalRateBaseline = portfolio > 0 ? initialNominalSpend / portfolio : 0;
        retirementSpend = initialNominalSpend;
        referenceRealSpending = Math.max(initialNominalSpend/cumulativeInflation,params.essentialSpendingFloorAnnual);
        currentSalary = 0;
      } else retirementSpend = spendingEngine.calculateTargetSpend(portfolio, previousNominalWithdrawal, currentInflationRate, initialWithdrawalRateBaseline, initialPortfolioValue, false);
      retirementSpend = Math.max(retirementSpend,params.essentialSpendingFloorAnnual*cumulativeInflation);
      previousNominalWithdrawal = retirementSpend;
      healthNeed = (healthcareEnabled ? healthcareAnnualBaseCost * cumulativeHealthcareInflation : 0) + healthEngine.getLTCCostForYear(age, cumulativeHealthcareInflation);
    }
    const targetRealSpending = retirementSpend/cumulativeInflation;
    const policyCutReal = retired ? Math.max(0,referenceRealSpending-targetRealSpending) : 0;
    totalRealSpendingCuts += policyCutReal;
    if (policyCutReal > MONEY_TOLERANCE) spendingCutYears++;
    maximumRealSpendingReduction = Math.max(maximumRealSpendingReduction,referenceRealSpending>0 ? policyCutReal/referenceRealSpending : 0);
    const taxYear=timeline[year].taxYear;
    const qualifiedHealth=accountState?.canFundQualifiedMedical(taxYear) && healthcareEnabled
      ? Math.min(healthNeed,params.accountHistory.qualifiedMedicalAnnualBase*cumulativeHealthcareInflation) : 0;
    const directHsaMedical=Math.min(qualifiedHealth,ledger.balance("hsa"));
    if (directHsaMedical>0) {
      ledger.transfer("hsa","cash",directHsaMedical,"qualifiedHsaMedical");
      ledger.consume(directHsaMedical,"qualifiedHealthcare");income.hsaQualified+=directHsaMedical;
    }
    const birthday=accountState ? params.accountHistory.birthMonthDay : null;
    const taxInputs: AnnualTaxContext = {
      year: taxYear, age:age+(birthday?.month===1 && birthday.day===1 ? 1 : 0), bracketIndex: params.baseTaxBracketIndex * cumulativeInflation,
      mode: advancedTaxEnabled ? params.federalTaxVariant : "flat",
      incomeRate: taxRateIncome, capitalGainsRate: taxRateCapGains,
      withholding: 0, carryforward: lossCarry,capitalLossPolicy:params.capitalLossPolicy,
    };
    // External wage withholding is a baseline, not a second salary deposit.
    const summaryContext=!annualRecords && preparedTaxContext ? preparedTaxContext(taxInputs) : undefined;
    taxInputs.withholding = income.wages > 0 ? calculateWageWithholding(income.wages,income.deductions,summaryContext ?? taxInputs) : 0;
    const taxContext=summaryContext ? (summaryContext.withholding=taxInputs.withholding,summaryContext) : freezeOwnedAnnualTaxContext(taxInputs);
    const priorityIncome = income.socialSecurity + income.pension + rmd;
    const preferReserve = cashBufferEnabled && priorEquityReturn <= cashBufferEquityDropTrigger;
    const priorityCash = preferReserve ? ledger.balance("cash") : priorityIncome;
    fundingPolicy.priorityCash=priorityCash;
    const fill = retired && taxAwareBracketFill && age <= rothConversionEndAge;
    const fixedBudget = rothConversionEnabled && age <= rothConversionEndAge ? rothConversionAmount * cumulativeInflation : 0;
    const conversionBudget = fill && !rothConversionEnabled ? ledger.balance("deferred") : fixedBudget;
    const fundingAccess=accountState?.atBoundary(ledger.balances(),taxYear,"opening");
    const required=retirementSpend+healthNeed-directHsaMedical;
    // Benefits and RMDs can cover both spending and tax without an investment
    // withdrawal. Verify the full return before bypassing trial-plan creation.
    // Commit the zero sale to preserve basis rounding and the dated boundary.
    let initialSettlement=!annualRecords && advancedTaxEnabled && !taxableLots.hasRecognizedLoss() &&
      (conversionBudget===0 || (fundingAccess?.conversionAvailable ?? ledger.balance("deferred"))===0)
      ? tryAnnualCashFunding(ledger,taxableLots,income,taxContext,required,fundingPolicy,trades.opening) : undefined;
    let decision:ReturnType<typeof planAnnualFunding>|undefined;
    if(!initialSettlement) {
      decision = planAnnualFunding(ledger, taxableLots, income, taxContext, 0, required,
        fundingPolicy, conversionBudget, fill ? taxAwareBracketCap * cumulativeInflation : null,
        fundingAccess,trades.opening,params.taxCalculation,planTaxEstimates);
      initialSettlement = commitAnnualFunding(ledger, decision, 0);
    }
    income = initialSettlement.income;
    // These are the only income components that may change after opening
    // funding. Reuse its complete return when the actual amounts are unchanged.
    const openingShortTermGains=income.shortTermGains,openingLongTermGains=income.longTermGains;
    const openingQualifiedDividends=income.qualifiedDividends,openingInterest=income.interest;
    let paid = initialSettlement.paid;
    prevYearNominalWithdrawal = rmd + directHsaMedical + initialSettlement.grossWithdrawal - Math.min(priorityIncome, decision?.solution.plan.sources.cash ?? initialSettlement.grossWithdrawal);
    const annualBudget=ledger.consumeAnnualBudget(qualifiedHealth-directHsaMedical,healthNeed-qualifiedHealth,retirementSpend,accountState!==undefined);
    accountState?.recordUnreimbursedMedical(annualBudget.qualifiedFunded,taxYear);
    const fundedSpending=annualBudget.livingFunded;
    const essentialShortfallReal = retired ? Math.max(0,params.essentialSpendingFloorAnnual-fundedSpending/ledger.openingPriceIndex) : 0;
    totalRealEssentialSpendingShortfall += essentialShortfallReal;

    // Reserve moves are transfers. Their realized gains enter the SAME tax year.
    if (retired && cashBufferEnabled && priorEquityReturn > CASH_BUFFER_REPLENISH_THRESHOLD) {
      const refill = Math.min(ledger.balance("taxable"),Math.max(0, retirementSpend * CASH_BUFFER_TARGET_YEARS - ledger.balance("cash"))/(1-params.brokerageSaleCostRate));
      if (refill > 0) {
        const sale = taxableLots.sellForCash(refill, "HIFO", trades.opening);
        ledger.transfer("taxable", "cash", sale.grossSold, "reserve");
        if(sale.transactionCost>0) ledger.external("cash",-sale.transactionCost,"fee");
        income.shortTermGains += sale.shortTermGains; income.longTermGains += sale.longTermGains;
      }
    }
    // Benefits/RMDs first fund consumption and opening tax. Invest every
    // remaining dollar before applying this period's market return.
    investSurplus(ledger,trades.opening);
    sync(ledger);
    const beforeReturns = balances();
    const preReturnPositions=annualRecords ? positions() : undefined;
    const taxableIncomeBase=params.taxableEquityYield>0||params.taxableBondYield>0?taxableLots.positions():null;
    let deferredEqGrowthFactor: number;
      const suppliedMarket = marketTape?.periods[year];
      if(!isDeterministic && !suppliedMarket) random.prepareYear(year);
      let zEquity=0,zBond=0,zInflation=0;
      if(!isDeterministic && !suppliedMarket) {
        zInflation=gaussianRandom(0,1,random.inflation);
        if(jointFactor) {
          // Component draws do not depend on whether inflation/care is enabled.
          // A policy toggle cannot change an unrelated equity/bond sequence.
          correlateJointNormals(jointFactor,gaussianRandom(0,1,random.diffusion),gaussianRandom(0,1,random.diffusion),
            zInflation,jointBuffer);
          zEquity=jointBuffer[0];zBond=jointBuffer[1];zInflation=jointBuffer[2];
        } else if(copulaEnabled) {
          generateCorrelatedShocks2D(copulaTheta,random.copula,copulaBuffer);
          zEquity=copulaBuffer[0];zBond=copulaBuffer[1];
        } else {
          zEquity=gaussianRandom(0,1,random.diffusion);zBond=gaussianRandom(0,1,random.diffusion);
        }
      }
      if (suppliedMarket) {
        currentInflationRate = suppliedMarket.inflationRate;
      } else if (isDeterministic || !stochasticInflationEnabled) {
        currentInflationRate = inflationRate;
      } else {
        logInflationState=logInflationMean+(1-inflationReversionSpeed)*(logInflationState-logInflationMean)+inflationVolatility*zInflation;
        currentInflationRate=Math.expm1(logInflationState);
      }

      // Discrete Jump Component (drawn once per period across all equity buckets)
      let equityJumpShock = 0;
      if (!isDeterministic && !suppliedMarket && jumpDiffusionEnabled && jumpIntensity > 0) {
        const numJumps = poissonRandom(jumpIntensity, random.jumpCount);
        for (let i = 0; i < numJumps; i++) {
          equityJumpShock += gaussianRandom(jumpMean, jumpVol, random.jumpSize);
        }
      }

      let deferredBondGrowthFactor: number;

      if (suppliedMarket) {
        deferredEqGrowthFactor = 1 + suppliedMarket.equityReturn;
        deferredBondGrowthFactor = 1 + suppliedMarket.bondReturn;
      } else if (isDeterministic) {
        deferredEqGrowthFactor = detDeferredEqFactor;
        deferredBondGrowthFactor = detBondFactor;
      } else if (jumpDiffusionEnabled) {
        deferredEqGrowthFactor = Math.exp(
          driftDeferredEq + deferredEqVol * zEquity + equityJumpShock,
        );
        deferredBondGrowthFactor = Math.exp(
          driftBond + bondVolatility * zBond,
        );
      } else {
        deferredEqGrowthFactor = Math.exp(
          driftDeferredEq + deferredEqVol * zEquity,
        );
        deferredBondGrowthFactor = Math.exp(
          driftBond + bondVolatility * zBond,
        );
      }
      cumulativeInflation *= 1 + currentInflationRate;

      // Baseline medical expenses and optional care costs share the selected
      // medical inflation assumption, independently of either feature toggle.
      cumulativeHealthcareInflation *= 1 + healthcareInflationRate;

      const feeFactor=1-params.annualFundFee;
      const netEquityFactor=deferredEqGrowthFactor*feeFactor,netBondFactor=deferredBondGrowthFactor*feeFactor;
      const netTaxableGrowth = Math.max(
        0,
        netEquityFactor - taxDragBrokerage,
      );

      taxableLots.applyMarketGrowth(netTaxableGrowth,Math.max(0,netBondFactor-taxDragBrokerage), trades.closing);
      if(taxableIncomeBase) {
        const distribution=taxableLots.reinvestAnnualIncome(taxableIncomeBase.equity*params.taxableEquityYield,taxableIncomeBase.bonds*params.taxableBondYield,trades.closing);
        income.qualifiedDividends+=distribution.qualifiedDividends;income.interest+=distribution.bondInterest;
      }
      taxable = taxableLots.getTotalValue();
      const retirementGrowthFactor=currentEquityTarget*netEquityFactor+(1-currentEquityTarget)*netBondFactor;
      for(let i=0;i<INVESTED_RETIREMENT_ACCOUNTS.length;i++) holdings[INVESTED_RETIREMENT_ACCOUNTS[i]].applyGrowth(netEquityFactor,netBondFactor,retirementGrowthFactor);
      roth=holdings.roth.getTotalValue();hsa=holdings.hsa.getTotalValue();
      cashBuffer *= 1 + (suppliedMarket?.cashInterestRate ?? cashBufferTargetYield);


    const afterReturns = balances();
    for (let i=0;i<ACCOUNT_NAMES.length;i++) {
      const account=ACCOUNT_NAMES[i];ledger.investmentReturn(account, afterReturns[account] - beforeReturns[account]);
    }
    income.interest += Math.max(0, afterReturns.cash - beforeReturns.cash);
    let taxableRebalance:Readonly<AllocationRebalanceQuote>|null=null,retirementRebalanceTurnover=0;
    const closingTarget=year<duration-2
      ? glidepathEnabled ? getGlidepathEquityRatio(age+1,retirementAge,bondAllocation) : 1-bondAllocation
      : currentEquityTarget;
    if(year<duration-2) {
      // Rebalance after consumption/returns, before funding the resulting tax.
      // The final horizon has no gratuitous next-period trade.
      taxableRebalance=taxableLots.prepareRebalance(closingTarget,trades.closing).commit();
      if(taxableRebalance.transactionCost>0) ledger.external("taxable",-taxableRebalance.transactionCost,"fee");
      income.shortTermGains+=taxableRebalance.sale.shortTermGains;
      income.longTermGains+=taxableRebalance.sale.longTermGains;
      for(let i=0;i<INVESTED_RETIREMENT_ACCOUNTS.length;i++) retirementRebalanceTurnover+=holdings[INVESTED_RETIREMENT_ACCOUNTS[i]].rebalance(closingTarget);
      currentEquityTarget=closingTarget;
    }
    // End-of-period interest and funding sales settle against the original
    // annual income/carry context, including taxes already paid at the opening.
    if (taxableLots.hasRecognizedLoss()) {
      const loss = taxableLots.sellForCash(0, "HIFO", trades.closing);
      income.shortTermGains += loss.shortTermGains; income.longTermGains += loss.longTermGains;
    }
    const closingTax = income.shortTermGains===openingShortTermGains && income.longTermGains===openingLongTermGains &&
      income.qualifiedDividends===openingQualifiedDividends && income.interest===openingInterest
      ? initialSettlement.tax : calculateAnnualTax(income, taxContext);
    const closingTaxDue = closingTax.portfolioSettlement - paid;
    let finalSettlement: ReturnType<typeof commitAnnualFunding>;
    let closingSolverIterations = 0;
    let closingPlan:ReturnType<typeof planAnnualFunding>|undefined;
    if (closingTaxDue <= ledger.balance("cash")) {
      // Cash payment/refund creates no additional taxable income. This is the
      // exact annual liability, so no investment sale curve or root is needed.
      if (closingTaxDue !== 0) ledger.external("cash", -closingTaxDue, "tax");
      finalSettlement = { income, tax: closingTax, paid: paid + closingTaxDue, grossWithdrawal: Math.max(0, closingTaxDue) };
    } else {
      fundingPolicy.priorityCash=ledger.balance("cash");
      const finalDecision = planAnnualFunding(ledger, taxableLots, income, taxContext, paid, 0, fundingPolicy,0,null,
        accountState?.atBoundary(ledger.balances(),taxYear,"closing"),trades.closing,params.taxCalculation,planTaxEstimates);
      closingPlan=finalDecision;
      finalSettlement = commitAnnualFunding(ledger, finalDecision, paid);
      closingSolverIterations = finalDecision.solution.iterations;
    }
    income = finalSettlement.income; paid = finalSettlement.paid;
    prevYearNominalWithdrawal += finalSettlement.grossWithdrawal;
    lossCarry = finalSettlement.tax.carryforward;
    ledger.recordTax(finalSettlement.tax.totalTax, taxContext.withholding, paid);
    // Closing refunds and solver dust buy at the closing boundary, without
    // receiving a return for a period that has already elapsed.
    investSurplus(ledger,trades.closing);
    sync(ledger);
    const detailedRecord=annualRecords ? ledger.close(cumulativeInflation,balances()) : undefined;
    const record=detailedRecord ?? ledger.closeSummary(cumulativeInflation,balances());
    totalRealShortfall += (record.requiredConsumption - record.fundedConsumption) / record.openingPriceIndex + record.unpaidTax / record.closingPriceIndex;
    totalRealConsumption += record.fundedConsumption / record.openingPriceIndex;
    totalRealPortfolioTax += initialSettlement.paid / record.openingPriceIndex + (paid - initialSettlement.paid) / record.closingPriceIndex;
    if (deferredEqGrowthFactor - 1 <= -0.15) marketCrashes++;
    if (annualRecords) {
      const detailedDecision=decision!;
      const r1=detailedDecision.solution.plan.accountQuote?.roth,r2=closingPlan?.solution.plan.accountQuote?.roth;
      const rothGross=detailedDecision.solution.plan.sources.roth+(closingPlan?.solution.plan.sources.roth ?? 0);
      annualRecords.push({ ...detailedRecord!, income, tax: finalSettlement.tax, taxContext, deferredRollover,
      fundCostsNominal:Object.values(preReturnPositions!).reduce((sum,p)=>sum+(p.equity*deferredEqGrowthFactor+p.bonds*deferredBondGrowthFactor)*params.annualFundFee,0),
      contributions,
      spending:{referenceReal:referenceRealSpending,targetReal:targetRealSpending,cutReal:policyCutReal,
        essentialFloorReal:retired ? params.essentialSpendingFloorAnnual : 0,essentialShortfallReal},
      equityMarketReturn: deferredEqGrowthFactor - 1, bondMarketReturn: deferredBondGrowthFactor - 1, inflationRate: currentInflationRate,
      cashInterestRate: cashBufferEnabled ? suppliedMarket?.cashInterestRate ?? cashBufferTargetYield : 0, sourceMarketYear: suppliedMarket?.sourceYear ?? null,
      accountDistributions:{rothGross,rothRegularBasis:(r1?.regularBasis ?? 0)+(r2?.regularBasis ?? 0),
        rothTaxableConversionBasis:(r1?.taxableConversionBasis ?? 0)+(r2?.taxableConversionBasis ?? 0),
        rothNontaxableConversionBasis:(r1?.nontaxableConversionBasis ?? 0)+(r2?.nontaxableConversionBasis ?? 0),
        rothEarnings:(r1?.earnings ?? 0)+(r2?.earnings ?? 0),rothQualified:(r1?.qualified ? r1.gross : 0)+(r2?.qualified ? r2.gross : 0),
        rothLegacyTaxFree:accountState ? 0 : rothGross,hsaGross:directHsaMedical+detailedDecision.solution.plan.sources.hsa+(closingPlan?.solution.plan.sources.hsa ?? 0),
        hsaQualified:income.hsaQualified,hsaNonmedical:income.hsaNonmedical},
      allocation:{policy:"proportionalByAccount",targetEquity:glidepathEnabled ? getGlidepathEquityRatio(age,retirementAge,bondAllocation) : 1-bondAllocation,
        closingTargetEquity:closingTarget,opening:openingPositions!,preReturn:preReturnPositions!,closing:positions(),taxableRebalance,retirementRebalanceTurnover},
      conversion: detailedDecision.conversion,
      capOverride: detailedDecision.capOverride ?? (fill && finalSettlement.tax.taxableOrdinary > taxAwareBracketCap * ledger.openingPriceIndex + MONEY_TOLERANCE ? "post-decision-income" : null),
      solverIterations: detailedDecision.solution.iterations + closingSolverIterations });
    }
    prevYearNominalTaxPaid = paid;
    prevYearNominalInvestmentGain = record.investmentGain;
    if (record.shortfall > MONEY_TOLERANCE) {
      isBankrupt = true; if (bankruptcyAge === null) bankruptcyAge = age;
      totalShortfall += record.shortfall; shortfallYears++;
    }
    priorEquityReturn = deferredEqGrowthFactor - 1;
    if (age + 1 < retirementAge) {
      currentSalary *= 1 + salaryGrowth; currentBrokerageContrib *= 1 + salaryGrowth;
      current401kContrib *= 1 + currentInflationRate; currentRothContrib *= 1 + currentInflationRate; currentHSAContrib *= 1 + currentInflationRate;
    }
  }

  // Calculate terminal estate value
  // Taxable gets step-up in basis (zero cap gains tax for heirs)
  // Roth passes tax free
  // Cash buffer passes tax free
  // Deferred is subject to SECURE Act 10-year rule, effectively taxed at heir's marginal rate
  let estateValue = taxable + roth + cashBuffer;
  if (stepUpInBasisEnabled) {
    taxableLots.applyStepUpInBasis(); // Flushes unrealized gains
    // Taxable flows directly to heirs with no embedded tax
  } else {
    // If no step up, heirs would eventually pay tax on the embedded gains
    const embeddedGains = Math.max(0, taxableLots.getNetUnrealizedGain());
    estateValue -= embeddedGains * taxRateCapGains;
  }

  // Apply the heir's tax drag to the deferred bucket
  estateValue += holdings.deferred.getTotalValue() * (1 - heirTaxRate);

  // Non-spouse inherited HSA is fully taxable as ordinary income
  estateValue += hsa * (1 - heirTaxRate);

  estateValue = Math.max(0, estateValue / cumulativeInflation);

  if (outResult) {
    outResult.isBankrupt = isBankrupt;
    outResult.bankruptcyAge = bankruptcyAge;
    outResult.estateValue = estateValue;
    outResult.totalShortfall = totalShortfall;
    outResult.totalRealShortfall = totalRealShortfall;
    outResult.totalRealConsumption = totalRealConsumption;
    outResult.totalRealPortfolioTax = totalRealPortfolioTax;
    outResult.totalRealSpendingCuts = totalRealSpendingCuts;
    outResult.spendingCutYears = spendingCutYears;
    outResult.maximumRealSpendingReduction = maximumRealSpendingReduction;
    outResult.totalRealEssentialSpendingShortfall = totalRealEssentialSpendingShortfall;
    outResult.marketCrashes = marketCrashes;
    outResult.shortfallYears = shortfallYears;
    outResult.firstDepletionAge = firstDepletionAge;
    outResult.annualRecords = annualRecords;
    outResult.closingAccessHistory=annualRecords && accountState ? {roth:accountState.roth.snapshot(),hsa:accountState.hsa.snapshot()} : undefined;
    return Object.assign(outResult, actualBuffers) as PathResult & TBuffers;
  }

  const res = {
    isBankrupt,
    bankruptcyAge,
    estateValue,
    totalShortfall,
    totalRealShortfall,
    totalRealConsumption,
    totalRealPortfolioTax,
    totalRealSpendingCuts,spendingCutYears,maximumRealSpendingReduction,totalRealEssentialSpendingShortfall,
    marketCrashes,
    shortfallYears,
    firstDepletionAge,
    annualRecords,
    closingAccessHistory:annualRecords && accountState ? {roth:accountState.roth.snapshot(),hsa:accountState.hsa.snapshot()} : undefined,
    ...actualBuffers,
  };

  return res as PathResult & TBuffers;
};

/** Validate and freeze a scenario once, then run many paths against that snapshot. */
export function createPathRunner(params: SimulationParams, options: { marketTape?: MarketTape } = {}) {
  assertValidRun(params, 1);
  const snapshot = freezeScenario(params);
  const duration = snapshot.deathAge - snapshot.currentAge + 1;
  const marketTape = options.marketTape ? prepareMarketTape(options.marketTape, duration - 1) : undefined;
  const random=new PathRandomStreams();
  const fundingPolicy:FundingPolicy={priorityCash:0,proportional:snapshot.proportionalWithdrawals};
  const accountState=snapshot.accountAccessMode==="historyBased" ? new AccountAccessState(snapshot) : undefined;
  const summaryAccountState=snapshot.accountAccessMode==="historyBased" && snapshot.taxCalculation==="automatic" ? new AccountAccessState(snapshot,true) : accountState;
  const initialTarget=snapshot.glidepathEnabled ? getGlidepathEquityRatio(snapshot.currentAge,snapshot.retirementAge,snapshot.bondAllocation) : 1-snapshot.bondAllocation;
  const automatic=snapshot.taxCalculation==="automatic" && snapshot.brokeragePurchaseCostRate===0 && snapshot.brokerageSaleCostRate===0;
  const Holdings=snapshot.taxCalculation==="automatic"?ScalarAnnualHoldings:TwoAssetHoldings;
  const retirementHoldings={deferred:new Holdings(snapshot.deferred,initialTarget),roth:new Holdings(snapshot.roth,initialTarget),hsa:new Holdings(snapshot.hsa,initialTarget)};
  const annualTaxable=automatic?new AnnualTaxableHoldings(0,0,initialTarget):undefined;
  const planningTaxContext=snapshot.taxCalculation==="automatic"?createPlanningTaxContext():undefined;
  const taxEstimates=snapshot.taxCalculation==="automatic"?new PlanTaxEstimates():undefined;
  const timeline=Object.freeze(createTimeline(snapshot.currentAge,snapshot.deathAge,snapshot.baseTaxYear).map(prepareAnnualPeriod));
  const trades=Object.freeze(timeline.map(period=>Object.freeze({opening:prepareTradeDate(`${period.taxYear}-01-01`),closing:prepareTradeDate(`${period.taxYear}-12-31`)})));
  const purchase=openingTaxablePurchaseDate(snapshot.taxablePurchaseYear,snapshot.baseTaxYear,snapshot.taxablePurchaseDate);
  return <TBuffers extends RunBuffers = SimulationBuffers>(
    isDeterministic = false, buffers?: TBuffers, simIndex = 0, numSimulations = 1,
    rng?: Rng, reusableTracker?: TwoAssetTaxableAccount, reusableHealth?: HealthEngine,
    reusableSpending?: SpendingPolicy, reusableCopulaBuffer?: Float64Array, outResult?: PathResult,
  ): PathResult & TBuffers => {
    if (!Number.isInteger(numSimulations) || numSimulations < 1 || numSimulations > MAX_SIMULATIONS || !Number.isInteger(simIndex) || simIndex < 0 || simIndex >= numSimulations) throw new Error("Invalid path index or count");
    if (!buffers && (simIndex !== 0 || numSimulations !== 1)) throw new Error("Batch paths require preallocated buffers");
    if (buffers) {
      const required = ["path", "inflationPath"] as const;
      for (const key of required) {
        if (!(buffers[key] instanceof Float64Array) || buffers[key].length !== duration * numSimulations) throw new Error(`Invalid ${key} buffer length`);
      }
      const arrays = Object.values(buffers);
      for (const array of arrays) {
        if (!(array instanceof Float64Array) || array.length !== duration * numSimulations) throw new Error("Invalid account buffer length");
      }
      if (estimateRunBytes(snapshot, numSimulations, arrays.length) > MAX_RUN_BYTES) throw new Error("Path buffers exceed run memory budget");
    }
    return runPathUnchecked(snapshot, isDeterministic, buffers, simIndex, numSimulations, rng, reusableTracker, reusableHealth, reusableSpending, reusableCopulaBuffer, outResult, marketTape,buffers&&!isDeterministic?summaryAccountState:accountState,retirementHoldings,timeline,trades,purchase,random,fundingPolicy,annualTaxable,planningTaxContext,taxEstimates);
  };
}

export const runPath = <TBuffers extends RunBuffers = SimulationBuffers>(
  params: SimulationParams, isDeterministic = false, buffers?: TBuffers,
  simIndex = 0, numSimulations = 1, rng?: Rng, reusableTracker?: TwoAssetTaxableAccount,
  reusableHealth?: HealthEngine, reusableSpending?: SpendingPolicy,
  reusableCopulaBuffer?: Float64Array, outResult?: PathResult,
): PathResult & TBuffers => createPathRunner(params)(isDeterministic, buffers, simIndex, numSimulations, rng, reusableTracker, reusableHealth, reusableSpending, reusableCopulaBuffer, outResult);
