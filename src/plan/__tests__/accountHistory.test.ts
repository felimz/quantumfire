import { describe, expect, it } from "vitest";
import { applyPlanningAssumptions } from "../planningAssumptions";
import { DEFAULT_PARAMS } from "../defaults";
import {
  annualAccessAge,
  annualDistributionDate,
  ssaBirthCohort,
} from "../../engine/accountCalendar";
import { validateScenario, parameterHash } from "../scenario";
import { freezeScenario, type AccountHistory } from "../accountHistory";
import { parseScenarioQuery, serializeScenarioQuery } from "../../utils/url";

const documented = (): AccountHistory => ({
  version: 1,
  birthMonthDay: { month: 6, day: 30 },
  disabilityDate: null,
  roth: {
    mode: "documented",
    firstVerifiedTaxYear: 2010,
    regularContributionBasis: 100000,
    conversions: [],
  },
  hsa: { mode: "documented", establishedDate: "2010-01-01", expenses: [] },
  deferred: {
    planType: "traditionalIRA",
    access: "available",
    accessDocumented: true,
    separationDate: null,
    exception: "none",
    exceptionDocumented: false,
    rolloverEligible: true,
    afterTaxBasis: 0,
  },
  qualifiedMedicalAnnualBase: 0,
  qualifiedMedicalConfirmed: false,
});
const params = () => ({
  ...DEFAULT_PARAMS,
  currentAge: 65,
  retirementAge: 65,
  deathAge: 70,
  accountAccessMode: "historyBased" as const,
  accountHistory: documented(),
});

describe("annual account calendar and structured history boundary", () => {
  it("distinguishes opening/closing half-year eligibility, including the June/July boundary", () => {
    expect(annualAccessAge(1966, 2026, { month: 6, day: 30 }, "opening")).toBe(
      59.5,
    );
    expect(annualAccessAge(1966, 2026, { month: 7, day: 1 }, "opening")).toBe(
      59.5,
    );
    expect(annualAccessAge(1966, 2026, { month: 7, day: 2 }, "opening")).toBe(
      59,
    );
    expect(annualAccessAge(1967, 2026, { month: 6, day: 30 }, "closing")).toBe(
      59.5,
    );
    expect(annualAccessAge(1967, 2026, { month: 7, day: 1 }, "closing")).toBe(
      59,
    );
    expect(annualAccessAge(1961, 2026, { month: 1, day: 1 }, "opening")).toBe(
      65,
    );
    expect(annualAccessAge(1961, 2026, { month: 1, day: 2 }, "opening")).toBe(
      64.5,
    );
    expect(annualDistributionDate(2026, "opening")).toBe("2026-01-01");
    expect(annualDistributionDate(2026, "closing")).toBe("2026-12-31");
  });
  it("unknown birthdays use conservative boundary ages and SSA Jan 1 uses its prior cohort", () => {
    expect(annualAccessAge(1966, 2026, null, "opening")).toBe(59);
    expect(annualAccessAge(1966, 2026, null, "closing")).toBe(60);
    expect(annualAccessAge(1961, 2026, null, "opening")).toBe(64);
    expect(ssaBirthCohort(1960, { month: 1, day: 1 })).toBe(1959);
    expect(ssaBirthCohort(1960, { month: 1, day: 2 })).toBe(1960);
  });
  it("validates documented and unknown histories without inventing favorable components", () => {
    expect(validateScenario(params())).toEqual([]);
    const unknown = {
      ...params(),
      accountHistory: structuredClone(DEFAULT_PARAMS.accountHistory),
    };
    expect(validateScenario(unknown)).toEqual([]);
    expect(unknown.accountHistory.roth.firstVerifiedTaxYear).toBeNull();
    expect(unknown.accountHistory.deferred.accessDocumented).toBe(false);
    expect(unknown.accountHistory.hsa.expenses).toEqual([]);
  });
  it("rejects missing, extra, malformed, pre-birth and unsupported account history", () => {
    const invalid: unknown[] = [
      null,
      [],
      { ...documented(), extra: true },
      { ...documented(), version: 2 },
      { ...documented(), birthMonthDay: { month: 2, day: 29 } },
      {
        ...documented(),
        roth: { ...documented().roth, firstVerifiedTaxYear: 1900 },
      },
      {
        ...documented(),
        roth: { ...documented().roth, firstVerifiedTaxYear: null },
      },
      { ...documented(), hsa: { ...documented().hsa, establishedDate: null } },
      {
        ...documented(),
        deferred: { ...documented().deferred, afterTaxBasis: 100 },
      },
      {
        ...documented(),
        qualifiedMedicalAnnualBase: 1000,
        qualifiedMedicalConfirmed: false,
      },
    ];
    for (const accountHistory of invalid)
      expect(() =>
        validateScenario({ ...params(), accountHistory }),
      ).not.toThrow();
    for (const accountHistory of invalid)
      expect(
        validateScenario({ ...params(), accountHistory }).some(
          (issue) => issue.field === "accountHistory",
        ),
      ).toBe(true);
    expect(
      validateScenario({
        ...params(),
        currentAge: 66,
        accountHistory: {
          ...documented(),
          birthMonthDay: { month: 2, day: 29 },
        },
      }),
    ).toEqual([]);
  });
  it("rejects future/unconfirmed receipts and contradictions with plan and disability assumptions", () => {
    const base = params();
    const badReceipt = {
      id: "unpaid",
      incurredDate: "2027-01-01",
      paidDate: "2027-01-01",
      qualifiedAmount: 1000,
      previouslyReimbursed: 0,
      previouslyDeducted: 0,
      qualificationConfirmed: true,
      incurredAfterEstablishmentConfirmed: true,
    };
    expect(
      validateScenario({
        ...base,
        accountHistory: {
          ...base.accountHistory,
          hsa: { ...base.accountHistory.hsa, expenses: [badReceipt] },
        },
      }).length,
    ).toBeGreaterThan(0);
    expect(
      validateScenario({ ...base, deferredRmdRule: "employerPlanStillWorking" })
        .length,
    ).toBeGreaterThan(0);
    expect(
      validateScenario({
        ...base,
        accountHistory: {
          ...base.accountHistory,
          deferred: {
            ...base.accountHistory.deferred,
            exception: "disability",
            exceptionDocumented: true,
          },
        },
      }).length,
    ).toBeGreaterThan(0);
  });
  it("round trips current structured history and preserves v5 history during allocation migration", () => {
    const value = params();
    const query = serializeScenarioQuery(value);
    expect(new URLSearchParams(query).get("v")).toBe("16");
    expect(new URLSearchParams(query).get("accountAccessMode")).toBe(
      "historyBased",
    );
    expect(parseScenarioQuery(query)).toMatchObject({
      params: applyPlanningAssumptions(value),
      issues: [],
      migrationNotice: null,
    });
    for(const version of ["5","6"]) {
      const previous=new URLSearchParams(query);previous.set("v",version);
      const migrated=parseScenarioQuery(previous.toString());
      expect(migrated.params.accountHistory).toEqual(applyPlanningAssumptions(value).accountHistory);
      expect(migrated.params.accountAccessMode).toBe(value.accountAccessMode);
      expect(migrated.migrationNotice).toContain("50% opening brokerage basis");
      expect(migrated.migrationNotice).toContain("age on December 31");
    }
    for (const v of ["1", "2", "3", "4"]) {
      const imported = parseScenarioQuery(
        `?v=${v}&currentAge=65&retirementAge=65`,
      );
      expect(imported.issues).toEqual([]);
      expect(imported.params.accountAccessMode).toBe("legacyUnqualified");
      expect(
        imported.params.accountHistory.roth.firstVerifiedTaxYear,
      ).toBeNull();
      expect(imported.migrationNotice).toContain(
        "legacy unqualified account access",
      );
    }
  });
  it("rejects broken structured URL data with recoverable issues rather than throwing", () => {
    for (const value of [
      "{broken",
      "null",
      "[]",
      JSON.stringify({ ...documented(), roth: {} }),
    ]) {
      const query = new URLSearchParams({ v: "5", accountHistory: value });
      expect(() => parseScenarioQuery(query.toString())).not.toThrow();
      expect(
        parseScenarioQuery(query.toString()).issues.length,
      ).toBeGreaterThan(0);
    }
  });
  it("nested insertion order cannot change identity and changing supplied basis does", () => {
    const value = params(),
      clone = structuredClone(value);
    clone.accountHistory.roth = Object.fromEntries(
      Object.entries(clone.accountHistory.roth).reverse(),
    ) as typeof clone.accountHistory.roth;
    expect(parameterHash(value, 10)).toBe(parameterHash(clone, 10));
    clone.accountHistory.roth.regularContributionBasis += 1;
    expect(parameterHash(value, 10)).not.toBe(parameterHash(clone, 10));
  });
  it("batch snapshots deeply isolate and freeze all supplied history", () => {
    const value = params(),
      snapshot = freezeScenario(value);
    value.accountHistory.roth.regularContributionBasis = 1;
    expect(snapshot.accountHistory.roth.regularContributionBasis).toBe(100000);
    expect(Object.isFrozen(snapshot.accountHistory)).toBe(true);
    expect(Object.isFrozen(snapshot.accountHistory.roth)).toBe(true);
    expect(Object.isFrozen(snapshot.accountHistory.hsa.expenses)).toBe(true);
    const another=freezeScenario({...snapshot,salary:snapshot.salary+1});
    expect(another.accountHistory).toBe(snapshot.accountHistory);
    expect(another.salary).toBe(snapshot.salary+1);
  });
});
