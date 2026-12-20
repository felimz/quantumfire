/** Supported individual pretax IRA/employer-plan subset; SIMPLE/457/inherited plans are separate. */
export interface DeferredAccessHistory {
  planType: "traditionalIRA" | "employerPlan";
  access: "available" | "afterSeparation" | "unavailable";
  accessDocumented: boolean;
  separationDate: string | null;
  exception: "none" | "separation55" | "disability";
  exceptionDocumented: boolean;
  rolloverEligible: boolean;
  afterTaxBasis: number; // This subset requires zero; IRA pro-rata basis is not guessed.
}
export interface DeferredAccessContext {
  distributionDate: string;
  birthYear: number;
  ageAtDistribution: number; // Exact dated age supplied by the caller.
}
export interface DeferredDistributionQuote {
  gross: number;
  available: number;
  ordinaryIncome: number;
  additionalTaxBase: number;
  additionalTax: number;
  use: "cash" | "directRothConversion";
  exceptionApplied: "none" | "age59Half" | "separation55" | "disability" | "eligibleRollover";
}
const amount = (value: number) => Number.isFinite(value) && value >= 0 && value <= 1e12;
function civilDate(value: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Invalid deferred access date");
  const [year,month,day] = value.split("-").map(Number);
  const leap = year%4===0 && (year%100!==0 || year%400===0);
  const days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
  if (year<1800 || year>2500 || month<1 || month>12 || day<1 || day>days[month-1]) throw new Error("Invalid deferred access date");
  return value;
}

/** Pure dated quote. Account availability and additional-tax exceptions are separate. */
export function quoteDeferredDistribution(balance: number, gross: number, history: DeferredAccessHistory,
  context: DeferredAccessContext, use: DeferredDistributionQuote["use"] = "cash"): Readonly<DeferredDistributionQuote> {
  const date = civilDate(context.distributionDate), year=Number(date.slice(0,4));
  if (!amount(balance) || !amount(gross) || !history || !["traditionalIRA","employerPlan"].includes(history.planType) ||
    !["available","afterSeparation","unavailable"].includes(history.access) ||
    !["none","separation55","disability"].includes(history.exception) ||
    typeof history.accessDocumented!=="boolean" || typeof history.exceptionDocumented!=="boolean" || typeof history.rolloverEligible!=="boolean" ||
    history.afterTaxBasis!==0 || !Number.isInteger(context.birthYear) || context.birthYear<1800 || context.birthYear>year ||
    !Number.isFinite(context.ageAtDistribution) || context.ageAtDistribution<0 || context.ageAtDistribution>125 ||
    context.ageAtDistribution<year-context.birthYear-1 || context.ageAtDistribution>=year-context.birthYear+1 ||
    !["cash","directRothConversion"].includes(use)) throw new Error("Unsupported or invalid deferred access history/context");
  const separation = history.separationDate===null ? null : civilDate(history.separationDate);
  if (history.planType==="traditionalIRA" && (history.access==="afterSeparation" || history.exception==="separation55")) throw new Error("Separation exception and plan availability do not apply to an IRA");
  if (history.access==="afterSeparation" && separation===null) throw new Error("Plan access requires its separation date");
  if (history.exception!=="none" && !history.exceptionDocumented) throw new Error("Deferred exception requires documented eligibility");
  const separated = separation!==null && separation<=date;
  const separation55 = separated && Number(separation.slice(0,4))-context.birthYear>=55;
  if (history.exception==="separation55" && (separation===null || Number(separation.slice(0,4))-context.birthYear<55)) throw new Error("Separation55 requires separation in or after the year age 55 is attained");
  const permitted = history.accessDocumented && (history.access==="available" || (history.access==="afterSeparation" && separated));
  const available = permitted ? balance : 0;
  if (gross>available) throw new Error("Deferred distribution exceeds documented available balance");
  if (use==="directRothConversion" && !history.rolloverEligible) throw new Error("Roth conversion requires a documented eligible rollover amount; required distributions are excluded");
  let exceptionApplied: DeferredDistributionQuote["exceptionApplied"]="none";
  if (use==="directRothConversion") exceptionApplied="eligibleRollover";
  else if (context.ageAtDistribution>=59.5) exceptionApplied="age59Half";
  else if (history.exception==="disability") exceptionApplied="disability";
  else if (history.exception==="separation55" && separation55) exceptionApplied="separation55";
  const additionalTaxBase=exceptionApplied==="none" ? gross : 0;
  return Object.freeze({gross,available,ordinaryIncome:gross,additionalTaxBase,additionalTax:additionalTaxBase*0.1,use,exceptionApplied});
}
