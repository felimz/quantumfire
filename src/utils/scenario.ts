import { DEFAULT_PARAMS, MAX_INTERACTIVE_SIMULATIONS } from "../constants";
import type { SimulationParams } from "../types";
import { validateAccountHistory } from "./accountHistory";
import {prepareTradeDate} from "../engine/tradeDate";
import {jointCorrelationFactor} from "../engine/jointMarket";

export const SCENARIO_VERSION = 16;
export const MODEL_VERSION = "annual-cashflow-planning-25";
export const MAX_SIMULATIONS = 100_000;
export const MAX_RUN_BYTES = 512 * 1024 * 1024;
export interface ValidationIssue { field: string; message: string }
export class ScenarioError extends Error {
  readonly code = "INVALID_SCENARIO";
  constructor(readonly issues: ValidationIssue[]) {
    super(issues.map(({ field, message }) => `${field}: ${message}`).join("; "));
    this.name = "ScenarioError";
  }
}
type NumericKey = { [K in keyof SimulationParams]: SimulationParams[K] extends number ? K : never }[keyof SimulationParams];
type Range = readonly [number, number];
const money: Range = [0, 1e10];
const age: Range = [0, 125];
const fraction: Range = [0, 1];
// Computational stress limits, not claims of plausible calibration.
const ranges: Record<NumericKey, Range> = {
  baseTaxYear: [2026, 2200], baseTaxBracketIndex: [0.01, 100],
  taxableBasisRatio: [0, 1000], taxablePurchaseYear: [1800, 2200],
  brokeragePurchaseCostRate: [0, 10], brokerageSaleCostRate: [0, 0.95],
  currentAge: age, retirementAge: age, deathAge: age,
  taxable: money, deferred: money, roth: money, hsa: money, cashBuffer: money,
  salary: money, salaryGrowth: [-0.99, 1], inflationRate: [-0.99, 1],
  inflationReversionSpeed: [0, 10], inflationVolatility: [0, 1],
  stockBondCorrelation: [-1,1], stockInflationCorrelation: [-1,1], bondInflationCorrelation: [-1,1],
  contribution401k: money, contributionRoth: money, contributionBrokerage: money,
  contributionHSA: money, companyMatchRate: fraction, companyDiscretionaryRate: fraction,
  essentialSpendingFloorAnnual: money,
  socialSecurityMonthly: money, socialSecurityAge: [62, 70],
  pensionMonthly: money, pensionStartAge: age,
  realEstateDownsizeAge: age, realEstateDownsizeNetProceeds: money,
  healthcareAnnualBaseCost: money, healthcareInflationRate: [-0.99, 1],
  ltcShockLifetimeProbability: fraction, ltcShockAnnualCost: money,
  ltcShockDuration: [1, 30], ltcShockStartAge: age,
  retirementSpendReplacement: [0, 2], retirementAnnualSpending:money, initialWithdrawalRate: fraction,
  taxAwareBracketCap: money,
  gkCapitalPreservationThreshold: [1, 10], gkProsperityThreshold: [0.01, 1],
  gkAdjustmentRate: [0, 0.95], vanguardCeilingPct: [0, 1], vanguardFloorPct: [-0.95, 0],
  cashBufferTargetYield: [-0.99, 1], cashBufferEquityDropTrigger: [-1, 0],
  rothConversionAmount: money, rothConversionEndAge: age,
  meanReturn: [-0.99, 1], annualFundFee: [0, 0.05], taxableEquityYield:[0,.25],taxableBondYield:[0,.25],volatility: [0, 3], jumpIntensity: [0, 10],
  jumpMean: [-10, 1], jumpVol: [0, 3], copulaTheta: [0, 20],
  bondAllocation: fraction, bondMeanReturn: [-0.99, 1], bondVolatility: [0, 3],
  taxRateIncome: [0, 0.95], taxRateCapGains: [0, 0.95], taxDragBrokerage: [0, 0.95], heirTaxRate: fraction,
};
const integerFields = new Set<string>([
  "baseTaxYear", "taxablePurchaseYear",
  "currentAge", "retirementAge", "deathAge", "socialSecurityAge", "pensionStartAge",
  "realEstateDownsizeAge", "ltcShockDuration", "ltcShockStartAge", "rothConversionEndAge",
]);
const enums: Partial<Record<keyof SimulationParams, readonly string[]>> = {
  calendarConvention: ["fullTaxYearsAgeAttained"],
  accountAccessMode: ["historyBased","legacyUnqualified"],
  federalTaxVariant: ["singleBasic2026", "singleAge2026"],
  taxableBasisSource: ["assumedAggregate", "providedAggregate"],
  deferredRmdRule: ["ageBased", "employerPlanStillWorking"],
  rmd1959Rule: ["age73Proposed", "age75Alternative"],
  socialSecurityBenefitBasis: ["pia", "claimAmount"],
  withdrawalStrategy: ["replacement", "percentage", "amount"],
  spendingPolicy: ["fixedReal", "guytonKlinger", "vanguardDynamic"],
  contributionLimitPolicy: ["annualLimits", "unconstrainedExternal"],
  capitalLossPolicy: ["modeledOffsets", "noBenefitStress"],
  taxCalculation: ["automatic", "detailed"],
};
export function validateScenario(value: unknown): ValidationIssue[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [{ field: "scenario", message: "must be an object" }];
  const record = value as Record<string, unknown>;
  const issues: ValidationIssue[] = [];
  for (const key of Object.keys(record)) {
    if (!Object.hasOwn(DEFAULT_PARAMS, key)) issues.push({ field: key, message: "unknown parameter" });
  }
  for (const key of Object.keys(DEFAULT_PARAMS) as (keyof SimulationParams)[]) {
    const input = record[key];
    const expected = DEFAULT_PARAMS[key];
    if (typeof input !== typeof expected) issues.push({ field: key, message: `must be a ${typeof expected}` });
    else if (typeof input === "number") {
      const [min, max] = ranges[key as NumericKey];
      if (!Number.isFinite(input) || input < min || input > max) issues.push({ field: key, message: `must be finite and between ${min} and ${max}` });
      else if (integerFields.has(key) && !Number.isInteger(input)) issues.push({ field: key, message: "must be an integer" });
    } else if (typeof input === "string" && key!=="taxablePurchaseDate" && !enums[key]?.includes(input)) issues.push({ field: key, message: `must be one of ${enums[key]?.join(", ")}` });
  }
  if (typeof record.deathAge === "number" && typeof record.currentAge === "number" && record.deathAge < record.currentAge) {
    issues.push({ field: "deathAge", message: "planning horizon cannot precede current age" });
  }
  if (typeof record.taxablePurchaseYear === "number" && typeof record.baseTaxYear === "number" && record.taxablePurchaseYear > record.baseTaxYear) {
    issues.push({ field: "taxablePurchaseYear", message: "opening lots cannot have a future purchase year" });
  }
  if (!issues.length) {
    const params = record as unknown as SimulationParams;
    if(!params.copulaEnabled) {
      try { jointCorrelationFactor(params.stockBondCorrelation,params.stockInflationCorrelation,params.bondInflationCorrelation); }
      catch(error) { issues.push({field:"stockBondCorrelation",message:(error as Error).message}); }
    }
    if(params.stochasticInflationEnabled && (params.inflationReversionSpeed<=0 || params.inflationReversionSpeed>=2))
      issues.push({field:"inflationReversionSpeed",message:"log-CPI persistence requires reversion strictly between 0 and 2"});
    if(params.taxablePurchaseDate) {
      try {
        const date=prepareTradeDate(params.taxablePurchaseDate);
        if(date.year!==params.taxablePurchaseYear) issues.push({field:"taxablePurchaseDate",message:"must match the opening purchase year"});
        if(date.iso>`${params.baseTaxYear}-01-01`) issues.push({field:"taxablePurchaseDate",message:"cannot follow the tax-year opening"});
      } catch {issues.push({field:"taxablePurchaseDate",message:"must be a valid YYYY-MM-DD civil date, or blank when unknown"});}
    }
    issues.push(...validateAccountHistory(params.accountHistory,params));
    if (issues.length) return issues;
  }
  return issues;
}
export function estimateRunBytes(params: SimulationParams, count: number, retainedArrays = 2): number {
  const snapshots = params.deathAge - params.currentAge + 1;
  return count * snapshots * retainedArrays * 8 + count * 128 + snapshots * 14 * 8 + 32 * 1024 * 1024;
}
export function validateRun(params: unknown, count: unknown, retainedArrays = 2): ValidationIssue[] {
  const issues = validateScenario(params);
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > MAX_SIMULATIONS) {
    issues.push({ field: "numSimulations", message: `must be an integer between 1 and ${MAX_SIMULATIONS}` });
  } else if (!issues.length && estimateRunBytes(params as SimulationParams, count, retainedArrays) > MAX_RUN_BYTES) {
    issues.push({ field: "numSimulations", message: "this horizon and path count exceed the 512 MiB run budget; reduce either" });
  }
  return issues;
}
/** Interactive capacity policy; archived/headless runs retain their replay domain. */
export function validateInteractiveRun(params: unknown, count: unknown): ValidationIssue[] {
  const issues=validateRun(params,count);
  if(typeof count==="number"&&count>MAX_INTERACTIVE_SIMULATIONS&&!issues.some(issue=>issue.field==="numSimulations"))
    issues.push({field:"numSimulations",message:"interactive planning supports up to 40,000 paths; use the Detailed setting"});
  return issues;
}
export function assertValidRun(params: unknown, count: unknown, retainedArrays = 2): asserts params is SimulationParams {
  const issues = validateRun(params, count, retainedArrays);
  if (issues.length) throw new ScenarioError(issues);
}
/** Diagnostic identifier. Request IDs, rather than hash equality, authorize results. */
export function parameterHash(params: SimulationParams, count: number): string {
  const stable=(value:unknown):unknown => Array.isArray(value) ? value.map(stable) : value && typeof value==="object"
    ? Object.keys(value).sort().map(key=>[key,stable((value as Record<string,unknown>)[key])]) : value;
  const canonical = JSON.stringify([SCENARIO_VERSION,count,stable(params)]);
  let hash = 2166136261;
  for (let i = 0; i < canonical.length; i++) hash = Math.imul(hash ^ canonical.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, "0");
}
