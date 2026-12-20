import {
  TaxableLotTracker,
  type PreparedSale,
  type SalesStrategy,
  type TaxSaleQuote,
} from "./portfolio";
import {tradeTimeCode,type TradeTime} from "./tradeDate";
import {prepareTradingCostModel,type TradingCostModel} from "./transactionCosts";

export interface AssetPositions {
  equity: number;
  bonds: number;
}
export type InvestedAsset = keyof AssetPositions;
const amount = (value: number) => {
  if (!Number.isFinite(value) || value < 0)
    throw new Error("Invalid asset amount");
};
const weight = (value: number) => {
  if (!Number.isFinite(value) || value < 0 || value > 1)
    throw new Error("Invalid equity target");
};
const year = (value: number, last = 0) => {
  if (!Number.isInteger(value) || value < last || value > 125)
    throw new Error("Invalid or backward allocation year");
};
const sumSales = (a: TaxSaleQuote, b: TaxSaleQuote): TaxSaleQuote => ({
  grossSold: a.grossSold + b.grossSold,
  netProceeds: a.netProceeds + b.netProceeds,
  transactionCost: a.transactionCost + b.transactionCost,
  realizedGains: a.realizedGains + b.realizedGains,
  realizedLosses: a.realizedLosses + b.realizedLosses,
  shortTermGains: a.shortTermGains + b.shortTermGains,
  longTermGains: a.longTermGains + b.longTermGains,
});
const NO_SALE:Readonly<TaxSaleQuote>=Object.freeze({grossSold:0,netProceeds:0,transactionCost:0,realizedGains:0,realizedLosses:0,shortTermGains:0,longTermGains:0});
const NO_COSTS=prepareTradingCostModel();

/** Sales reduce overweight assets before introducing a new target deviation. */
export function allocationSale(
  positions: AssetPositions,
  gross: number,
  equityTarget: number,
): AssetPositions {
  amount(positions.equity);
  amount(positions.bonds);
  amount(gross);
  weight(equityTarget);
  const total = positions.equity + positions.bonds;
  amount(total);
  return allocationSaleUnchecked(positions, gross, equityTarget);
}
/** Positions/target are immutable and validated when preparing an account curve. */
function allocationSaleUnchecked(
  positions: AssetPositions,
  gross: number,
  equityTarget: number,
): AssetPositions {
  const total = positions.equity + positions.bonds;
  const actual = Math.min(gross, total);
  const equity = Math.min(
    positions.equity,
    actual,
    Math.max(
      0,
      actual - positions.bonds,
      positions.equity - equityTarget * (total - actual),
    ),
  );
  return {
    equity,
    bonds: Math.min(positions.bonds, Math.max(0, actual - equity)),
  };
}

/** Equity/bond holdings inside one retirement or HSA account; cash is separate. */
export class TwoAssetHoldings {
  private equity = 0;
  private bonds = 0;
  constructor(total: number, equityTarget: number) {
    this.reset(total, equityTarget);
  }
  reset(total: number, equityTarget: number) {
    amount(total);
    weight(equityTarget);
    this.equity = total * equityTarget;
    this.bonds = total - this.equity;
  }
  snapshot(): Readonly<AssetPositions> {
    return Object.freeze({ equity: this.equity, bonds: this.bonds });
  }
  getTotalValue() {
    return this.equity + this.bonds;
  }
  /** New money buys underweight holdings; it does not require selling. */
  contribute(deposit: number, equityTarget: number) {
    amount(deposit);
    weight(equityTarget);
    const total = this.getTotalValue() + deposit;
    amount(total);
    const equity = Math.min(
      deposit,
      Math.max(0, total * equityTarget - this.equity),
    );
    this.equity += equity;
    this.bonds += deposit - equity;
  }
  withdraw(gross: number, equityTarget: number): Readonly<AssetPositions> {
    if (gross > this.getTotalValue())
      throw new Error("Allocation withdrawal exceeds value");
    const sold = allocationSale(this.snapshot(), gross, equityTarget);
    this.equity -= sold.equity;
    this.bonds -= sold.bonds;
    return Object.freeze(sold);
  }
  applyGrowth(equityFactor: number, bondFactor: number) {
    amount(equityFactor);
    amount(bondFactor);
    const equity = this.equity * equityFactor,
      bonds = this.bonds * bondFactor;
    amount(equity);
    amount(bonds);
    amount(equity + bonds);
    this.equity = equity;
    this.bonds = bonds;
  }
  rebalance(equityTarget: number): number {
    weight(equityTarget);
    const total = this.getTotalValue(),
      equity = total * equityTarget;
    const trade = Math.abs(equity - this.equity);
    this.equity = equity;
    this.bonds = total - equity;
    return trade;
  }
}

export interface AllocationRebalanceQuote {
  tradeDate:string|null;
  targetEquity: number;
  sellAsset: InvestedAsset | null;
  buyAsset: InvestedAsset | null;
  sold: number;
  purchased: number;
  transactionCost: number;
  purchaseCost:number;
  basisAdded:number;
  sale: Readonly<TaxSaleQuote>;
}

/**
 * Two independent asset prices and lot books. Allocation selects the asset;
 * HIFO/FIFO/etc selects lots within that asset, never across unlike instruments.
 * Initial holdings use the supplied aggregate basis assumption in each asset.
 * Calendar mode uses explicit annual trade boundaries. Proportional brokerage
 * purchase/sale expenses affect basis and proceeds; wash-sale matching is separate.
 */
export class TwoAssetTaxableAccount {
  private readonly equityLots = new TaxableLotTracker(0);
  private readonly bondLots = new TaxableLotTracker(0);
  private equityTarget = 1;
  private revision = 0;
  private lastYear = 0;
  private dated=false;
  private equityPrice = 1;
  private bondPrice = 1;
  private costs:Readonly<TradingCostModel>=NO_COSTS;
  constructor(
    total: number,
    basisRatio: number,
    purchaseYear: TradeTime,
    equityTarget: number,
    purchaseRate=0,saleRate=0,aggregateLongTerm=false,
  ) {
    this.reset(total, basisRatio, purchaseYear, equityTarget,purchaseRate,saleRate,aggregateLongTerm);
  }
  reset(
    total: number,
    basisRatio: number,
    purchaseYear: TradeTime,
    equityTarget: number,
    purchaseRate=0,saleRate=0,aggregateLongTerm=false,
  ) {
    amount(total);
    amount(basisRatio);
    amount(total * basisRatio);
    weight(equityTarget);
    const dated=typeof purchaseYear!=="number",purchase=tradeTimeCode(purchaseYear,dated);
    const costs=this.costs.purchaseRate===purchaseRate && this.costs.saleRate===saleRate
      ? this.costs : prepareTradingCostModel(purchaseRate,saleRate);
    const equity = total * equityTarget;
    this.equityLots.reset(equity, basisRatio, purchaseYear,aggregateLongTerm);
    this.bondLots.reset(total - equity, basisRatio, purchaseYear,aggregateLongTerm);
    this.equityTarget = equityTarget;
    this.costs=costs;
    this.dated=dated;this.lastYear = dated ? purchase : 0;
    this.equityPrice = this.bondPrice = 1;
    this.revision++;
  }
  positions(): Readonly<AssetPositions> {
    return Object.freeze({
      equity: this.equityLots.getTotalValue(),
      bonds: this.bondLots.getTotalValue(),
    });
  }
  getTotalValue() {
    return this.equityLots.getTotalValue() + this.bondLots.getTotalValue();
  }
  getTotalBasis() {
    return this.equityLots.getTotalBasis() + this.bondLots.getTotalBasis();
  }
  /** Reinvested income is part of supplied total returns, never additional wealth. */
  reinvestAnnualIncome(equityAmount:number,bondAmount:number,currentYear:TradeTime) {
    amount(equityAmount);amount(bondAmount);const code=this.checkTime(currentYear);
    const equity=Math.min(equityAmount,this.equityLots.getTotalValue()),bonds=Math.min(bondAmount,this.bondLots.getTotalValue());
    this.equityLots.assertReinvestedBasis(equity,currentYear);this.bondLots.assertReinvestedBasis(bonds,currentYear);
    this.equityLots.addReinvestedBasis(equity,currentYear);this.bondLots.addReinvestedBasis(bonds,currentYear);
    this.lastYear=code;this.revision++;return {qualifiedDividends:equity,bondInterest:bonds};
  }
  getNetUnrealizedGain() {
    return this.getTotalValue() - this.getTotalBasis();
  }
  hasRecognizedLoss() {
    return (
      this.equityLots.hasRecognizedLoss() || this.bondLots.hasRecognizedLoss()
    );
  }
  setTargetEquity(equityTarget: number) {
    weight(equityTarget);
    this.equityTarget = equityTarget;
    this.revision++;
  }
  private checkPurchase(equity: number, bonds: number) {
    amount((this.equityLots.getTotalValue() + equity) / this.equityPrice);
    amount((this.bondLots.getTotalValue() + bonds) / this.bondPrice);
    amount(this.getTotalValue() + equity + bonds);
    amount(this.getTotalBasis() + equity + bonds);
  }
  private checkTime(time:TradeTime):number {
    const code=tradeTimeCode(time,this.dated,true);
    if(this.dated) {if(code<this.lastYear) throw new Error("Invalid or backward allocation date");}
    else year(code,this.lastYear);
    return code;
  }
  addContribution(deposit: number, currentYear: TradeTime) {
    amount(deposit);
    const code=this.checkTime(currentYear);
    if (deposit === 0) {
      this.lastYear = code;
      this.revision++;
      return 0;
    }
    const purchase=this.costs.purchaseRate===0 ? null : this.costs.purchase(deposit);
    const purchased=purchase?.marketPurchased ?? deposit;
    const total = this.getTotalValue() + purchased;
    amount(total);
    const equity = Math.min(
      purchased,
      Math.max(0, total * this.equityTarget - this.equityLots.getTotalValue()),
    );
    const bonds = purchased - equity;
    const equityBasis=purchase ? deposit*(equity/purchased) : equity;
    const bondBasis=purchase ? deposit-equityBasis : bonds;
    amount(this.getTotalBasis()+deposit);
    this.checkPurchase(equity, bonds);
    this.equityLots.assertPurchase(equity,currentYear,equityBasis);
    this.bondLots.assertPurchase(bonds,currentYear,bondBasis);
    this.equityLots.addPurchase(equity, currentYear,equityBasis);
    this.bondLots.addPurchase(bonds, currentYear,bondBasis);
    this.lastYear = code;
    this.revision++;
    return purchase?.purchaseCost ?? 0;
  }
  applyMarketGrowth(
    equityFactor: number,
    bondFactor: number,
    currentYear: TradeTime,
  ) {
    amount(equityFactor);
    amount(bondFactor);
    const code=this.checkTime(currentYear);
    amount(this.equityPrice * equityFactor);
    amount(this.bondPrice * bondFactor);
    amount(
      this.equityLots.getTotalValue() * equityFactor +
        this.bondLots.getTotalValue() * bondFactor,
    );
    this.equityLots.applyGrowth(equityFactor, currentYear);
    this.bondLots.applyGrowth(bondFactor, currentYear);
    this.equityPrice = this.equityPrice * equityFactor || 1;
    this.bondPrice = this.bondPrice * bondFactor || 1;
    this.lastYear = code;
    this.revision++;
  }
  prepareSale(
    currentYear: TradeTime,
    strategy: SalesStrategy = "HIFO",
  ): PreparedSale {
    const code=this.checkTime(currentYear);
    const revision = this.revision,
      positions = this.positions(),
      target = this.equityTarget;
    const equity = this.equityLots.prepareSale(currentYear, strategy,this.costs.saleRate),
      bonds = this.bondLots.prepareSale(currentYear, strategy,this.costs.saleRate);
    const zero = Object.freeze(sumSales(equity.quote(0), bonds.quote(0)));
    let lastGross=-1,lastQuote:Readonly<TaxSaleQuote>|undefined;
    const split = (gross: number) => {
      if (revision !== this.revision)
        throw new Error("Stale allocation sale quote");
      amount(gross);
      return allocationSaleUnchecked(positions, gross, target);
    };
    return {
      quote: (gross) => {
        if(revision!==this.revision) throw new Error("Stale allocation sale quote");
        amount(gross);
        if (gross === 0) return zero;
        if(gross===lastGross) return lastQuote!;
        const sold = allocationSaleUnchecked(positions,gross,target);
        lastGross=gross;
        return lastQuote=Object.freeze(
          sumSales(equity.quote(sold.equity), bonds.quote(sold.bonds)),
        );
      },
      commit: (gross) => {
        const sold = split(gross);
        // Check both revisions before either asset can change.
        equity.quote(sold.equity);
        bonds.quote(sold.bonds);
        const result=gross===0 ? zero : gross===lastGross ? lastQuote! : Object.freeze(sumSales(equity.quote(sold.equity),bonds.quote(sold.bonds)));
        equity.commit(sold.equity);bonds.commit(sold.bonds);
        this.lastYear = code;
        this.revision++;
        return result;
      },
    };
  }
  sellForCash(
    gross: number,
    strategy: SalesStrategy,
    currentYear: TradeTime,
  ): TaxSaleQuote {
    return this.prepareSale(currentYear, strategy).commit(gross);
  }
  prepareRebalance(equityTarget: number, currentYear: TradeTime) {
    weight(equityTarget);
    const code=this.checkTime(currentYear);
    const revision = this.revision,
      positions = this.positions();
    const delta = positions.equity - this.getTotalValue() * equityTarget;
    const costed=this.costs.purchaseRate===0 && this.costs.saleRate===0 ? null : this.costs.rebalance(positions,equityTarget);
    // An already balanced account creates no trade or basis change. Preserve
    // the slower recognition path when a total loss still needs reporting.
    if(delta===0 && !this.hasRecognizedLoss()) {
      const quote:Readonly<AllocationRebalanceQuote>=Object.freeze({tradeDate:typeof currentYear==="number" ? null : currentYear.iso,targetEquity:equityTarget,
        sellAsset:null,buyAsset:null,sold:0,purchased:0,transactionCost:0,purchaseCost:0,basisAdded:0,sale:NO_SALE});
      return {quote,commit:() => {
        if(revision!==this.revision) throw new Error("Stale allocation rebalance quote");
        this.equityTarget=equityTarget;this.lastYear=code;this.revision++;return quote;
      }};
    }
    const from: InvestedAsset | null =
      delta > 0 ? "equity" : delta < 0 ? "bonds" : null;
    const to: InvestedAsset | null =
      from === "equity" ? "bonds" : from === "bonds" ? "equity" : null;
    const equity = this.equityLots.prepareSale(currentYear,"HIFO",this.costs.saleRate),
      bonds = this.bondLots.prepareSale(currentYear,"HIFO",this.costs.saleRate);
    const sell = costed?.grossSold ?? Math.abs(delta),
      equitySold = from === "equity" ? sell : 0,
      bondSold = from === "bonds" ? sell : 0;
    const sale = Object.freeze(
      sumSales(equity.quote(equitySold), bonds.quote(bondSold)),
    );
    const purchase=this.costs.purchaseRate===0 ? null : this.costs.purchase(sale.netProceeds);
    const purchased=purchase?.marketPurchased ?? sale.netProceeds;
    const basisAdded=purchase?.basisAdded ?? sale.netProceeds;
    amount(this.getTotalBasis()+basisAdded);
    this.checkPurchase(to==="equity" ? purchased : 0,to==="bonds" ? purchased : 0);
    if(to==="equity") this.equityLots.assertPurchase(purchased,currentYear,basisAdded);
    if(to==="bonds") this.bondLots.assertPurchase(purchased,currentYear,basisAdded);
    const quote: Readonly<AllocationRebalanceQuote> = Object.freeze({
      tradeDate:typeof currentYear==="number" ? null : currentYear.iso,
      targetEquity: equityTarget,
      sellAsset: from,
      buyAsset: to,
      sold: sale.grossSold,
      purchased,
      transactionCost: sale.transactionCost+(purchase?.purchaseCost ?? 0),
      purchaseCost:purchase?.purchaseCost ?? 0,basisAdded,
      sale,
    });
    return {
      quote,
      commit: () => {
        if (revision !== this.revision)
          throw new Error("Stale allocation rebalance quote");
        equity.quote(equitySold);
        bonds.quote(bondSold);
        equity.commit(equitySold);
        bonds.commit(bondSold);
        if (to === "equity")
          this.equityLots.addPurchase(purchased, currentYear,basisAdded);
        if (to === "bonds")
          this.bondLots.addPurchase(purchased, currentYear,basisAdded);
        this.equityTarget = equityTarget;
        this.lastYear = code;
        this.revision++;
        return quote;
      },
    };
  }
  applyStepUpInBasis() {
    this.equityLots.applyStepUpInBasis();
    this.bondLots.applyStepUpInBasis();
    this.revision++;
  }
}
