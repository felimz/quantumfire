/**
 * Single-path simulator for the retirement model.
 *
 * Runs one timeline (deterministic or stochastic) from currentAge → deathAge,
 * tracking taxable, deferred, Roth, HSA and cash balances, contributions,
 * withdrawals, and RMDs.
 */

import { accountDistributions } from "./annualRecord";
import { SimulationParams } from "../types";
import { Rng,PathRandomStreams } from "./rng";
import { assertValidRun, MAX_SIMULATIONS, MAX_RUN_BYTES, estimateRunBytes } from "../plan/scenario";
import { AnnualLedger,prepareAnnualPeriod, MONEY_TOLERANCE, type AccountBalances, type AnnualLedgerRecord } from "./ledger";
import { createTimeline,type AnnualPeriod } from "./timeline";
import { prepareMarketTape, type MarketTape } from "./marketTape";
import { freezeScenario } from "../plan/accountHistory";
import { AccountAccessState } from "./accountAccess";
import { ssaBirthCohort } from "./accountCalendar";
import {AnnualSocialSecurity} from "./socialSecurity";
import {planContributions, type ContributionPlan} from "./contributions";
import type { RothHistory } from "./rothAccess";
import type { HsaHistory } from "./hsaAccess";
import { calculateWageWithholding, freezeOwnedAnnualTaxContext, createPlanningTaxContext, emptyIncome, type AnnualIncome, type AnnualTaxContext, type AnnualTaxResult } from "./annualTax";
import type { FundingPolicy } from "./cashFlow";
import { prepareAnnualFunding } from "./annualFunding";
import { prepareMarket } from "./annualMarket";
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

import { HealthEngine } from "./healthcare";
import {
  CASH_BUFFER_REPLENISH_THRESHOLD,
  CASH_BUFFER_TARGET_YEARS,
} from "./constants";

import { createSimulationBuffers, type RunBuffers, type SimulationBuffers } from "./simulationBuffers";
export type { RunBuffers, SimulationBuffers } from "./simulationBuffers";

const defaultFixedSpending = new FixedRealSpending();
const INVESTED_RETIREMENT_ACCOUNTS = ["deferred","roth","hsa"] as const;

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

interface PreparedPlan {
  readonly params: SimulationParams;
  readonly timeline: readonly AnnualPeriod[];
  readonly trades: readonly { opening: Readonly<PreparedTradeDate>; closing: Readonly<PreparedTradeDate> }[];
  readonly purchase: Readonly<PreparedTradeDate>;
  readonly marketTape?: Readonly<MarketTape>;
  readonly taxEstimates?: PlanTaxEstimates;
  readonly targets: readonly number[];
}

interface RunnerState {
  readonly random: PathRandomStreams;
  readonly market: ReturnType<typeof prepareMarket>;
  readonly retirementHoldings: RetirementHoldings;
  readonly fundingPolicy: FundingPolicy;
  readonly accountState?: AccountAccessState;
  readonly summaryAccountState?: AccountAccessState;
  readonly annualTaxable?: AnnualTaxableHoldings;
  readonly planningTaxContext?: ReturnType<typeof createPlanningTaxContext>;
}

const runPathUnchecked = <TBuffers extends RunBuffers = SimulationBuffers>(
  plan: PreparedPlan,
  state: RunnerState,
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
): PathResult & TBuffers => {
  const { params, timeline, trades: tradeCalendar, purchase, marketTape,
    taxEstimates: planTaxEstimates, targets } = plan;
  const initialEquityPct = targets[0];
  const { random, market, fundingPolicy, retirementHoldings: holdings,
    annualTaxable: preparedAnnualTaxable, planningTaxContext: preparedTaxContext } = state;
  const accountState = buffers && !isDeterministic ? state.summaryAccountState : state.accountState;
  accountState?.restart();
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


    advancedTaxEnabled,
    stepUpInBasisEnabled,
    heirTaxRate,

    taxAwareBracketFill,
    taxAwareBracketCap,
  } = params;

  // Imported opening cash is already invested at the opening boundary, with
  // full principal basis. It never receives the brokerage's legacy gain ratio.
  const openingTaxable=params.taxable+(cashBufferEnabled ? 0 : params.cashBuffer);
  const openingBasisRatio=openingTaxable>0
    ? (params.taxable*params.taxableBasisRatio+(cashBufferEnabled ? 0 : params.cashBuffer))/openingTaxable : params.taxableBasisRatio;
  const taxableLots=preparedAnnualTaxable ?? reusableTracker ?? new TwoAssetTaxableAccount(openingTaxable,openingBasisRatio,purchase,initialEquityPct,params.brokeragePurchaseCostRate,params.brokerageSaleCostRate,true);
  if(preparedAnnualTaxable)preparedAnnualTaxable.restart(openingTaxable,openingBasisRatio,initialEquityPct);
  else if(reusableTracker) reusableTracker.reset(openingTaxable,openingBasisRatio,purchase,initialEquityPct,params.brokeragePurchaseCostRate,params.brokerageSaleCostRate,true);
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
  const actualBuffers: RunBuffers = buffers ?? createSimulationBuffers(duration);

  // Previous year's withdrawal for dynamic spending policies
  let previousNominalWithdrawal = 0;
  let initialPortfolioValue = 0;
  let retirementHasStarted = false;

  let isBankrupt = false;
  let bankruptcyAge: number | null = null;
  let totalShortfall = 0;
  let shortfallYears = 0;
  let firstDepletionAge: number | null = null;

  market.restart(reusableCopulaBuffer);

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
  const syncAccount = (account: RetirementHoldings["roth"], balance: number) => {
    const change = balance - account.getTotalValue();
    if (change > 0) account.contribute(change, currentEquityTarget);
    else if (change < 0) account.withdraw(-change, currentEquityTarget);
  };
  const sync = (ledger: AnnualLedger) => {
    syncAccount(holdings.deferred, ledger.balance("deferred"));
    syncAccount(holdings.roth, ledger.balance("roth"));
    syncAccount(holdings.hsa, ledger.balance("hsa"));
    taxable = taxableLots.getTotalValue();
    roth = ledger.balance("roth"); hsa = ledger.balance("hsa"); cashBuffer = ledger.balance("cash");
  };
  const funding = prepareAnnualFunding(params, taxableLots, fundingPolicy, accountState, planTaxEstimates, !!annualRecords);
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
    const trades = tradeCalendar[year];

    currentEquityTarget=targets[year];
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
    const required = retirementSpend + healthNeed - directHsaMedical;
    const initialSettlement = funding.open(ledger, income, taxContext, required,
      conversionBudget, fill ? taxAwareBracketCap * cumulativeInflation : null, trades.opening);
    const decision = funding.openingPlan;
    income = initialSettlement.income;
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
    // Keep the five starting balances in scalars. The detailed ledger still
    // records one return per account in the same summation order.
    const startTaxable = taxable, startDeferred = holdings.deferred.getTotalValue();
    const startRoth = roth, startHsa = hsa, startCash = cashBuffer;
    const preReturnPositions=annualRecords ? positions() : undefined;
    const taxableIncomeBase=params.taxableEquityYield>0||params.taxableBondYield>0?taxableLots.positions():null;
    const suppliedMarket = marketTape?.periods[year];
    const movement = market.advance(year, isDeterministic, suppliedMarket);
    const deferredEqGrowthFactor = movement.equityFactor;
    const deferredBondGrowthFactor = movement.bondFactor;
    currentInflationRate = movement.inflationRate;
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
    holdings.deferred.applyGrowth(netEquityFactor, netBondFactor, retirementGrowthFactor);
    holdings.roth.applyGrowth(netEquityFactor, netBondFactor, retirementGrowthFactor);
    holdings.hsa.applyGrowth(netEquityFactor, netBondFactor, retirementGrowthFactor);
    roth=holdings.roth.getTotalValue();hsa=holdings.hsa.getTotalValue();
    cashBuffer *= 1 + (suppliedMarket?.cashInterestRate ?? cashBufferTargetYield);

    ledger.investmentReturn("taxable", taxable - startTaxable);
    ledger.investmentReturn("deferred", holdings.deferred.getTotalValue() - startDeferred);
    ledger.investmentReturn("roth", roth - startRoth);
    ledger.investmentReturn("hsa", hsa - startHsa);
    ledger.investmentReturn("cash", cashBuffer - startCash);
    income.interest += Math.max(0, cashBuffer - startCash);
    let taxableRebalance:Readonly<AllocationRebalanceQuote>|null=null,retirementRebalanceTurnover=0;
    const closingTarget=year<duration-2
      ? targets[year + 1]
      : currentEquityTarget;
    if(year<duration-2) {
      // Rebalance after consumption/returns, before funding the resulting tax.
      // The final horizon has no gratuitous next-period trade.
      taxableRebalance=taxableLots.prepareRebalance(closingTarget,trades.closing).commit();
      if(taxableRebalance.transactionCost>0) ledger.external("taxable",-taxableRebalance.transactionCost,"fee");
      income.shortTermGains+=taxableRebalance.sale.shortTermGains;
      income.longTermGains+=taxableRebalance.sale.longTermGains;
      retirementRebalanceTurnover = holdings.deferred.rebalance(closingTarget)
        + holdings.roth.rebalance(closingTarget) + holdings.hsa.rebalance(closingTarget);
      currentEquityTarget=closingTarget;
    }
    const finalSettlement = funding.close(ledger, income, taxContext, initialSettlement, trades.closing);
    const closingPlan = funding.closingPlan;
    const paid = finalSettlement.paid;
    income = finalSettlement.income;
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
      const detailedDecision = decision!;
      annualRecords.push({ ...detailedRecord!, income, tax: finalSettlement.tax, taxContext, deferredRollover,
      fundCostsNominal:Object.values(preReturnPositions!).reduce((sum,p)=>sum+(p.equity*deferredEqGrowthFactor+p.bonds*deferredBondGrowthFactor)*params.annualFundFee,0),
      contributions,
      spending:{referenceReal:referenceRealSpending,targetReal:targetRealSpending,cutReal:policyCutReal,
        essentialFloorReal:retired ? params.essentialSpendingFloorAnnual : 0,essentialShortfallReal},
      equityMarketReturn: deferredEqGrowthFactor - 1, bondMarketReturn: deferredBondGrowthFactor - 1, inflationRate: currentInflationRate,
      cashInterestRate: cashBufferEnabled ? suppliedMarket?.cashInterestRate ?? cashBufferTargetYield : 0, sourceMarketYear: suppliedMarket?.sourceYear ?? null,
      accountDistributions: accountDistributions(detailedDecision, closingPlan, income, directHsaMedical, !!accountState),
      allocation:{policy:"proportionalByAccount",targetEquity:targets[year],
        closingTargetEquity:closingTarget,opening:openingPositions!,preReturn:preReturnPositions!,closing:positions(),taxableRebalance,retirementRebalanceTurnover},
      conversion: detailedDecision.conversion,
      capOverride: detailedDecision.capOverride ?? (fill && finalSettlement.tax.taxableOrdinary > taxAwareBracketCap * ledger.openingPriceIndex + MONEY_TOLERANCE ? "post-decision-income" : null),
      solverIterations: detailedDecision.solution.iterations + (closingPlan?.solution.iterations ?? 0) });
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
  // Targets are identical for every path, including the opening snapshot of a zero-year plan.
  const targets = Object.freeze(Array.from({ length: duration }, (_, year) =>
    snapshot.glidepathEnabled
      ? getGlidepathEquityRatio(snapshot.currentAge + year, snapshot.retirementAge, snapshot.bondAllocation)
      : 1 - snapshot.bondAllocation));
  const initialTarget = targets[0];
  const automatic=snapshot.taxCalculation==="automatic" && snapshot.brokeragePurchaseCostRate===0 && snapshot.brokerageSaleCostRate===0;
  const Holdings=snapshot.taxCalculation==="automatic"?ScalarAnnualHoldings:TwoAssetHoldings;
  const retirementHoldings={deferred:new Holdings(snapshot.deferred,initialTarget),roth:new Holdings(snapshot.roth,initialTarget),hsa:new Holdings(snapshot.hsa,initialTarget)};
  const annualTaxable=automatic?new AnnualTaxableHoldings(0,0,initialTarget):undefined;
  const planningTaxContext=snapshot.taxCalculation==="automatic"?createPlanningTaxContext():undefined;
  const taxEstimates=snapshot.taxCalculation==="automatic"?new PlanTaxEstimates():undefined;
  const timeline=Object.freeze(createTimeline(snapshot.currentAge,snapshot.deathAge,snapshot.baseTaxYear).map(prepareAnnualPeriod));
  const trades=Object.freeze(timeline.map(period=>Object.freeze({opening:prepareTradeDate(`${period.taxYear}-01-01`),closing:prepareTradeDate(`${period.taxYear}-12-31`)})));
  const purchase=openingTaxablePurchaseDate(snapshot.taxablePurchaseYear,snapshot.baseTaxYear,snapshot.taxablePurchaseDate);
  const plan: PreparedPlan = Object.freeze({ params: snapshot, timeline, trades, purchase, marketTape, taxEstimates, targets });
  const state: RunnerState = {
    random, market: prepareMarket(snapshot, random), fundingPolicy, retirementHoldings,
    accountState, summaryAccountState, annualTaxable, planningTaxContext,
  };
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
    return runPathUnchecked(plan, state, isDeterministic, buffers, simIndex, numSimulations,
      rng, reusableTracker, reusableHealth, reusableSpending, reusableCopulaBuffer, outResult);
  };
}

export const runPath = <TBuffers extends RunBuffers = SimulationBuffers>(
  params: SimulationParams, isDeterministic = false, buffers?: TBuffers,
  simIndex = 0, numSimulations = 1, rng?: Rng, reusableTracker?: TwoAssetTaxableAccount,
  reusableHealth?: HealthEngine, reusableSpending?: SpendingPolicy,
  reusableCopulaBuffer?: Float64Array, outResult?: PathResult,
): PathResult & TBuffers => createPathRunner(params)(isDeterministic, buffers, simIndex, numSimulations, rng, reusableTracker, reusableHealth, reusableSpending, reusableCopulaBuffer, outResult);
