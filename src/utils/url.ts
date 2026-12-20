import type { SimulationParams } from "../types";
import { DEFAULT_PARAMS } from "../plan/defaults";
import { SCENARIO_VERSION, validateScenario, type ValidationIssue } from "../plan/scenario";
import { applyPlanningAssumptions, PLANNING_DERIVED_FIELDS } from "../plan/planningAssumptions";

export interface ParsedScenario {
  params: SimulationParams;
  isDemoMode: boolean;
  issues: ValidationIssue[];
  migrationNotice: string | null;
}

export function parseScenarioQuery(query: string): ParsedScenario {
  const search = new URLSearchParams(query);
  let record: Record<string, unknown> = { ...DEFAULT_PARAMS };
  const issues: ValidationIssue[] = [];
  const version = search.get("v");
  const legacy = search.size > 0 && version !== String(SCENARIO_VERSION);
  const missingAccountHistory=legacy && (version===null || ["1","2","3","4"].includes(version));
  if (missingAccountHistory) record.accountAccessMode="legacyUnqualified";
  if (legacy && (version === null || version === "1" || version === "2")) {
    // Preserve the previous basic tax subset and explicit historical assumptions.
    record.federalTaxVariant = "singleBasic2026";
    record.baseTaxBracketIndex = 1;
  }
  if (legacy && !search.has("taxCalculation")) record.taxCalculation="detailed";
  if (version !== null && !["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", String(SCENARIO_VERSION)].includes(version)) {
    issues.push({ field: "v", message: "unsupported scenario version" });
  }
  for (const key of new Set(search.keys())) {
    if (!Object.hasOwn(DEFAULT_PARAMS, key) && key !== "v" && key !== "demoMode") issues.push({ field: key, message: "unknown parameter" });
    if ((key === "v" || key === "demoMode") && search.getAll(key).length !== 1) issues.push({ field: key, message: "duplicate parameter" });
  }
  for (const key of Object.keys(DEFAULT_PARAMS) as (keyof SimulationParams)[]) {
    if (PLANNING_DERIVED_FIELDS.has(key)) continue;
    const values = search.getAll(key);
    if (!values.length) continue;
    if (values.length !== 1) issues.push({ field: key, message: "duplicate parameter" });
    const value = values[0];
    const expected = DEFAULT_PARAMS[key];
    if (typeof expected === "boolean") {
      record[key] = value === "true" ? true : value === "false" ? false : value;
    } else if (typeof expected === "number") {
      record[key] = value.trim() === "" ? null : Number(value);
    } else if (typeof expected==="object") {
      try {
        if (value.length>400000) throw new Error("History payload exceeds supported size");
        record[key]=JSON.parse(value);
      } catch { issues.push({field:key,message:"must be valid structured history JSON within the supported size"}); }
    } else record[key] = value;
  }
  record = applyPlanningAssumptions(record as unknown as SimulationParams) as unknown as Record<string, unknown>;
  issues.push(...validateScenario(record));
  const demo = search.get("demoMode");
  if (demo !== null && demo !== "true" && demo !== "false") issues.push({ field: "demoMode", message: "must be true or false" });
  return {
    // Invalid links show errors and never start a run. Defaults remain editable for recovery.
    params: issues.length ? { ...DEFAULT_PARAMS } : record as unknown as SimulationParams,
    isDemoMode: !issues.length && demo === "true",
    issues,
    migrationNotice: legacy || [...PLANNING_DERIVED_FIELDS].some(key => search.has(key))
      ? `Imported scenario uses the current calendar year (${record.baseTaxYear}), age on December 31, 50% opening brokerage basis and long-term gains. Links before version 16 retain detailed tax planning unless changed. Earlier opening-year, purchase-date and basis choices are replaced by these planning assumptions. ` +
        (missingAccountHistory ? "Account basis and eligibility history were not supplied; legacy unqualified account access is retained until explicitly changed. " : "Supplied Roth/HSA/deferred history and access mode are retained. ") +
        "Single-filer federal brackets, eligible standard/age deductions and cohort-based RMDs apply automatically. Opening cash and surplus income are invested at the selected stock/bond allocation; no cash reserve is retained. Brokerage trades assume zero commission. Earlier tax variants, RMD deferral and trading-cost overrides are replaced. Regular contribution caps now apply to eligible external savings. Signed annual market/CPI innovations and log-CPI persistence replace the earlier clipped inflation process. The optional survival illustration now uses the SSA 2023 period table, not a cohort forecast. Annual market, inflation and care randomness use separate streams; the same seed can produce different paths from earlier models. Projections can change."
      : null,
  };
}

export function getParamsFromUrl(): ParsedScenario {
  return parseScenarioQuery(typeof window === "undefined" ? "" : window.location.search);
}

export function serializeScenarioQuery(params: SimulationParams, isDemoMode = false): string {
  params = applyPlanningAssumptions(params);
  const search = new URLSearchParams({ v: String(SCENARIO_VERSION) });
  for (const key of Object.keys(params) as (keyof SimulationParams)[]) {
    if (PLANNING_DERIVED_FIELDS.has(key)) continue;
    const value=params[key],defaultValue=DEFAULT_PARAMS[key];
    if (typeof value==="object") {
      if (JSON.stringify(value)!==JSON.stringify(defaultValue)) search.set(key,JSON.stringify(value));
    } else if (value!==defaultValue || key==="accountAccessMode") search.set(key,String(value));
  }
  if (isDemoMode) search.set("demoMode", "true");
  return search.toString();
}
export function updateUrlWithParams(params: SimulationParams, isDemoMode = false) {
  if (typeof window === "undefined") return;
  window.history.replaceState({}, "", window.location.pathname + "?" + serializeScenarioQuery(params,isDemoMode) + window.location.hash);
}
