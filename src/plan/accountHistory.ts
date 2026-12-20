import type { SimulationParams } from "../types";
import type { ValidationIssue } from "./scenario";
import { RothAccessTracker, type RothHistory } from "../engine/rothAccess";
import { HsaAccessTracker, type HsaHistory } from "../engine/hsaAccess";
import {
  quoteDeferredDistribution,
  type DeferredAccessHistory,
} from "../engine/deferredAccess";
import {
  annualAccessAge,
  annualDistributionDate,
  validBirthMonthDay,
  type BirthMonthDay,
} from "../engine/accountCalendar";

export interface AccountHistory {
  version: 1;
  birthMonthDay: BirthMonthDay | null;
  disabilityDate: string | null;
  roth: RothHistory;
  hsa: HsaHistory;
  deferred: DeferredAccessHistory;
  qualifiedMedicalAnnualBase: number;
  qualifiedMedicalConfirmed: boolean;
}
export const DEFAULT_ACCOUNT_HISTORY: AccountHistory = Object.freeze({
  version: 1,
  birthMonthDay: null,
  disabilityDate: null,
  roth: Object.freeze({
    mode: "unknown",
    firstVerifiedTaxYear: null,
    regularContributionBasis: 0,
    conversions: Object.freeze([]),
  }),
  hsa: Object.freeze({
    mode: "unknown",
    establishedDate: null,
    expenses: Object.freeze([]),
  }),
  deferred: Object.freeze({
    planType: "employerPlan",
    access: "unavailable",
    accessDocumented: false,
    separationDate: null,
    exception: "none",
    exceptionDocumented: false,
    rolloverEligible: false,
    afterTaxBasis: 0,
  }),
  qualifiedMedicalAnnualBase: 0,
  qualifiedMedicalConfirmed: false,
});
// Only histories deeply frozen here (or the fully frozen default above) can be shared.
const immutableHistories=new WeakSet<object>([DEFAULT_ACCOUNT_HISTORY]);
function exactKeys(
  value: unknown,
  keys: readonly string[],
  label: string,
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key)) ||
    keys.some((key) => !Object.hasOwn(value, key))
  )
    throw new Error(`${label}: missing or unknown history field`);
}
function checkedDate(value: string): string {
  // The receipt constructor validates civil dates without accepting rollover dates.
  new HsaAccessTracker(
    { mode: "unknown", establishedDate: null, expenses: [] },
    value,
  );
  return value;
}
/** Structured history is validated independently of primitive scenario fields. */
export function validateAccountHistory(
  value: unknown,
  params: SimulationParams,
): ValidationIssue[] {
  try {
    exactKeys(
      value,
      [
        "version",
        "birthMonthDay",
        "disabilityDate",
        "roth",
        "hsa",
        "deferred",
        "qualifiedMedicalAnnualBase",
        "qualifiedMedicalConfirmed",
      ],
      "accountHistory",
    );
    if (value.version !== 1)
      throw new Error("Unsupported account history version");
    const history = value as unknown as AccountHistory;
    const birthYear = params.baseTaxYear - params.currentAge;
    const openingDate = annualDistributionDate(params.baseTaxYear, "opening");
    if (history.birthMonthDay !== null) {
      exactKeys(history.birthMonthDay, ["month", "day"], "birthMonthDay");
      if (!validBirthMonthDay(history.birthMonthDay, birthYear))
        throw new Error("Invalid birth month/day for the scenario cohort");
      if (
        params.currentAge === 0 &&
        (history.birthMonthDay.month !== 1 || history.birthMonthDay.day !== 1)
      )
        throw new Error(
          "The opening January 1 boundary precedes the supplied birth date",
        );
    }
    const dateOfBirth = `${birthYear}-${String(history.birthMonthDay?.month ?? 1).padStart(2, "0")}-${String(history.birthMonthDay?.day ?? 1).padStart(2, "0")}`;
    if (
      history.disabilityDate !== null &&
      checkedDate(history.disabilityDate) < dateOfBirth
    )
      throw new Error("Disability date precedes birth");
    exactKeys(
      history.roth,
      [
        "mode",
        "firstVerifiedTaxYear",
        "regularContributionBasis",
        "conversions",
      ],
      "Roth",
    );
    if (!Array.isArray(history.roth.conversions))
      throw new Error("Roth conversions must be a list");
    for (const lot of history.roth.conversions)
      exactKeys(lot, ["taxYear", "taxable", "nontaxable"], "Roth conversion");
    if (
      history.roth.firstVerifiedTaxYear !== null &&
      history.roth.firstVerifiedTaxYear < birthYear
    )
      throw new Error("Roth first tax year precedes birth");
    if (
      history.roth.firstVerifiedTaxYear !== null &&
      history.roth.firstVerifiedTaxYear >= params.baseTaxYear
    )
      throw new Error(
        "Opening Roth history must precede the opening tax year; current contributions belong in annual cash flows",
      );
    if (
      history.roth.conversions.some((lot) => lot.taxYear >= params.baseTaxYear)
    )
      throw new Error(
        "Opening conversion history must precede the opening tax year",
      );
    const age = annualAccessAge(
      birthYear,
      params.baseTaxYear,
      history.birthMonthDay,
      "opening",
    );
    const disabled =
      history.disabilityDate !== null && history.disabilityDate <= openingDate;
    new RothAccessTracker(history.roth, params.baseTaxYear).prepare(
      params.roth,
      {
        taxYear: params.baseTaxYear,
        ageAtDistribution: age,
        disabledException: disabled,
      },
    );
    exactKeys(history.hsa, ["mode", "establishedDate", "expenses"], "HSA");
    if (!Array.isArray(history.hsa.expenses))
      throw new Error("HSA expense credits must be a list");
    for (const expense of history.hsa.expenses) {
      exactKeys(
        expense,
        [
          "id",
          "incurredDate",
          "paidDate",
          "qualifiedAmount",
          "previouslyReimbursed",
          "previouslyDeducted",
          "qualificationConfirmed",
          "incurredAfterEstablishmentConfirmed",
        ],
        "HSA expense",
      );
      if (
        typeof expense.id === "string" &&
        expense.id.startsWith("projection-qualified-")
      )
        throw new Error("HSA expense ID uses a reserved projection prefix");
    }
    if (
      history.hsa.establishedDate !== null &&
      checkedDate(history.hsa.establishedDate) < dateOfBirth
    )
      throw new Error("HSA establishment precedes birth");
    new HsaAccessTracker(
      history.hsa,
      annualDistributionDate(params.baseTaxYear - 1, "closing"),
    ).prepare(params.hsa, {
      distributionDate: openingDate,
      ageAtDistribution: age,
      disabledException: disabled,
    });
    exactKeys(
      history.deferred,
      [
        "planType",
        "access",
        "accessDocumented",
        "separationDate",
        "exception",
        "exceptionDocumented",
        "rolloverEligible",
        "afterTaxBasis",
      ],
      "Deferred",
    );
    if (
      history.deferred.separationDate !== null &&
      checkedDate(history.deferred.separationDate) < dateOfBirth
    )
      throw new Error("Plan separation precedes birth");
    if (
      history.deferred.exception === "disability" &&
      history.disabilityDate === null
    )
      throw new Error(
        "Deferred disability exception requires its effective date",
      );
    quoteDeferredDistribution(params.deferred, 0, history.deferred, {
      distributionDate: openingDate,
      birthYear,
      ageAtDistribution: age,
    });
    if (
      params.accountAccessMode === "historyBased" &&
      params.deferredRmdRule === "employerPlanStillWorking" &&
      history.deferred.planType !== "employerPlan"
    )
      throw new Error("Working RMD deferral requires an employer plan");
    if (
      !Number.isFinite(history.qualifiedMedicalAnnualBase) ||
      history.qualifiedMedicalAnnualBase < 0 ||
      history.qualifiedMedicalAnnualBase > params.healthcareAnnualBaseCost ||
      typeof history.qualifiedMedicalConfirmed !== "boolean" ||
      (history.qualifiedMedicalAnnualBase > 0 &&
        !history.qualifiedMedicalConfirmed)
    )
      throw new Error(
        "Projected qualified medical cost must be a confirmed subset of healthcare base cost",
      );
    if (
      history.qualifiedMedicalAnnualBase > 0 &&
      history.hsa.expenses.length + params.deathAge - params.currentAge > 1000
    )
      throw new Error(
        "HSA expense history and projected payments exceed the retained credit limit",
      );
    return [];
  } catch (error) {
    return [
      {
        field: "accountHistory",
        message:
          error instanceof Error ? error.message : "Invalid structured history",
      },
    ];
  }
}

/** Copy/freeze nested input once before a path batch or queued worker can retain it. */
export function freezeScenario(
  params: SimulationParams,
): Readonly<SimulationParams> {
  const shareHistory=immutableHistories.has(params.accountHistory);
  const freeze = (value: unknown): void => {
    if (value && typeof value === "object") {
      if (shareHistory && value===params.accountHistory) return;
      for (const item of Object.values(value)) freeze(item);
      Object.freeze(value);
    }
  };
  const snapshot = shareHistory ? {...params} : structuredClone(params);
  freeze(snapshot);
  immutableHistories.add(snapshot.accountHistory);
  return snapshot;
}
