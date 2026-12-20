import {tradeTimeCode,isLongTermAtAnnualBoundary,type TradeTime} from "./tradeDate";
/** Production uses calendar-dated annual boundaries; numeric indices isolate legacy fixtures. */
export interface TaxLot { id: string; yearPurchased: number; shares: number; costBasisPerShare: number }
export type SalesStrategy = "FIFO" | "LIFO" | "HIFO" | "LOFO";
export interface TaxSaleQuote {
  grossSold: number; netProceeds: number; transactionCost: number;
  realizedGains: number; realizedLosses: number;
  shortTermGains: number; longTermGains: number;
}
export interface PreparedSale { quote(target: number): TaxSaleQuote; commit(target: number): TaxSaleQuote }
export interface TaxableFundingAccount { getTotalValue():number; prepareSale(currentTime:TradeTime,strategy?:SalesStrategy):PreparedSale }
const nonnegative = (value: number) => { if (!Number.isFinite(value) || value < 0) throw new Error("Invalid lot value"); };
const ZERO_TAX_SALE:Readonly<TaxSaleQuote>=Object.freeze({grossSold:0,netProceeds:0,transactionCost:0,realizedGains:0,realizedLosses:0,shortTermGains:0,longTermGains:0});

export class TaxableLotTracker {
  private static readonly MAX_LOTS = 500;
  private _shares = new Float64Array(TaxableLotTracker.MAX_LOTS);
  private _costBasisPerShare = new Float64Array(TaxableLotTracker.MAX_LOTS);
  private _yearPurchased = new Float64Array(TaxableLotTracker.MAX_LOTS);
  private _lotCount = 0;
  private _totalShares = 0;
  private totalBasis=0;
  private currentPricePerShare = 1;
  private version = 0;
  private pendingShortLoss = 0;
  private pendingLongLoss = 0;
  private dated=false;
  private aggregateLongTerm=false;
  private lastTime=-Infinity;

  constructor(initialValue: number, initialBasisAssumed = 0.7, initialPurchaseYear:TradeTime = -2, aggregateLongTerm=false) { this.reset(initialValue, initialBasisAssumed, initialPurchaseYear,aggregateLongTerm); }
  reset(initialValue: number, initialBasisAssumed = 0.7, initialPurchaseYear:TradeTime = -2, aggregateLongTerm=false): void {
    nonnegative(initialValue); nonnegative(initialBasisAssumed);
    nonnegative(initialValue*initialBasisAssumed);
    const dated=typeof initialPurchaseYear!=="number",purchase=tradeTimeCode(initialPurchaseYear,dated);
    this.dated=dated;
    this.aggregateLongTerm=aggregateLongTerm;
    this.lastTime=dated ? purchase : -Infinity;
    this.currentPricePerShare = 1;
    this.pendingShortLoss = this.pendingLongLoss = 0;
    this._lotCount = initialValue > 0 ? 1 : 0;
    this._totalShares = initialValue;
    this.totalBasis=initialValue*initialBasisAssumed;
    this._shares[0] = initialValue;
    this._costBasisPerShare[0] = initialBasisAssumed;
    this._yearPurchased[0] = purchase;
    this.version++;
  }
  getTotalValue(): number { return this._totalShares * this.currentPricePerShare; }
  hasRecognizedLoss(): boolean { return this.pendingShortLoss > 0 || this.pendingLongLoss > 0; }
  getTotalBasis(): number {
    return this.totalBasis;
  }
  /** Total-return NAV already includes reinvestment. Only aggregate tax basis changes. */
  assertReinvestedBasis(amount:number,currentTime:TradeTime):void {
    this.time(currentTime);nonnegative(amount);
    if(amount===0)return;
    if(!this.aggregateLongTerm||this._totalShares<=0||!Number.isFinite(this.totalBasis+amount)
      ||!Number.isFinite((this.totalBasis+amount)/this._totalShares))throw new Error("Reinvestment basis requires a finite aggregate holding");
  }
  addReinvestedBasis(amount:number,currentTime:TradeTime):void {
    this.assertReinvestedBasis(amount,currentTime);if(amount===0)return;
    this.totalBasis+=amount;this._costBasisPerShare[0]=this.totalBasis/this._totalShares;
    this.lastTime=this.time(currentTime);this.version++;
  }
  getTotalUnrealizedGains(): number {
    let gains = 0;
    for (let i = 0; i < this._lotCount; i++) gains += Math.max(0, this._shares[i] * (this.currentPricePerShare - this._costBasisPerShare[i]));
    return gains;
  }
  private longTerm(purchase:number,current:number):boolean {
    return this.aggregateLongTerm || (this.dated ? isLongTermAtAnnualBoundary(purchase,current) : current-purchase>1);
  }
  private time(time:TradeTime,allowInfinity=false):number {
    const code=tradeTimeCode(time,this.dated,true,allowInfinity);
    if(this.dated && code<this.lastTime) throw new Error("Backward dated lot transaction");
    return code;
  }
  applyGrowth(factor: number, currentTime:TradeTime = Infinity): void {
    nonnegative(factor);
    const currentYear=this.time(currentTime,true);
    const price = this.currentPricePerShare * factor;
    if (!Number.isFinite(price)) throw new Error("Nonfinite lot price");
    if (price === 0) {
      // Recognize a total loss here, retaining character. Later deposits cannot revive old shares.
      for (let i = 0; i < this._lotCount; i++) {
        const basis = this._shares[i] * this._costBasisPerShare[i];
        if (this.longTerm(this._yearPurchased[i],currentYear)) this.pendingLongLoss += basis;
        else this.pendingShortLoss += basis;
      }
      this._lotCount = this._totalShares = 0;
      this.totalBasis=0;
      this.currentPricePerShare = 1;
    } else this.currentPricePerShare = price;
    this.lastTime=currentYear;
    this.version++;
  }
  addContribution(amount: number, currentTime: TradeTime): void {
    // Legacy deposits have no acquisition cost. Explicit purchases carry their
    // cash basis separately from the market value acquired.
    this.time(currentTime);
    if(!Number.isFinite(amount)) throw new Error("Invalid contribution");
    if(amount<=0) return;
    this.addPurchase(amount,currentTime);
  }
  /** Preflight both asset books before a multi-asset purchase can mutate either. */
  assertPurchase(amount:number,currentTime:TradeTime,basisAdded=amount):void {
    this.time(currentTime);nonnegative(amount);nonnegative(basisAdded);
    if(amount===0) {if(basisAdded!==0) throw new Error("Basis requires purchased shares");return;}
    const shares=amount/this.currentPricePerShare;
    const unitBasis=basisAdded===amount ? this.currentPricePerShare : basisAdded/shares;
    if(shares===0 || !Number.isFinite(shares) || !Number.isFinite(unitBasis) ||
      !Number.isFinite(this._totalShares+shares) || !Number.isFinite(this.totalBasis+shares*unitBasis) || !Number.isFinite(this.getTotalValue()+amount))
      throw new Error("Nonfinite or unrepresentable lot shares or basis");
    if(this._lotCount<TaxableLotTracker.MAX_LOTS) return;
    for(let i=0;i<this._lotCount;i++) for(let j=i+1;j<this._lotCount;j++)
      if(this._yearPurchased[i]===this._yearPurchased[j] && this._costBasisPerShare[i]===this._costBasisPerShare[j]) return;
    throw new Error("Tax lot capacity exceeded; purchase years cannot be merged");
  }
  addPurchase(amount:number,currentTime:TradeTime,basisAdded=amount):void {
    const currentYear=this.time(currentTime);
    nonnegative(amount);nonnegative(basisAdded);
    if (amount === 0) {if(basisAdded!==0) throw new Error("Basis requires purchased shares");return;}
    const shares = amount / this.currentPricePerShare;
    const unitBasis=basisAdded===amount ? this.currentPricePerShare : basisAdded/shares;
    const basis=shares*unitBasis;
    if (shares===0 || !Number.isFinite(shares) || !Number.isFinite(unitBasis) || !Number.isFinite(this._totalShares+shares) || !Number.isFinite(this.totalBasis+basis) || !Number.isFinite(this.getTotalValue()+amount)) throw new Error("Nonfinite lot shares or basis");
    if(this.aggregateLongTerm) {
      // One weighted aggregate basis per asset; no simulated tax-lot selection.
      const totalShares=this._totalShares+shares,totalBasis=this.totalBasis+basis;
      this._shares[0]=totalShares;this._costBasisPerShare[0]=totalBasis/totalShares;
      this._yearPurchased[0]=currentYear;this._lotCount=1;
      this._totalShares=totalShares;this.totalBasis=totalBasis;
      this.lastTime=currentYear;this.version++;
      return;
    }
    if (this._lotCount >= TaxableLotTracker.MAX_LOTS) this.mergeSameYearLots();
    this._shares[this._lotCount] = shares;
    this._costBasisPerShare[this._lotCount] = unitBasis;
    this._yearPurchased[this._lotCount++] = currentYear;
    this._totalShares += shares;
    this.totalBasis+=basis; // Same ordered product/sum as the actual appended lot.
    this.lastTime=currentYear;
    this.version++;
  }
  private mergeSameYearLots(): void {
    for (let i = 0; i < this._lotCount; i++) {
      for (let j = i + 1; j < this._lotCount; j++) {
        if (this._yearPurchased[i] !== this._yearPurchased[j] || this._costBasisPerShare[i]!==this._costBasisPerShare[j]) continue;
        const shares = this._shares[i] + this._shares[j];
        this._shares[i] = shares; this._shares[j] = 0;
        this.compactLots(); return;
      }
    }
    throw new Error("Tax lot capacity exceeded; purchase years cannot be merged");
  }
  /** Pure O(log lots) trial quotes; version checks prevent stale commitment. */
  prepareSale(currentTime: TradeTime, strategy: SalesStrategy = "HIFO", saleRate=0): PreparedSale {
    const currentYear=this.time(currentTime,true);
    if(!Number.isFinite(saleRate) || saleRate<0 || saleRate>=1) throw new Error("Invalid sale cost rate");
    if (!["FIFO", "LIFO", "HIFO", "LOFO"].includes(strategy)) throw new Error("Invalid sale context");
    const version = this.version;
    let lastTarget=-1,lastQuote:TaxSaleQuote|undefined;
    let prepared:{order:number[];cash:number[];short:number[];long:number[];gains:number[];losses:number[]}|undefined;
    const curve=() => {
      if(prepared) return prepared;
      const order = Array.from({ length: this._lotCount }, (_, i) => i);
      order.sort((a, b) => strategy === "FIFO" ? this._yearPurchased[a] - this._yearPurchased[b] : strategy === "LIFO" ? this._yearPurchased[b] - this._yearPurchased[a] : strategy === "HIFO" ? this._costBasisPerShare[b] - this._costBasisPerShare[a] : this._costBasisPerShare[a] - this._costBasisPerShare[b]);
      const cash = [0], short = [-this.pendingShortLoss], long = [-this.pendingLongLoss], gains = [0], losses = [this.pendingShortLoss + this.pendingLongLoss];
      for (let k = 0; k < order.length; k++) {
        const i = order[k], value = this._shares[i] * this.currentPricePerShare;
        const gain = value - value*saleRate - this._shares[i] * this._costBasisPerShare[i];
        const isLong = this.longTerm(this._yearPurchased[i],currentYear);
        cash.push(cash[k] + value); short.push(short[k] + (isLong ? 0 : gain)); long.push(long[k] + (isLong ? gain : 0));
        gains.push(gains[k] + Math.max(0, gain)); losses.push(losses[k] + Math.max(0, -gain));
      }
      return prepared={order,cash,short,long,gains,losses};
    };
    const quote = (target: number): TaxSaleQuote => {
      nonnegative(target);
      if (version !== this.version) throw new Error("Stale tax sale quote");
      // Commit preflight often repeats the selected amount. The immutable
      // result may be reused only while this lot-book revision is unchanged.
      if(target===lastTarget) return lastQuote!;
      // Wage-only years often need no sale. Preserve recognized loss carry,
      // but defer lot sorting/prefix allocation until money is actually sold.
      if(target===0) return this.pendingShortLoss===0 && this.pendingLongLoss===0 ? ZERO_TAX_SALE : Object.freeze({grossSold:0,netProceeds:0,transactionCost:0,realizedGains:0,realizedLosses:this.pendingShortLoss+this.pendingLongLoss,
        shortTermGains:this.pendingShortLoss===0 ? 0 : -this.pendingShortLoss,longTermGains:this.pendingLongLoss===0 ? 0 : -this.pendingLongLoss});
      const {order,cash,short,long,gains,losses}=curve();
      const amount = Math.min(target, cash[order.length]);
      let low = 0, high = order.length;
      while (low < high) { const mid = Math.ceil((low + high) / 2); if (cash[mid] <= amount) low = mid; else high = mid - 1; }
      const fraction = low < order.length ? (amount - cash[low]) / (cash[low + 1] - cash[low]) : 0;
      const interpolate = (values: number[]) => values[low] + (low < order.length ? fraction * (values[low + 1] - values[low]) : 0);
      lastTarget=target;
      const transactionCost=amount*saleRate;
      return lastQuote=Object.freeze({ grossSold: amount, netProceeds:amount-transactionCost,transactionCost,realizedGains: interpolate(gains), realizedLosses: interpolate(losses), shortTermGains: interpolate(short), longTermGains: interpolate(long) });
    };
    return { quote, commit: target => {
      const result = quote(target);
      let remaining = result.grossSold;
      if(remaining>0) {
        const order=curve().order;
        for (let k=0;k<order.length;k++) {
          const i=order[k];
          const sale = Math.min(remaining, this._shares[i] * this.currentPricePerShare);
          this._shares[i] -= sale / this.currentPricePerShare;
          remaining -= sale;
          if (remaining <= 0) break;
        }
      }
      this.pendingShortLoss = this.pendingLongLoss = 0;
      this.lastTime=currentYear;
      this.compactLots(); this.version++;
      return result;
    } };
  }
  sellForCash(target: number, strategy: SalesStrategy = "HIFO", currentYear:TradeTime = Infinity): TaxSaleQuote {
    return this.prepareSale(currentYear, strategy).commit(target);
  }
  applyStepUpInBasis(): void {
    let basis=0;
    for (let i = 0; i < this._lotCount; i++) {
      this._costBasisPerShare[i] = this.currentPricePerShare;
      basis+=this._shares[i]*this._costBasisPerShare[i];
    }
    this.totalBasis=basis;
    this.version++;
  }
  private compactLots(): void {
    let write = 0, total = 0,basis=0;
    for (let read = 0; read < this._lotCount; read++) {
      if (this._shares[read] <= 0) continue;
      this._shares[write] = this._shares[read]; this._costBasisPerShare[write] = this._costBasisPerShare[read]; this._yearPurchased[write] = this._yearPurchased[read];
      total += this._shares[write];basis+=this._shares[write]*this._costBasisPerShare[write];write++;
    }
    this._lotCount = write; this._totalShares = total;this.totalBasis=basis;
  }
}
