import type {AssetPositions,AllocationRebalanceQuote,TwoAssetHoldings} from "./assetAllocation";
import type {PreparedSale,TaxSaleQuote} from "./portfolio";
import type {TradeTime} from "./tradeDate";

/** Retirement wrappers need one balance and allocation weight, rather than
 * separate asset books. Balanced wrappers share one annual growth factor.
 * Drifted terminal holdings still support underweight buys/overweight sales.
 */
export class ScalarAnnualHoldings implements Pick<TwoAssetHoldings,keyof TwoAssetHoldings> {
  private value=0;
  private weight=0;
  private target=0;
  private balanced=true;
  constructor(total:number,target:number){this.reset(total,target);}
  reset(total:number,target:number){this.value=total;this.weight=target;this.target=target;this.balanced=true;}
  snapshot():AssetPositions{const equity=this.value*this.weight;return {equity,bonds:this.value-equity};}
  getTotalValue(){return this.value;}
  contribute(deposit:number,target:number){
    if(this.balanced&&target===this.target){this.value+=deposit;return;}
    const equity=this.value*this.weight,total=this.value+deposit;
    const bought=Math.min(deposit,Math.max(0,total*target-equity));
    this.value=total;this.weight=total>0?(equity+bought)/total:target;this.balanced=false;
  }
  withdraw(gross:number,target:number):AssetPositions{
    const old=this.value;
    if(gross>=old){const sold=this.snapshot();this.value=0;this.weight=target;this.target=target;this.balanced=true;return sold;}
    if(this.balanced&&target===this.target){this.value-=gross;const equity=gross*target;return {equity,bonds:gross-equity};}
    const equity=old*this.weight,bonds=old-equity;
    const sold=Math.min(equity,gross,Math.max(0,gross-bonds,equity-target*(old-gross)));
    this.value-=gross;this.weight=(equity-sold)/this.value;this.balanced=false;
    return {equity:sold,bonds:gross-sold};
  }
  applyGrowth(equityFactor:number,bondFactor:number,sharedFactor?:number){
    const factor=this.balanced&&sharedFactor!==undefined?sharedFactor:this.weight*equityFactor+(1-this.weight)*bondFactor;
    this.value*=factor;this.weight=factor>0?this.weight*equityFactor/factor:this.target;this.balanced=false;
  }
  rebalance(target:number){const turnover=this.value*Math.abs(target-this.weight);this.weight=target;this.target=target;this.balanced=true;return turnover;}
}

/** Private annual planning books. Inputs and chronology are validated by the
 * runner. Each asset has one aggregate long-term basis, matching the planner's
 * stated assumption; per-lot prices, quote freezing and civil-date parsing add
 * no information to these annual aggregate holdings.
 */
export class AnnualHoldings implements Pick<TwoAssetHoldings,keyof TwoAssetHoldings> {
  protected equity=0;
  protected bonds=0;
  constructor(total:number,target:number){this.reset(total,target);}
  reset(total:number,target:number){this.equity=total*target;this.bonds=total-this.equity;}
  snapshot():AssetPositions{return {equity:this.equity,bonds:this.bonds};}
  getTotalValue(){return this.equity+this.bonds;}
  contribute(deposit:number,target:number){
    const equity=Math.min(deposit,Math.max(0,(this.getTotalValue()+deposit)*target-this.equity));
    this.equity+=equity;this.bonds+=deposit-equity;
  }
  protected saleEquity(gross:number,target:number){
    return Math.min(this.equity,gross,Math.max(0,gross-this.bonds,this.equity-target*(this.getTotalValue()-gross)));
  }
  withdraw(gross:number,target:number):AssetPositions{
    const total=this.getTotalValue();
    if(gross>=total){const sold=this.snapshot();this.equity=0;this.bonds=0;return sold;}
    const equity=this.saleEquity(gross,target),bonds=Math.min(this.bonds,Math.max(0,gross-equity));
    this.equity-=equity;this.bonds-=bonds;return {equity,bonds};
  }
  applyGrowth(equityFactor:number,bondFactor:number){this.equity*=equityFactor;this.bonds*=bondFactor;}
  rebalance(target:number){const total=this.getTotalValue(),equity=total*target,trade=Math.abs(equity-this.equity);this.equity=equity;this.bonds=total-equity;return trade;}
}

export class AnnualTaxableHoldings extends AnnualHoldings {
  private equityBasis=0;
  private bondBasis=0;
  private target=1;
  private pendingLoss=0;
  constructor(total:number,basisRatio:number,target:number){super(0,target);this.restart(total,basisRatio,target);}
  restart(total:number,basisRatio:number,target:number){
    super.reset(total,target);this.target=target;this.equityBasis=this.equity*basisRatio;this.bondBasis=this.bonds*basisRatio;this.pendingLoss=0;
  }
  positions(){return this.snapshot();}
  getTotalBasis(){return this.equityBasis+this.bondBasis;}
  getNetUnrealizedGain(){return this.getTotalValue()-this.getTotalBasis();}
  hasRecognizedLoss(){return this.pendingLoss>0;}
  setTargetEquity(target:number){this.target=target;}
  addContribution(deposit:number,_date:TradeTime){
    const before=this.equity;super.contribute(deposit,this.target);
    this.equityBasis+=this.equity-before;this.bondBasis+=deposit-(this.equity-before);return 0;
  }
  prepareSale(_date:TradeTime,_strategy="HIFO"):PreparedSale {
    const equity=this.equity,bonds=this.bonds,total=equity+bonds,target=this.target;
    const equityBasis=this.equityBasis,bondBasis=this.bondBasis;
    const equityRatio=equity>0?equityBasis/equity:0,bondRatio=bonds>0?bondBasis/bonds:0,loss=this.pendingLoss;
    const split=(gross:number)=>Math.min(equity,gross,Math.max(0,gross-bonds,equity-target*(total-gross)));
    const quote=(requested:number):TaxSaleQuote=>{
      if(requested>=total){const gain=total-equityBasis-bondBasis-loss;return {grossSold:total,netProceeds:total,transactionCost:0,realizedGains:Math.max(0,gain),realizedLosses:Math.max(0,-gain),shortTermGains:0,longTermGains:gain};}
      const gross=Math.min(requested,total),e=split(gross),b=Math.min(bonds,Math.max(0,gross-e));
      const gain=e*(1-equityRatio)+b*(1-bondRatio)-loss;
      return {grossSold:e+b,netProceeds:e+b,transactionCost:0,realizedGains:Math.max(0,gain),realizedLosses:Math.max(0,-gain),shortTermGains:0,longTermGains:gain};
    };
    return {quote,commit:(requested:number)=>{
      if(requested>=total){const result=quote(requested);this.equity=0;this.bonds=0;this.equityBasis=0;this.bondBasis=0;this.pendingLoss=0;return result;}
      const result=quote(requested),e=split(result.grossSold),b=result.grossSold-e;
      this.equity=Math.max(0,equity-e);this.bonds=Math.max(0,bonds-b);
      this.equityBasis=this.equity===0?0:Math.max(0,this.equityBasis-e*equityRatio);
      this.bondBasis=this.bonds===0?0:Math.max(0,this.bondBasis-b*bondRatio);
      this.pendingLoss=0;return result;
    }};
  }
  sellForCash(gross:number,strategy:string,date:TradeTime){return this.prepareSale(date,strategy).commit(gross);}
  applyMarketGrowth(equityFactor:number,bondFactor:number,_date:TradeTime){
    super.applyGrowth(equityFactor,bondFactor);
    if(this.equity===0){this.pendingLoss+=this.equityBasis;this.equityBasis=0;}
    if(this.bonds===0){this.pendingLoss+=this.bondBasis;this.bondBasis=0;}
  }
  reinvestAnnualIncome(equity:number,bonds:number,_date:TradeTime){
    const qualifiedDividends=Math.min(equity,this.equity),bondInterest=Math.min(bonds,this.bonds);
    this.equityBasis+=qualifiedDividends;this.bondBasis+=bondInterest;return {qualifiedDividends,bondInterest};
  }
  prepareRebalance(target:number,date:TradeTime){
    const total=this.getTotalValue(),delta=this.equity-total*target,sold=Math.abs(delta);
    const from=delta>0?"equity":delta<0?"bonds":null,to=from==="equity"?"bonds":from==="bonds"?"equity":null;
    const ratio=from==="equity"?(this.equity>0?this.equityBasis/this.equity:0):(this.bonds>0?this.bondBasis/this.bonds:0);
    const gain=sold*(1-ratio)-this.pendingLoss;
    const sale:TaxSaleQuote={grossSold:sold,netProceeds:sold,transactionCost:0,realizedGains:Math.max(0,gain),realizedLosses:Math.max(0,-gain),shortTermGains:0,longTermGains:gain};
    const quote:AllocationRebalanceQuote={tradeDate:typeof date==="number"?null:date.iso,targetEquity:target,sellAsset:from,buyAsset:to,sold,purchased:sold,transactionCost:0,purchaseCost:0,basisAdded:sold,sale};
    return {quote,commit:()=>{
      if(from==="equity"){this.equityBasis=Math.max(0,this.equityBasis-sold*ratio);this.bondBasis+=sold;}
      if(from==="bonds"){this.bondBasis=Math.max(0,this.bondBasis-sold*ratio);this.equityBasis+=sold;}
      super.rebalance(target);if(this.equity===0)this.equityBasis=0;if(this.bonds===0)this.bondBasis=0;
      this.target=target;this.pendingLoss=0;return quote;
    }};
  }
  applyStepUpInBasis(){this.equityBasis=this.equity;this.bondBasis=this.bonds;this.pendingLoss=0;}
}
