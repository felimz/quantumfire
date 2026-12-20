/**
 * taxEngine.ts - Advanced US Tax Simulator (Progressive brackets, Capital gains stacking, IRMAA, NIIT)
 *
 * Note: Tax brackets are dynamically adjusted for inflation in the main simulation loop.
 * This module purely calculates tax given nominal brackets for the year.
 */

// Simplified 2026 Single Filer nominal brackets
export const BRACKETS_INCOME = [
  { max: 12400, rate: 0.1 },
  { max: 50400, rate: 0.12 },
  { max: 105700, rate: 0.22 },
  { max: 201775, rate: 0.24 },
  { max: 256225, rate: 0.32 },
  { max: 640600, rate: 0.35 },
  { max: Infinity, rate: 0.37 },
];

// Long-Term Capital Gains brackets stack ON TOP of ordinary income
export const BRACKETS_LTCG = [
  { max: 49450, rate: 0.0 },
  { max: 545500, rate: 0.15 },
  { max: Infinity, rate: 0.2 },
];

export const STANDARD_DEDUCTION_SINGLE = 16100;

/**
 * Net Investment Income Tax (NIIT)
 * 3.8% surcharge on investment income when MAGI exceeds threshold.
 */
export const NIIT_THRESHOLD_SINGLE = 200000;
export const NIIT_RATE = 0.038;

/**
 * Calculates the amount of Social Security benefits subject to federal income tax.
 * IRS phases in taxation up to 85% based on "Combined Income" (MAGI + 50% of SS).
 */
export const calculateTaxableSS = (
  ssBenefit: number,
  otherIncome: number,
): number => {
  if (ssBenefit <= 0) return 0;
  const combinedIncome = otherIncome + 0.5 * ssBenefit;

  // Single Filer thresholds (fixed in nominal dollars by US law, not indexed to inflation)
  const baseAmount = 25000;
  const upperAmount = 34000;

  if (combinedIncome <= baseAmount) {
    return 0;
  }

  if (combinedIncome <= upperAmount) {
    // Tier 1: 50% of excess over base, capped at 50% of SS benefit
    return Math.min(0.5 * ssBenefit, 0.5 * (combinedIncome - baseAmount));
  }

  // Tier 2: combinedIncome > upperAmount
  // Tier 1 component is lesser of $4,500 (50% of 9k tier 1 span) or 50% of SS benefit
  const tier1Amount = Math.min(4500, 0.5 * ssBenefit);
  const tier2Amount = 0.85 * (combinedIncome - upperAmount);

  // Maximum taxable amount is 85% of total benefit
  return Math.min(tier1Amount + tier2Amount, ssBenefit * 0.85);
};

/**
 * Calculates total federal tax incorporating ordinary income and capital gains correctly stacked.
 */
export const calculateTaxComponents = (
  ordinaryIncome: number,
  ltcg: number,
  inflationMult: number = 1.0,
): {
  ordinaryTax: number;
  cgTax: number;
} => {
  const stdDed = STANDARD_DEDUCTION_SINGLE * inflationMult;

  // Taxable Ordinary Income (cannot be < 0)
  const taxableOrdinary = Math.max(0, ordinaryIncome - stdDed);
  // Unused standard deduction offsets Long-Term Capital Gains
  const unusedStdDed = Math.max(0, stdDed - ordinaryIncome);
  const taxableLTCG = Math.max(0, ltcg - unusedStdDed);

  let remainingOrd = taxableOrdinary;
  let ordinaryTax = 0;
  let ordFloor = 0;

  for (let i = 0; i < BRACKETS_INCOME.length; i++) {
    const bracket = BRACKETS_INCOME[i];
    if (remainingOrd <= 0) break;
    const adjustedMax = bracket.max * inflationMult;
    const bracketSpan = adjustedMax - ordFloor;

    const taxableInBracket = Math.min(remainingOrd, bracketSpan);
    ordinaryTax += taxableInBracket * bracket.rate;
    remainingOrd -= taxableInBracket;
    ordFloor = adjustedMax;
  }

  // Capital Gains stack on top of ordinary income
  // E.g., if you have 80k ordinary and 30k LTCG, the first 14k of LTCG is at 0%,
  // the remaining 16k is at 15%.
  let remainingCG = taxableLTCG;
  let cgTax = 0;
  // What is our "current floor" after ordinary income filled up the bottom?
  let cgFloor = taxableOrdinary;

  for (let i = 0; i < BRACKETS_LTCG.length; i++) {
    const bracket = BRACKETS_LTCG[i];
    if (remainingCG <= 0) break;
    const adjustedMax = bracket.max * inflationMult;

    // If the cgFloor is already above this bracket's max, skip it.
    if (cgFloor >= adjustedMax) continue;

    const availableSpaceInBracket = adjustedMax - cgFloor;

    const cgInBracket = Math.min(remainingCG, availableSpaceInBracket);
    cgTax += cgInBracket * bracket.rate;
    remainingCG -= cgInBracket;
    cgFloor += cgInBracket;
  }

  return {ordinaryTax,cgTax};
};

/** Legacy two-income illustration; the annual engine calculates NIIT from its full income vector. */
export const calculateTaxes = (
  ordinaryIncome:number,
  ltcg:number,
  inflationMult=1.0,
):{ordinaryTax:number;cgTax:number;niit:number;totalTax:number;effectiveRate:number} => {
  const {ordinaryTax,cgTax}=calculateTaxComponents(ordinaryIncome,ltcg,inflationMult);
  // Calculate Net Investment Income Tax (NIIT)
  let niit = 0;
  const magi = ordinaryIncome + ltcg; // Simplified MAGI

  // NIIT threshold is not indexed to inflation by law
  const adjustedNiitThreshold = NIIT_THRESHOLD_SINGLE;

  if (magi > adjustedNiitThreshold) {
    const excessMagi = magi - adjustedNiitThreshold;
    niit = Math.min(excessMagi, ltcg) * NIIT_RATE;
  }

  const totalTax = ordinaryTax + cgTax + niit;
  const effectiveRate = magi > 0 ? totalTax / magi : 0;

  return { ordinaryTax, cgTax, niit, totalTax, effectiveRate };
};
