import { describe, it, expect } from "vitest";
import { runPath } from "../simulation";
import { calculateTaxes, calculateTaxableSS } from "../taxEngine";
import { DEFAULT_PARAMS } from "../../plan/defaults";
import { SimulationParams } from "../../types";

describe("Phase 0: Oracle Test Harness (Analytical Closed-Form Truths)", () => {
  // Pure zero-noise baseline
  const ZERO_BASE: SimulationParams = {
    ...DEFAULT_PARAMS,
    currentAge: 60,
    retirementAge: 60,
    deathAge: 80,
    salary: 0,
    taxable: 0,
    deferred: 0,
    roth: 0,
    hsa: 0,
    cashBuffer: 0,
    contribution401k: 0,
    contributionRoth: 0,
    contributionBrokerage: 0,
    contributionHSA: 0,
    companyMatchRate: 0,
    companyDiscretionaryRate: 0,
    socialSecurityMonthly: 0,
    pensionEnabled: false,
    realEstateDownsizeEnabled: false,
    healthcareEnabled: false,
    ltcShockEnabled: false,
    cashBufferEnabled: false,
    rothConversionEnabled: false,
    taxAwareBracketFill: false,
    proportionalWithdrawals: false,
    glidepathEnabled: false,
    stochasticInflationEnabled: false,
    jumpDiffusionEnabled: false,
    copulaEnabled: false,
    inflationRate: 0,
    taxDragBrokerage: 0,
    meanReturn: 0.05,
    volatility: 0,
    bondAllocation: 0,
    bondMeanReturn: 0,
    bondVolatility: 0,
    advancedTaxEnabled: false,
    taxRateIncome: 0,
    taxRateCapGains: 0,
    withdrawalStrategy: "percentage",
    spendingPolicy: "fixedReal",
    initialWithdrawalRate: 0,
  };

  it("Oracle 1: Pure Compound Growth FV = PV * (1 + r)^N in Roth (tax-free)", () => {
    const PV = 100_000;
    const r = 0.07;
    const N = 20; // 60 -> 80

    const params: SimulationParams = {
      ...ZERO_BASE,
      roth: PV,
      meanReturn: r,
    };

    const res = runPath(params, true);
    const expectedFV = PV * Math.pow(1 + r, N);
    const finalWealth = res.path[N];

    // Floating point precision within 0.01%
    expect(Math.abs(finalWealth - expectedFV) / expectedFV).toBeLessThan(0.0001);
  });

  it("Oracle 2: Standard Deduction shelters $16,100 of ordinary income", () => {
    const tax0 = calculateTaxes(16_100, 0, 1.0);
    expect(tax0.ordinaryTax).toBe(0);
    expect(tax0.totalTax).toBe(0);

    const tax100 = calculateTaxes(16_200, 0, 1.0);
    // $100 taxable in 10% bracket = $10.00
    expect(tax100.ordinaryTax).toBeCloseTo(10.0, 2);
  });

  it("Oracle 3: NIIT 3.8% triggers only above $200,000 MAGI", () => {
    const taxSub = calculateTaxes(150_000, 40_000, 1.0); // MAGI 190k
    expect(taxSub.niit).toBe(0);

    const taxOver = calculateTaxes(180_000, 40_000, 1.0); // MAGI 220k, excess = 20k
    expect(taxOver.niit).toBeCloseTo(20_000 * 0.038, 2);
  });

  it("Oracle 4: Social Security provisional income tiers (IRS Pub 915)", () => {
    // Under base amount ($25,000): 0% taxable
    expect(calculateTaxableSS(10_000, 15_000)).toBe(0); // combined = 20,000 <= 25,000

    // Between $25,000 and $34,000: 50% of excess
    // combined = 20,000 + 0.5 * 12,000 = 26,000 -> excess over 25k is 1,000 -> taxable = 500
    expect(calculateTaxableSS(12_000, 20_000)).toBe(500);

    // Max cap: 85% of total benefit
    expect(calculateTaxableSS(10_000, 100_000)).toBe(8_500);
  });
});
