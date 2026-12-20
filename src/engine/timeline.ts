export interface AnnualPeriod {
  index: number;
  age: number;
  closingAge: number;
  taxYear: number;
}

/** Full annual periods; the horizon is the exclusive end boundary. */
export function createTimeline(currentAge: number, horizonAge: number, baseTaxYear: number): AnnualPeriod[] {
  if (![currentAge, horizonAge, baseTaxYear].every(Number.isInteger) || currentAge < 0 || horizonAge > 125 || horizonAge < currentAge || baseTaxYear < 2026 || baseTaxYear > 2200) {
    throw new Error("Invalid annual timeline");
  }
  return Array.from({ length: horizonAge - currentAge }, (_, index) => ({
    index, age: currentAge + index, closingAge: currentAge + index + 1, taxYear: baseTaxYear + index,
  }));
}
