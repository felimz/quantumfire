import type { AssetPositions, InvestedAsset } from "./assetAllocation";

export class TradingCostError extends Error {
  readonly code = "INVALID_TRADING_COST";
}
export interface PurchaseCostQuote {
  cashSpent: number;
  marketPurchased: number;
  purchaseCost: number;
  basisAdded: number;
}
export interface SaleCostQuote {
  grossSold: number;
  netProceeds: number;
  saleCost: number;
  basisSold: number;
  recognizedGain: number;
}
export interface RebalanceCostQuote {
  sellAsset: InvestedAsset | null;
  buyAsset: InvestedAsset | null;
  grossSold: number;
  netProceeds: number;
  marketPurchased: number;
  saleCost: number;
  purchaseCost: number;
  totalCost: number;
  basisAdded: number;
  closing: Readonly<AssetPositions>;
}
export interface TradingCostModel {
  readonly purchaseRate: number;
  readonly saleRate: number;
  purchase(cashSpent: number): Readonly<PurchaseCostQuote>;
  sale(grossSold: number, basisSold: number): Readonly<SaleCostQuote>;
  rebalance(positions: Readonly<AssetPositions>, targetEquity: number): Readonly<RebalanceCostQuote>;
}
const amount = (value: number) => {
  if (!Number.isFinite(value) || value < 0)
    throw new TradingCostError("Trade amounts must be nonnegative and finite");
};

/**
 * Pure proportional transaction-cost arithmetic used by brokerage account funding.
 * Rates apply to market notional. Purchase costs enter basis; sale costs reduce
 * proceeds. Fixed charges, execution slippage and wash-sale matching are separate.
 * No broker-specific rate or retirement-distribution tax treatment is inferred.
 */
export function prepareTradingCostModel(purchaseRate = 0, saleRate = 0): Readonly<TradingCostModel> {
  amount(purchaseRate);
  amount(saleRate);
  if (saleRate >= 1)
    throw new TradingCostError("A self-funded sale requires a cost rate below one");
  const purchaseDivisor = 1 + purchaseRate;
  const purchasePerSold = (1 - saleRate) / purchaseDivisor;
  if (!Number.isFinite(purchaseDivisor) || purchasePerSold <= 0)
    throw new TradingCostError("Trading-cost ratio cannot be represented");

  const purchase = (cashSpent: number): Readonly<PurchaseCostQuote> => {
    amount(cashSpent);
    const marketPurchased = cashSpent / purchaseDivisor;
    if (cashSpent > 0 && marketPurchased === 0)
      throw new TradingCostError("Purchase notional underflow");
    return Object.freeze({
      cashSpent,
      marketPurchased,
      purchaseCost: cashSpent - marketPurchased,
      basisAdded: cashSpent,
    });
  };
  const proceeds = (grossSold: number) => {
    amount(grossSold);
    const saleCost = grossSold * saleRate;
    const netProceeds = grossSold - saleCost;
    if (grossSold > 0 && netProceeds === 0)
      throw new TradingCostError("Sale proceeds underflow");
    return { grossSold, saleCost, netProceeds };
  };
  const sale = (grossSold: number, basisSold: number): Readonly<SaleCostQuote> => {
    amount(basisSold);
    const cash = proceeds(grossSold);
    return Object.freeze({ ...cash, basisSold, recognizedGain: cash.netProceeds - basisSold });
  };
  const rebalance = (
    positions: Readonly<AssetPositions>, targetEquity: number,
  ): Readonly<RebalanceCostQuote> => {
    const equity = positions.equity, bonds = positions.bonds;
    amount(equity); amount(bonds);
    const total = equity + bonds;
    amount(total);
    if (!Number.isFinite(targetEquity) || targetEquity < 0 || targetEquity > 1)
      throw new TradingCostError("Invalid rebalance equity target");
    const delta = equity - total * targetEquity;
    if (delta === 0) return Object.freeze({
      sellAsset: null, buyAsset: null, grossSold: 0, netProceeds: 0,
      marketPurchased: 0, saleCost: 0, purchaseCost: 0, totalCost: 0, basisAdded: 0,
      closing: Object.freeze({ equity, bonds }),
    });
    const sellAsset = delta > 0 ? "equity" : "bonds";
    const buyAsset = sellAsset === "equity" ? "bonds" : "equity";
    // Closing wealth is reduced by both legs' costs, so the old zero-cost
    // imbalance is not the correct gross sale when a cost rate is nonzero.
    const divisor = delta > 0
      ? 1 - targetEquity + targetEquity * purchasePerSold
      : targetEquity + (1 - targetEquity) * purchasePerSold;
    const requestedSale = Math.abs(delta) / divisor;
    amount(requestedSale);
    const grossSold = Math.min(requestedSale, positions[sellAsset]);
    const disposed = proceeds(grossSold), acquired = purchase(disposed.netProceeds);
    const closing = Object.freeze(sellAsset === "equity"
      ? { equity: equity - grossSold, bonds: bonds + acquired.marketPurchased }
      : { equity: equity + acquired.marketPurchased, bonds: bonds - grossSold });
    amount(closing.equity); amount(closing.bonds);
    return Object.freeze({
      sellAsset, buyAsset, grossSold, netProceeds: disposed.netProceeds,
      marketPurchased: acquired.marketPurchased, saleCost: disposed.saleCost,
      purchaseCost: acquired.purchaseCost,
      totalCost: disposed.saleCost + acquired.purchaseCost,
      basisAdded: acquired.basisAdded, closing,
    });
  };
  return Object.freeze({ purchaseRate, saleRate, purchase, sale, rebalance });
}
