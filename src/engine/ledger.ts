import type { AnnualPeriod } from "./timeline";

export const MONEY_TOLERANCE = 0.01;
export const ACCOUNT_NAMES = ["taxable", "deferred", "roth", "hsa", "cash"] as const;
export type AccountName = typeof ACCOUNT_NAMES[number];
export type AccountBalances = Record<AccountName, number>;
export type FlowCategory = "contribution" | "employerContribution" | "benefit" | "pension" | "housing" | "otherIncome" | "consumption" | "healthcare" | "qualifiedHealthcare" | "tax" | "fee";
export type TransferReason = "withdrawal" | "rmd" | "conversion" | "rebalance" | "reserve" | "qualifiedHsaMedical";
export type LedgerEntry =
  | { kind: "external"; account: AccountName; amount: number; category: FlowCategory }
  | { kind: "transfer"; from: AccountName; to: AccountName; amount: number; reason: TransferReason }
  | { kind: "return"; account: AccountName; amount: number };
export interface ConsumptionRecord { required: number; funded: number; shortfall: number; category: "consumption" | "healthcare" | "qualifiedHealthcare" }
export interface AnnualLedgerRecord {
  period: AnnualPeriod;
  opening: AccountBalances;
  closing: AccountBalances;
  openingPriceIndex: number;
  closingPriceIndex: number;
  entries: LedgerEntry[];
  requirements: ConsumptionRecord[];
  openingWealth: number;
  closingWealth: number;
  closingRealWealth: number;
  investmentGain: number;
  externalInflows: number;
  externalOutflows: number;
  requiredConsumption: number;
  fundedConsumption: number;
  shortfall: number;
  taxLiability: number;
  externalWithholding: number;
  portfolioTaxPaid: number;
  unpaidTax: number;
  conservationResidual: number;
}
export type AnnualLedgerTotals=Omit<AnnualLedgerRecord,"period"|"opening"|"closing"|"entries"|"requirements">;
export function totalBalance(accounts: AccountBalances): number {
  return accounts.taxable+accounts.deferred+accounts.roth+accounts.hsa+accounts.cash;
}
const finite = (amount: number) => {
  if (!Number.isFinite(amount)) throw new Error("Ledger amount must be finite");
};
const nonnegative = (amount: number) => {
  finite(amount);
  if (amount < 0) throw new Error("Ledger amount cannot be negative");
};
const preparedPeriods=new WeakSet<object>();
/** Validated immutable period facts can be shared by every path in a runner. */
export function prepareAnnualPeriod(period:AnnualPeriod):AnnualPeriod {
  if(preparedPeriods.has(period)) return period;
  if(!period || ![period.index,period.age,period.closingAge,period.taxYear].every(Number.isInteger) ||
    period.index<0 || period.age<0 || period.closingAge!==period.age+1 || period.closingAge>125 || period.taxYear<2026)
    throw new Error("Invalid annual ledger period");
  const snapshot=Object.freeze({...period});preparedPeriods.add(snapshot);return snapshot;
}

/** Nominal double-entry account movements with explicit external sources and uses. */
export class AnnualLedger {
  private readonly opening: AccountBalances={taxable:0,deferred:0,roth:0,hsa:0,cash:0};
  private readonly accounts: AccountBalances={taxable:0,deferred:0,roth:0,hsa:0,cash:0};
  private currentPeriod!:AnnualPeriod;
  private currentOpeningPriceIndex=1;
  private readonly entries: LedgerEntry[] = [];
  private readonly requirements: ConsumptionRecord[] = [];
  private closed = false;
  private tax = { liability: 0, externalWithholding: 0, portfolioPaid: 0 };
  private externalInflows = 0;
  private externalOutflows = 0;
  private investmentGain = 0;
  private requiredConsumption = 0;
  private fundedConsumption = 0;
  private revision = 0;
  constructor(period: AnnualPeriod, opening: AccountBalances, openingPriceIndex = 1, private readonly retainDetails = true) {
    this.openPeriod(period,opening,openingPriceIndex);
  }
  get period():AnnualPeriod {return this.currentPeriod;}
  get openingPriceIndex():number {return this.currentOpeningPriceIndex;}
  /** A closed ledger can be reused; old records are copies and old plans expire. */
  restart(period:AnnualPeriod,opening:AccountBalances,openingPriceIndex=1) {
    if(!this.closed) throw new Error("Close the annual ledger before restarting it");
    this.openPeriod(period,opening,openingPriceIndex);
  }
  private openPeriod(period:AnnualPeriod,opening:AccountBalances,openingPriceIndex:number) {
    for (let i=0;i<ACCOUNT_NAMES.length;i++) nonnegative(opening[ACCOUNT_NAMES[i]]);
    if (!Number.isFinite(openingPriceIndex) || openingPriceIndex <= 0) throw new Error("Price index must be positive and finite");
    this.currentPeriod=prepareAnnualPeriod(period);
    this.currentOpeningPriceIndex=openingPriceIndex;
    // Keep the validated five-account snapshot fixed in shape. Repeated
    // property enumeration is costly across millions of annual boundaries.
    this.opening.taxable = this.accounts.taxable = opening.taxable;
    this.opening.deferred = this.accounts.deferred = opening.deferred;
    this.opening.roth = this.accounts.roth = opening.roth;
    this.opening.hsa = this.accounts.hsa = opening.hsa;
    this.opening.cash = this.accounts.cash = opening.cash;
    this.entries.length=0;this.requirements.length=0;
    this.tax.liability=0;this.tax.externalWithholding=0;this.tax.portfolioPaid=0;
    this.externalInflows=0;this.externalOutflows=0;this.investmentGain=0;
    this.requiredConsumption=0;this.fundedConsumption=0;this.closed=false;this.revision++;
  }
  balance(account: AccountName): number { return this.accounts[account]; }
  getRevision(): number { return this.revision; }
  balances(): AccountBalances {
    return { taxable: this.accounts.taxable, deferred: this.accounts.deferred,
      roth: this.accounts.roth, hsa: this.accounts.hsa, cash: this.accounts.cash };
  }
  private assertOpen() { if (this.closed) throw new Error("Annual ledger is already closed"); }
  external(account: AccountName, amount: number, category: FlowCategory) {
    this.assertOpen(); finite(amount);
    if (this.accounts[account] + amount < -1e-8) throw new Error(`Insufficient ${account} balance`);
    this.accounts[account] += amount;
    this.revision++;
    if (this.accounts[account] < 0) this.accounts[account] = 0; // Floating-point dust only.
    if (amount >= 0) this.externalInflows += amount; else this.externalOutflows -= amount;
    if (this.retainDetails) this.entries.push({ kind: "external", account, amount, category });
  }
  transfer(from: AccountName, to: AccountName, amount: number, reason: TransferReason) {
    this.assertOpen(); nonnegative(amount);
    if (from === to) throw new Error("Transfer accounts must differ");
    if (amount > this.accounts[from] + 1e-8) throw new Error(`Insufficient ${from} balance`);
    this.accounts[from] -= amount;
    this.accounts[to] += amount;
    this.revision++;
    if (this.retainDetails) this.entries.push({ kind: "transfer", from, to, amount, reason });
  }
  investmentReturn(account: AccountName, amount: number) {
    this.assertOpen(); finite(amount);
    if (this.accounts[account] + amount < -1e-8) throw new Error("Investment loss exceeds account value");
    this.accounts[account] += amount;
    this.revision++;
    if (this.accounts[account] < 0) this.accounts[account] = 0;
    this.investmentGain += amount;
    if (this.retainDetails) this.entries.push({ kind: "return", account, amount });
  }
  /** One verified annual funding movement. Detailed paths retain the reference
   * entries; Monte Carlo paths update five scalar balances and flow totals.
   * Addition order matches transfers so audits and summary replay agree.
   */
  applyAnnualFunding(conversion:number,sources:AccountBalances,fee:number,taxDue:number):number {
    this.assertOpen();nonnegative(conversion);nonnegative(fee);finite(taxDue);
    for(let i=0;i<ACCOUNT_NAMES.length;i++)nonnegative(sources[ACCOUNT_NAMES[i]]);
    const a=this.accounts;
    if(conversion>a.deferred+1e-8 || sources.taxable>a.taxable+1e-8 || sources.deferred>a.deferred-conversion+1e-8 ||
      sources.roth>a.roth+conversion+1e-8 || sources.hsa>a.hsa+1e-8 || sources.cash>a.cash+1e-8)
      throw new Error("Annual funding exceeds available account balance");
    if(fee>a.cash+sources.taxable+sources.deferred+sources.roth+sources.hsa+1e-8)
      throw new Error("Annual funding fee exceeds cash");
    if(this.retainDetails) {
      if(conversion>0)this.transfer("deferred","roth",conversion,"conversion");
      for(const account of ["taxable","deferred","roth","hsa"] as const)
        if(sources[account]>0)this.transfer(account,"cash",sources[account],"withdrawal");
      if(fee>0)this.external("cash",-fee,"fee");
      const paid=taxDue<0?taxDue:Math.min(taxDue,a.cash);
      if(paid!==0)this.external("cash",-paid,"tax");
      return paid;
    }
    a.deferred-=conversion;a.roth+=conversion;
    a.taxable-=sources.taxable;a.cash+=sources.taxable;
    a.deferred-=sources.deferred;a.cash+=sources.deferred;
    a.roth-=sources.roth;a.cash+=sources.roth;
    a.hsa-=sources.hsa;a.cash+=sources.hsa;
    a.cash=Math.max(0,a.cash-fee);this.externalOutflows+=fee;
    const paid=taxDue<0?taxDue:Math.min(taxDue,a.cash);
    a.cash-=paid;
    if(paid>=0)this.externalOutflows+=paid;else this.externalInflows-=paid;
    this.revision++;
    return paid;
  }
  /** The account-access/tax solver raises cash first. Remaining assets never erase a shortfall. */
  consume(required: number, category: ConsumptionRecord["category"] = "consumption"): ConsumptionRecord {
    this.assertOpen(); nonnegative(required);
    const funded = Math.min(required, this.accounts.cash);
    this.external("cash", -funded, category);
    const requirement = { required, funded, shortfall: required - funded, category };
    this.requiredConsumption += required; this.fundedConsumption += funded;
    if (this.retainDetails) this.requirements.push(requirement);
    return { ...requirement };
  }
  /** Annual budget priority is fixed. Avoid three temporary consumption plans
   * and repeated external-flow validation in summary paths. Audit paths keep
   * the same category entries and ordering as the reference ledger.
   */
  consumeAnnualBudget(qualified:number,healthcare:number,living:number,medicalFirst:boolean):{qualifiedFunded:number;livingFunded:number} {
    this.assertOpen();nonnegative(qualified);nonnegative(healthcare);nonnegative(living);
    if(qualified>0&&!medicalFirst)throw new Error("Qualified healthcare requires the medical budget priority");
    if(this.retainDetails) {
      if(medicalFirst){const q=this.consume(qualified,"qualifiedHealthcare").funded;this.consume(healthcare,"healthcare");return {qualifiedFunded:q,livingFunded:this.consume(living).funded};}
      const funded=this.consume(living).funded;this.consume(healthcare,"healthcare");return {qualifiedFunded:0,livingFunded:funded};
    }
    const spend=(required:number)=>{
      const funded=Math.min(required,this.accounts.cash);this.accounts.cash-=funded;
      this.externalOutflows+=funded;this.requiredConsumption+=required;this.fundedConsumption+=funded;
      return funded;
    };
    let qualifiedFunded=0,livingFunded:number;
    if(medicalFirst){qualifiedFunded=spend(qualified);spend(healthcare);livingFunded=spend(living);}
    else{livingFunded=spend(living);spend(healthcare);}
    this.revision++;
    return {qualifiedFunded,livingFunded};
  }
  recordTax(liability: number, externalWithholding: number, portfolioPaid: number) {
    this.assertOpen(); nonnegative(liability); nonnegative(externalWithholding); finite(portfolioPaid);
    this.tax = { liability, externalWithholding, portfolioPaid };
  }
  close(closingPriceIndex: number, observedClosing?: AccountBalances): AnnualLedgerRecord {
    const totals=this.closeSummary(closingPriceIndex,observedClosing);
    return {period:{...this.period},opening:{...this.opening},closing:{...(observedClosing ?? this.accounts)},
      entries:this.entries.map(entry=>({...entry})),requirements:this.requirements.map(requirement=>({...requirement})),...totals};
  }
  /** Batches retain reconciled totals without copying discarded account/entry trees. */
  closeSummary(closingPriceIndex:number,observedClosing?:AccountBalances):AnnualLedgerTotals {
    this.assertOpen();
    if (!Number.isFinite(closingPriceIndex) || closingPriceIndex <= 0) throw new Error("Price index must be positive and finite");
    const closing = observedClosing ?? this.accounts;
    for (let i=0;i<ACCOUNT_NAMES.length;i++) {
      const account=ACCOUNT_NAMES[i];
      nonnegative(closing[account]);
      const tolerance = Math.max(MONEY_TOLERANCE, 1e-10 * Math.max(this.opening[account], closing[account]));
      if (Math.abs(closing[account] - this.accounts[account]) > tolerance) throw new Error(`Unreconciled ${account} closing balance`);
    }
    const { externalInflows, externalOutflows, investmentGain } = this;
    const openingWealth = totalBalance(this.opening), closingWealth = totalBalance(closing);
    const conservationResidual = closingWealth - openingWealth - investmentGain - externalInflows + externalOutflows;
    if (Math.abs(conservationResidual) > Math.max(MONEY_TOLERANCE, 1e-10 * Math.max(openingWealth, closingWealth))) throw new Error("Annual wealth does not reconcile");
    this.closed = true;
    this.revision++; // Closing alone must invalidate any uncommitted funding plan.
    return {
      openingPriceIndex: this.openingPriceIndex, closingPriceIndex,
      openingWealth, closingWealth, closingRealWealth: closingWealth / closingPriceIndex,
      investmentGain, externalInflows, externalOutflows,
      requiredConsumption: this.requiredConsumption,
      fundedConsumption: this.fundedConsumption,
      taxLiability: this.tax.liability, externalWithholding: this.tax.externalWithholding, portfolioTaxPaid: this.tax.portfolioPaid,
      unpaidTax: Math.max(0, this.tax.liability - this.tax.externalWithholding - this.tax.portfolioPaid),
      shortfall: this.requiredConsumption - this.fundedConsumption + Math.max(0, this.tax.liability - this.tax.externalWithholding - this.tax.portfolioPaid), conservationResidual,
    };
  }
}

export interface FundingHistory { firstShortfallAge: number | null; shortfallYears: number; totalShortfall: number; firstDepletionAge: number | null }
export function updateFundingHistory(history: FundingHistory, record: AnnualLedgerRecord): FundingHistory {
  return {
    firstShortfallAge: history.firstShortfallAge ?? (record.shortfall > MONEY_TOLERANCE ? record.period.age : null),
    shortfallYears: history.shortfallYears + (record.shortfall > MONEY_TOLERANCE ? 1 : 0),
    totalShortfall: history.totalShortfall + record.shortfall,
    firstDepletionAge: history.firstDepletionAge ?? (record.closingWealth <= MONEY_TOLERANCE ? record.period.closingAge : null),
  };
}
