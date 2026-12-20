import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS } from "../../plan/defaults";
import type { SimulationParams } from "../../types";
import { runPath } from "../simulation";
import { runMonteCarlo } from "../monteCarlo";
import { suppliedIraHistory } from "./fixtures/accountHistory";

const BASE: SimulationParams = {
  ...DEFAULT_PARAMS, taxCalculation:"detailed", federalTaxVariant: "singleBasic2026", currentAge: 70, retirementAge: 70, deathAge: 72,
  accountHistory:suppliedIraHistory(),
  taxable: 0, deferred: 0, roth: 0, hsa: 0, cashBuffer: 0,
  salary: 0, salaryGrowth: 0, contribution401k: 0, contributionRoth: 0,
  contributionBrokerage: 0, contributionHSA: 0, companyMatchRate: 0, companyDiscretionaryRate: 0,
  socialSecurityMonthly: 0, socialSecurityBenefitBasis: "claimAmount", pensionEnabled: false, realEstateDownsizeEnabled: false,
  healthcareEnabled: false, ltcShockEnabled: false, cashBufferEnabled: false,
  rothConversionEnabled: false, taxAwareBracketFill: false, proportionalWithdrawals: false,
  meanReturn: 0, volatility: 0, bondMeanReturn: 0, bondVolatility: 0, bondAllocation: 0,
  glidepathEnabled: false, stochasticInflationEnabled: false, inflationRate: 0,
  jumpDiffusionEnabled: false, copulaEnabled: false, cashBufferTargetYield: 0,
  advancedTaxEnabled: false, taxRateIncome: 0, taxRateCapGains: 0, taxDragBrokerage: 0,
  stepUpInBasisEnabled: true, heirTaxRate: 0, spendingPolicy: "fixedReal", withdrawalStrategy: "percentage",
};

describe("public-engine funding fixtures", () => {
  it("uses the opening calendar and expires the senior deduction after 2028", () => {
    for (const [baseTaxYear, expectedTax] of [[2026, 585], [2029, 1185]]) {
      const result = runPath({ ...BASE, currentAge: 65, retirementAge: 65, deathAge: 66,
        baseTaxYear, federalTaxVariant: "singleAge2026", advancedTaxEnabled: true,
        cashBufferEnabled:true, cashBuffer: 300000, cashBufferTargetYield: 0.1, initialWithdrawalRate: 0 }, true);
      const record = result.annualRecords![0];
      expect(record.period.taxYear).toBe(baseTaxYear);
      expect(record.tax.totalTax).toBeCloseTo(expectedTax, 2);
      expect(result.path[1]).toBeCloseTo(330000 - expectedTax, 2);
    }
  });
  it("uses the supplied opening bracket index without changing fixed nominal thresholds", () => {
    const result = runPath({ ...BASE, currentAge: 65, retirementAge: 65, deathAge: 66,
      baseTaxYear: 2029, baseTaxBracketIndex: 2, federalTaxVariant: "singleAge2026", advancedTaxEnabled: true,
      cashBufferEnabled:true, cashBuffer: 400000, cashBufferTargetYield: 0.1, initialWithdrawalRate: 0 }, true);
    expect(result.annualRecords![0].taxContext.bracketIndex).toBe(2);
    expect(result.annualRecords![0].tax.totalTax).toBeCloseTo(370, 2); // (40,000 - 2 * (16,100 + 2,050)) * 10%.
  });
  it("uses aggregate basis and long-term planning treatment regardless of purchase year", () => {
    for (const [taxablePurchaseYear, netFraction, character] of [[2024, 0.9, "longTermGains"], [2026, 0.9, "longTermGains"]] as const) {
      const result = runPath({ ...BASE, deathAge: 71, taxable: 100000, taxableBasisRatio: 0.5,
        taxableBasisSource: "providedAggregate", taxablePurchaseYear, initialWithdrawalRate: 0.1,
        taxRateIncome: 0.3, taxRateCapGains: 0.2 }, true);
      const gross = 10000 / netFraction;
      expect(result.taxablePath[1]).toBeCloseTo(100000 - gross, 2);
      expect(result.annualRecords![0].income[character]).toBeCloseTo(gross / 2, 2);
      expect(result.totalShortfall).toBe(0);
    }
  });
  it("R03: processes exactly two periods and reports the final $20 shortfall", () => {
    const result = runPath({ ...BASE, cashBuffer: 100, initialWithdrawalRate: 0.6 }, true);
    expect(Array.from(result.path)).toEqual([100, 40, 0]);
    expect(result).toMatchObject({ isBankrupt: true, bankruptcyAge: 71, totalShortfall: 20, shortfallYears: 1, estateValue: 0 });
    expect(runMonteCarlo({ ...BASE, cashBuffer: 100, initialWithdrawalRate: 0.6 }, 10, 42).successRate).toBe(0);
  });
  it("R03: exact depletion after all requirements succeeds", () => {
    const params = { ...BASE, cashBuffer: 120, initialWithdrawalRate: 0.5 };
    const result = runPath(params, true);
    expect(Array.from(result.path)).toEqual([120, 60, 0]);
    expect(result).toMatchObject({ isBankrupt: false, totalShortfall: 0, estateValue: 0 });
    expect(runMonteCarlo(params, 10, 42).successRate).toBe(100);
  });
  it.each([false, true])("R02: uses $100k cash after $10k brokerage for $55k spending, reserve=%s", cashBufferEnabled => {
    const result = runPath({ ...BASE, deathAge: 71, taxable: 10000, cashBuffer: 100000, initialWithdrawalRate: 0.5, cashBufferEnabled }, true);
    expect(Array.from(result.path)).toEqual([110000, 55000]);
    expect(result).toMatchObject({ isBankrupt: false, totalShortfall: 0, estateValue: 55000 });
  });
  it("R10: $12k pension funds $10k replacement spending with no investment wealth", () => {
    const result = runPath({ ...BASE, salary: 10000, withdrawalStrategy: "replacement", retirementSpendReplacement: 1, pensionEnabled: true, pensionMonthly: 1000, pensionStartAge: 70 }, true);
    expect(Array.from(result.path)).toEqual([0, 2000, 4000]);
    expect(result).toMatchObject({ isBankrupt: false, totalShortfall: 0, estateValue: 4000 });
  });
  it("R01: funds $200k and its complete tax bill from sufficient deferred wealth", () => {
    const result = runPath({ ...BASE, deathAge: 71, deferred: 2000000, initialWithdrawalRate: 0.1, advancedTaxEnabled: true }, true);
    const gross = (200000 - 28696) / 0.68;
    expect(result).toMatchObject({ totalShortfall: 0, isBankrupt: false });
    expect(result.deferredPath[1]).toBeCloseTo(2000000 - gross, 2);
    expect(result.taxPaid[1]).toBeCloseTo(gross - 200000, 2);
    expect(result.annualRecords).toHaveLength(1);
    expect(result.annualRecords![0].fundedConsumption).toBe(200000);
    expect(result.annualRecords![0].conservationResidual).toBeCloseTo(0, 6);
    expect(result.annualRecords![0].unpaidTax).toBeLessThan(0.01);
  });
  it("R06: a working conversion includes wages and the gains funding its tax", () => {
    const result = runPath({ ...BASE, currentAge: 60, retirementAge: 65, deathAge: 61, salary: 200000,
      deferred: 500000, taxable: 100000, advancedTaxEnabled: true,
      rothConversionEnabled: true, rothConversionAmount: 50000, rothConversionEndAge: 65 }, true);
    // $14,570 conversion increment; sale gains face 15% LTCG + 3.8% NIIT.
    const sale = 14570 / (1 - 0.5 * 0.188);
    expect(result.taxablePath[1]).toBeCloseTo(100000 - sale, 2);
    expect(result.taxPaid[1]).toBeCloseTo(sale, 2);
    expect(result.deferredPath[1]).toBe(450000);
    expect(result.rothPath[1]).toBe(50000);
    const record = result.annualRecords![0];
    expect(record.income.wages).toBe(200000);
    expect(record.income.longTermGains).toBeCloseTo(sale * 0.5, 2);
    expect(record.taxLiability - record.externalWithholding).toBeCloseTo(record.portfolioTaxPaid, 2);
    expect(record.conservationResidual).toBeCloseTo(0, 6);
  });
  it("R05: conversion income feeds back into the same year's SS taxation", () => {
    const result = runPath({ ...BASE, deathAge: 71, cashBuffer: 100000, deferred: 200000, initialWithdrawalRate: 0,
      advancedTaxEnabled: true, socialSecurityMonthly: 20000 / 12, socialSecurityAge: 67,
      pensionEnabled: true, pensionMonthly: 10000 / 12, pensionStartAge: 70,
      rothConversionEnabled: true, rothConversionAmount: 20000, rothConversionEndAge: 72 }, true);
    const record = result.annualRecords![0];
    // Combined income $40k: $4,500 + 85% * ($40k - $34k) = $9,600.
    expect(record.tax.taxableSocialSecurity).toBeCloseTo(9600, 2);
    expect(record.tax.totalTax).toBeCloseTo(1240 + (39600 - 16100 - 12400) * 0.12, 2);
    expect(record.income.conversions).toBe(20000);
    expect(record.shortfall).toBe(0);
  });
  it("R11: fixed conversions and bracket fill share one cap-aware decision", () => {
    const result = runPath({ ...BASE, deathAge: 71, cashBuffer: 100000, deferred: 200000, initialWithdrawalRate: 0,
      advancedTaxEnabled: true, socialSecurityMonthly: 20000 / 12, socialSecurityAge: 67,
      pensionEnabled: true, pensionMonthly: 10000 / 12, pensionStartAge: 70,
      rothConversionEnabled: true, rothConversionAmount: 50000, rothConversionEndAge: 72,
      taxAwareBracketFill: true, taxAwareBracketCap: 10000 }, true);
    const record = result.annualRecords![0];
    // In the 50% SS phase-in: taxable ordinary = 1.5*conversion - $8,600.
    expect(record.conversion).toBeCloseTo(12400, 2);
    expect(record.tax.taxableOrdinary).toBeCloseTo(10000, 2);
    expect(record.tax.totalTax).toBeCloseTo(1000, 2);
    expect(record.entries.filter(entry => entry.kind === "transfer" && entry.reason === "conversion")).toHaveLength(1);
    expect(record.capOverride).toBeNull();
  });
  it("reports when required income already exceeds the preferred bracket cap", () => {
    const result = runPath({ ...BASE, deathAge: 71, deferred: 200000, initialWithdrawalRate: 0,
      advancedTaxEnabled: true, pensionEnabled: true, pensionMonthly: 100000 / 12, pensionStartAge: 70,
      rothConversionEnabled: true, rothConversionAmount: 50000, rothConversionEndAge: 72,
      taxAwareBracketFill: true, taxAwareBracketCap: 10000 }, true);
    expect(result.annualRecords![0]).toMatchObject({ conversion: 0, capOverride: "required-income", shortfall: 0 });
  });
  it("R14: records and taxes cash interest before the closing snapshot", () => {
    const result = runPath({ ...BASE, deathAge: 71, cashBufferEnabled:true, cashBuffer: 200000, cashBufferTargetYield: 0.1,
      initialWithdrawalRate: 0, advancedTaxEnabled: true }, true);
    expect(result.path[1]).toBeCloseTo(219610, 2);
    expect(result.taxPaid[1]).toBeCloseTo(390, 2);
    const record = result.annualRecords![0];
    expect(record.investmentGain).toBeCloseTo(20000, 2);
    expect(record.portfolioTaxPaid).toBeCloseTo(390, 2);
    expect(record.unpaidTax).toBe(0);
    expect(record.income.interest).toBeCloseTo(20000, 2);
  });
});
