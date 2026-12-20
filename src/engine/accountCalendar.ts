export interface BirthMonthDay {
  month: number;
  day: number;
}
export function validBirthMonthDay(
  value: BirthMonthDay,
  birthYear: number,
): boolean {
  if (!value || !Number.isInteger(value.month) || !Number.isInteger(value.day))
    return false;
  const leap =
    birthYear % 4 === 0 && (birthYear % 100 !== 0 || birthYear % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return (
    value.month >= 1 &&
    value.month <= 12 &&
    value.day >= 1 &&
    value.day <= days[value.month - 1]
  );
}
export function annualDistributionDate(
  taxYear: number,
  boundary: "opening" | "closing",
): string {
  if (!Number.isInteger(taxYear) || taxYear < 1800 || taxYear > 2500)
    throw new Error("Invalid annual distribution year");
  return `${taxYear}-${boundary === "opening" ? "01-01" : "12-31"}`;
}
/**
 * Completed half-years at Jan 1/Dec 31, sufficient for the 59.5/65 thresholds.
 * This is an eligibility bucket, not an exact elapsed-decimal-age measurement.
 * Unknown birthdays use the youngest possible whole age at the boundary.
 * No ambiguous end-of-month half-anniversary falls on either boundary.
 */
export function annualAccessAge(
  birthYear: number,
  taxYear: number,
  birthday: BirthMonthDay | null,
  boundary: "opening" | "closing",
): number {
  if (
    !Number.isInteger(birthYear) ||
    !Number.isInteger(taxYear) ||
    birthYear > taxYear ||
    (birthday !== null && !validBirthMonthDay(birthday, birthYear))
  )
    throw new Error("Invalid annual account age context");
  const attained = taxYear - birthYear;
  if (!birthday)
    return Math.max(0, attained - (boundary === "opening" ? 1 : 0));
  const code = birthday.month * 100 + birthday.day;
  if (boundary === "opening")
    return Math.max(
      0,
      code === 101 ? attained : attained - 1 + (code <= 701 ? 0.5 : 0),
    );
  return attained + (code <= 630 ? 0.5 : 0);
}
/** SSA explicitly uses the preceding birth year for January 1 birthdays. */
export function ssaBirthCohort(
  birthYear: number,
  birthday: BirthMonthDay | null,
): number {
  return birthYear - (birthday?.month === 1 && birthday.day === 1 ? 1 : 0);
}
