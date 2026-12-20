import { describe, it, expect } from "vitest";
import { AnnualLedger, updateFundingHistory, type AccountBalances, type FundingHistory } from "../ledger";
import { createTimeline } from "../timeline";
const accounts = (cash: number): AccountBalances => ({ taxable: 0, deferred: 0, roth: 0, hsa: 0, cash });
const history: FundingHistory = { firstShortfallAge: null, shortfallYears: 0, totalShortfall: 0, firstDepletionAge: null };

describe("independent ledger fixtures", () => {
  it("reuses only closed periods while preserving earlier records and clearing annual totals",()=>{
    const periods=createTimeline(60,62,2026),ledger=new AnnualLedger(periods[0],accounts(100));
    expect(()=>ledger.restart(periods[1],accounts(40))).toThrow("Close");
    ledger.consume(60);const first=ledger.close(1),revision=ledger.getRevision();
    const opening=accounts(40);ledger.restart(periods[1],opening);opening.cash=999;
    ledger.consume(60);const second=ledger.close(1);
    expect(ledger.getRevision()).toBeGreaterThan(revision);
    expect(first.period.age).toBe(60);expect(first.closing.cash).toBe(40);
    expect(first.requirements[0].funded).toBe(60);
    expect(second.period.age).toBe(61);expect(second.closing.cash).toBe(0);
    expect(second.shortfall).toBe(20);expect(second.fundedConsumption).toBe(40);
    expect(second.externalOutflows).toBe(40);expect(second.conservationResidual).toBe(0);
  });
  it("batch totals reconcile deposits, transfers, returns, spending and tax without retaining details",()=>{
    const ledger=new AnnualLedger(createTimeline(65,66,2026)[0],{...accounts(1000),deferred:500},1,false);
    ledger.transfer("deferred","cash",100,"withdrawal");ledger.external("deferred",100,"contribution");
    ledger.investmentReturn("deferred",50);ledger.consume(200);ledger.external("cash",-50,"tax");
    ledger.recordTax(50,0,50);
    const totals=ledger.closeSummary(1.1);
    expect(totals).toMatchObject({openingWealth:1500,closingWealth:1400,investmentGain:50,externalInflows:100,
      externalOutflows:250,requiredConsumption:200,fundedConsumption:200,portfolioTaxPaid:50,unpaidTax:0,shortfall:0,conservationResidual:0});
    expect(totals.closingRealWealth).toBeCloseTo(1400/1.1,8);
    expect(()=>ledger.closeSummary(1.1)).toThrow("already closed");
  });
  it("R03: exactly two $60 periods on $100 produce a $20 final shortfall", () => {
    const periods = createTimeline(60, 62, 2026);
    expect(periods).toHaveLength(2);
    let opening = accounts(100), funding = history;
    const records = periods.map(period => {
      const ledger = new AnnualLedger(period, opening);
      ledger.consume(60);
      const record = ledger.close(1);
      opening = record.closing;
      funding = updateFundingHistory(funding, record);
      return record;
    });
    expect(records.map(record => record.fundedConsumption)).toEqual([60, 40]);
    expect(records.map(record => record.closingWealth)).toEqual([40, 0]);
    expect(funding).toMatchObject({ firstShortfallAge: 61, totalShortfall: 20, shortfallYears: 1 });
  });
  it("R03: fully funded exact final depletion succeeds", () => {
    const ledger = new AnnualLedger(createTimeline(60, 61, 2026)[0], accounts(60));
    ledger.consume(60);
    const result = updateFundingHistory(history, ledger.close(1));
    expect(result.firstShortfallAge).toBeNull();
    expect(result.firstDepletionAge).toBe(61);
  });
  it("R10: no investment assets and dependable income can fund consumption", () => {
    const ledger = new AnnualLedger(createTimeline(70, 71, 2026)[0], accounts(0));
    ledger.external("cash", 12000, "benefit");
    ledger.consume(10000);
    const record = ledger.close(1);
    expect(record).toMatchObject({ closingWealth: 2000, requiredConsumption: 10000, fundedConsumption: 10000, shortfall: 0, conservationResidual: 0 });
  });
  it("a shortfall persists despite inaccessible assets and a later recovery", () => {
    const first = new AnnualLedger(createTimeline(60, 62, 2026)[0], { ...accounts(0), hsa: 100000 });
    first.consume(1000);
    const record = first.close(1);
    const funding = updateFundingHistory(history, record);
    const next = new AnnualLedger(createTimeline(60, 62, 2026)[1], record.closing);
    next.external("cash", 5000, "pension"); next.consume(1000);
    expect(updateFundingHistory(funding, next.close(1))).toMatchObject({ firstShortfallAge: 60, shortfallYears: 1, totalShortfall: 1000 });
  });
  it("transfers conserve wealth and real conversion happens once", () => {
    const ledger = new AnnualLedger(createTimeline(60, 61, 2026)[0], { ...accounts(0), deferred: 100 });
    ledger.transfer("deferred", "roth", 40, "conversion");
    ledger.investmentReturn("roth", 4);
    const record = ledger.close(1.04);
    expect(record.closingWealth).toBe(104);
    expect(record.closingRealWealth).toBe(100);
    expect(record.conservationResidual).toBe(0);
  });
  it("rejects nonfinite amounts, overdraws and unreconciled observed balances", () => {
    const ledger = new AnnualLedger(createTimeline(60, 61, 2026)[0], accounts(100));
    expect(() => ledger.external("cash", NaN, "tax")).toThrow();
    expect(() => ledger.consume(Infinity)).toThrow();
    expect(() => ledger.transfer("cash", "roth", 101, "conversion")).toThrow();
    expect(() => ledger.close(1, accounts(99))).toThrow("Unreconciled");
  });
});
