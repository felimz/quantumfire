import { describe, expect, it } from "vitest";
import { prepareTradingCostModel } from "../transactionCosts";

describe("independent proportional trading-cost arithmetic", () => {
  it("includes acquisition cost in basis and subtracts selling cost from proceeds", () => {
    const costs = prepareTradingCostModel(0.01, 0.01);
    const purchase = costs.purchase(1010);
    expect(purchase).toEqual({ cashSpent: 1010, marketPurchased: 1000, purchaseCost: 10, basisAdded: 1010 });
    expect(costs.sale(1200, purchase.basisAdded)).toEqual({
      grossSold: 1200, netProceeds: 1188, saleCost: 12, basisSold: 1010, recognizedGain: 178,
    });
  });
  it("funds only 79.20 from 100 sold at 1% cost and 20% flat gain tax with zero basis", () => {
    const sale = prepareTradingCostModel(0, 0.01).sale(100, 0);
    expect(sale.saleCost).toBe(1);
    expect(sale.recognizedGain * 0.2).toBeCloseTo(19.8, 10);
    expect(sale.netProceeds - sale.recognizedGain * 0.2).toBeCloseTo(79.2, 10);
  });
  it.each([
    [{ equity: 600, bonds: 450 }, "equity", "bonds"],
    [{ equity: 450, bonds: 600 }, "bonds", "equity"],
  ] as const)("restores 50/50 after paying both trade legs for %j", (positions, sellAsset, buyAsset) => {
    const quote = prepareTradingCostModel(0.01, 0.01).rebalance(positions, 0.5);
    expect(quote).toMatchObject({ sellAsset, buyAsset });
    expect(quote.grossSold).toBeCloseTo(75.75, 8);
    expect(quote.marketPurchased).toBeCloseTo(74.25, 8);
    expect(quote.saleCost).toBeCloseTo(0.7575, 8);
    expect(quote.purchaseCost).toBeCloseTo(0.7425, 8);
    expect(quote.basisAdded).toBeCloseTo(74.9925, 8);
    expect(quote.totalCost).toBeCloseTo(1.5, 8);
    expect(quote.closing.equity).toBeCloseTo(524.25, 8);
    expect(quote.closing.bonds).toBeCloseTo(524.25, 8);
    expect(quote.closing.equity + quote.closing.bonds + quote.totalCost).toBeCloseTo(1050, 8);
  });
  it("preserves the zero-cost purchase, sale and rebalance amounts", () => {
    const costs = prepareTradingCostModel();
    expect(costs.purchase(1000)).toEqual({ cashSpent: 1000, marketPurchased: 1000, purchaseCost: 0, basisAdded: 1000 });
    expect(costs.sale(1200, 1000).recognizedGain).toBe(200);
    expect(costs.rebalance({ equity: 600, bonds: 450 }, 0.5)).toMatchObject({
      grossSold: 75, marketPurchased: 75, saleCost: 0, purchaseCost: 0, totalCost: 0,
      closing: { equity: 525, bonds: 525 },
    });
  });
  it.each([0, 1])("does not oversell when the equity target is %s", target => {
    const quote = prepareTradingCostModel(0.01, 0.01).rebalance({ equity: 600, bonds: 400 }, target);
    expect(quote.grossSold).toBe(target === 0 ? 600 : 400);
    expect(quote.closing.equity).toBeCloseTo(target === 0 ? 0 : 600 + 396 / 1.01, 8);
    expect(quote.closing.bonds).toBeCloseTo(target === 0 ? 400 + 594 / 1.01 : 0, 8);
    expect(quote.closing.equity + quote.closing.bonds + quote.totalCost).toBeCloseTo(1000, 8);
  });
  it("creates no fees for balanced or empty positions and snapshots the output", () => {
    const costs = prepareTradingCostModel(0.01, 0.01), positions = { equity: 500, bonds: 500 };
    const quote = costs.rebalance(positions, 0.5);
    expect(quote).toMatchObject({ sellAsset: null, buyAsset: null, grossSold: 0, totalCost: 0 });
    positions.equity = 0;
    expect(quote.closing).toEqual({ equity: 500, bonds: 500 });
    expect(Reflect.set(quote.closing, "equity", 0)).toBe(false);
    expect(costs.rebalance({ equity: 0, bonds: 0 }, 0.7).totalCost).toBe(0);
    expect(costs.purchase(0)).toMatchObject({ cashSpent: 0, marketPurchased: 0, basisAdded: 0 });
  });
  it("includes selling costs in a loss and allows a zero-proceeds disposition", () => {
    const costs = prepareTradingCostModel(0, 0.02);
    expect(costs.sale(500, 1000)).toMatchObject({ netProceeds: 490, saleCost: 10, recognizedGain: -510 });
    expect(costs.sale(0, 1000)).toMatchObject({ netProceeds: 0, saleCost: 0, recognizedGain: -1000 });
  });
  it("supports a purchase cost above notional without borrowing cash", () => {
    expect(prepareTradingCostModel(2, 0).purchase(300)).toEqual({
      cashSpent: 300, marketPurchased: 100, purchaseCost: 200, basisAdded: 300,
    });
  });
  it.each([[-1, 0], [NaN, 0], [Infinity, 0], [0, -1], [0, 1], [0, NaN], [0, Infinity]])(
    "rejects invalid purchase/sale rates %s/%s", (buy, sell) => {
      expect(() => prepareTradingCostModel(buy, sell)).toThrow();
    },
  );
  it("rejects invalid amounts, targets, overflow and underflow", () => {
    const costs = prepareTradingCostModel(0.01, 0.01);
    for (const bad of [-1, NaN, Infinity]) {
      expect(() => costs.purchase(bad)).toThrow();
      expect(() => costs.sale(100, bad)).toThrow();
    }
    expect(() => costs.rebalance({ equity: 1e308, bonds: 1e308 }, 0.5)).toThrow();
    expect(() => costs.rebalance({ equity: 500, bonds: 500 }, 1.1)).toThrow();
    expect(() => prepareTradingCostModel(Number.MAX_VALUE).purchase(1e-300)).toThrow("underflow");
    expect(() => prepareTradingCostModel(Number.MAX_VALUE, 1 - Number.EPSILON / 2)).toThrow("ratio");
  });
});
