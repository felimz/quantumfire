import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS } from "../../plan/defaults";
import { runMonteCarlo, regenerateSelectedPath } from "../monteCarlo";
import { distributionSummary } from "../statistics";
import { assertValidResult } from "../resultContract";
import { baselineProjectionRows, baselineProjectionCsv } from "../../utils/projectionExport";

const BASE = {
  ...DEFAULT_PARAMS, currentAge: 65, retirementAge: 65, deathAge: 67,
  taxable: 0, deferred: 0, roth: 0, hsa: 0, cashBuffer: 0,
  salary: 0, salaryGrowth: 0, contribution401k: 0, contributionRoth: 0,
  contributionBrokerage: 0, contributionHSA: 0, companyMatchRate: 0, companyDiscretionaryRate: 0,
  socialSecurityMonthly: 0, socialSecurityBenefitBasis: "claimAmount" as const,
  pensionEnabled: false, realEstateDownsizeEnabled: false, healthcareEnabled: false, ltcShockEnabled: false,
  cashBufferEnabled: false, rothConversionEnabled: false, taxAwareBracketFill: false, proportionalWithdrawals: false,
  meanReturn: 0, volatility: 0, bondMeanReturn: 0, bondVolatility: 0, bondAllocation: 0,
  glidepathEnabled: false, stochasticInflationEnabled: false, inflationRate: 0,
  jumpDiffusionEnabled: false, copulaEnabled: false, cashBufferTargetYield: 0,
  advancedTaxEnabled: false, taxRateIncome: 0, taxRateCapGains: 0, taxDragBrokerage: 0,
  initialWithdrawalRate: 0, heirTaxRate: 0,
};

describe("coherent outcomes and selected paths", () => {
  it("uses nominal cent depletion tolerance with each path's CPI without changing wealth or adequacy",()=>{
    for(const stochasticInflationEnabled of [false,true]) for(const inflationRate of [-0.1,0.1]) {
      for(const roth of [0.009,0.01,0.011]) {
        const result=runMonteCarlo({...BASE,roth,inflationRate,stochasticInflationEnabled,inflationVolatility:0.1},37,33);
        expect(result.successRate).toBe(100);
        expect(result.data.every(row=>row.positiveWealthRate===(roth>0.01 ? 100 : 0))).toBe(true);
        expect(result.data.every(row=>row.survivalRate===row.positiveWealthRate)).toBe(true);
        expect(result.data[0].median).toBe(roth);
        expect(result.data.every(row=>row.median>0)).toBe(true);
      }
    }
  });
  it("uses linear empirical quantiles without mutating inputs", () => {
    const values = Float64Array.of(50, 10, 30, 20, 40);
    expect(distributionSummary(values)).toEqual({ p5: 12, p10: 14, p25: 20, median: 30, mean: 30, p75: 40, p90: 46, p95: 48 });
    expect([...values]).toEqual([50, 10, 30, 20, 40]);
  });
  it("R09: estate controls affect the estate distribution independently of gross wealth", () => {
    const low = runMonteCarlo({ ...BASE, deferred: 1000000, heirTaxRate: 0.2 }, 10, 4);
    const high = runMonteCarlo({ ...BASE, deferred: 1000000, heirTaxRate: 0.4 }, 10, 4);
    expect(low.medianTerminalWealth).toBe(1000000);
    expect(high.medianTerminalWealth).toBe(1000000);
    expect(low.terminalEstateApproximation.median).toBe(800000);
    expect(high.terminalEstateApproximation.median).toBe(600000);
    expect(high.deterministicEstateApproximation).toBe(600000);
    const params = { ...BASE, taxable: 100000, taxableBasisRatio: 0.5, taxRateCapGains: 0.2 };
    expect(runMonteCarlo(params, 10, 4).terminalEstateApproximation.median).toBe(100000);
    expect(runMonteCarlo({ ...params, stepUpInBasisEnabled: false }, 10, 4).terminalEstateApproximation.median).toBe(90000);
    expect(runMonteCarlo({ ...params, taxableBasisRatio: 2, stepUpInBasisEnabled: false }, 10, 4).terminalEstateApproximation.median).toBe(100000);
  });
  it("R10: zero investment wealth can maintain 100% spending adequacy", () => {
    const result = runMonteCarlo({ ...BASE, socialSecurityMonthly: 1000, socialSecurityAge: 62,
      salary: 10000, withdrawalStrategy: "replacement", retirementSpendReplacement: 1 }, 10, 7);
    expect(result.successRate).toBe(100);
    expect(result.data[0].positiveWealthRate).toBe(0);
    expect(result.data.every(row => row.adequacyThroughRate === 100)).toBe(true);
    expect(result.outcomeDistributions.realConsumption.median).toBe(20000);
    expect(result.outcomeDistributions.firstDepletion).toMatchObject({ count: 10, ages: { median: 65 } });
    expect(result.outcomeDistributions.firstShortfall).toEqual({ count: 0, ages: null });
  });
  it("R03: first failure appears at its closing boundary and cannot disappear", () => {
    const result = runMonteCarlo({ ...BASE, cashBuffer: 100, salary: 60,
      withdrawalStrategy: "replacement", retirementSpendReplacement: 1 }, 10, 7);
    expect(result.successRate).toBe(0);
    expect(result.data.map(row => row.adequacyThroughRate)).toEqual([100, 100, 0]);
    expect(result.outcomeDistributions.realShortfall.median).toBe(20);
    expect(result.outcomeDistributions.shortfallYears.median).toBe(1);
    expect(result.outcomeDistributions.realConsumption.median).toBe(100);
    expect(result.outcomeDistributions.firstShortfall).toMatchObject({ count: 10, ages: { median: 66 } });
  });
  it("selected wealth and market/inflation metrics regenerate from actual path identity", () => {
    const params = { ...BASE, deathAge: 75, roth: 100000, volatility: 0.3,
      stochasticInflationEnabled: true, inflationVolatility: 0.04, inflationRate: 0.025 };
    const result = runMonteCarlo(params, 37, 42);
    for (const percentile of [1, 25, 50, 75, 99]) {
      const details = result.percentileDetails![percentile];
      const path = regenerateSelectedPath(params, result.provenance.seed, result.simulationsRun, details.pathId);
      expect(Array.from(path.path)).toEqual(result.percentilePaths![percentile]);
      expect(details.crashes).toBe(path.annualRecords!.filter(year => year.equityMarketReturn <= -0.15).length);
      expect(details.avgInflation).toBeCloseTo(Math.pow(path.inflationPath[10], 0.1) - 1, 12);
      expect(details.estateApproximation).toBe(path.estateValue);
      expect(details.rank).toBe(Math.round(36 * percentile / 100) + 1);
    }
    expect(() => regenerateSelectedPath(params, 42, 37, 37)).toThrow("outside");
  });
  it("withdrawal-driven wealth declines are not mislabeled market crashes", () => {
    const result = runMonteCarlo({ ...BASE, cashBuffer: 100, salary: 40,
      withdrawalStrategy: "replacement", retirementSpendReplacement: 1 }, 10, 7);
    expect(result.percentileDetails![50].maxDrawdown).toBe(0.8);
    expect(result.percentileDetails![50].crashes).toBe(0);
  });
  it("R17: ledger and CSV retain all periods after depletion with separate spend and tax", () => {
    const result = runMonteCarlo({ ...BASE, deathAge: 68, cashBuffer: 100, salary: 60,
      withdrawalStrategy: "replacement", retirementSpendReplacement: 1 }, 10, 7);
    const rows = baselineProjectionRows(result);
    expect(rows).toHaveLength(4);
    expect(rows.map(row => row.closingWealth)).toEqual([100, 40, 0, 0]);
    expect(rows.map(row => row.fundedConsumption)).toEqual([0, 60, 40, 0]);
    expect(rows.map(row => row.shortfall)).toEqual([0, 0, 20, 60]);
    for (const row of rows) expect(row.closingWealth).toBeCloseTo(row.openingWealth + row.investmentGain + row.externalReceipts - row.externalUses, 8);
    const csv = baselineProjectionCsv(result);
    expect(csv.split("\r\n")).toHaveLength(5);
    expect(csv).toContain('"fundedConsumption_nominal_usd"');
    expect(csv).toContain('"portfolioTax_nominal_usd"');
    expect(csv).toContain('""parameterHash""');
    expect(csv).toContain('""baselineLedger""');
  });
  it("rejects malformed outcome, baseline and selected-path payloads", () => {
    const result = runMonteCarlo({ ...BASE, cashBuffer: 100 }, 10, 7);
    for (const mutate of [
      (copy: typeof result) => { copy.terminalEstateApproximation.median = NaN; },
      (copy: typeof result) => { copy.data[1].adequacyThroughRate = 12; },
      (copy: typeof result) => { copy.data[1].detCash += 1; },
      (copy: typeof result) => { copy.baselineRecords[0].closingWealth = 1000; },
      (copy: typeof result) => { copy.baselineRecords[0].period.taxYear++; },
      (copy: typeof result) => { copy.percentileDetails![50].pathId = 10; },
    ]) { const copy = structuredClone(result); mutate(copy); expect(() => assertValidResult(copy)).toThrow(); }
  });
});
