/** Existing paid receipts only. A future spending target cannot become a receipt. */
export interface HsaExpenseCredit {
  id: string;
  incurredDate: string;
  paidDate: string;
  qualifiedAmount: number;
  previouslyReimbursed: number;
  previouslyDeducted: number;
  qualificationConfirmed: boolean;
  incurredAfterEstablishmentConfirmed: boolean;
}
export interface HsaHistory {
  mode: "documented" | "unknown";
  establishedDate: string | null;
  expenses: readonly HsaExpenseCredit[];
}
export interface HsaAccessContext {
  distributionDate: string;
  ageAtDistribution: number; // Dated threshold age; production uses conservative annual boundaries.
  disabledException: boolean;
}
export interface HsaDistributionQuote {
  gross: number;
  qualified: number;
  nonmedical: number;
  ordinaryIncome: number;
  additionalTaxBase: number;
  additionalTax: number;
  reimbursements: readonly { expenseId: string; amount: number }[];
  nextHistory: Readonly<HsaHistory>;
}
const amount = (value: number) => Number.isFinite(value) && value >= 0 && value <= 1e12;
const remainingCredit = (expense: HsaExpenseCredit) => Math.max(0,expense.qualifiedAmount-expense.previouslyReimbursed-expense.previouslyDeducted);
const compareText = (a: string,b: string) => a<b ? -1 : a>b ? 1 : 0;
const EMPTY_EXPENSES=Object.freeze([]) as readonly HsaExpenseCredit[];
// Annual boundaries repeat across thousands of paths. Cache only validated
// string values, with a fixed bound for arbitrary externally supplied receipts.
const validatedCivilDates=new Set<string>();
function civilDate(value: string): string {
  if(validatedCivilDates.has(value))return value;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Invalid HSA civil date");
  const [year,month,day] = value.split("-").map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31,leap ? 29 : 28,31,30,31,30,31,31,30,31,30,31];
  if (year < 1800 || year > 2500 || month < 1 || month > 12 || day < 1 || day > days[month-1]) throw new Error("Invalid HSA civil date");
  if(validatedCivilDates.size<256)validatedCivilDates.add(value);
  return value;
}
function copyHistory(input: HsaHistory, asOfDate: string): Readonly<HsaHistory> {
  if (!input || !["documented", "unknown"].includes(input.mode) || !Array.isArray(input.expenses) || input.expenses.length > 1000) throw new Error("Invalid HSA history");
  const established = input.establishedDate === null ? null : civilDate(input.establishedDate);
  if (established !== null && established > asOfDate) throw new Error("HSA establishment is after the current context");
  if(input.expenses.length===0) return Object.freeze({mode:input.mode,establishedDate:established,expenses:EMPTY_EXPENSES});
  const ids = new Set<string>();
  const expenses = input.expenses.map(expense => {
    if (!expense || typeof expense.id !== "string" || !expense.id.trim() || expense.id.length > 200 || ids.has(expense.id) ||
      !amount(expense.qualifiedAmount) || !amount(expense.previouslyReimbursed) || !amount(expense.previouslyDeducted) ||
      expense.previouslyReimbursed + expense.previouslyDeducted - expense.qualifiedAmount > Math.max(1e-8,Number.EPSILON*expense.qualifiedAmount*8) ||
      expense.qualificationConfirmed !== true || expense.incurredAfterEstablishmentConfirmed !== true) {
      throw new Error("Invalid or duplicate documented qualified HSA expense");
    }
    const incurredDate = civilDate(expense.incurredDate), paidDate = civilDate(expense.paidDate);
    if (established === null || incurredDate < established || paidDate < incurredDate || paidDate > asOfDate) throw new Error("Qualified HSA credit requires an expense paid after establishment and by the current date");
    ids.add(expense.id);
    return Object.freeze({ id: expense.id, incurredDate, paidDate, qualifiedAmount: expense.qualifiedAmount,
      previouslyReimbursed: expense.previouslyReimbursed, previouslyDeducted: expense.previouslyDeducted,
      qualificationConfirmed: true, incurredAfterEstablishmentConfirmed: true });
  }).sort((a,b) => compareText(a.paidDate,b.paidDate) || compareText(a.incurredDate,b.incurredDate) || compareText(a.id,b.id));
  return Object.freeze({ mode:input.mode, establishedDate:established, expenses:Object.freeze(expenses) });
}

/**
 * Pure reimbursement quotes integrated with production funding.
 * Generic healthcare/premium/LTC targets do not supply qualified expense credit.
 * IRS Publication 969: qualified expenses, recordkeeping, nonmedical distributions.
 */
export class HsaAccessTracker {
  private history: Readonly<HsaHistory>;
  private revision = 0;
  private lastDate: string;
  private readonly openingHistory: Readonly<HsaHistory>;
  private readonly openingDate: string;
  constructor(history: HsaHistory, openingDate: string) {
    this.lastDate = civilDate(openingDate);
    this.history = copyHistory(history,this.lastDate);
    this.openingHistory=this.history;this.openingDate=this.lastDate;
  }
  restart() { this.history=this.openingHistory;this.lastDate=this.openingDate;this.revision++; }
  /** A projected deposit/opening balance proves existence by this date, not before it. */
  confirmExistenceBy(date: string) {
    const asOf=civilDate(date);
    if (asOf<this.lastDate) throw new Error("HSA event date cannot move backwards");
    if (this.history.establishedDate!==null) return;
    this.history=copyHistory({...this.history,establishedDate:asOf},asOf);this.lastDate=asOf;this.revision++;
  }
  snapshot(): Readonly<HsaHistory> { return this.history; }
  recordPaidExpense(expense: HsaExpenseCredit, asOfDate: string) {
    const date = civilDate(asOfDate);
    if (date < this.lastDate) throw new Error("HSA event date cannot move backwards");
    const next = copyHistory({ ...this.history,expenses:[...this.history.expenses,expense] },date);
    this.history = next; this.lastDate = date; this.revision++;
  }
  prepare(marketValue: number, context: HsaAccessContext) {
    const date = civilDate(context.distributionDate), age = context.ageAtDistribution, disabled = context.disabledException;
    if (!amount(marketValue) || date < this.lastDate || !Number.isFinite(age) || age < 0 || age > 125 || typeof disabled !== "boolean") throw new Error("Invalid HSA distribution context");
    if (this.history.mode === "documented" && marketValue > 0 && this.history.establishedDate === null) throw new Error("Documented HSA requires its establishment date");
    const snapshot = this.history, revision = this.revision, accepted = new WeakSet<object>();
    const availableQualifiedCredit = snapshot.expenses.reduce((sum,expense) => sum+remainingCredit(expense),0);
    const taxEffect=(gross:number) => {
      if (!amount(gross) || gross>marketValue) throw new Error("HSA withdrawal exceeds available value");
      const qualified=Math.min(gross,availableQualifiedCredit),nonmedical=gross-qualified;
      return {qualified,nonmedical,ordinaryIncome:nonmedical,additionalTax:age>=65 || disabled ? 0 : 0.2*nonmedical};
    };
    const quote = (gross: number): Readonly<HsaDistributionQuote> => {
      if (!amount(gross) || gross > marketValue) throw new Error("HSA withdrawal exceeds available value");
      const qualified = Math.min(gross,availableQualifiedCredit), nonmedical = gross-qualified;
      let remaining = qualified;
      const reimbursements: {expenseId:string;amount:number}[] = [];
      const expenses = snapshot.expenses.map(expense => {
        const use = Math.min(remaining,remainingCredit(expense));
        remaining -= use;
        if (use > 0) reimbursements.push(Object.freeze({expenseId:expense.id,amount:use}));
        return {...expense,previouslyReimbursed:Math.min(Math.max(0,expense.qualifiedAmount-expense.previouslyDeducted),expense.previouslyReimbursed+use)};
      });
      const additionalTaxBase = age >= 65 || disabled ? 0 : nonmedical;
      const result = Object.freeze({gross,qualified,nonmedical,ordinaryIncome:nonmedical,
        additionalTaxBase,additionalTax:0.2*additionalTaxBase,
        reimbursements:Object.freeze(reimbursements),nextHistory:qualified===0 ? snapshot : copyHistory({...snapshot,expenses},date)});
      accepted.add(result);return result;
    };
    const assertCurrent = (candidate: Readonly<HsaDistributionQuote>) => {
      if (this.revision !== revision || !accepted.has(candidate)) throw new Error("Stale or foreign HSA access quote");
    };
    return {availableQualifiedCredit,quote,taxEffect,assertCurrent,
      commit:(candidate:Readonly<HsaDistributionQuote>) => {
        assertCurrent(candidate);
        this.history=candidate.nextHistory;this.lastDate=date;this.revision++;
        return this.history;
      } };
  }
}
