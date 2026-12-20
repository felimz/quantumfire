/**
 * IRS Required Minimum Distribution (RMD) logic.
 *
 * Single-owner Uniform Lifetime Table, effective 2022 onward.
 * Inherited accounts and the younger-spouse Table II are outside this model.
 */

/**
 * IRS Publication 590-B, Table III. Commencement is a separate cohort rule.
 */
const UNIFORM_LIFETIME_TABLE: Record<number, number> = {
  70: 29.1,
  71: 28.2,
  72: 27.4,
  73: 26.5,
  74: 25.5,
  75: 24.6,
  76: 23.7,
  77: 22.9,
  78: 22.0,
  79: 21.1,
  80: 20.2,
  81: 19.4,
  82: 18.5,
  83: 17.7,
  84: 16.8,
  85: 16.0,
  86: 15.2,
  87: 14.4,
  88: 13.7,
  89: 12.9,
  90: 12.2,
  91: 11.5,
  92: 10.8,
  93: 10.1,
  94: 9.5,
  95: 8.9,
  96: 8.4,
  97: 7.8,
  98: 7.3,
  99: 6.8,
  100: 6.4,
  101: 6.0,
  102: 5.6,
  103: 5.2,
  104: 4.9,
  105: 4.6,
  106: 4.3,
  107: 4.1,
  108: 3.9,
  109: 3.7,
  110: 3.5,
  111: 3.4,
  112: 3.3,
  113: 3.1,
  114: 3.0,
  115: 2.9,
  116: 2.8,
  117: 2.7,
  118: 2.5,
  119: 2.3,
  120: 2.0,
};

/** Eligibility age threshold for the supported opening years (2026+).
 * Older cohorts have already commenced by 2026, so the historical 1949 birthday
 * distinction cannot affect these projected RMDs. 1959 remains an explicit
 * scenario assumption: TD 10001 reserved the rule; the proposal specifies 73.
 * Source: https://www.irs.gov/irb/2024-33_IRB
 */
export function getRMDStartAge(birthYear: number, rule1959: "age73Proposed" | "age75Alternative" = "age73Proposed"): number {
  if (!Number.isInteger(birthYear)) throw new Error("RMD birth year must be an integer");
  if (rule1959 !== "age73Proposed" && rule1959 !== "age75Alternative") throw new Error("Unknown 1959 RMD assumption");
  if (birthYear < 1949) return 70.5;
  if (birthYear < 1951) return 72;
  if (birthYear < 1959) return 73;
  if (birthYear === 1959) return rule1959 === "age73Proposed" ? 73 : 75;
  return 75;
}

/**
 * Returns the RMD divisor for a given age, or 0 if RMDs have not started.
 *
 * For ages beyond the table maximum (120+), returns 2.0 as a minimum floor.
 */
export const getRMDDivisor = (age: number, birthYear = 1960, rule1959: "age73Proposed" | "age75Alternative" = "age73Proposed"): number => {
  if (!Number.isInteger(age) || age < 0) throw new Error("RMD age must be a nonnegative integer");
  if (age < getRMDStartAge(birthYear, rule1959)) return 0;

  const tableValue = UNIFORM_LIFETIME_TABLE[age];
  if (tableValue !== undefined) return tableValue;

  // Ages beyond the table (120+): floor at 2.0
  return 2.0;
};
