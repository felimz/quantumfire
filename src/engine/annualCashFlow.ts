import { BRACKETS_INCOME, BRACKETS_LTCG, NIIT_RATE, NIIT_THRESHOLD_SINGLE } from "./taxEngine";
import type { AnnualTaxContext, AnnualTaxResult, WithdrawalAccessTax } from "./annualTax";
import type { AccountBalances } from "./ledger";
import type { TaxSaleQuote } from "./portfolio";
import { estimateCashFunding, SettlementError, type CashFundingSolution } from "./settlement";

/** A plan owns one immutable pair of income curves. Dollar bands are read in
 * each path's current CPI units; required distributions and gain fractions are
 * never borrowed from a deterministic path. These rates only seed funding.
 * The selected annual liability and any correction use the reference tax law.
 */
export class PlanTaxEstimates {
  private readonly ordinary = BRACKETS_INCOME.map(b => ({ ...b }));
  private readonly gains = BRACKETS_LTCG.map(b => ({ ...b }));

  withdrawalTax(base: AnnualTaxResult, context: AnnualTaxContext, sources: AccountBalances,
    sale: TaxSaleQuote, hsaNonmedical: number, access: WithdrawalAccessTax | undefined, socialSecurity: number): number {
    const ordinary = sources.deferred + hsaNonmedical + (access?.rothEarnings ?? 0) + Math.max(0,sale.shortTermGains);
    const gains = Math.max(0,sale.longTermGains);
    const midpoint = (base.taxableOrdinary + ordinary * .5) / context.bracketIndex;
    let incomeRate = this.ordinary[this.ordinary.length-1].rate;
    for (let i=0;i<this.ordinary.length;i++) if(midpoint<this.ordinary[i].max){incomeRate=this.ordinary[i].rate;break;}
    // Broad phase-in estimate. The actual SS inclusion and deduction cliffs
    // are verified by the funded endpoint, rather than optimized in trials.
    const ssRoom = Math.max(0,socialSecurity*.85-base.taxableSocialSecurity);
    const extraSS = Math.min(ssRoom,(ordinary+gains)*.85);
    const stack = (base.taxableOrdinary+base.taxableCapitalGains+ordinary+gains*.5)/context.bracketIndex;
    let gainsRate=this.gains[this.gains.length-1].rate;
    for(let i=0;i<this.gains.length;i++)if(stack<this.gains[i].max){gainsRate=this.gains[i].rate;break;}
    const deductionRoom=Math.max(0,base.deduction-base.adjustedGrossIncome);
    const ordinaryTax=Math.max(0,ordinary+extraSS-deductionRoom)*incomeRate;
    const gainsTax=Math.max(0,gains-Math.max(0,deductionRoom-ordinary-extraSS))*gainsRate;
    const niit=base.adjustedGrossIncome+ordinary+gains>NIIT_THRESHOLD_SINGLE ? gains*NIIT_RATE : 0;
    return ordinaryTax+gainsTax+niit+(access?.deferredAdditionalTax ?? 0)+(access?.rothAdditionalTax ?? 0)+
      (access?.hsaAdditionalTax ?? (context.age<65 ? hsaNonmedical*.2 : 0));
  }
}

/** One net annual cash requirement, a source-aware gross-up, then a verified
 * correction. A source/tax cliff can retain the prior bounded estimator; no
 * unverified tax estimate can fund spending or manufacture a shortfall.
 */
export function fundAnnualCashFlow(required:number,maximum:number,zero:number,estimatedTax:number,
  probe:number,evaluate:(gross:number)=>number,tolerance:number):CashFundingSolution {
  if(!Number.isFinite(required)||required<0||!Number.isFinite(maximum)||maximum<0||!Number.isFinite(zero)||
    !Number.isFinite(estimatedTax)||!Number.isFinite(probe)||probe<0||!Number.isFinite(tolerance)||tolerance<=0)
    throw new SettlementError("Invalid annual cash-flow estimate");
  if(zero>=required)return {netCash:zero,gross:0,funded:required,shortfall:0,iterations:0,exhausted:false};
  const need=required-zero;
  const netRate=Math.max(.1,Math.min(1,1-estimatedTax/Math.max(1,probe)));
  let gross=Math.min(maximum,need/netRate+tolerance*.1),cash=evaluate(gross),iterations=1;
  if(!Number.isFinite(cash))throw new SettlementError("Nonfinite annual cash-flow evaluation");
  let fundedGross=cash>=required?gross:NaN,fundedCash=cash;
  for(let correction=0;correction<2;correction++) {
    if(cash>=required && cash-required<=tolerance)
      return {netCash:cash,gross,funded:required,shortfall:0,iterations,exhausted:false};
    if(gross===maximum && cash<required)
      return {netCash:cash,gross,funded:Math.max(0,cash),shortfall:required-Math.max(0,cash),iterations,exhausted:true};
    const slope=Math.max(.05,(cash-zero)/Math.max(1,gross));
    gross=Math.min(maximum,Math.max(0,gross+(required-cash+tolerance*.1)/slope));
    cash=evaluate(gross);iterations++;
    if(!Number.isFinite(cash))throw new SettlementError("Nonfinite annual cash-flow evaluation");
    if(cash>=required && (!Number.isFinite(fundedGross)||gross<fundedGross)){fundedGross=gross;fundedCash=cash;}
  }
  if(Number.isFinite(fundedGross) && fundedCash-required<=tolerance*2)
    return {netCash:fundedCash,gross:fundedGross,funded:required,shortfall:0,iterations,exhausted:false};
  const fallback=estimateCashFunding(required,maximum,evaluate,tolerance,zero);
  return {...fallback,iterations:iterations+fallback.iterations};
}
