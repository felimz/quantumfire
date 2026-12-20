import { describe, it, expect } from "vitest";
import { runPath } from "../simulation";
import { DEFAULT_PARAMS } from "../../plan/defaults";
import { SimulationParams } from "../../types";

describe("Phase 0: Conservation-of-Money Ledger Invariant", () => {
  it("conserves money in a pure accumulation phase with 0% return", () => {
    const params: SimulationParams = {
      ...DEFAULT_PARAMS,
      currentAge: 30,
      retirementAge: 40,
      deathAge: 50,
      taxable: 100_000,
      deferred: 100_000,
      roth: 100_000,
      cashBuffer: 0,
      hsa: 0,
      meanReturn: 0,
      volatility: 0,
      inflationRate: 0,
      salary: 100_000,
      salaryGrowth: 0,
      contribution401k: 10_000,
      contributionRoth: 5_000,
      contributionBrokerage: 5_000,
      contributionHSA: 0,
      companyMatchRate: 0,
      companyDiscretionaryRate: 0,
      advancedTaxEnabled: false,
      stochasticInflationEnabled: false,
      jumpDiffusionEnabled: false,
      copulaEnabled: false,
      healthcareEnabled: false,
      ltcShockEnabled: false,
      cashBufferEnabled: false,
      rothConversionEnabled: false,
      taxAwareBracketFill: false,
      glidepathEnabled: false,
      taxDragBrokerage: 0,
    };

    const res = runPath(params, true);

    // Each year from age 30 to 39: $20k contributions are added.
    // At age 30 (yr 0): 300k
    // At age 31 (yr 1): 320k
    // At age 35 (yr 5): 400k
    // At age 40 (yr 10): 500k
    for (let yr = 0; yr <= 10; yr++) {
      const expected = 300_000 + yr * 20_000;
      expect(res.path[yr]).toBeCloseTo(expected, 1);
    }
  });

  // Verified C-1 fix: surplus proceeds from gross-up are reinvested into taxableLots.
  it("conserves money during taxable retirement drawdown (C-1 leak detection)", () => {
    const params: SimulationParams = {
      ...DEFAULT_PARAMS,
      currentAge: 65,
      retirementAge: 65,
      deathAge: 75,
      taxable: 1_000_000,
      deferred: 0,
      roth: 0,
      cashBuffer: 0,
      hsa: 0,
      meanReturn: 0,
      volatility: 0,
      inflationRate: 0,
      salary: 0,
      socialSecurityMonthly: 0,
      pensionEnabled: false,
      initialWithdrawalRate: 0.04, // $40k spend
      advancedTaxEnabled: true,
      stochasticInflationEnabled: false,
      jumpDiffusionEnabled: false,
      copulaEnabled: false,
      healthcareEnabled: false,
      ltcShockEnabled: false,
      cashBufferEnabled: false,
      rothConversionEnabled: false,
      taxAwareBracketFill: false,
      glidepathEnabled: false,
      taxDragBrokerage: 0,
    };

    const res = runPath(params, true);

    // Year 1: Starting $1,000,000. Spending is $40,000.
    // Decline in wealth should exactly equal spending ($40k) + tax paid!
    const wealthDecline = res.path[0] - res.path[1];
    const taxPaid = res.taxPaid[1];
    const expectedDecline = 40_000 + taxPaid;

    // In current buggy code, wealthDecline is $42,000 while taxPaid is 0, leaking $2,000!
    expect(Math.abs(wealthDecline - expectedDecline)).toBeLessThan(1.0);
  });
});
