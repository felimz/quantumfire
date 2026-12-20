import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PARAMS } from "../defaults";
import { applyPlanningAssumptions, currentPlanningYear } from "../planningAssumptions";
import { parseScenarioQuery, serializeScenarioQuery } from "../../utils/url";
import { TaxableLotTracker } from "../../engine/portfolio";
import { prepareTradeDate } from "../../engine/tradeDate";

afterEach(() => vi.useRealTimers());

describe("annual retirement planning assumptions", () => {
  it("uses the requested cohort, income and precise nominal wage growth", () => {
    expect(DEFAULT_PARAMS.currentAge).toBe(currentPlanningYear()-1986);
    expect(DEFAULT_PARAMS.salary).toBe(183652);
    expect(DEFAULT_PARAMS.salaryGrowth).toBe(0.0375);
  });

  it("imports automatic single-filer deductions and fully invested cash without hiding principal", () => {
    const imported=parseScenarioQuery("?v=10&advancedTaxEnabled=false&federalTaxVariant=singleBasic2026&baseTaxBracketIndex=2&cashBufferEnabled=true&cashBuffer=1234&salary=183652&salaryGrowth=0.0375");
    expect(imported.issues).toEqual([]);
    expect(imported.params).toMatchObject({advancedTaxEnabled:true,federalTaxVariant:"singleAge2026",
      baseTaxBracketIndex:1,cashBufferEnabled:false,cashBuffer:1234,salary:183652,salaryGrowth:0.0375});
    const query=new URLSearchParams(serializeScenarioQuery(imported.params));
    expect(query.get("cashBuffer")).toBe("1234");
    for(const field of ["advancedTaxEnabled","federalTaxVariant","baseTaxBracketIndex","cashBufferEnabled"]) expect(query.has(field)).toBe(false);
    expect(imported.migrationNotice).toContain("no cash reserve");
  });

  it("derives the local current year on every new scenario, including after New Year", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2031, 11, 31, 23, 59, 59));
    expect(applyPlanningAssumptions(DEFAULT_PARAMS).baseTaxYear).toBe(2031);
    vi.setSystemTime(new Date(2032, 0, 1));
    expect(parseScenarioQuery("").params.baseTaxYear).toBe(2032);
    expect(currentPlanningYear()).toBe(2032);
  });

  it("replaces old calendar/basis/purchase choices and requests no birthday", () => {
    const original = { ...DEFAULT_PARAMS, baseTaxYear: 2050, taxable: 100000,
      taxDragBrokerage: 0.005, taxableBasisRatio: 0.9, taxablePurchaseYear: 2049, taxablePurchaseDate: "2049-02-01",
      accountHistory: { ...DEFAULT_PARAMS.accountHistory, birthMonthDay: { month: 1, day: 1 } } };
    const imported = parseScenarioQuery(`?v=8&baseTaxYear=2050&taxable=100000&taxableBasisRatio=0.9&taxablePurchaseYear=2049&taxablePurchaseDate=2049-02-01&taxDragBrokerage=0.005&accountHistory=${encodeURIComponent(JSON.stringify(original.accountHistory))}`);
    expect(imported.issues).toEqual([]);
    expect(imported.params).toMatchObject({ baseTaxYear: currentPlanningYear(), taxable: 100000,
      taxableBasisRatio: 0.5, taxableBasisSource: "assumedAggregate", taxablePurchaseDate: "", taxDragBrokerage: 0,
      accountHistory: { birthMonthDay: null } });
    expect(imported.migrationNotice).toContain("50% opening brokerage basis");
    const query = new URLSearchParams(serializeScenarioQuery(original));
    for (const field of ["baseTaxYear", "taxableBasisRatio", "taxableBasisSource", "taxablePurchaseYear", "taxablePurchaseDate", "taxDragBrokerage"])
      expect(query.has(field)).toBe(false);
    expect(original.accountHistory.birthMonthDay).toEqual({ month: 1, day: 1 });
  });

  it.each(["null", "[]", "1"])("invalid structured history %s still returns field errors", value => {
    expect(() => parseScenarioQuery(`?v=9&accountHistory=${value}`)).not.toThrow();
    expect(parseScenarioQuery(`?v=9&accountHistory=${value}`).issues.some(issue => issue.field === "accountHistory")).toBe(true);
  });

  it("tracks principal and growth as a weighted aggregate, with all realized gains long-term", () => {
    const date = prepareTradeDate("2026-01-01"), closing = prepareTradeDate("2026-12-31");
    const account = new TaxableLotTracker(1000, 0.5, date, true);
    account.addContribution(500, date); // Value 1500, principal 1000.
    account.applyGrowth(1.2, closing); // Value 1800, principal stays 1000.
    const sale = account.prepareSale(closing).commit(900);
    expect(sale).toMatchObject({ grossSold: 900, netProceeds: 900, shortTermGains: 0 });
    expect(sale.longTermGains).toBeCloseTo(400, 10); // Half the value sells half the basis (500).
    expect(account.getTotalValue()).toBeCloseTo(900, 10);
    expect(account.getTotalBasis()).toBeCloseTo(500, 10);
    account.addContribution(100, closing);
    expect(account.getTotalBasis()).toBeCloseTo(600, 10);
    expect(account.prepareSale(closing).quote(1000).longTermGains).toBeCloseTo(400, 10);
  });

  it("preserves aggregate loss basis and resets planning mode and stale quotes", () => {
    const date = prepareTradeDate("2026-01-01"), closing = prepareTradeDate("2026-12-31");
    const account = new TaxableLotTracker(1000, 0.5, date, true);
    account.applyGrowth(0.4, closing);
    const stale = account.prepareSale(closing);
    expect(stale.quote(400)).toMatchObject({ shortTermGains: 0, longTermGains: -100, realizedLosses: 100 });
    account.reset(1000, 0.5, date, true);
    expect(() => stale.commit(400)).toThrow("Stale");
    expect(account.prepareSale(date).quote(1000)).toMatchObject({ shortTermGains: 0, longTermGains: 500 });
  });
});
