import { describe, it, expect } from "vitest";
import {
  calculateTaxes,
  calculateTaxableSS,
  STANDARD_DEDUCTION_SINGLE,
} from "../taxEngine";

describe("taxEngine calculations", () => {
  it("should calculate ordinary income tax crossing multiple brackets", () => {
    const income = 150_000;
    const result = calculateTaxes(income, 0);
    expect(result.ordinaryTax).toBeCloseTo(24734, 0);
    expect(result.cgTax).toBe(0);
    expect(result.niit).toBe(0);
    expect(result.totalTax).toBe(result.ordinaryTax);
  });

  it("should stack capital gains on top of ordinary income correctly", () => {
    const ordinaryIncome = 40_000 + STANDARD_DEDUCTION_SINGLE;
    const ltcg = 30_000;
    const result = calculateTaxes(ordinaryIncome, ltcg);
    const expectedCgTax = 20550 * 0.15;
    expect(result.cgTax).toBeCloseTo(expectedCgTax, 0);
  });

  it("should calculate NIIT when MAGI exceeds threshold", () => {
    const result = calculateTaxes(150_000, 100_000);
    expect(result.niit).toBeCloseTo(1900, 0);
  });

  it("should return zero tax if income is below standard deduction", () => {
    const result = calculateTaxes(10_000, 0);
    expect(result.totalTax).toBe(0);
    expect(result.effectiveRate).toBe(0);
  });

  it("should return zero tax for zero income", () => {
    const result = calculateTaxes(0, 0);
    expect(result.ordinaryTax).toBe(0);
    expect(result.cgTax).toBe(0);
    expect(result.niit).toBe(0);
    expect(result.totalTax).toBe(0);
    expect(result.effectiveRate).toBe(0);
  });

  it("should apply correct rate at bracket boundary (exactly at 12% cap)", () => {
    // Taxable ordinary = exactly 50,400 (top of 12% bracket)
    const income = 50_400 + STANDARD_DEDUCTION_SINGLE;
    const result = calculateTaxes(income, 0);
    // 12,400 @ 10% = 1,240 + 38,000 @ 12% = 4,560 = 5,800
    expect(result.ordinaryTax).toBeCloseTo(5800, 0);
  });

  it("should scale brackets with inflationMult", () => {
    const income = 150_000;
    const inflationMult = 2.0; // Double all brackets

    const resultNominal = calculateTaxes(income, 0, 1.0);
    const resultInflated = calculateTaxes(income, 0, inflationMult);

    // With doubled brackets and deduction, 150k income has much more room
    // in lower brackets, so tax should be significantly lower
    expect(resultInflated.totalTax).toBeLessThan(resultNominal.totalTax);
  });

  it("should produce zero NIIT when MAGI is exactly at threshold", () => {
    // MAGI = 200,000 exactly (threshold). No excess → no NIIT.
    const result = calculateTaxes(150_000, 50_000);
    expect(result.niit).toBe(0);
  });

  it("should produce tiny NIIT when MAGI is $1 over threshold", () => {
    // MAGI = 200,001. Excess = 1. NIIT = min(1, ltcg) * 3.8%
    const result = calculateTaxes(150_000, 50_001);
    expect(result.niit).toBeCloseTo(1 * 0.038, 2);
  });

  it("should calculate LTCG at 0% when total income is below 0% bracket cap", () => {
    // Ordinary taxable = 0 (income below std deduction)
    // LTCG fills from bottom → first 49,450 at 0%
    const result = calculateTaxes(0, 30_000);
    expect(result.cgTax).toBe(0); // All gains within 0% bracket
  });

  it("should offset LTCG with unused standard deduction when ordinary income is below deduction (H-4)", () => {
    // $0 ordinary income, $60,000 LTCG
    // Standard deduction ($16,100) offsets LTCG directly: taxable LTCG = 60,000 - 16,100 = 43,900
    // 43,900 is below the 0% bracket cap (49,450), so total cgTax must be $0
    const res0 = calculateTaxes(0, 60_000);
    expect(res0.ordinaryTax).toBe(0);
    expect(res0.cgTax).toBe(0);
    expect(res0.totalTax).toBe(0);

    // $0 ordinary income, $70,000 LTCG
    // Taxable LTCG = 70,000 - 16,100 = 53,900
    // Bracket 0%: 49,450 @ 0% = $0
    // Bracket 15%: (53,900 - 49,450) = 4,450 @ 15% = $667.50
    const res1 = calculateTaxes(0, 70_000);
    expect(res1.cgTax).toBeCloseTo(4450 * 0.15, 2);
  });

  it("should handle very high income reaching top brackets", () => {
    const result = calculateTaxes(1_000_000, 0);
    expect(result.ordinaryTax).toBeGreaterThan(0);
    expect(result.effectiveRate).toBeGreaterThan(0.3); // Effective > 30% at $1M
    expect(result.effectiveRate).toBeLessThan(0.37); // Can't exceed top marginal
  });
});

describe("calculateTaxableSS", () => {
  it("should return 0 when combined income is below base threshold ($25k)", () => {
    // combinedIncome = otherIncome + 0.5 * SS = 10,000 + 0.5 * 20,000 = 20,000 < 25,000
    expect(calculateTaxableSS(20_000, 10_000)).toBe(0);
  });

  it("should return 0 for zero SS benefit", () => {
    expect(calculateTaxableSS(0, 50_000)).toBe(0);
  });

  it("should return partial (50%) taxation between base and upper thresholds", () => {
    // combinedIncome = 0 + 0.5 * 60,000 = 30,000. Between 25k and 34k.
    // taxable = (30,000 - 25,000) * 0.5 = 2,500
    const taxable = calculateTaxableSS(60_000, 0);
    expect(taxable).toBeCloseTo(2500, 0);
  });

  it("should cap at 85% of SS benefit even for very high income", () => {
    // With very high other income, the formula would try to tax > 85%
    // but the function caps at 85% * ssBenefit
    const ss = 30_000;
    const taxable = calculateTaxableSS(ss, 500_000);
    expect(taxable).toBe(ss * 0.85);
  });

  it("should apply both 50% and 85% tiers for income crossing both thresholds", () => {
    // combinedIncome = 20,000 + 0.5 * 40,000 = 40,000 (above upper 34k)
    // Tier 1: min(40k, 34k) - 25k = 9,000 * 0.5 = 4,500
    // Tier 2: 40k - 34k = 6,000 * 0.85 = 5,100
    // Total = 9,600
    const taxable = calculateTaxableSS(40_000, 20_000);
    expect(taxable).toBeCloseTo(9600, 0);
  });

  it("should NOT scale thresholds with inflation (fixed nominal limits)", () => {
    const ss = 30_000;
    const other = 15_000;
    // combined = 15k + 0.5*30k = 30k. Above base 25k -> 5k is 50% taxable = 2500.
    // The fact that this function no longer accepts inflationMult ensures the limits are correctly fixed by law.
    const tax = calculateTaxableSS(ss, other);
    expect(tax).toBe(2500);
  });

  it("should cap Tier 1 at 50% of SS benefit when benefit is low (H-5)", () => {
    // IRS Pub 915 Worksheet 1:
    // ssBenefit = $6,000, otherIncome = $33,000
    // Combined = 33,000 + 3,000 = 36,000 (> 34,000)
    // Tier 1 component: lesser of $4,500 or 50% of benefit ($3,000) = $3,000
    // Tier 2 component: 85% of (36,000 - 34,000) = $1,700
    // Total = 3,000 + 1,700 = $4,700 (capped at 85% of 6,000 = 5,100)
    const tax = calculateTaxableSS(6_000, 33_000);
    expect(tax).toBe(4700);
  });
});
