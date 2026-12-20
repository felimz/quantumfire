import { calculateAnnualTax, createWithdrawalTaxEvaluator, type AnnualIncome, type AnnualTaxContext, type AnnualTaxResult, type WithdrawalTaxSummary } from "./annualTax";
import { AnnualLedger, type AccountBalances, MONEY_TOLERANCE } from "./ledger";
import type { TaxableFundingAccount, PreparedSale, TaxSaleQuote } from "./portfolio";
import { solveCashFunding, SettlementError, type FundingSolution, type CashFundingSolution } from "./settlement";
import type { AccountFundingAccess, AccountFundingQuote, PreparedAccountFundingAccess } from "./accountAccess";
import type {TradeTime} from "./tradeDate";
import { PlanTaxEstimates, fundAnnualCashFlow } from "./annualCashFlow";

export interface FundingPolicy { priorityCash: number; proportional: boolean }
export interface WithdrawalPlan {
  sources: AccountBalances; sale: TaxSaleQuote; income: AnnualIncome; tax: AnnualTaxResult;
  accountQuote?:AccountFundingQuote;
}
export interface AnnualFundingPlan {
  conversion: number; solution: FundingSolution<WithdrawalPlan>; capOverride: "required-income" | null;
  sale: PreparedSale;
  ledger: AnnualLedger;
  ledgerRevision: number;
  access?:PreparedAccountFundingAccess;
}
type WithdrawalTaxEvaluator = ReturnType<typeof createWithdrawalTaxEvaluator>;
interface AnnualFundingTrial {
  conversion:number;solution:CashFundingSolution;capOverride:"required-income"|null;
  access?:PreparedAccountFundingAccess;tax?:WithdrawalTaxSummary;
}
const total = (a: AccountBalances) => a.cash + a.taxable + a.deferred + a.roth + a.hsa;

/** Cash schedule is continuous: preferred cash, investment sources, remaining cash, HSA. */
function sourcesForGross(gross: number, balances: AccountBalances, policy: FundingPolicy,
  source:AccountBalances={cash:0,taxable:0,deferred:0,roth:0,hsa:0}): AccountBalances {
  let remaining = gross;
  source.cash = Math.min(remaining, balances.cash, Math.max(0, policy.priorityCash)); remaining -= source.cash;
  const invested = balances.taxable + balances.deferred + balances.roth;
  if (policy.proportional && invested > 0) {
    const draw = Math.min(remaining, invested);
    // Clamp full liquidation to the exact account boundary after rounding.
    source.taxable = Math.min(balances.taxable, draw * balances.taxable / invested);
    source.deferred = Math.min(balances.deferred, draw * balances.deferred / invested);
    source.roth = Math.min(balances.roth, draw * balances.roth / invested);
    remaining -= draw;
  } else {
    source.taxable = Math.min(remaining, balances.taxable); remaining -= source.taxable;
    source.deferred = Math.min(remaining, balances.deferred); remaining -= source.deferred;
    source.roth = Math.min(remaining, balances.roth); remaining -= source.roth;
  }
  const cash = Math.min(remaining, balances.cash - source.cash); source.cash += cash; remaining -= cash;
  source.hsa = Math.min(remaining, balances.hsa);
  return source;
}

/** Pure evaluations use one immutable sale curve and the original year's loss carry. */
function fundingSolution(balances: AccountBalances, sale: PreparedSale, income: AnnualIncome, context: AnnualTaxContext, alreadyPaid: number, required: number, policy: FundingPolicy, taxEvaluator: WithdrawalTaxEvaluator, conversion:number, scratch:AccountBalances, access?:PreparedAccountFundingAccess, estimates?:PlanTaxEstimates): CashFundingSolution {
  // With SS phase-in a flat rate above this bound need not have positive net
  // marginal cash. Those stress cases require a piecewise solver, not bisection.
  if (!access && context.mode === "flat" && income.socialSecurity > 0 && context.incomeRate >= 1 / 1.85) throw new SettlementError("Flat tax rate with Social Security exceeds the supported monotone funding domain");
  if (!access && context.mode === "flat" && balances.hsa > 0 && context.age < 65 && context.incomeRate >= 0.8) throw new SettlementError("Flat tax rate with early nonmedical HSA distributions exceeds the supported monotone funding domain");
  if (access && context.mode==="flat") {
    const whole=access.taxEffect(balances);
    const additional=balances.hsa>0 && whole.access.hsaAdditionalTax!>0 ? 0.2 :
      (balances.deferred>0 && access.deferredAdditionalTaxRate>0) || (balances.roth>0 && whole.access.rothAdditionalTax>0) ? 0.1 : 0;
    const hasOrdinary=balances.deferred>0 || whole.hsaNonmedical>0 || whole.access.rothEarnings>0 || balances.taxable>0;
    const ordinarySlope=(hasOrdinary ? context.incomeRate*(income.socialSecurity>0 ? 1.85 : 1) : 0)+additional;
    if (ordinarySlope>=1 || (income.socialSecurity>0 && balances.taxable>0 && context.capitalGainsRate+0.85*context.incomeRate>=1)) throw new SettlementError("Account additional taxes exceed the supported monotone flat funding domain");
  }
  let openingTax:AnnualTaxResult|undefined;
  const evaluate = (gross: number) => {
    const sources = sourcesForGross(gross, balances, policy,scratch);
    const quote = sale.quote(sources.taxable);
    const effect=access?.taxEffect(sources);
    const liability = gross===0 && estimates
      ? (openingTax=taxEvaluator(sources.deferred,effect?.hsaNonmedical ?? sources.hsa,quote.shortTermGains,quote.longTermGains,effect?.access,conversion).tax).totalTax
      : taxEvaluator.total(sources.deferred, effect?.hsaNonmedical ?? sources.hsa, quote.shortTermGains, quote.longTermGains,effect?.access,conversion);
    return gross - quote.transactionCost - (liability - context.withholding - alreadyPaid);
  };
  const zero = evaluate(0);
  const cashFirst = Math.min(balances.cash, Math.max(0, policy.priorityCash));
  const cashNeed = required - zero;
  // Cash and the currently modeled tax-free Roth draws change no income. When
  // these are the only sources, avoid a numerical gross-up leaving idle dust.
  // Verify the full tax function; later Roth eligibility rules must still agree.
  const nonTaxSourceLimit = balances.taxable === 0 && balances.deferred === 0 ? balances.cash + balances.roth : cashFirst;
  if (cashNeed > 0 && cashNeed <= nonTaxSourceLimit) {
    const exact = evaluate(cashNeed);
    if (exact >= required && exact - required <= MONEY_TOLERANCE / 10) return { netCash:exact, gross: cashNeed, funded: required, shortfall: 0, iterations: 0, exhausted: false };
  }
  if (zero >= required) return { netCash:zero, gross: 0, funded: required, shortfall: 0, iterations: 0, exhausted: false };
  // Grow a bracket from the cash requirement instead of trial-liquidating all
  // assets. The exact liability still verifies every endpoint; no assumed tax
  // rate or gross-up factor determines the committed withdrawal.
  const maximum = total(balances);
  if(estimates && context.mode!=="flat") {
    const probe=Math.min(maximum,Math.max(1,cashNeed)*1.25);
    const sources=sourcesForGross(probe,balances,policy,scratch),quote=sale.quote(sources.taxable),effect=access?.taxEffect(sources);
    const estimate=estimates.withdrawalTax(openingTax!,context,sources,quote,effect?.hsaNonmedical ?? sources.hsa,effect?.access,income.socialSecurity);
    return fundAnnualCashFlow(required,maximum,zero,estimate,probe,evaluate,Math.max(1,25*context.bracketIndex));
  }
  let upper = Math.min(maximum, Math.max(1, cashNeed) * 1.5);
  let upperResult = evaluate(upper);
  while (upperResult < required && upper < maximum) { upper = Math.min(maximum, upper * 2); upperResult = evaluate(upper); }
  return solveCashFunding(required, upper, gross => gross === 0 ? zero : gross === upper ? upperResult : evaluate(gross));
}

export function planAnnualFunding(ledger: AnnualLedger, lots: TaxableFundingAccount, income: AnnualIncome, context: AnnualTaxContext, alreadyPaid: number, required: number, policy: FundingPolicy, conversionBudget = 0, taxableOrdinaryCap: number | null = null, accountAccess?:AccountFundingAccess,tradeTime:TradeTime=ledger.period.index, calculation:"automatic"|"detailed"="detailed", estimates?:PlanTaxEstimates): AnnualFundingPlan {
  const balances = ledger.balances();
  if (Math.abs(balances.taxable - lots.getTotalValue()) > MONEY_TOLERANCE) throw new SettlementError("Taxable lots do not reconcile before funding");
  if (!Number.isFinite(conversionBudget) || conversionBudget < 0 || (taxableOrdinaryCap !== null && (!Number.isFinite(taxableOrdinaryCap) || taxableOrdinaryCap < 0))) throw new SettlementError("Invalid conversion budget or cap");
  const sale = lots.prepareSale(tradeTime);
  const baseTaxEvaluator = createWithdrawalTaxEvaluator(income, context);
  const maximum = Math.min(conversionBudget, accountAccess?.conversionAvailable ?? balances.deferred);
  const ledgerRevision=ledger.getRevision();
  const scratch:AccountBalances={cash:0,taxable:0,deferred:0,roth:0,hsa:0};
  const annualEstimates=calculation==="automatic" ? estimates ?? new PlanTaxEstimates() : undefined;
  const afterConversion=(conversion:number,access?:PreparedAccountFundingAccess):AccountBalances=>({
    cash:balances.cash,taxable:balances.taxable,hsa:balances.hsa,
    deferred:access?.deferredAvailable ?? balances.deferred-conversion,roth:balances.roth+conversion});
  const evaluate = (conversion: number): AnnualFundingTrial => {
    const access=accountAccess?.prepare(balances,conversion);
    const available=afterConversion(conversion,access);
    const solution=fundingSolution(available,sale,income,context,alreadyPaid,required,policy,baseTaxEvaluator,conversion,scratch,access,annualEstimates);
    let tax:WithdrawalTaxSummary|undefined;
    if(maximum>0){
      const sources=sourcesForGross(solution.gross,available,policy,scratch),quote=sale.quote(sources.taxable),effect=access?.taxEffect(sources);
      tax=baseTaxEvaluator.summary(sources.deferred,effect?.hsaNonmedical ?? sources.hsa,quote.shortTermGains,quote.longTermGains,effect?.access,conversion);
    }
    return {conversion,capOverride:null,solution,access,tax};
  };
  // Rejected conversion trials need only liability and taxable ordinary income.
  // Materialize full income, tax carry and account history for the selected plan.
  const selected=(plan:AnnualFundingTrial):AnnualFundingPlan => {
    const sources=sourcesForGross(plan.solution.gross,afterConversion(plan.conversion,plan.access),policy);
    const quote=sale.quote(sources.taxable),effect=plan.access?.taxEffect(sources);
    const result=baseTaxEvaluator(sources.deferred,effect?.hsaNonmedical ?? sources.hsa,quote.shortTermGains,quote.longTermGains,effect?.access,plan.conversion);
    // Only the chosen decision receives a full tax/access plan. Rejected
    // conversion candidates retain cash scalars and a tax summary.
    const solution=plan.solution;
    return { conversion:plan.conversion,capOverride:plan.capOverride,sale,ledger,
      ledgerRevision,access:plan.access,
      solution:{netCash:solution.netCash,gross:solution.gross,funded:solution.funded,shortfall:solution.shortfall,
        iterations:solution.iterations,exhausted:solution.exhausted,
        plan:{sources,sale:quote,income:result.income,tax:result.tax,accountQuote:plan.access?.quote(sources)}} };
  };
  if (maximum === 0) return selected(evaluate(0));
  if(calculation==="automatic" && context.mode!=="flat") {
    const upper=evaluate(maximum);
    if(upper.solution.shortfall<=MONEY_TOLERANCE && (taxableOrdinaryCap===null || upper.tax!.taxableOrdinary<=taxableOrdinaryCap))
      return selected(upper);
    // One policy for the year: estimate conversion room from the spending-only
    // return, then make bounded downward corrections. A preferred bracket
    // is a planning target rather than a root that must be solved to fractions
    // of a cent. Actual liability is calculated for the committed decision.
    const zero=evaluate(0);
    if(zero.solution.shortfall>MONEY_TOLERANCE)return selected(zero);
    if(taxableOrdinaryCap!==null && zero.tax!.taxableOrdinary>taxableOrdinaryCap)
      return selected({...zero,capOverride:"required-income"});
    const upperIncome=upper.tax!.taxableOrdinary,zeroIncome=zero.tax!.taxableOrdinary;
    let conversion=taxableOrdinaryCap===null ? maximum : Math.min(maximum,Math.max(0,maximum*(taxableOrdinaryCap-zeroIncome)/Math.max(1,upperIncome-zeroIncome)));
    let previousConversion=maximum,previousIncome=upperIncome;
    for(let correction=0;correction<3 && conversion>0;correction++) {
      const trial=evaluate(conversion);
      if(trial.solution.shortfall>MONEY_TOLERANCE)return selected(zero);
      const excess=taxableOrdinaryCap===null ? 0 : trial.tax!.taxableOrdinary-taxableOrdinaryCap;
      if(excess<=0)return selected(trial);
      // Social Security inclusion and deduction phase-outs can raise ordinary
      // income faster than the conversion. The observed slope estimates room.
      const localSlope=(previousIncome-trial.tax!.taxableOrdinary)/(previousConversion-conversion);
      const slope=Math.max(1,Number.isFinite(localSlope)?localSlope:(trial.tax!.taxableOrdinary-zero.tax!.taxableOrdinary)/conversion);
      previousConversion=conversion;previousIncome=trial.tax!.taxableOrdinary;
      conversion=Math.max(0,conversion-(excess+25*context.bracketIndex)/slope);
    }
    if(conversion>0) {
      const conservative=evaluate(conversion*.95);
      if(conservative.solution.shortfall<=MONEY_TOLERANCE && (taxableOrdinaryCap===null || conservative.tax!.taxableOrdinary<=taxableOrdinaryCap))
        return selected(conservative);
    }
    return selected(zero);
  }
  const acceptable = (plan: AnnualFundingTrial) => plan.solution.shortfall <= MONEY_TOLERANCE && (taxableOrdinaryCap === null || plan.tax!.taxableOrdinary <= taxableOrdinaryCap + MONEY_TOLERANCE / 100);
  const upper = evaluate(maximum);
  if (acceptable(upper)) return selected(upper);
  const zero = evaluate(0);
  if (zero.solution.shortfall > MONEY_TOLERANCE) return selected(zero);
  if (taxableOrdinaryCap !== null && zero.tax!.taxableOrdinary > taxableOrdinaryCap + MONEY_TOLERANCE) return selected({ ...zero, capOverride: "required-income" });
  let low = 0, high = maximum, best = zero, upperPlan = upper;
  // Fixed budget and bracket preference form one joint conversion decision.
  for (let iteration = 0; iteration < 60 && high - low > MONEY_TOLERANCE / 10; iteration++) {
    const lowIncome = best.tax!.taxableOrdinary, highIncome = upperPlan.tax!.taxableOrdinary;
    const secant = taxableOrdinaryCap !== null && upperPlan.solution.shortfall <= MONEY_TOLERANCE && highIncome > lowIncome
      ? low + (taxableOrdinaryCap - lowIncome) * (high - low) / (highIncome - lowIncome) : NaN;
    const mid = iteration % 5 === 4 || !Number.isFinite(secant) || secant <= low + 1e-8 || secant >= high - 1e-8 ? (low + high) / 2 : secant;
    const trial = evaluate(mid);
    if (acceptable(trial)) {
      low = mid; best = trial;
      // The preference is to reach the taxable-income target within a cent,
      // not to create a second independent conversion after a successful fill.
      if (taxableOrdinaryCap !== null && Math.abs(trial.tax!.taxableOrdinary - taxableOrdinaryCap) <= MONEY_TOLERANCE / 10) return selected(trial);
    } else { high = mid; upperPlan = trial; }
  }
  return selected(best);
}

/** Commit exactly one evaluated plan. Income, sales and tax are never estimated again. */
export function commitAnnualFunding(ledger: AnnualLedger, plan: AnnualFundingPlan, alreadyPaid: number): { income: AnnualIncome; tax: AnnualTaxResult; paid: number; grossWithdrawal: number } {
  if (ledger !== plan.ledger || ledger.getRevision() !== plan.ledgerRevision) throw new SettlementError("Ledger changed after funding was planned");
  const { sources, income, tax } = plan.solution.plan;
  const accountQuote=plan.solution.plan.accountQuote;
  if (plan.access && !accountQuote) throw new SettlementError("Missing selected account-access quote");
  if (accountQuote) plan.access?.assertCurrent(accountQuote);
  const preview=plan.sale.quote(sources.taxable); // Validate revision and selected amounts before mutation.
  const selected=plan.solution.plan.sale;
  if(preview!==selected && (
    !Number.isFinite(selected.grossSold) || !Number.isFinite(selected.netProceeds) || !Number.isFinite(selected.transactionCost) ||
    !Number.isFinite(selected.shortTermGains) || !Number.isFinite(selected.longTermGains) ||
    Math.abs(preview.grossSold-selected.grossSold)>MONEY_TOLERANCE || Math.abs(preview.netProceeds-selected.netProceeds)>MONEY_TOLERANCE ||
    Math.abs(preview.transactionCost-selected.transactionCost)>MONEY_TOLERANCE ||
    Math.abs(preview.shortTermGains-selected.shortTermGains)>MONEY_TOLERANCE || Math.abs(preview.longTermGains-selected.longTermGains)>MONEY_TOLERANCE))
    throw new SettlementError("Selected sale differs from current trial");
  const sale = plan.sale.commit(sources.taxable);
  const taxDue = tax.portfolioSettlement - alreadyPaid;
  const paid=ledger.applyAnnualFunding(plan.conversion,sources,sale.transactionCost,taxDue);
  if (accountQuote) plan.access?.commit(accountQuote);
  return { income, tax, paid: alreadyPaid + paid, grossWithdrawal: total(sources) };
}

/** Settle an eligible opening cash-only year without investment funding trials.
 * The caller has ruled out conversions. Flat-tax stress cases retain the full
 * planner's domain checks; pending sale losses also require the ordinary plan.
 */
export function tryAnnualCashFunding(ledger:AnnualLedger,lots:TaxableFundingAccount,income:AnnualIncome,
  context:AnnualTaxContext,required:number,policy:FundingPolicy,tradeTime:TradeTime):ReturnType<typeof commitAnnualFunding>|undefined {
  if(context.mode==="flat")return;
  if(!Number.isFinite(required)||required<0)throw new SettlementError("Invalid cash funding requirement");
  const preferredCash=Math.min(ledger.balance("cash"),Math.max(0,policy.priorityCash));
  if(required>preferredCash)return;
  const tax=calculateAnnualTax(income,context);
  const gross=Math.max(0,required-(-tax.portfolioSettlement));
  const net=gross-tax.portfolioSettlement;
  if(gross>0 && (gross>preferredCash || net<required || net-required>MONEY_TOLERANCE/10))return;
  const sale=lots.prepareSale(tradeTime),zero=sale.quote(0);
  if(zero.shortTermGains!==0 || zero.longTermGains!==0 || zero.transactionCost!==0 || zero.grossSold!==0)return;
  sale.commit(0);
  const paid=tax.portfolioSettlement;
  if(paid!==0)ledger.external("cash",-paid,"tax");
  return {income,tax,paid,grossWithdrawal:gross};
}
