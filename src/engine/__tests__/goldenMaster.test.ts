import { describe, it, expect } from "vitest";
import { runMonteCarlo } from "../monteCarlo";
import { DEFAULT_PARAMS } from "../../plan/defaults";
import { suppliedIraHistory } from "./fixtures/accountHistory";

const FIXED_SEED = 133742;
const clean = () => ({
  ...DEFAULT_PARAMS,
  currentAge: 65,
  retirementAge: 65,
  deathAge: 66,
  accountHistory: suppliedIraHistory(),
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

describe("reviewed outcome fixtures and seeded reproducibility", () => {
  it("produces identical complete results across identical seeds and opening history", () => {
    const first = runMonteCarlo(DEFAULT_PARAMS, 2000, FIXED_SEED);
    const second = runMonteCarlo(DEFAULT_PARAMS, 2000, FIXED_SEED);
    expect(first).toEqual(second);
  });
  it("unknown plan access fails a positive requirement; a supplied eligible IRA funds the independent tax oracle", () => {
    const params = { ...clean(), deferred: 20000 };
    const blocked = runMonteCarlo(
      {
        ...params,
        accountHistory: structuredClone(DEFAULT_PARAMS.accountHistory),
        deferredRolloverAtRetirement:false,
      },
      10,
      FIXED_SEED,
    );
    expect(blocked.successCount).toBe(0);
    expect(blocked.medianTerminalWealth).toBe(20000);
    expect(blocked.outcomeDistributions.realShortfall.median).toBe(10000);
    const permitted = runMonteCarlo(params, 10, FIXED_SEED);
    // $12,500 pretax at 20% ordinary tax funds exactly $10,000, leaving $7,500.
    expect(permitted.successCount).toBe(10);
    expect(permitted.medianTerminalWealth).toBeCloseTo(7500, 2);
    expect(permitted.outcomeDistributions.realConsumption.median).toBe(10000);
    expect(permitted.outcomeDistributions.realPortfolioTax.median).toBeCloseTo(
      2500,
      2,
    );
    expect(permitted.outcomeDistributions.realShortfall.median).toBe(0);
  });
  it("separates spending adequacy from identical terminal wealth in modern and explicit legacy access", () => {
    const params = {
      ...clean(),
      currentAge: 55,
      retirementAge: 55,
      deathAge: 57,
      roth: 20000,
    };
    params.accountHistory.roth.regularContributionBasis = 10000;
    const modern = runMonteCarlo(params, 10, FIXED_SEED);
    // First $10k is regular basis. Remaining $10k earnings pay $2k ordinary
    // tax plus $1k early tax, funding only $7k of the second $10k requirement.
    expect(modern.successCount).toBe(0);
    expect(modern.medianTerminalWealth).toBe(0);
    expect(modern.outcomeDistributions.realConsumption.median).toBe(17000);
    expect(modern.outcomeDistributions.realPortfolioTax.median).toBe(3000);
    expect(modern.outcomeDistributions.realShortfall.median).toBe(3000);
    expect(modern.outcomeDistributions.firstShortfall.ages!.median).toBe(56);
    const legacy = runMonteCarlo(
      { ...params, accountAccessMode: "legacyUnqualified" },
      10,
      FIXED_SEED,
    );
    expect(legacy.successCount).toBe(10);
    expect(legacy.medianTerminalWealth).toBe(0);
    expect(legacy.outcomeDistributions.realConsumption.median).toBe(20000);
    expect(legacy.provenance.approximations.join(" ")).toContain(
      "Legacy unqualified access",
    );
  });
});
