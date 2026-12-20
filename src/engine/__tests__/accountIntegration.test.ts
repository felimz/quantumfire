import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS } from "../../plan/defaults";
import { runPath, createPathRunner } from "../simulation";
import { runMonteCarlo } from "../monteCarlo";
import type { AccountHistory } from "../../plan/accountHistory";
import { freezeScenario } from "../../plan/accountHistory";
import { AccountAccessState } from "../accountAccess";
import { AnnualLedger } from "../ledger";
import { createTimeline } from "../timeline";
import { TaxableLotTracker } from "../portfolio";
import { emptyIncome } from "../annualTax";
import { planAnnualFunding, commitAnnualFunding } from "../cashFlow";
import {
  baselineProjectionRows,
  baselineProjectionCsv,
} from "../../utils/projectionExport";
import { assertValidResult } from "../resultContract";

const documented = (): AccountHistory => ({
  version: 1,
  birthMonthDay: { month: 7, day: 2 },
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
const base = () => ({
  ...DEFAULT_PARAMS,
  currentAge: 55,
  retirementAge: 55,
  deathAge: 56,
  accountAccessMode: "historyBased" as const,
  accountHistory: documented(),
  taxable: 0,
  deferred: 0,
  roth: 0,
  hsa: 0,
  cashBuffer: 0,
  salary: 10000,
  salaryGrowth: 0,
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
  meanReturn: 0,
  volatility: 0,
  bondMeanReturn: 0,
  bondVolatility: 0,
  bondAllocation: 0,
  glidepathEnabled: false,
  stochasticInflationEnabled: false,
  inflationRate: 0,
  jumpDiffusionEnabled: false,
  copulaEnabled: false,
  cashBufferTargetYield: 0,
  taxDragBrokerage: 0,
  advancedTaxEnabled: false,
  taxRateIncome: 0.2,
  taxRateCapGains: 0.15,
  withdrawalStrategy: "replacement" as const,
  retirementSpendReplacement: 1,
  heirTaxRate: 0,
});

describe("production account history and joint funding integration", () => {
  it("funds exact net spending with ordinary and deferred early-distribution taxes", () => {
    const result = runPath({ ...base(), deferred: 20000 }, true),
      record = result.annualRecords![0];
    const gross = 10000 / 0.7;
    expect(record.income.deferred).toBeCloseTo(gross, 2);
    expect(record.income.deferredAdditionalTax).toBeCloseTo(gross * 0.1, 2);
    expect(record.tax.ordinaryTax).toBeCloseTo(gross * 0.2, 2);
    expect(record.tax.penalties).toBeCloseTo(gross * 0.1, 2);
    expect(record.fundedConsumption).toBe(10000);
    expect(record.shortfall).toBe(0);
    expect(record.closing.deferred).toBeCloseTo(20000 - gross, 2);
    expect(record.conservationResidual).toBeCloseTo(0, 8);
  });
  it("unknown or unavailable plan access cannot erase shortfall despite positive gross wealth", () => {
    const params = base();
    params.deferredRolloverAtRetirement=false;
    params.accountHistory.deferred = {
      ...params.accountHistory.deferred,
      planType: "employerPlan",
      access: "unavailable",
      accessDocumented: false,
    };
    const result = runPath(
      {
        ...params,
        deferred: 1000000,
        rothConversionEnabled: true,
        rothConversionAmount: 10000,
      },
      true,
    );
    expect(result.isBankrupt).toBe(true);
    expect(result.totalShortfall).toBe(10000);
    expect(result.path[1]).toBe(1000000);
    expect(result.annualRecords![0].conversion).toBe(0);
    expect(result.annualRecords![0].income.deferred).toBe(0);
  });
  it("undocumented Roth components are nonqualified earnings rather than invented contribution basis", () => {
    const params = base();
    params.accountHistory.roth = {
      mode: "unknown",
      firstVerifiedTaxYear: null,
      regularContributionBasis: 0,
      conversions: [],
    };
    const result = runPath({ ...params, roth: 20000 }, true),
      record = result.annualRecords![0];
    expect(record.income.rothEarnings).toBeCloseTo(10000 / 0.7, 2);
    expect(record.income.rothAdditionalTax).toBeCloseTo((10000 / 0.7) * 0.1, 2);
    expect(record.accountDistributions.rothRegularBasis).toBe(0);
    expect(record.accountDistributions.rothLegacyTaxFree).toBe(0);
    expect(result.closingAccessHistory!.roth.firstVerifiedTaxYear).toBeNull();
  });
  it("spends known regular basis once and resets it independently for every Monte Carlo path", () => {
    const params = { ...base(), deathAge: 57, roth: 20000 };
    params.accountHistory.roth.regularContributionBasis = 10000;
    const result = runPath(params, true);
    expect(result.annualRecords![0].accountDistributions.rothRegularBasis).toBe(
      10000,
    );
    expect(result.annualRecords![0].income.rothEarnings).toBe(0);
    expect(result.annualRecords![1].accountDistributions.rothRegularBasis).toBe(
      0,
    );
    expect(result.annualRecords![1].income.rothEarnings).toBe(10000);
    expect(result.totalShortfall).toBe(3000);
    expect(result.closingAccessHistory!.roth.regularContributionBasis).toBe(0);
    const monte = runMonteCarlo(params, 10, 42);
    expect(monte.data.map((row) => row.median)).toEqual([20000, 10000, 0]);
    expect(monte.outcomeDistributions.realShortfall.mean).toBe(3000);
    const runner = createPathRunner(params);
    expect([...runner(true).path]).toEqual([...runner(true).path]);
  });
  it("orders historic conversion components and charges recapture separately from earnings income", () => {
    const params = { ...base(), salary: 12000, roth: 20000 };
    params.accountHistory.roth.conversions = [
      { taxYear: 2024, taxable: 6000, nontaxable: 4000 },
    ];
    const result = runPath(params, true),
      record = result.annualRecords![0],
      gross = (12000 - 2400) / 0.7;
    expect(record.accountDistributions.rothGross).toBeCloseTo(gross, 2);
    expect(record.accountDistributions.rothTaxableConversionBasis).toBe(6000);
    expect(record.accountDistributions.rothNontaxableConversionBasis).toBe(
      4000,
    );
    expect(record.income.rothEarnings).toBeCloseTo(gross - 10000, 2);
    expect(record.income.rothAdditionalTax).toBeCloseTo(
      600 + (gross - 10000) * 0.1,
      2,
    );
    expect(record.income.conversions).toBe(0);
    expect(record.fundedConsumption).toBe(12000);
  });
  it("includes the current conversion in the same withdrawal decision without taxing its basis twice", () => {
    const params = {
      ...base(),
      deferred: 20000,
      rothConversionEnabled: true,
      rothConversionAmount: 10000,
    };
    params.accountHistory.roth = {
      mode: "documented",
      firstVerifiedTaxYear: null,
      regularContributionBasis: 0,
      conversions: [],
    };
    const result = runPath(params, true),
      record = result.annualRecords![0];
    const rothDraw = 5000 / 0.9;
    expect(record.conversion).toBe(10000);
    expect(record.income.conversions).toBe(10000);
    expect(record.income.deferred).toBe(10000);
    expect(record.income.rothEarnings).toBe(0);
    expect(record.income.deferredAdditionalTax).toBe(1000);
    expect(record.income.rothAdditionalTax).toBeCloseTo(rothDraw * 0.1, 2);
    expect(record.accountDistributions.rothGross).toBeCloseTo(rothDraw, 2);
    expect(record.closing.roth).toBeCloseTo(10000 - rothDraw, 2);
    expect(result.closingAccessHistory!.roth).toMatchObject({
      firstVerifiedTaxYear: 2026,
      conversions: [{ taxYear: 2026, nontaxable: 0 }],
    });
  });
  it("uses old paid HSA credit once and taxes only the nonmedical excess", () => {
    const params = { ...base(), hsa: 20000 };
    params.accountHistory.hsa.expenses = [
      {
        id: "prior-paid",
        incurredDate: "2020-06-01",
        paidDate: "2020-06-15",
        qualifiedAmount: 5000,
        previouslyReimbursed: 0,
        previouslyDeducted: 0,
        qualificationConfirmed: true,
        incurredAfterEstablishmentConfirmed: true,
      },
    ];
    const result = runPath(params, true),
      record = result.annualRecords![0],
      gross = (10000 - 2000) / 0.6;
    expect(record.accountDistributions.hsaGross).toBeCloseTo(gross, 2);
    expect(record.income.hsaQualified).toBe(5000);
    expect(record.income.hsaNonmedical).toBeCloseTo(gross - 5000, 2);
    expect(record.income.hsaAdditionalTax).toBeCloseTo((gross - 5000) * 0.2, 2);
    expect(
      result.closingAccessHistory!.hsa.expenses[0].previouslyReimbursed,
    ).toBe(5000);
    expect(record.shortfall).toBe(0);
  });
  it("treats only the declared medical subset as a qualified direct HSA payment", () => {
    const params = {
      ...base(),
      salary: 0,
      hsa: 2000,
      healthcareEnabled: true,
      healthcareAnnualBaseCost: 1000,
    };
    params.accountHistory.qualifiedMedicalAnnualBase = 1000;
    params.accountHistory.qualifiedMedicalConfirmed = true;
    const qualified = runPath(params, true).annualRecords![0];
    expect(qualified.income.hsaQualified).toBe(1000);
    expect(qualified.income.hsaNonmedical).toBe(0);
    expect(qualified.tax.totalTax).toBe(0);
    expect(qualified.closing.hsa).toBe(1000);
    expect(qualified.requiredConsumption).toBe(1000);
    expect(qualified.fundedConsumption).toBe(1000);
    const generic = {
      ...params,
      accountHistory: {
        ...params.accountHistory,
        qualifiedMedicalAnnualBase: 0,
        qualifiedMedicalConfirmed: false,
      },
    };
    const nonmedical = runPath(generic, true).annualRecords![0];
    expect(nonmedical.income.hsaQualified).toBe(0);
    expect(nonmedical.income.hsaNonmedical).toBeCloseTo(1000 / 0.6, 2);
    expect(nonmedical.tax.totalTax).toBeCloseTo((1000 / 0.6) * 0.4, 2);
  });
  it("creates no reimbursement credit for unpaid medical requirements", () => {
    const params = {
      ...base(),
      salary: 0,
      hsa: 500,
      healthcareEnabled: true,
      healthcareAnnualBaseCost: 1000,
    };
    params.accountHistory.qualifiedMedicalAnnualBase = 1000;
    params.accountHistory.qualifiedMedicalConfirmed = true;
    const failed = runPath(params, true);
    expect(failed.totalShortfall).toBe(500);
    expect(failed.annualRecords![0].income.hsaQualified).toBe(500);
    expect(failed.closingAccessHistory!.hsa.expenses).toEqual([]);
    const funded = runPath({ ...params, cashBuffer: 500 }, true);
    expect(funded.totalShortfall).toBe(0);
    expect(funded.closingAccessHistory!.hsa.expenses).toMatchObject([
      { qualifiedAmount: 500, previouslyReimbursed: 0 },
    ]);
  });
  it("uses the known half-year birthday boundary and an explicit conservative unknown birthday", () => {
    const params = {
      ...base(),
      currentAge: 60,
      retirementAge: 60,
      deathAge: 61,
      roth: 20000,
    };
    params.accountHistory.birthMonthDay = { month: 7, day: 1 };
    const qualified = runPath(params, true).annualRecords![0];
    expect(qualified.income.rothEarnings).toBe(0);
    expect(qualified.accountDistributions.rothQualified).toBe(10000);
    params.accountHistory.birthMonthDay = { month: 7, day: 2 };
    expect(
      runPath(params, true).annualRecords![0].income.rothAdditionalTax,
    ).toBeCloseTo((10000 / 0.7) * 0.1, 2);
    params.accountHistory.birthMonthDay = null;
    expect(
      runPath(params, true).annualRecords![0].income.rothAdditionalTax,
    ).toBeCloseTo((10000 / 0.7) * 0.1, 2);
  });
  it("closing funding uses its later eligibility date and remaining component history", () => {
    const params = {
      ...base(),
      currentAge: 58,
      retirementAge: 58,
      deathAge: 60,
      roth: 1000,
      taxable: 3000,
      taxableBasisRatio: 0,
      salary: 1000,
      meanReturn: 0.1,
      cashBufferEnabled: true,
      cashBufferTargetYield: -0.99,
    };
    params.accountHistory.birthMonthDay = { month: 6, day: 30 };
    const result = runPath(params, true),
      record = result.annualRecords![1];
    // Year 1 brokerage: (3000-1000/.85)*1.1. Year 2 spends 1000/.85,
    // refills the entire remaining $829.4117647, then cash loses 99%.
    const refill = (3000 - 1000 / 0.85) * 1.1 - 1000 / 0.85;
    const closingNeed = refill * 0.15 - refill * 0.01;
    expect(record.accountDistributions.rothGross).toBeCloseTo(closingNeed, 2);
    expect(record.accountDistributions.rothQualified).toBeCloseTo(
      closingNeed,
      2,
    );
    expect(record.income.rothEarnings).toBe(0);
    expect(record.income.rothAdditionalTax).toBe(0);
    expect(record.shortfall).toBe(0);
  });
  it("January 1 birth inputs apply SSA's preceding-cohort factor", () => {
    const params = {
      ...base(),
      currentAge: 66,
      retirementAge: 66,
      deathAge: 67,
      salary: 0,
      socialSecurityMonthly: 1000,
      socialSecurityAge: 62,
    };
    params.accountHistory.birthMonthDay = { month: 1, day: 1 };
    expect(
      runPath(params, true).annualRecords![0].income.socialSecurity,
    ).toBeCloseTo(8500, 8);
    expect(runMonteCarlo(params,1,42).provenance.approximations).toContainEqual(
      expect.stringContaining("supplied January 1 birthdays use SSA's preceding birth cohort"),
    );
    params.accountHistory.birthMonthDay = { month: 1, day: 2 };
    expect(
      runPath(params, true).annualRecords![0].income.socialSecurity,
    ).toBeCloseTo(8400, 8);
  });
  it("rejects a stale account-history commitment before changing ledger or lots", () => {
    const params = { ...base(), roth: 20000 };
    params.accountHistory.roth.regularContributionBasis = 10000;
    const state = new AccountAccessState(freezeScenario(params));
    state.restart();
    const balances = { taxable: 0, deferred: 0, roth: 20000, hsa: 0, cash: 0 };
    const ledger = new AnnualLedger(createTimeline(55, 56, 2026)[0], balances),
      lots = new TaxableLotTracker(0);
    const context = {
      year: 2026,
      age: 55,
      bracketIndex: 1,
      mode: "flat" as const,
      incomeRate: 0.2,
      capitalGainsRate: 0.15,
      withholding: 0,
      carryforward: { shortTerm: 0, longTerm: 0 },
    };
    const plan = planAnnualFunding(
      ledger,
      lots,
      emptyIncome(),
      context,
      0,
      10000,
      { priorityCash: 0, proportional: false },
      0,
      null,
      state.atBoundary(balances, 2026, "opening"),
    );
    expect(state.roth.snapshot().regularContributionBasis).toBe(10000);
    state.recordContributions(1, 0, 2026);
    expect(() => commitAnnualFunding(ledger, plan, 0)).toThrow("Stale");
    expect(ledger.balances()).toEqual(balances);
    expect(lots.getTotalValue()).toBe(0);
    expect(state.roth.snapshot().regularContributionBasis).toBe(10001);
  });
  it("prepares dated plan rules from an immutable scenario while available dollars remain current", () => {
    const params=base();
    params.accountHistory.deferred={...params.accountHistory.deferred,planType:"employerPlan",access:"afterSeparation",
      separationDate:"2026-07-01",exception:"separation55",exceptionDocumented:true};
    const state=new AccountAccessState(params);
    params.accountHistory.deferred.separationDate="2030-01-01";
    const balances={taxable:0,deferred:10000,roth:0,hsa:0,cash:0};
    expect(state.atBoundary(balances,2026,"opening").deferredAvailable).toBe(0);
    const closing=state.atBoundary({...balances,deferred:8000},2026,"closing");
    expect(closing.deferredAvailable).toBe(8000);
    expect(closing.prepare({...balances,deferred:8000},0).taxEffect({...balances,deferred:1000}).access.deferredAdditionalTax).toBe(0);
    expect(() => closing.prepare(balances,-1)).toThrow();
    expect(() => state.atBoundary(balances,2027,"opening")).toThrow("outside");
    expect(() => state.atBoundary({...balances,deferred:Infinity},2026,"closing")).toThrow("supported amount");
  });
  it("exports the same Roth/HSA tax components and rejects corrupted account or tax payloads", () => {
    const params = { ...base(), roth: 20000 };
    const result = runMonteCarlo(params, 10, 42),
      row = baselineProjectionRows(result)[1];
    expect(row.rothTaxableEarnings).toBeCloseTo(10000 / 0.7, 2);
    expect(row.rothAdditionalTax).toBeCloseTo((10000 / 0.7) * 0.1, 2);
    expect(row.rothGross).toBeCloseTo(10000 / 0.7, 2);
    expect(baselineProjectionCsv(result)).toContain(
      '"rothAdditionalTax_nominal_usd"',
    );
    for (const mutate of [
      (copy: typeof result) => {
        copy.baselineRecords[0].accountDistributions.rothGross += 100;
      },
      (copy: typeof result) => {
        copy.baselineRecords[0].income.rothAdditionalTax = 0;
      },
      (copy: typeof result) => {
        copy.baselineRecords[0].accountDistributions.hsaQualified = 100;
      },
    ]) {
      const copy = structuredClone(result);
      mutate(copy);
      expect(() => assertValidResult(copy)).toThrow();
    }
  });
});
