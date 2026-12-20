import { calculateTaxComponents, calculateTaxableSS, NIIT_RATE, NIIT_THRESHOLD_SINGLE, STANDARD_DEDUCTION_SINGLE } from "./taxEngine";

export interface AnnualIncome {
  wages: number; pension: number; socialSecurity: number;
  deferred: number; conversions: number; rothEarnings: number; hsaNonmedical: number; hsaQualified: number; interest: number; ordinaryDividends: number;
  qualifiedDividends: number; shortTermGains: number; longTermGains: number;
  taxExemptInterest: number; deductions: number; penalties: number;
  deferredAdditionalTax: number; rothAdditionalTax: number; hsaAdditionalTax: number;
}
export const emptyIncome = (): AnnualIncome => ({ wages: 0, pension: 0, socialSecurity: 0, deferred: 0, conversions: 0,
  rothEarnings: 0, hsaNonmedical: 0, hsaQualified: 0, interest: 0, ordinaryDividends: 0, qualifiedDividends: 0,
  shortTermGains: 0, longTermGains: 0, taxExemptInterest: 0, deductions: 0, penalties: 0,
  deferredAdditionalTax: 0, rothAdditionalTax: 0, hsaAdditionalTax: 0 });
/** Fixed tax vectors need no property enumeration in repeated funding trials. */
function copyIncome(income: AnnualIncome): AnnualIncome {
  return { wages: income.wages, pension: income.pension, socialSecurity: income.socialSecurity,
    deferred: income.deferred, conversions: income.conversions, rothEarnings: income.rothEarnings,
    hsaNonmedical: income.hsaNonmedical, hsaQualified: income.hsaQualified, interest: income.interest,
    ordinaryDividends: income.ordinaryDividends, qualifiedDividends: income.qualifiedDividends,
    shortTermGains: income.shortTermGains, longTermGains: income.longTermGains,
    taxExemptInterest: income.taxExemptInterest, deductions: income.deductions, penalties: income.penalties,
    deferredAdditionalTax: income.deferredAdditionalTax, rothAdditionalTax: income.rothAdditionalTax,
    hsaAdditionalTax: income.hsaAdditionalTax };
}
/** Dated account-access quote additions; undefined HSA tax preserves legacy age treatment. */
export interface WithdrawalAccessTax {
  rothEarnings: number;
  hsaQualified: number;
  deferredAdditionalTax: number;
  rothAdditionalTax: number;
  hsaAdditionalTax?: number;
}
const NO_ACCESS_TAX: WithdrawalAccessTax = Object.freeze({rothEarnings:0,hsaQualified:0,deferredAdditionalTax:0,rothAdditionalTax:0});
const INCOME_KEYS = Object.keys(emptyIncome()) as (keyof AnnualIncome)[];
export interface LossCarryforward { shortTerm: number; longTerm: number }
export interface AnnualTaxContext {
  year: number; age: number; bracketIndex: number;
  mode: "singleBasic2026" | "singleAge2026" | "flat";
  incomeRate: number; capitalGainsRate: number;
  withholding: number;
  carryforward: LossCarryforward;
  capitalLossPolicy?: "modeledOffsets" | "noBenefitStress";
}
const preparedTaxContexts=new WeakSet<object>();
const ownedPlanningContexts=new WeakSet<object>();
/** Internal synchronous runner state. Scenario and generated amounts are
 * validated at their owning boundaries; this context never escapes a summary
 * path or survives into another year's tax decision. Detailed records still
 * receive independent frozen contexts and the public calculator validates them.
 */
export function createPlanningTaxContext() {
  const owned:AnnualTaxContext={year:2026,age:0,bracketIndex:1,mode:"singleAge2026",incomeRate:0,capitalGainsRate:0,withholding:0,carryforward:{shortTerm:0,longTerm:0}};
  ownedPlanningContexts.add(owned);
  return (input:AnnualTaxContext)=>{
    owned.year=input.year;owned.age=input.age;owned.bracketIndex=input.bracketIndex;owned.mode=input.mode;
    owned.incomeRate=input.incomeRate;owned.capitalGainsRate=input.capitalGainsRate;owned.withholding=input.withholding;
    owned.carryforward=input.carryforward;owned.capitalLossPolicy=input.capitalLossPolicy;return owned;
  };
}
/** Validate a copied context once. Only these deeply frozen snapshots can bypass revalidation. */
export function prepareAnnualTaxContext(context:AnnualTaxContext):Readonly<AnnualTaxContext> {
  if(context && (preparedTaxContexts.has(context)||ownedPlanningContexts.has(context))) return context;
  const snapshot: AnnualTaxContext = { year: context.year, age: context.age, bracketIndex: context.bracketIndex,
    mode: context.mode, incomeRate: context.incomeRate, capitalGainsRate: context.capitalGainsRate,
    withholding: context.withholding, capitalLossPolicy:context.capitalLossPolicy,
    carryforward: { shortTerm: context.carryforward.shortTerm, longTerm: context.carryforward.longTerm } };
  return freezeOwnedAnnualTaxContext(snapshot);
}
/** Freeze a newly owned annual context in place; no mutable alias can change
 * its validated values. The public copying entry above retains caller ownership.
 */
export function freezeOwnedAnnualTaxContext(context:AnnualTaxContext):Readonly<AnnualTaxContext> {
  if(preparedTaxContexts.has(context)) return context;
  validateContext(context);
  Object.freeze(context.carryforward);Object.freeze(context);
  preparedTaxContexts.add(context);return context;
}
export interface AnnualTaxResult {
  ordinaryTax: number; capitalGainsTax: number; niit: number; penalties: number;
  totalTax: number; taxableSocialSecurity: number; adjustedGrossIncome: number;
  taxableOrdinary: number; taxableCapitalGains: number; deduction: number;
  seniorDeduction: number; capitalLossDeduction: number;
  carryforward: LossCarryforward; portfolioSettlement: number; withholding: number;
}
export type WithdrawalTaxSummary = Pick<AnnualTaxResult, "totalTax" | "taxableOrdinary">;

/** Schedule D netting: retain loss character and apply short-term losses first. */
export function netCapitalGains(shortTerm: number, longTerm: number, carry: LossCarryforward) {
  let st = shortTerm - carry.shortTerm, lt = longTerm - carry.longTerm;
  if (st > 0 && lt < 0) { const offset = Math.min(st, -lt); st -= offset; lt += offset; }
  else if (st < 0 && lt > 0) { const offset = Math.min(-st, lt); st += offset; lt -= offset; }
  return { shortGain: Math.max(0, st), longGain: Math.max(0, lt), shortLoss: Math.max(0, -st), longLoss: Math.max(0, -lt) };
}

/**
 * Complete liability for the explicitly supported single-filer federal subset.
 * Future brackets follow the supplied constant-real-law index; SS/NIIT and the
 * temporary 2025-28 senior deduction retain their statutory nominal thresholds.
 * No state, itemized, AMT, business, foreign-income or credit calculation is implied.
 * Sources: IRS rp-25-32, Pub 915, Pub 550 and Schedule 1-A instructions.
 */
export function calculateAnnualTax(income: AnnualIncome, context: AnnualTaxContext): AnnualTaxResult {
  if(!ownedPlanningContexts.has(context)){validateIncome(income);if(!preparedTaxContexts.has(context)) validateContext(context);}
  return calculateTaxUnchecked(income, context);
}
/** External wage withholding baseline. No benefit/investment income, loss carry
 * or account additional tax participates in this separate wage-only payment.
 * Avoid constructing a full zero-filled return and carry vector every work year.
 */
export function calculateWageWithholding(wages:number,deductions:number,context:AnnualTaxContext):number {
  if(!Number.isFinite(wages)||wages<0||!Number.isFinite(deductions)||deductions<0)throw new Error("Invalid wage withholding input");
  if(!preparedTaxContexts.has(context)&&!ownedPlanningContexts.has(context))validateContext(context);
  const ordinary=Math.max(0,wages-deductions);
  const ageDeduction=context.mode==="singleAge2026"&&context.age>=65 ? 2050*context.bracketIndex : 0;
  const seniorDeduction=context.mode==="singleAge2026"&&context.age>=65&&context.year<=2028
    ? Math.max(0,6000-.06*Math.max(0,ordinary-75000)) : 0;
  const tax=context.mode==="flat" ? ordinary*context.incomeRate
    : calculateTaxComponents(ordinary-ageDeduction-seniorDeduction,0,context.bracketIndex).ordinaryTax;
  if(!Number.isFinite(tax))throw new Error("Wage withholding arithmetic overflow");
  return tax;
}
function validateIncome(income: AnnualIncome) {
  // Indexed traversal avoids iterator work in the annual Monte Carlo hot path.
  for (let i = 0; i < INCOME_KEYS.length; i++) {
    const key = INCOME_KEYS[i];
    const value = income[key];
    if (typeof value !== "number" || !Number.isFinite(value) || (key !== "shortTermGains" && key !== "longTermGains" && value < 0)) throw new Error(`Invalid annual tax input: ${key}`);
  }
}
function validateContext(context: AnnualTaxContext) {
  if(context.capitalLossPolicy!==undefined && context.capitalLossPolicy!=="modeledOffsets" && context.capitalLossPolicy!=="noBenefitStress") throw new Error("Invalid capital-loss policy");
  if (!Number.isInteger(context.year) || context.year < 2026 || !Number.isFinite(context.age) || context.age < 0 || context.age > 125 || (context.mode !== "flat" && context.mode !== "singleBasic2026" && context.mode !== "singleAge2026") || !Number.isFinite(context.incomeRate) || context.incomeRate < 0 || context.incomeRate >= 1 || !Number.isFinite(context.capitalGainsRate) || context.capitalGainsRate < 0 || context.capitalGainsRate >= 1 || !Number.isFinite(context.bracketIndex) || context.bracketIndex <= 0 || !Number.isFinite(context.withholding) || context.withholding < 0 || !Number.isFinite(context.carryforward.shortTerm) || context.carryforward.shortTerm < 0 || !Number.isFinite(context.carryforward.longTerm) || context.carryforward.longTerm < 0) throw new Error("Invalid annual tax context");
}
/** Validate/freeze the base once; validate the four changing trial inputs each time. */
export function createWithdrawalTaxEvaluator(base: AnnualIncome, context: AnnualTaxContext) {
  const trusted=ownedPlanningContexts.has(context);
  if(!trusted)validateIncome(base);
  const initial = copyIncome(base);
  const snapshot = prepareAnnualTaxContext(context);
  return withdrawalTaxEvaluator(initial, snapshot);
}
/** The parent snapshot is already validated; only the added conversion varies. */
function withdrawalTaxEvaluator(initial: AnnualIncome, snapshot: Readonly<AnnualTaxContext>) {
  const trusted=ownedPlanningContexts.has(snapshot);
  // All conversion siblings share one private scratch vector. Calls are
  // synchronous and only scalar summaries escape; returned full results copy.
  const scratch:{income?:AnnualIncome}={};
  const validateTrial = (deferred: number, hsa: number, shortTermGains: number, longTermGains: number, access: WithdrawalAccessTax) => {
    if(trusted)return;
    if (!Number.isFinite(deferred) || deferred < 0 || !Number.isFinite(hsa) || hsa < 0 || !Number.isFinite(shortTermGains) || !Number.isFinite(longTermGains)) throw new Error("Invalid trial income");
    const hsaAdditionalTax=access.hsaAdditionalTax ?? 0;
    if (!Number.isFinite(access.rothEarnings) || access.rothEarnings<0 ||
      !Number.isFinite(access.hsaQualified) || access.hsaQualified<0 ||
      !Number.isFinite(access.deferredAdditionalTax) || access.deferredAdditionalTax<0 ||
      !Number.isFinite(access.rothAdditionalTax) || access.rothAdditionalTax<0 ||
      !Number.isFinite(hsaAdditionalTax) || hsaAdditionalTax<0) throw new Error("Invalid trial account-access tax");
  };
  const fillIncome = (income: AnnualIncome, deferred: number, hsa: number, shortTermGains: number, longTermGains: number, access: WithdrawalAccessTax) => {
    income.deferred = initial.deferred + deferred;
    income.hsaNonmedical = initial.hsaNonmedical + hsa;
    income.rothEarnings = initial.rothEarnings + access.rothEarnings;
    income.hsaQualified = initial.hsaQualified + access.hsaQualified;
    income.deferredAdditionalTax = initial.deferredAdditionalTax + access.deferredAdditionalTax;
    income.rothAdditionalTax = initial.rothAdditionalTax + access.rothAdditionalTax;
    income.hsaAdditionalTax = initial.hsaAdditionalTax + (access.hsaAdditionalTax ?? (snapshot.age < 65 ? hsa * 0.2 : 0));
    income.shortTermGains = initial.shortTermGains + shortTermGains;
    income.longTermGains = initial.longTermGains + longTermGains;
  };
  return conversionEvaluator(initial.conversions);
  function conversionEvaluator(conversions:number) {
  const conversionTotal=(addition:number)=>{
    if(addition===0)return conversions;
    const next=conversions+addition;
    if(!Number.isFinite(addition)||addition<0||!Number.isFinite(next))throw new Error("Invalid trial conversion");
    return next;
  };
  // Production reuses one year's validated tax basis across conversion trials.
  // Callers can still retain independent immutable withConversion siblings.
  const evaluate = (deferred: number, hsa: number, shortTermGains: number, longTermGains: number, access: WithdrawalAccessTax = NO_ACCESS_TAX, conversionAddition=0) => {
    validateTrial(deferred, hsa, shortTermGains, longTermGains, access);
    const income = copyIncome(initial);
    income.conversions=conversionTotal(conversionAddition);
    fillIncome(income, deferred, hsa, shortTermGains, longTermGains, access);
    return { income, tax: calculateTaxUnchecked(income, snapshot) };
  };
  // This scratch vector is never returned. Summary snapshots cannot mutate a
  // prior full result, and finalization retains the original addition order.
  evaluate.summary = (deferred: number, hsa: number, shortTermGains: number, longTermGains: number, access: WithdrawalAccessTax = NO_ACCESS_TAX, conversionAddition=0) => {
    validateTrial(deferred, hsa, shortTermGains, longTermGains, access);
    const income = scratch.income ??= copyIncome(initial);
    income.conversions=conversionTotal(conversionAddition);
    fillIncome(income, deferred, hsa, shortTermGains, longTermGains, access);
    return calculateTaxUnchecked(income, snapshot, 0, 0, 0, 0, "summary");
  };
  evaluate.total = (deferred: number, hsa: number, shortTermGains: number, longTermGains: number, access: WithdrawalAccessTax = NO_ACCESS_TAX, conversionAddition=0) => {
    validateTrial(deferred, hsa, shortTermGains, longTermGains, access);
    return calculateTaxUnchecked(initial, snapshot, deferred, hsa, shortTermGains, longTermGains, true, access,conversionTotal(conversionAddition));
  };
  evaluate.withConversion = (conversion: number) => {
    const nextConversions = conversions + conversion;
    if (!Number.isFinite(conversion) || conversion < 0 || !Number.isFinite(nextConversions)) throw new Error("Invalid trial conversion");
    return conversionEvaluator(nextConversions);
  };
  return evaluate;
  }
}
function calculateTaxUnchecked(income: AnnualIncome, context: AnnualTaxContext): AnnualTaxResult;
function calculateTaxUnchecked(income: AnnualIncome, context: AnnualTaxContext, deferred: number, hsa: number, short: number, long: number, totalOnly: true, access: WithdrawalAccessTax, conversions?:number): number;
function calculateTaxUnchecked(income: AnnualIncome, context: AnnualTaxContext, deferred: number, hsa: number, short: number, long: number, totalOnly: "summary"): WithdrawalTaxSummary;
function calculateTaxUnchecked(income: AnnualIncome, context: AnnualTaxContext, deferred = 0, hsa = 0, short = 0, long = 0, totalOnly: boolean | "summary" = false, access: WithdrawalAccessTax = NO_ACCESS_TAX, conversions=income.conversions): AnnualTaxResult | number | WithdrawalTaxSummary {
  const net = context.capitalLossPolicy==="noBenefitStress"
    ? {shortGain:Math.max(0,income.shortTermGains+short),longGain:Math.max(0,income.longTermGains+long),shortLoss:0,longLoss:0}
    : netCapitalGains(income.shortTermGains + short, income.longTermGains + long, context.carryforward);
  const capitalLossDeduction = Math.min(3000, net.shortLoss + net.longLoss);
  const baseOrdinary = Math.max(0, income.wages + income.pension + income.deferred + deferred + conversions + income.rothEarnings + access.rothEarnings + income.hsaNonmedical + hsa + income.interest + income.ordinaryDividends - income.deductions);
  const otherIncome = baseOrdinary + net.shortGain + net.longGain - capitalLossDeduction + income.qualifiedDividends;
  const taxableSocialSecurity = calculateTaxableSS(income.socialSecurity, otherIncome + income.taxExemptInterest);
  const ordinary = baseOrdinary + net.shortGain + taxableSocialSecurity - capitalLossDeduction;
  const preferential = net.longGain + income.qualifiedDividends;
  const adjustedGrossIncome = ordinary + preferential;
  const ageDeduction = context.mode === "singleAge2026" && context.age >= 65 ? 2050 * context.bracketIndex : 0;
  const seniorDeduction = context.mode === "singleAge2026" && context.age >= 65 && context.year <= 2028
    ? Math.max(0, 6000 - 0.06 * Math.max(0, adjustedGrossIncome - 75000)) : 0;
  const deduction = context.mode === "flat" ? 0 : STANDARD_DEDUCTION_SINGLE * context.bracketIndex + ageDeduction + seniorDeduction;
  const taxableOrdinary = Math.max(0, ordinary - deduction);
  const taxableCapitalGains = Math.max(0, preferential - Math.max(0, deduction - ordinary));
  let ordinaryTax: number, capitalGainsTax: number, niit = 0;
  if (context.mode === "flat") {
    ordinaryTax = Math.max(0, ordinary) * context.incomeRate;
    capitalGainsTax = taxableCapitalGains * context.capitalGainsRate;
  } else {
    const taxes = calculateTaxComponents(ordinary - ageDeduction - seniorDeduction, preferential, context.bracketIndex);
    ordinaryTax = taxes.ordinaryTax;
    capitalGainsTax = taxes.cgTax;
    const investmentIncome = Math.max(0, income.interest + income.ordinaryDividends + income.qualifiedDividends + net.shortGain + net.longGain - capitalLossDeduction);
    niit = NIIT_RATE * Math.min(investmentIncome, Math.max(0, adjustedGrossIncome - NIIT_THRESHOLD_SINGLE));
  }
  const penalties = income.penalties + income.deferredAdditionalTax + income.rothAdditionalTax + income.hsaAdditionalTax +
    access.deferredAdditionalTax + access.rothAdditionalTax + (access.hsaAdditionalTax ?? (context.age < 65 ? hsa * 0.2 : 0));
  const totalTax = ordinaryTax + capitalGainsTax + niit + penalties;
  if (!Number.isFinite(totalTax) || !Number.isFinite(adjustedGrossIncome)) throw new Error("Annual tax arithmetic overflow");
  if (totalOnly === true) return totalTax;
  if (totalOnly === "summary") return { totalTax, taxableOrdinary };
  // Pub 550 carryover worksheet: a loss sheltered by other deductions is not used up.
  const lossUsed = Math.min(capitalLossDeduction, Math.max(0, baseOrdinary + net.shortGain + taxableSocialSecurity + preferential - deduction));
  const shortUsed = Math.min(net.shortLoss, lossUsed);
  const carryforward = { shortTerm: Math.max(0, net.shortLoss - shortUsed), longTerm: Math.max(0, net.longLoss - (lossUsed - shortUsed)) };
  return {
    ordinaryTax, capitalGainsTax, niit, penalties, totalTax,
    taxableSocialSecurity, adjustedGrossIncome, taxableOrdinary, taxableCapitalGains, deduction,
    seniorDeduction, capitalLossDeduction, carryforward, portfolioSettlement: totalTax - context.withholding, withholding: context.withholding,
  };
}
