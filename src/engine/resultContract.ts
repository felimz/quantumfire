import type { MonteCarloResult, DistributionSummary } from "../types";
import { SCENARIO_VERSION,MODEL_VERSION,validateScenario,parameterHash } from "../utils/scenario";
import { successInterval } from "./statistics";
import { calculateAnnualTax } from "./annualTax";
import {ACCOUNT_NAMES} from "./ledger";
import {RNG_VERSION,pathSeedAt} from "./rng";
import {assertCurrentBuild,assertExecutionArtifact,ASSUMPTION_SPEC_ID} from "../utils/buildIdentity";

/** Reject numerical failures at the engine boundary; formatting cannot turn them into zero. */
export function assertValidResult(result: MonteCarloResult): void {
  assertCurrentBuild(result.provenance.build);
  assertExecutionArtifact(result.provenance.executionArtifact);
  if(result.provenance.calibrationVersion!==ASSUMPTION_SPEC_ID || result.provenance.qualification!=="provisional") throw new Error("Unsupported result calibration or qualification");
  if(result.provenance.simulationsRun!==result.simulationsRun) throw new Error("Result path count does not match provenance");
  if(result.provenance.taxModel!==`${result.scenario.advancedTaxEnabled?result.scenario.federalTaxVariant:"flat"}/${result.scenario.taxCalculation}`)
    throw new Error("Result tax planning mode does not match scenario");
  if (result.provenance.schemaVersion !== SCENARIO_VERSION || result.provenance.modelVersion!==MODEL_VERSION || result.provenance.rngVersion!==RNG_VERSION || !Number.isInteger(result.provenance.seed) || result.provenance.seed < 0 || result.provenance.seed > 0xffffffff ||
    !Number.isInteger(result.provenance.baseTaxYear) || !Number.isInteger(result.provenance.birthYear) ||
    !Array.isArray(result.provenance.approximations) || result.provenance.approximations.some(value => typeof value !== "string") ||
    !["historyBased","legacyUnqualified"].includes(result.provenance.accountAccessMode) ||
    !Array.isArray(result.data) || !result.data.length) throw new Error("Invalid result provenance or empty timeline");
  if(validateScenario(result.scenario).length || parameterHash(result.scenario,result.simulationsRun)!==result.provenance.parameterHash ||
    result.scenario.accountAccessMode!==result.provenance.accountAccessMode || result.scenario.baseTaxYear!==result.provenance.baseTaxYear ||
    result.scenario.baseTaxYear-result.scenario.currentAge!==result.provenance.birthYear) throw new Error("Result scenario snapshot does not match provenance");
  const market = result.provenance.marketSource;
  if (!market || !["generated", "suppliedTape"].includes(market.kind)) throw new Error("Missing market source identity");
  if (market.kind === "suppliedTape" && (![market.tapeId, market.sourceVersion, market.definition].every(value => typeof value === "string" && value.trim().length > 0 && value.length <= 2000) ||
    !["assumedDepositInterest", "verifiedDepositInterest"].includes(market.cashDefinition) ||
    market.periods !== result.data.length - 1 || !/^fnv1a32:[0-9a-f]{8}$/.test(market.fingerprint))) throw new Error("Invalid supplied market identity");
  const metrics = [result.successRate, result.mortalityWeightedSuccessRate ?? result.successRate];
  if (metrics.some(value => !Number.isFinite(value) || value < -1e-9 || value > 100 + 1e-9)) throw new Error("Invalid success metric");
  const interval = result.successInterval;
  if (!Number.isSafeInteger(result.simulationsRun) || result.simulationsRun < 1 || !Number.isSafeInteger(result.successCount) || result.successCount < 0 || result.successCount > result.simulationsRun ||
    Math.abs(result.successRate - result.successCount / result.simulationsRun * 100) > 1e-9 ||
    !interval || interval.method !== "wilson" || interval.confidenceLevel !== 0.95 || !Number.isFinite(interval.lower) || !Number.isFinite(interval.upper) ||
    interval.lower < 0 || interval.upper > 100 || interval.lower > result.successRate + 1e-9 || interval.upper < result.successRate - 1e-9) {
    throw new Error("Invalid success count or sampling interval");
  }
  const expectedInterval = successInterval(result.successCount, result.simulationsRun);
  if (Math.abs(interval.lower - expectedInterval.lower) > 1e-9 || Math.abs(interval.upper - expectedInterval.upper) > 1e-9) throw new Error("Invalid sampling interval endpoints");
  for (const value of [result.medianTerminalWealth, result.worstCaseTerminalWealth, result.deterministicTerminalWealth, result.deterministicEstateApproximation]) {
    if (!Number.isFinite(value)) throw new Error("Nonfinite terminal result");
  }
  for (let index = 0; index < result.data.length; index++) {
    const year = result.data[index];
    for (const key of ["age", "p5", "p10", "p25", "median", "average", "p75", "p90", "p95", "deterministic", "detTaxable", "detDeferred", "detRoth", "detHsa", "detCash", "detInflationMultiplier", "survivalRate", "positiveWealthRate", "adequacyThroughRate"] as const) {
      if (typeof year[key] !== "number" || !Number.isFinite(year[key])) throw new Error(`Missing or nonfinite ${key}`);
    }
    for (const [key, value] of Object.entries(year)) {
      if (typeof value === "number" && !Number.isFinite(value)) throw new Error(`Nonfinite ${key} at age ${year.age}`);
    }
    for (const key of ["positiveWealthRate", "adequacyThroughRate"] as const) if (year[key] < 0 || year[key] > 100) throw new Error("Invalid timeline rate");
    if (index === 0 ? year.adequacyThroughRate !== 100 : year.adequacyThroughRate > result.data[index - 1].adequacyThroughRate + 1e-9) throw new Error("Invalid cumulative adequacy");
    if (Math.abs(year.deterministic - year.detTaxable - year.detDeferred - year.detRoth - year.detHsa - year.detCash) > Math.max(0.01, year.deterministic * 1e-10)) throw new Error("Baseline accounts do not sum to wealth");
  }
  if (Math.abs(result.data[result.data.length - 1].adequacyThroughRate - result.successRate) > 1e-9) throw new Error("Horizon adequacy disagrees with success count");
  const distribution = (value: DistributionSummary) => {
    if (!value || ["p5", "p10", "p25", "median", "mean", "p75", "p90", "p95"].some(key => !Number.isFinite(value[key as keyof DistributionSummary]))) throw new Error("Invalid distribution summary");
    const order = [value.p5, value.p10, value.p25, value.median, value.p75, value.p90, value.p95];
    if (order.some((item, index) => index > 0 && item < order[index - 1])) throw new Error("Unordered distribution summary");
  };
  distribution(result.terminalEstateApproximation);
  if (!result.outcomeDistributions) throw new Error("Missing outcome distributions");
  for (const key of ["realShortfall", "shortfallYears", "realConsumption", "realPortfolioTax", "realSpendingCuts", "spendingCutYears", "maximumRealSpendingReduction", "realEssentialSpendingShortfall"] as const) distribution(result.outcomeDistributions[key]);
  if (result.outcomeDistributions.maximumRealSpendingReduction.p95 > 1 ||
      result.outcomeDistributions.spendingCutYears.p95 > result.data.length-1) throw new Error("Invalid spending-cut outcomes");
  for (const key of ["firstShortfall", "firstDepletion"] as const) {
    const event = result.outcomeDistributions[key];
    if (!event || !Number.isInteger(event.count) || event.count < 0 || event.count > result.simulationsRun || (event.count === 0) !== (event.ages === null)) throw new Error("Invalid event-age distribution");
    if (event.ages) distribution(event.ages);
  }
  if (result.outcomeDistributions.firstShortfall.count !== result.simulationsRun - result.successCount) throw new Error("First-shortfall count disagrees with success");
  if (!Array.isArray(result.baselineRecords) || result.baselineRecords.length !== result.data.length - 1 || !result.metricDefinitions || Object.values(result.metricDefinitions).some(value => typeof value !== "string")) throw new Error("Missing baseline ledger or definitions");
  const finiteTree = (value: unknown): void => {
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("Nonfinite baseline ledger");
    if (value && typeof value === "object") for (const item of Object.values(value)) finiteTree(item);
  };
  result.baselineRecords.forEach((record, index) => {
    finiteTree(record);
    if(!Number.isFinite(record.deferredRollover) || record.deferredRollover<0 || record.deferredRollover>record.opening.deferred+0.01)
      throw new Error("Invalid deferred rollover transition");
    if (!record.period || record.period.index !== index || record.period.taxYear !== result.provenance.baseTaxYear + index || record.period.age !== result.data[index].age || record.period.closingAge !== result.data[index + 1].age || !record.opening || !record.closing) throw new Error("Invalid baseline period identity");
    for (const key of ["openingWealth", "closingWealth", "openingPriceIndex", "closingPriceIndex", "investmentGain", "externalInflows", "externalOutflows", "requiredConsumption", "fundedConsumption", "shortfall", "taxLiability", "externalWithholding", "portfolioTaxPaid", "unpaidTax", "conservationResidual"] as const) if (!Number.isFinite(record[key])) throw new Error("Missing baseline ledger amount");
    if (!Array.isArray(record.entries) || !Array.isArray(record.requirements) || !record.income || !record.tax || !record.taxContext) throw new Error("Missing baseline ledger context");
    const distributions=record.accountDistributions;
    if (!distributions || ["rothGross","rothRegularBasis","rothTaxableConversionBasis","rothNontaxableConversionBasis","rothEarnings","rothQualified","rothLegacyTaxFree","hsaGross","hsaQualified","hsaNonmedical"].some(key=>!Number.isFinite(distributions[key as keyof typeof distributions]) || distributions[key as keyof typeof distributions]<0)) throw new Error("Missing account distribution breakdown");
    const componentSum=distributions.rothRegularBasis+distributions.rothTaxableConversionBasis+distributions.rothNontaxableConversionBasis+distributions.rothEarnings+distributions.rothLegacyTaxFree;
    if (Math.abs(componentSum-distributions.rothGross)>0.01 || distributions.rothQualified>distributions.rothGross+0.01 ||
      Math.abs(distributions.hsaGross-distributions.hsaQualified-distributions.hsaNonmedical)>0.01 ||
      Math.abs(distributions.hsaQualified-record.income.hsaQualified)>0.01 || Math.abs(distributions.hsaNonmedical-record.income.hsaNonmedical)>0.01 ||
      (result.provenance.accountAccessMode==="historyBased" && distributions.rothLegacyTaxFree!==0)) throw new Error("Account distribution components do not reconcile");
    const recalculated=calculateAnnualTax(record.income,record.taxContext);
    for (const key of ["adjustedGrossIncome","totalTax","ordinaryTax","capitalGainsTax","niit","penalties"] as const) {
      if (Math.abs(record.tax[key]-recalculated[key])>Math.max(0.01,Math.abs(recalculated[key])*1e-10)) throw new Error("Baseline tax disagrees with annual income");
    }
    for (const key of ["taxable", "deferred", "roth", "hsa", "cash"] as const) if (!Number.isFinite(record.opening[key]) || !Number.isFinite(record.closing[key]) || record.opening[key] < 0 || record.closing[key] < 0) throw new Error("Invalid baseline account");
    const reconstructed={...record.opening};let receipts=0,uses=0,returns=0;
    for(const entry of record.entries) {
      if(!entry || !Number.isFinite(entry.amount)) throw new Error("Invalid baseline entry amount");
      if(entry.kind==="transfer") {
        if(!ACCOUNT_NAMES.includes(entry.from) || !ACCOUNT_NAMES.includes(entry.to) || entry.from===entry.to || entry.amount<0)
          throw new Error("Invalid baseline transfer");
        reconstructed[entry.from]-=entry.amount;reconstructed[entry.to]+=entry.amount;
      } else if(entry.kind==="external" || entry.kind==="return") {
        if(!ACCOUNT_NAMES.includes(entry.account)) throw new Error("Invalid baseline entry account");
        reconstructed[entry.account]+=entry.amount;
        if(entry.kind==="return") returns+=entry.amount;
        else {
          if(entry.category==="fee" && entry.amount>0) throw new Error("Trading cost cannot create a receipt");
          if(entry.amount>=0) receipts+=entry.amount;else uses-=entry.amount;
        }
      } else throw new Error("Invalid baseline entry kind");
    }
    for(const account of ACCOUNT_NAMES)
      if(Math.abs(reconstructed[account]-record.closing[account])>Math.max(0.01,record.closing[account]*1e-10))
        throw new Error("Baseline entries do not reconcile to closing accounts");
    for(const [actual,expected] of [[receipts,record.externalInflows],[uses,record.externalOutflows],[returns,record.investmentGain]])
      if(Math.abs(actual-expected)>Math.max(0.01,Math.abs(expected)*1e-10)) throw new Error("Baseline entries do not reconcile to flow totals");
    const allocation=record.allocation;
    if(!Number.isFinite(record.fundCostsNominal)||record.fundCostsNominal<0)throw new Error("Invalid annual fund costs");
    if(!allocation || allocation.policy!=="proportionalByAccount" ||
      ![allocation.targetEquity,allocation.closingTargetEquity].every(value=>Number.isFinite(value) && value>=0 && value<=1) ||
      !Number.isFinite(allocation.retirementRebalanceTurnover) || allocation.retirementRebalanceTurnover<0)
      throw new Error("Missing or invalid baseline asset allocation");
    const preReturn={...record.opening};
    for(const entry of record.entries) {
      if(entry.kind==="return") break;
      if(entry.kind==="external") preReturn[entry.account]+=entry.amount;
      else if(entry.kind==="transfer") {preReturn[entry.from]-=entry.amount;preReturn[entry.to]+=entry.amount;}
      else throw new Error("Invalid baseline ledger entry");
    }
    for(const boundary of ["opening","preReturn","closing"] as const) {
      const accounts=boundary==="preReturn" ? preReturn : record[boundary];
      if(!allocation[boundary]) throw new Error("Missing asset allocation boundary");
      for(const account of ["taxable","deferred","roth","hsa"] as const) {
        const asset=allocation[boundary][account];
        if(!asset || !Number.isFinite(asset.equity) || !Number.isFinite(asset.bonds) || asset.equity<0 || asset.bonds<0 ||
          Math.abs(asset.equity+asset.bonds-accounts[account])>Math.max(0.01,accounts[account]*1e-10))
          throw new Error("Asset holdings do not reconcile to baseline account");
      }
    }
    const trade=allocation.taxableRebalance;
    if(trade!==null) {
      if(index===result.baselineRecords.length-1 || !trade ||
        trade.tradeDate!==`${record.period.taxYear}-12-31` ||
        ![trade.sold,trade.purchased,trade.transactionCost,trade.purchaseCost,trade.basisAdded].every(value=>Number.isFinite(value) && value>=0) ||
        !Number.isFinite(trade.targetEquity) || trade.targetEquity<0 || trade.targetEquity>1 ||
        Math.abs(trade.sold-trade.purchased-trade.transactionCost)>0.01 ||
        !trade.sale || ![trade.sale.grossSold,trade.sale.netProceeds,trade.sale.transactionCost].every(value=>Number.isFinite(value) && value>=0) ||
        Math.abs(trade.sale.grossSold-trade.sold)>0.01 ||
        Math.abs(trade.sale.grossSold-trade.sale.netProceeds-trade.sale.transactionCost)>0.01 ||
        trade.sale.transactionCost>trade.transactionCost+0.01 ||
        Math.abs(trade.purchaseCost+trade.sale.transactionCost-trade.transactionCost)>0.01 ||
        Math.abs(trade.purchased+trade.purchaseCost-trade.basisAdded)>0.01 ||
        Math.abs(trade.basisAdded-trade.sale.netProceeds)>0.01 ||
        (trade.sold>0 && (trade.sellAsset===trade.buyAsset || !["equity","bonds"].includes(trade.sellAsset!) || !["equity","bonds"].includes(trade.buyAsset!))))
        throw new Error("Invalid taxable rebalance transaction");
    }
    const residual = record.closingWealth - record.openingWealth - record.investmentGain - record.externalInflows + record.externalOutflows;
    if (!Number.isFinite(residual) || Math.abs(residual) > Math.max(0.01, record.openingWealth * 1e-10)) throw new Error("Baseline ledger does not reconcile");
  });
  for (const path of Object.values(result.percentilePaths ?? {})) {
    if (!Array.isArray(path) || path.length !== result.data.length || path.some(value => !Number.isFinite(value))) throw new Error("Invalid selected path");
  }
  for (const details of Object.values(result.percentileDetails ?? {})) {
    if (!Number.isInteger(details.pathId) || details.pathId < 0 || details.pathId >= result.simulationsRun || !Number.isInteger(details.pathSeed) || details.pathSeed < 0 || details.pathSeed > 0xffffffff || details.pathSeed!==pathSeedAt(result.provenance.seed,details.pathId) || !Number.isInteger(details.rank) || details.rank < 1 || details.rank > result.simulationsRun || !Number.isInteger(details.crashes) || details.crashes < 0 || details.crashes > result.data.length - 1 || !Number.isFinite(details.maxDrawdown) || !Number.isFinite(details.avgInflation) || !Number.isFinite(details.estateApproximation)) throw new Error("Invalid selected path identity or metrics");
  }
}
