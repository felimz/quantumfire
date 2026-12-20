import { describe, expect, it } from "vitest";
import { DEFAULT_PARAMS } from "../../plan/defaults";
import { createPathRunner } from "../simulation";
import { runMonteCarlo, regenerateSelectedPath } from "../monteCarlo";
import { runMarketReplay, rollingMarketTapes, sampleMovingBlockTape } from "../replay";
import { prepareMarketTape, marketProvenance, type MarketTape } from "../marketTape";
import { createRng } from "../rng";
import { assertValidResult } from "../resultContract";

const BASE = { ...DEFAULT_PARAMS, currentAge: 65, retirementAge: 65, deathAge: 67,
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
const tape = (returns: number[], inflation = returns.map(() => 0)): MarketTape => ({
  id: "synthetic-independent-fixture", sourceVersion: "fixture-v1",
  definition: "Hand-worked nominal equity returns; zero bond returns and assumed zero deposit interest",
  cashDefinition: "assumedDepositInterest",
  periods: returns.map((equityReturn, index) => ({ sourceYear: 2000 + index, equityReturn,
    bondReturn: 0, cashInterestRate: 0, inflationRate: inflation[index] })),
});

describe("production-ledger market replay", () => {
  it("preserves adverse sequences and beginning-of-year consumption", () => {
    const params = { ...BASE, roth: 100, salary: 10, withdrawalStrategy: "replacement" as const, retirementSpendReplacement: 1 };
    const upFirst = runMarketReplay(params, tape([0.1, -0.1]));
    const downFirst = runMarketReplay(params, tape([-0.1, 0.1]));
    expect(upFirst.path.path[2]).toBeCloseTo((100 - 10) * 1.1 * 0.9 - 10 * 0.9, 10);
    expect(downFirst.path.path[2]).toBeCloseTo((100 - 10) * 0.9 * 1.1 - 10 * 1.1, 10);
    expect(upFirst.path.path[2]).toBeCloseTo(80.1, 10);
    expect(downFirst.path.path[2]).toBeCloseTo(78.1, 10);
    expect(upFirst.path.annualRecords!.map(record => record.sourceMarketYear)).toEqual([2000, 2001]);
    expect(upFirst.path.annualRecords!.map(record => record.period.taxYear)).toEqual([2026, 2027]);
  });
  it("uses actual supplied cash interest and the same closing tax feedback", () => {
    const input = tape([0.2], [0.2]); input.periods[0].cashInterestRate = 0.1;
    const { path } = runMarketReplay({ ...BASE, deathAge: 66, taxable: 1000, taxableBasisRatio: 1,
      cashBufferEnabled:true, cashBuffer: 100, taxRateIncome: 0.2 }, input);
    const record = path.annualRecords![0];
    expect(record.income.interest).toBeCloseTo(10, 10);
    expect(record.tax.totalTax).toBeCloseTo(2, 10);
    expect(record.closing.taxable).toBeCloseTo(1200, 10);
    expect(record.closing.cash).toBeCloseTo(108, 10);
    expect(path.path[1]).toBeCloseTo(1308 / 1.2, 10);
    expect(record.conservationResidual).toBeCloseTo(0, 10);
  });
  it("credits working contributions before each supplied annual return", () => {
    const { path } = runMarketReplay({ ...BASE, retirementAge: 70, deathAge: 68,
      salary: 100, roth: 1000, contributionRoth: 10 }, tape([0.1, -0.2, 0.25]));
    // Independent recurrence: (1000+10)*1.1=1111; (1111+10)*.8=896.8;
    // (896.8+10)*1.25=1133.5. CPI is zero, so contributions stay fixed.
    [1000, 1111, 896.8, 1133.5].forEach((value, index) => expect(path.path[index]).toBeCloseTo(value, 10));
    expect(path.annualRecords!.map(record => record.externalInflows)).toEqual([10, 10, 10]);
  });
  it("settles cohort RMD tax before the remaining deferred holdings earn returns", () => {
    const input = tape([-0.2]); input.periods[0].bondReturn = 0.1;
    const { path } = runMarketReplay({ ...BASE, currentAge: 74, retirementAge: 74, deathAge: 75,
      deferred: 2000000, bondAllocation: 0.5, taxRateIncome: 0.2 }, input);
    const rmd = 2000000 / 25.5, record = path.annualRecords![0];
    expect(record.income.deferred).toBeCloseTo(rmd, 8);
    expect(record.tax.totalTax).toBeCloseTo(rmd * 0.2, 8);
    expect(record.closing.deferred).toBeCloseTo((2000000 - rmd) * (0.5 * 0.8 + 0.5 * 1.1), 8);
    expect(record.closing.cash).toBe(0);
    expect(record.closing.taxable).toBeCloseTo(rmd * 0.8 * 0.95, 8);
    expect(record.conservationResidual).toBeCloseTo(0, 8);
  });
  it("keeps the last supplied period's unfunded requirement in replay and batch outcomes", () => {
    const params = { ...BASE, roth: 100, salary: 60, withdrawalStrategy: "replacement" as const, retirementSpendReplacement: 1 };
    const input = tape([0, 0]);
    const { path } = runMarketReplay(params, input);
    expect([...path.path]).toEqual([100, 40, 0]);
    expect(path.isBankrupt).toBe(true);
    expect(path.bankruptcyAge).toBe(66);
    expect(path.totalRealShortfall).toBe(20);
    expect(path.annualRecords![1].shortfall).toBe(20);
    const result = runMonteCarlo(params, 10, 42, { marketTape: input });
    expect(result.successRate).toBe(0);
    expect(result.outcomeDistributions.realShortfall.median).toBe(20);
    expect(result.data.map(row => row.adequacyThroughRate)).toEqual([100, 100, 0]);
  });
  it("tax-free funding does not leave solver dust in uninvested cash", () => {
    const input = tape(Array.from({ length: 30 }, () => 0.1));
    const { path } = runMarketReplay({ ...BASE, deathAge: 95, roth: 1000000,
      salary: 40000, withdrawalStrategy: "replacement", retirementSpendReplacement: 1 }, input);
    let expected = 1000000;
    for (let index = 0; index < 30; index++) {
      expected = (expected - 40000) * 1.1;
      expect(path.cashPath[index + 1]).toBe(0);
      expect(path.path[index + 1]).toBeCloseTo(expected, 7);
    }
  });
  it("does not clip historical deflation or high inflation or revive a total loss", () => {
    const input = tape([-1, 10], [-0.1, 0.2]);
    const { path } = runMarketReplay({ ...BASE, taxable: 1000, taxableBasisRatio: 1 }, input);
    expect([...path.inflationPath]).toEqual([1, 0.9, 1.08]);
    expect([...path.path]).toEqual([1000, 0, 0]);
    expect(path.annualRecords![0].income.shortTermGains + path.annualRecords![0].income.longTermGains).toBe(-1000);
    expect(path.annualRecords![1].income.shortTermGains + path.annualRecords![1].income.longTermGains).toBe(0);
  });
  it("ordinary deterministic/stochastic entry points and Monte Carlo use identical supplied markets", () => {
    const input = tape([-0.2, 0.1], [-0.05, 0.15]);
    const params = { ...BASE, roth: 1000, deferred: 500, bondAllocation: 0.4,
      volatility: 1, stochasticInflationEnabled: true, jumpDiffusionEnabled: true, copulaEnabled: true };
    const run = createPathRunner(params, { marketTape: input });
    const deterministic = run(true), stochastic = run(false, undefined, 0, 1, createRng(5));
    expect([...stochastic.path]).toEqual([...deterministic.path]);
    expect(stochastic.annualRecords).toEqual(deterministic.annualRecords);
    const result = runMonteCarlo(params, 10, 42, { marketTape: input });
    expect(result.data.map(row => row.median)).toEqual([...deterministic.path]);
    expect(result.data.map(row => row.deterministic)).toEqual([...deterministic.path]);
    expect(result.provenance.marketSource).toEqual(marketProvenance(prepareMarketTape(input)));
    expect([...regenerateSelectedPath(params, 42, 10, result.percentileDetails![50].pathId, { marketTape: input }).path]).toEqual(result.percentilePaths![50]);
    const broken = structuredClone(result);
    if (broken.provenance.marketSource.kind === "suppliedTape") broken.provenance.marketSource.periods = 3;
    expect(() => assertValidResult(broken)).toThrow("market identity");
  });
  it("copies the tape and rejects missing years, invalid rates, metadata and proxy definitions", () => {
    const input = tape([0.1, 0.2]); const params = { ...BASE, roth: 100 };
    const run = createPathRunner(params, { marketTape: input });
    input.periods[0].equityReturn = -1;
    expect(run(true).path[2]).toBeCloseTo(132, 10);
    for (const bad of [tape([0]), tape([NaN, 0]), tape([-1.01, 0]), tape([0, 0], [-1, 0]),
      { ...tape([0, 0]), cashDefinition: "billRateProxy" } as unknown as MarketTape,
      { ...tape([0, 0]), sourceVersion: "" }]) {
      expect(() => createPathRunner(params, { marketTape: bad })).toThrow();
    }
  });
  it("returns complete rolling cohorts and reports missing horizon coverage", () => {
    const result = rollingMarketTapes(tape([0, 0.1, 0.2, 0.3, 0.4]), 3);
    expect(result.completeCohorts).toBe(3);
    expect(result.tapes.map(item => item.periods.map(year => year.sourceYear))).toEqual([[2000, 2001, 2002], [2001, 2002, 2003], [2002, 2003, 2004]]);
    expect(result.excludedIncompleteStartYears).toEqual([2003, 2004]);
    expect(result.independentCohorts).toBe(false);
    expect(() => rollingMarketTapes(tape([0, 0]), 3)).toThrow("coverage");
    const missing = tape([0, 0]); missing.periods[1].sourceYear = 2002;
    expect(() => rollingMarketTapes(missing, 1)).toThrow("consecutive");
  });
  it("moving blocks preserve joint vectors, reproduce seeds and truncate only the last block", () => {
    const history = tape([0, 0.1, 0.2, 0.3, 0.4], [0.01, 0.02, 0.03, 0.04, 0.05]);
    history.periods.forEach((period, index) => { period.bondReturn = -index / 10; period.cashInterestRate = index / 100; });
    const sample = sampleMovingBlockTape(history, 8, 3, 42);
    expect(sample).toEqual(sampleMovingBlockTape(history, 8, 3, 42));
    expect(sample.blockStarts).toHaveLength(3);
    expect(sample.sourceIndices).toHaveLength(8);
    expect(sample.blockStarts.every(start => start >= 0 && start <= 2)).toBe(true);
    for (let index = 0; index < 8; index++) {
      expect(sample.sourceIndices[index]).toBe(sample.blockStarts[Math.floor(index / 3)] + index % 3);
      expect(sample.tape.periods[index]).toEqual(history.periods[sample.sourceIndices[index]]);
    }
    expect(() => sampleMovingBlockTape(history, 8, 6, 42)).toThrow("block");
    expect(() => sampleMovingBlockTape(history, 8, 3, -1)).toThrow("seed");
  });
});
