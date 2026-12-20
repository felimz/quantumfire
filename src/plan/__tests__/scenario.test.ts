import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS } from "../defaults";
import { applyPlanningAssumptions, currentPlanningYear } from "../planningAssumptions";
import { MAX_RUN_BYTES, SCENARIO_VERSION, assertValidRun, estimateRunBytes, parameterHash, validateRun, validateScenario } from "../scenario";
import { parseScenarioQuery,serializeScenarioQuery } from "../../utils/url";
import { createPathRunner, runPath } from "../../engine/simulation";

describe("scenario boundary", () => {
  it("validates opening purchase date, year consistency and the actual opening boundary",()=>{
    expect(validateScenario({...DEFAULT_PARAMS,taxablePurchaseYear:2025,taxablePurchaseDate:"2025-01-01"})).toEqual([]);
    for(const taxablePurchaseDate of ["2025-02-29","2025-1-1","2025-13-01","2026-01-02","2024-01-01"])
      expect(validateScenario({...DEFAULT_PARAMS,taxablePurchaseYear:2025,taxablePurchaseDate}).some(issue=>issue.field==="taxablePurchaseDate")).toBe(true);
    expect(validateScenario({...DEFAULT_PARAMS,taxablePurchaseYear:2026,taxablePurchaseDate:"2026-01-01"})).toEqual([]);
  });
  it("drops purchase-date choices when migrating to annual planning assumptions",()=>{
    const supplied={...DEFAULT_PARAMS,taxablePurchaseYear:2025,taxablePurchaseDate:"2025-01-01"};
    expect(parseScenarioQuery(serializeScenarioQuery(supplied))).toMatchObject({params:applyPlanningAssumptions(supplied),issues:[],migrationNotice:null});
    const migrated=parseScenarioQuery("?v=6&taxablePurchaseYear=2025&accountAccessMode=historyBased");
    expect(migrated).toMatchObject({params:{taxablePurchaseYear:currentPlanningYear()-2,taxablePurchaseDate:"",accountAccessMode:"historyBased"},issues:[]});
    expect(migrated.migrationNotice).toContain("50% opening brokerage basis");
  });
  it("accepts defaults, zero volatility, deflation and an already retired person", () => {
    expect(validateScenario({ ...DEFAULT_PARAMS, currentAge: 70, retirementAge: 55, volatility: 0, inflationRate: -0.02 })).toEqual([]);
  });
  it.each([NaN, Infinity, -Infinity, -1, "100", null])("rejects invalid account balance %s", taxable => {
    expect(validateScenario({ ...DEFAULT_PARAMS, taxable }).some(issue => issue.field === "taxable")).toBe(true);
  });
  it("rejects missing, extra, fractional age, unknown enum and out-of-order horizon inputs", () => {
    const missing: Partial<typeof DEFAULT_PARAMS> = { ...DEFAULT_PARAMS };
    delete missing.taxable;
    expect(validateScenario(missing).some(issue => issue.field === "taxable")).toBe(true);
    expect(validateScenario({ ...DEFAULT_PARAMS, futureFlag: true }).some(issue => issue.field === "futureFlag")).toBe(true);
    expect(validateScenario({ ...DEFAULT_PARAMS, currentAge: 40.5, deathAge: 30, spendingPolicy: "guess" }).map(issue => issue.field)).toEqual(expect.arrayContaining(["currentAge", "deathAge", "spendingPolicy"]));
  });
  it.each([0, -1, 0.5, NaN, Infinity, 100001])("rejects path count %s before allocation", count => {
    expect(() => assertValidRun(DEFAULT_PARAMS, count)).toThrow("numSimulations");
  });
  it("accounts for horizon length when limiting memory", () => {
    expect(validateRun(DEFAULT_PARAMS, 100000)).toEqual([]);
    const long = { ...DEFAULT_PARAMS, currentAge: 0, deathAge: 125 };
    expect(estimateRunBytes(long, 100000)).toBeLessThan(MAX_RUN_BYTES);
    expect(validateRun(long, 100000)).toEqual([]);
    expect(estimateRunBytes(long, 100000, 14)).toBeGreaterThan(MAX_RUN_BYTES);
    expect(validateRun(long, 100000, 14).some(issue => issue.field === "numSimulations")).toBe(true);
  });
  it("requires supported calendar/tax scope and rejects future opening purchases", () => {
    for (const params of [
      { ...DEFAULT_PARAMS, baseTaxYear: 2025 },
      { ...DEFAULT_PARAMS, baseTaxYear: 2026.5 },
      { ...DEFAULT_PARAMS, calendarConvention: "partialYear" },
      { ...DEFAULT_PARAMS, federalTaxVariant: "marriedJoint" },
      { ...DEFAULT_PARAMS, baseTaxBracketIndex: 0 },
      { ...DEFAULT_PARAMS, taxableBasisRatio: -1 },
      { ...DEFAULT_PARAMS, taxablePurchaseYear: 2027 },
    ]) expect(validateScenario(params).length).toBeGreaterThan(0);
    expect(validateScenario({ ...DEFAULT_PARAMS, taxableBasisRatio: 2, taxableBasisSource: "providedAggregate" })).toEqual([]);
  });
  it("uses stable identity independent of object insertion order", () => {
    const reversed = Object.fromEntries(Object.entries(DEFAULT_PARAMS).reverse()) as typeof DEFAULT_PARAMS;
    expect(parameterHash(reversed, 100)).toBe(parameterHash(DEFAULT_PARAMS, 100));
    expect(parameterHash(DEFAULT_PARAMS, 101)).not.toBe(parameterHash(DEFAULT_PARAMS, 100));
  });
  it("validates the single-path API and freezes reusable scenario input", () => {
    expect(() => runPath({ ...DEFAULT_PARAMS, taxable: Infinity })).toThrow("taxable");
    expect(() => runPath(DEFAULT_PARAMS, true, undefined, 0, 2)).toThrow("preallocated buffers");
    const params = { ...DEFAULT_PARAMS };
    const runner = createPathRunner(params);
    const original = params.taxable + params.deferred + params.roth + params.hsa + params.cashBuffer;
    params.taxable = 0;
    expect(runner(true).path[0]).toBe(original);
  });
});

describe("URL migration and validation", () => {
  it.each(["?taxable=Infinity", "?taxable=", "?spendingPolicy=unknown", "?copulaEnabled=1", "?v=999", "?salary=1&salary=2", "?v=3&v=2", "?demoMode=true&demoMode=false", "?filingStatus=joint"])("refuses an invalid link %s", query => {
    expect(parseScenarioQuery(query).issues.length).toBeGreaterThan(0);
  });
  it("preserves valid retired ages and flags legacy assumptions without inventing history", () => {
    const imported = parseScenarioQuery("?currentAge=70&retirementAge=55&deathAge=95");
    expect(imported.issues).toEqual([]);
    expect(imported.params.retirementAge).toBe(55);
    expect(imported.migrationNotice).toContain("history were not supplied");
  });
  it("round trips every primitive and structured field with the current version", () => {
    const query = new URLSearchParams({ v: String(SCENARIO_VERSION), ...Object.fromEntries(Object.entries(DEFAULT_PARAMS).map(([key, value]) => [key, typeof value==="object" ? JSON.stringify(value) : String(value)])) });
    expect(parseScenarioQuery(query.toString())).toMatchObject({ params: applyPlanningAssumptions(DEFAULT_PARAMS), issues: [] });
  });
  it("migrates legacy tax settings to automatic age deductions and labels unknown history", () => {
    for (const v of ["", "v=1&", "v=2&"]) {
      const imported = parseScenarioQuery(`?${v}currentAge=65&taxable=100000`);
      expect(imported.params).toMatchObject({ federalTaxVariant: "singleAge2026", baseTaxYear: currentPlanningYear(), baseTaxBracketIndex: 1,
        taxableBasisRatio: 0.5, taxableBasisSource: "assumedAggregate", taxablePurchaseYear: currentPlanningYear()-2 });
      expect(imported.migrationNotice).toContain("history were not supplied");
    }
    expect(parseScenarioQuery("").params.federalTaxVariant).toBe("singleAge2026");
  });
  it("imports v3 tax choices with current annual planning assumptions", () => {
    const imported = parseScenarioQuery("?v=3&baseTaxYear=2030&baseTaxBracketIndex=1.2&taxableBasisRatio=0.5&taxableBasisSource=providedAggregate&taxablePurchaseYear=2029&federalTaxVariant=singleAge2026");
    expect(imported.issues).toEqual([]);
    expect(imported.params).toMatchObject({ baseTaxYear: currentPlanningYear(), baseTaxBracketIndex: 1,
      taxableBasisRatio: 0.5, taxableBasisSource: "assumedAggregate", taxablePurchaseYear: currentPlanningYear()-2,
      federalTaxVariant: "singleAge2026", deferredRmdRule: "ageBased", socialSecurityBenefitBasis: "pia" });
    expect(imported.migrationNotice).toContain("age on December 31");
  });
});
