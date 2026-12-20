import type { AccountHistory } from "../../../utils/accountHistory";

/** Explicit fixture facts, not defaults or a migration inferred from age/balance. */
export const suppliedIraHistory = (): AccountHistory => ({
  version: 1,
  birthMonthDay: { month: 1, day: 1 },
  disabilityDate: null,
  roth: {
    mode: "documented",
    firstVerifiedTaxYear: 2010,
    regularContributionBasis: 0,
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
