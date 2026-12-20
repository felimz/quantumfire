import { describe, it, expect } from "vitest";
import {
  allocationSale,
  TwoAssetHoldings,
  TwoAssetTaxableAccount,
} from "../assetAllocation";

describe("independent equity and bond allocation arithmetic", () => {
  it("applies distinct market factors to a half-equity account", () => {
    const account = new TwoAssetHoldings(1000, 0.5);
    account.applyGrowth(1.2, 0.9);
    expect(account.snapshot()).toEqual({ equity: 600, bonds: 450 });
    expect(account.rebalance(0.5)).toBe(75);
    expect(account.snapshot()).toEqual({ equity: 525, bonds: 525 });
  });
  it("uses contributions and draws to absorb an allocation imbalance", () => {
    const account = new TwoAssetHoldings(1000, 0.5);
    account.applyGrowth(1.2, 0.9);
    account.contribute(150, 0.5);
    expect(account.snapshot()).toEqual({ equity: 600, bonds: 600 });
    expect(account.withdraw(200, 0.5)).toEqual({ equity: 100, bonds: 100 });
    expect(account.snapshot()).toEqual({ equity: 500, bonds: 500 });
    expect(allocationSale({ equity: 600, bonds: 450 }, 150, 0.5)).toEqual({
      equity: 150,
      bonds: 0,
    });
  });
  it("handles single-asset targets, complete depletion and reuse", () => {
    for (const target of [0, 1]) {
      const account = new TwoAssetHoldings(1000, target);
      account.applyGrowth(1.2, 0.9);
      expect(account.getTotalValue()).toBe(target === 1 ? 1200 : 900);
      account.withdraw(account.getTotalValue(), target);
      expect(account.snapshot()).toEqual({ equity: 0, bonds: 0 });
      account.reset(1000, 0.5);
      expect(account.getTotalValue()).toBe(1000);
    }
  });
  it("rejects invalid growth, amounts and targets before changing holdings", () => {
    const account = new TwoAssetHoldings(1000, 0.5),
      before = account.snapshot();
    for (const bad of [NaN, Infinity, -1])
      expect(() => account.applyGrowth(1, bad)).toThrow();
    expect(() => account.withdraw(1001, 0.5)).toThrow();
    expect(() => account.contribute(100, 1.1)).toThrow();
    expect(account.snapshot()).toEqual(before);
  });
});

describe("tax-bearing allocation trades", () => {
  it("leaves balanced underwater basis intact and reports a later total loss exactly once", () => {
    const account=new TwoAssetTaxableAccount(1000,1,-2,1);
    account.applyMarketGrowth(0.5,1,0);
    const oldSale=account.prepareSale(0),unchanged=account.prepareRebalance(1,0);
    expect(unchanged.quote).toMatchObject({sold:0,purchased:0,sellAsset:null,buyAsset:null,
      sale:{realizedGains:0,realizedLosses:0,longTermGains:0}});
    unchanged.commit();
    expect(account.positions()).toEqual({equity:500,bonds:0});
    expect(account.getTotalBasis()).toBe(1000);
    expect(() => oldSale.commit(0)).toThrow("Stale");
    expect(() => unchanged.commit()).toThrow("Stale");
    account.applyMarketGrowth(0,1,1);
    const loss=account.prepareRebalance(1,1);
    expect(loss.quote.sale).toMatchObject({grossSold:0,realizedLosses:1000,longTermGains:-1000});
    loss.commit();
    expect(account.prepareRebalance(1,1).commit().sale).toMatchObject({realizedLosses:0,longTermGains:0});
    expect(account.getTotalValue()).toBe(0);
  });
  it("rebalances 600/450 to 525/525 with a separately recognized 12.50 gain", () => {
    const account = new TwoAssetTaxableAccount(1000, 1, -2, 0.5);
    account.applyMarketGrowth(1.2, 0.9, 0);
    const prepared = account.prepareRebalance(0.5, 0);
    expect(prepared.quote).toMatchObject({
      sellAsset: "equity",
      buyAsset: "bonds",
      sold: 75,
      purchased: 75,
      transactionCost: 0,
    });
    expect(prepared.quote.sale.longTermGains).toBeCloseTo(12.5, 8);
    expect(account.positions()).toEqual({ equity: 600, bonds: 450 });
    expect(account.getTotalBasis()).toBe(1000);
    prepared.commit();
    expect(account.positions()).toEqual({ equity: 525, bonds: 525 });
    expect(account.getTotalValue()).toBe(1050);
    expect(account.getTotalBasis()).toBeCloseTo(1012.5, 8);
    const liquidation = account.sellForCash(1050, "HIFO", 0);
    expect(liquidation.longTermGains).toBeCloseTo(37.5, 8);
    expect(liquidation.shortTermGains).toBe(0);
    expect(account.getTotalValue()).toBe(0);
  });
  it("buys the underweight asset with new money without a realized sale", () => {
    const account = new TwoAssetTaxableAccount(1000, 1, -2, 0.5);
    account.applyMarketGrowth(1.2, 0.9, 0);
    account.addContribution(150, 0);
    expect(account.positions()).toEqual({ equity: 600, bonds: 600 });
    expect(account.getTotalBasis()).toBe(1150);
    expect(account.prepareSale(0).quote(0)).toMatchObject({
      grossSold: 0,
      realizedGains: 0,
      realizedLosses: 0,
    });
  });
  it("funds draws from overweight assets before increasing deviation", () => {
    const account = new TwoAssetTaxableAccount(1000, 1, -2, 0.5);
    account.applyMarketGrowth(1.2, 0.9, 0);
    const sale = account.prepareSale(0);
    sale.quote(0);
    sale.quote(500);
    expect(sale.quote(150)).toMatchObject({
      grossSold: 150,
      shortTermGains: 0,
    });
    expect(sale.commit(150).longTermGains).toBeCloseTo(25, 8);
    expect(account.positions()).toEqual({ equity: 450, bonds: 450 });
    expect(() => sale.commit(1)).toThrow("Stale");
  });
  it("reconciles a balanced sale from two asset books", () => {
    const account = new TwoAssetTaxableAccount(1000, 0.7, -2, 0.5);
    const sold = account.sellForCash(200, "HIFO", 0);
    expect(sold.grossSold).toBe(200);
    expect(sold.longTermGains).toBeCloseTo(60, 8);
    expect(account.positions()).toEqual({ equity: 400, bonds: 400 });
    expect(account.getTotalBasis()).toBeCloseTo(560, 8);
  });
  it("selects lot order within each asset after an underweight deposit", () => {
    const account = new TwoAssetTaxableAccount(1000, 0.5, -2, 0.5);
    account.applyMarketGrowth(2, 1, 0);
    account.addContribution(500, 0);
    expect(account.positions()).toEqual({ equity: 1000, bonds: 1000 });
    // Sell $200 equity from the original $250/$1000 basis position: $150 gain.
    // HIFO's $200 bond draw uses new full-basis deposits; FIFO uses old 50% basis.
    const hifo = account.prepareSale(0, "HIFO"),
      fifo = account.prepareSale(0, "FIFO");
    expect(hifo.quote(400).longTermGains).toBeCloseTo(150, 8);
    expect(hifo.quote(400).shortTermGains).toBe(0);
    expect(fifo.quote(400).longTermGains).toBeCloseTo(250, 8);
    hifo.commit(400);
    expect(() => fifo.commit(400)).toThrow("Stale");
    expect(account.positions()).toEqual({ equity: 800, bonds: 800 });
  });
  it("recognizes a complete loss once without destroying the surviving asset", () => {
    const account = new TwoAssetTaxableAccount(1000, 1, -2, 0.5);
    account.applyMarketGrowth(0, 1, 0);
    expect(account.positions()).toEqual({ equity: 0, bonds: 500 });
    account.addContribution(100, 0);
    expect(account.positions()).toEqual({ equity: 100, bonds: 500 });
    expect(account.getTotalBasis()).toBe(600);
    expect(account.prepareSale(0).commit(0).longTermGains).toBe(-500);
    expect(account.prepareSale(0).quote(0).longTermGains).toBe(0);
    expect(account.getTotalValue()).toBe(600);
  });
  it("nets loss-bearing positions rather than taxing only positive embedded gains", () => {
    const account = new TwoAssetTaxableAccount(1000, 1.5, -2, 0.5);
    account.applyMarketGrowth(0.8, 0.9, 0);
    expect(account.getNetUnrealizedGain()).toBe(-650);
    const sold = account.sellForCash(100, "HIFO", 0);
    expect(sold.longTermGains).toBeCloseTo(-71.875, 8);
    expect(sold.realizedGains).toBe(0);
    expect(sold.realizedLosses).toBeCloseTo(71.875, 8);
  });
  it("rejects stale mixed sales and rebalances before either asset can change", () => {
    const account = new TwoAssetTaxableAccount(1000, 0.7, -2, 0.5);
    const sale = account.prepareSale(0),
      rebalance = account.prepareRebalance(0.25, 0);
    sale.quote(200);sale.quote(0);
    account.setTargetEquity(0.75);
    const before = account.positions(),
      basis = account.getTotalBasis();
    expect(() => sale.commit(200)).toThrow("Stale");
    expect(() => sale.quote(0)).toThrow("Stale");
    expect(() => sale.quote(200)).toThrow("Stale");
    expect(() => rebalance.commit()).toThrow("Stale");
    expect(account.positions()).toEqual(before);
    expect(account.getTotalBasis()).toBe(basis);
  });
  it("resets both asset books and invalidates quotes between paths", () => {
    const account = new TwoAssetTaxableAccount(1000, 0.7, -2, 0.5),
      sale = account.prepareSale(0);
    account.reset(2000, 1, -3, 0);
    expect(account.positions()).toEqual({ equity: 0, bonds: 2000 });
    expect(account.getTotalBasis()).toBe(2000);
    expect(() => sale.commit(100)).toThrow("Stale");
    account.applyStepUpInBasis();
    expect(account.getNetUnrealizedGain()).toBe(0);
  });
  it("rejects nonfinite, backward and unsupported transactions atomically", () => {
    const account = new TwoAssetTaxableAccount(1000, 0.7, -2, 0.5);
    account.applyMarketGrowth(1, 1, 1);
    const before = account.positions(),
      basis = account.getTotalBasis();
    expect(() => account.applyMarketGrowth(1, Infinity, 1)).toThrow();
    expect(() => account.addContribution(100, 0)).toThrow();
    expect(() => account.prepareRebalance(0.5, 1.5)).toThrow();
    expect(() => account.prepareSale(126)).toThrow();
    expect(() => account.prepareSale(1).quote(NaN)).toThrow();
    expect(account.positions()).toEqual(before);
    expect(account.getTotalBasis()).toBe(basis);
  });
});
