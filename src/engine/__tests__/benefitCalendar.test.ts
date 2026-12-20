import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS } from "../../plan/defaults";
import { runPath } from "../simulation";
import { fullRetirementAgeMonths, retiredWorkerFactor } from "../socialSecurity";
import { getRMDDivisor, getRMDStartAge } from "../rmd";
import { validateScenario } from "../../plan/scenario";

const BASE = {
  ...DEFAULT_PARAMS, currentAge: 73, retirementAge: 73, deathAge: 74,
  taxable: 0, deferred: 0, roth: 0, hsa: 0, cashBuffer: 0,
  salary: 0, salaryGrowth: 0, contribution401k: 0, contributionRoth: 0,
  contributionBrokerage: 0, contributionHSA: 0, companyMatchRate: 0, companyDiscretionaryRate: 0,
  socialSecurityMonthly: 0, pensionEnabled: false, realEstateDownsizeEnabled: false,
  healthcareEnabled: false, ltcShockEnabled: false, cashBufferEnabled: false,
  rothConversionEnabled: false, taxAwareBracketFill: false, proportionalWithdrawals: false,
  meanReturn: 0, volatility: 0, bondMeanReturn: 0, bondVolatility: 0, bondAllocation: 0,
  glidepathEnabled: false, stochasticInflationEnabled: false, inflationRate: 0,
  jumpDiffusionEnabled: false, copulaEnabled: false, cashBufferTargetYield: 0,
  advancedTaxEnabled: false, taxRateIncome: 0, taxRateCapGains: 0, taxDragBrokerage: 0,
  initialWithdrawalRate: 0, heirTaxRate: 0,
};

describe("dated retired-worker and RMD rules", () => {
  it("reconstructs SSA cohort full retirement ages, including fractional years", () => {
    expect([1937, 1938, 1942, 1943, 1954, 1955, 1959, 1960].map(fullRetirementAgeMonths))
      .toEqual([780, 782, 790, 792, 792, 794, 802, 804]);
  });
  it("matches SSA retired-worker reductions and full delayed credits", () => {
    // SSA's age-62 table: 1954 = 25%, 1959 = 29 1/6%, 1960 = 30% reduction.
    expect(retiredWorkerFactor(744, 1954)).toBeCloseTo(0.75, 12);
    expect(retiredWorkerFactor(744, 1959)).toBeCloseTo(17 / 24, 12);
    expect(retiredWorkerFactor(744, 1960)).toBeCloseTo(0.7, 12);
    expect(retiredWorkerFactor(802, 1959)).toBe(1);
    expect(retiredWorkerFactor(840, 1954)).toBeCloseTo(1.32, 12);
    expect(retiredWorkerFactor(840, 1959)).toBeCloseTo(1 + 38 / 150, 12);
    // Born 1939: FRA 65y4m, 56 delayed months at 7% per year.
    expect(retiredWorkerFactor(840, 1939)).toBeCloseTo(1 + 56 * 0.07 / 12, 12);
    expect(() => retiredWorkerFactor(743, 1960)).toThrow("62 through 70");
    expect(() => retiredWorkerFactor(841, 1960)).toThrow("62 through 70");
  });
  it("uses current-law cohort thresholds and keeps 1959 alternatives explicit", () => {
    expect([1950, 1951, 1958, 1959, 1960].map(year => getRMDStartAge(year))).toEqual([72, 73, 73, 73, 75]);
    expect(getRMDStartAge(1959, "age75Alternative")).toBe(75);
    expect(getRMDDivisor(72, 1950)).toBe(27.4);
    expect(getRMDDivisor(73, 1953)).toBe(26.5);
    expect(getRMDDivisor(74, 1952)).toBe(25.5);
    expect(getRMDDivisor(74, 1960)).toBe(0);
    expect(getRMDDivisor(73, 1959, "age75Alternative")).toBe(0);
  });
  it("uses the prior December balance rather than current contributions or growth", () => {
    const result = runPath({ ...BASE, retirementAge: 80, deferred: 1000000,
      contribution401k: 30000, meanReturn: 0.1 }, true);
    const record = result.annualRecords![0];
    expect(record.income.deferred).toBeCloseTo(1000000 / 26.5, 8);
    // Zero wages cannot support regular employee contributions. The prior-year
    // RMD base stays $1m and no unsupported $30k pretax deposit is invented.
    expect(record.closing.deferred).toBeCloseTo((1000000 - 1000000 / 26.5) * 1.1, 8);
    expect(record.conservationResidual).toBeCloseTo(0, 8);
  });
  it("defers only an explicitly eligible employer plan while still working", () => {
    const params = { ...BASE, currentAge: 75, retirementAge: 76, deathAge: 77, deferred: 1000000,
      deferredRmdRule: "employerPlanStillWorking" as const };
    const result = runPath(params, true);
    expect(result.annualRecords![0].income.deferred).toBe(0);
    expect(result.annualRecords![1].income.deferred).toBeCloseTo(1000000 / 23.7, 8);
    const ira = runPath({ ...params, deferredRmdRule: "ageBased" }, true);
    expect(ira.annualRecords![0].income.deferred).toBeCloseTo(1000000 / 24.6, 8);
  });
  it("does not apply a claiming-age factor a second time to a supplied award", () => {
    const params = { ...BASE, currentAge: 70, retirementAge: 70, deathAge: 71,
      socialSecurityAge: 62, socialSecurityMonthly: 1000 };
    const pia = runPath(params, true).annualRecords![0]; // born 1956, FRA 66y4m
    expect(pia.income.socialSecurity).toBeCloseTo(8800, 8);
    const award = runPath({ ...params, socialSecurityBenefitBasis: "claimAmount" }, true).annualRecords![0];
    expect(award.income.socialSecurity).toBe(12000);
    expect(award.closing.cash).toBe(0);
    expect(award.closing.taxable).toBe(12000);
  });
  it("applies the annual earnings test automatically without asking for monthly history", () => {
    const params = { ...BASE, currentAge: 62, retirementAge: 70, deathAge: 75,
      salary: 33400, socialSecurityAge: 62, socialSecurityMonthly: 800 };
    expect(validateScenario(params)).toEqual([]);
    const record=runPath({...params,socialSecurityBenefitBasis:"claimAmount"},true).annualRecords![0];
    expect(record.income.socialSecurity).toBeCloseTo(5140,8); // SSA's 2026 $800/month, $33,400 wages example.
    expect(validateScenario({ ...params, retirementAge: 62 })).toEqual([]);
    expect(validateScenario({ ...params, currentAge: 67, socialSecurityAge: 67 })).toEqual([]);
  });
  it("distinguishes nominal and CPI-linked pensions in actual cash flows", () => {
    const params = { ...BASE, deathAge: 75, pensionEnabled: true, pensionMonthly: 1000, inflationRate: 0.1 };
    const nominal = runPath(params, true);
    const linked = runPath({ ...params, pensionInflationAdjusted: true }, true);
    expect(nominal.annualRecords!.map(year => year.income.pension)).toEqual([12000, 12000]);
    expect(linked.annualRecords![0].income.pension).toBe(12000);
    expect(linked.annualRecords![1].income.pension).toBeCloseTo(13200, 8);
  });
});
