import { describe, it, expect } from "vitest";
import { runMonteCarlo } from "../monteCarlo";
import { runPath } from "../simulation";
import { DEFAULT_PARAMS } from "../../plan/defaults";
import { SimulationParams } from "../../types";
import { suppliedIraHistory } from "./fixtures/accountHistory";

const FIXED_SEED = 998877;

describe("Deterministic Model Calibration & Stochastic Convergence Cross-Checks", () => {
  // ── Baseline Zero-Stochasticity Parameters ──
  const baseZeroNoiseParams: SimulationParams = {
    ...DEFAULT_PARAMS,
    accountHistory:suppliedIraHistory(),
    currentAge: 50,
    retirementAge: 65,
    deathAge: 85,
    volatility: 0,
    bondVolatility: 0,
    meanReturn: 0.08,
    bondMeanReturn: 0.04,
    bondAllocation: 0.3,
    inflationRate: 0.025,
    stochasticInflationEnabled: false,
    jumpDiffusionEnabled: false,
    copulaEnabled: false,
    healthcareEnabled: false,
    ltcShockEnabled: false,
    cashBufferEnabled: false,
    glidepathEnabled: false,
    taxAwareBracketFill: false,
    proportionalWithdrawals: false,
    rothConversionEnabled: false,
    advancedTaxEnabled: true,
  };

  describe("Cross-Check 1: Zero-Stochasticity Limit Invariance (Degenerate Convergence)", () => {
    it("every stochastic percentile and average matches deterministic trajectory within epsilon", () => {
      const res = runMonteCarlo(baseZeroNoiseParams, 500, FIXED_SEED);
      const duration = baseZeroNoiseParams.deathAge - baseZeroNoiseParams.currentAge + 1;

      expect(res.data.length).toBe(duration);

      for (let t = 0; t < duration; t++) {
        const row = res.data[t];
        const det = row.deterministic;

        // In the zero-stochasticity limit, every path is identical.
        // Therefore p5 === p10 === p25 === median === average === p75 === p90 === p95 === det.
        expect(row.median).toBeCloseTo(det, 1);
        expect(row.average).toBeCloseTo(det, 1);
        expect(row.p5).toBeCloseTo(det, 1);
        expect(row.p95).toBeCloseTo(det, 1);
        expect(row.p25).toBeCloseTo(det, 1);
        expect(row.p75).toBeCloseTo(det, 1);

        // Account balances must match
        expect(row.detTaxable).toBeGreaterThanOrEqual(0);
        expect(row.detDeferred).toBeGreaterThanOrEqual(0);
        expect(row.detRoth).toBeGreaterThanOrEqual(0);

        expect(row.detCash).toBeGreaterThanOrEqual(0);
        // Cash flows belong to a single ledger, not a synthetic median path.
        if (t > 0) {
          const period = res.baselineRecords[t - 1];
          expect(period.closingRealWealth).toBeCloseTo(det, 1);
          expect(period.fundedConsumption).toBeGreaterThanOrEqual(0);
          expect(period.taxLiability).toBeGreaterThanOrEqual(0);
          expect(period.conservationResidual).toBeCloseTo(0, 1);
        }
      }

      // Success rate must be binary (100% since portfolio survives with 8% return)
      expect(res.successRate).toBe(100);
      expect(res.mortalityWeightedSuccessRate).toBe(100);
    });

    it("verifies binary bankruptcy convergence when deterministic path depletes", () => {
      // High spend with zero return guarantees deterministic bankruptcy
      const bankruptParams: SimulationParams = {
        ...baseZeroNoiseParams,
        meanReturn: 0.0,
        bondMeanReturn: 0.0,
        initialWithdrawalRate: 0.12, // 12% spend drains portfolio rapidly
        taxable: 100_000,
        deferred: 100_000,
        roth: 0,
        hsa: 0,
        salary: 0,
        socialSecurityMonthly: 0,
        currentAge: 65,
        retirementAge: 65,
        deathAge: 90,
      };

      const detResult = runPath(bankruptParams, true);
      const mcResult = runMonteCarlo(bankruptParams, 300, FIXED_SEED);

      expect(detResult.isBankrupt).toBe(true);
      expect(detResult.bankruptcyAge).not.toBeNull();

      // In zero stochasticity, 100% of paths must fail at the exact same age
      expect(mcResult.successRate).toBe(0);
      expect(mcResult.medianTerminalWealth).toBe(0);
      expect(mcResult.worstCaseTerminalWealth).toBe(0);

      // Verify that every path depleted by the deterministic bankruptcy age
      const bankruptcyIdx = detResult.bankruptcyAge! - bankruptParams.currentAge;
      // At bankruptcyIdx, start-of-year balance was insufficient to cover spending, triggering bankruptcy
      expect(mcResult.data[bankruptcyIdx].median).toBeCloseTo(mcResult.data[bankruptcyIdx].deterministic, 1);
      // By the subsequent year, the portfolio is fully depleted
      expect(mcResult.data[bankruptcyIdx + 1].median).toBeLessThanOrEqual(1.0);
      expect(mcResult.data[bankruptcyIdx + 1].p95).toBeLessThanOrEqual(1.0);
    });
  });

  describe("Cross-Check 2: Monotonic Dispersion Squeeze as Volatility Contracts", () => {
    it("strictly contracts normalized Interquartile Range and confidence span as volatility -> 0", () => {
      const volatilities = [0.25, 0.15, 0.08, 0.03, 0.01];
      const relIqrList: number[] = [];
      const relSpanList: number[] = [];
      const relDiffList: number[] = [];

      for (const vol of volatilities) {
        const testParams: SimulationParams = {
          ...baseZeroNoiseParams,
          volatility: vol,
          bondVolatility: vol * 0.4,
        };

        const res = runMonteCarlo(testParams, 1000, FIXED_SEED);
        const lastYear = res.data[res.data.length - 1];

        const relIqr = (lastYear.p75 - lastYear.p25) / lastYear.median;
        const relSpan = (lastYear.p95 - lastYear.p5) / lastYear.median;
        const relDiff = Math.abs(lastYear.median - lastYear.deterministic) / lastYear.deterministic;

        relIqrList.push(relIqr);
        relSpanList.push(relSpan);
        relDiffList.push(relDiff);
      }

      // Check strictly monotonic contraction of relative dispersion (coefficient of variation)
      for (let i = 0; i < volatilities.length - 1; i++) {
        expect(relIqrList[i + 1]).toBeLessThan(relIqrList[i]);
        expect(relSpanList[i + 1]).toBeLessThan(relSpanList[i]);
      }

      // At vol = 0.01 (1%), relative difference between median and deterministic should be < 1.5%
      expect(relDiffList[relDiffList.length - 1]).toBeLessThan(0.015);
    });
  });

  describe("Cross-Check 3: Spending Strategy Convergence", () => {
    it("Fixed Real (4% Rule) converges to deterministic path in zero-noise limit", () => {
      const params: SimulationParams = {
        ...baseZeroNoiseParams,
        spendingPolicy: "fixedReal",
        initialWithdrawalRate: 0.04,
      };

      const res = runMonteCarlo(params, 300, FIXED_SEED);
      for (const yr of res.data) {
        expect(yr.median).toBeCloseTo(yr.deterministic, 1);
        expect(yr.p5).toBeCloseTo(yr.deterministic, 1);
        expect(yr.p95).toBeCloseTo(yr.deterministic, 1);
      }
    });

    it("Guyton-Klinger spending converges to deterministic path in zero-noise limit", () => {
      const params: SimulationParams = {
        ...baseZeroNoiseParams,
        spendingPolicy: "guytonKlinger",
        initialWithdrawalRate: 0.04,
      };

      const res = runMonteCarlo(params, 300, FIXED_SEED);
      for (const yr of res.data) {
        expect(yr.median).toBeCloseTo(yr.deterministic, 1);
        expect(yr.p5).toBeCloseTo(yr.deterministic, 1);
        expect(yr.p95).toBeCloseTo(yr.deterministic, 1);
      }
    });

    it("Vanguard Dynamic spending converges to deterministic path in zero-noise limit", () => {
      const params: SimulationParams = {
        ...baseZeroNoiseParams,
        spendingPolicy: "vanguardDynamic",
        initialWithdrawalRate: 0.04,
      };

      const res = runMonteCarlo(params, 300, FIXED_SEED);
      for (const yr of res.data) {
        expect(yr.median).toBeCloseTo(yr.deterministic, 1);
        expect(yr.p5).toBeCloseTo(yr.deterministic, 1);
        expect(yr.p95).toBeCloseTo(yr.deterministic, 1);
      }
    });
  });

  describe("Cross-Check 4: Tax Optimization Routing Convergence", () => {
    it("Tax-Aware Bracket Filling matches deterministic baseline across all percentiles", () => {
      const params: SimulationParams = {
        ...baseZeroNoiseParams,
        taxAwareBracketFill: true,
        taxAwareBracketCap: 105700,
        deferred: 1_000_000,
        taxable: 200_000,
        roth: 100_000,
      };

      const res = runMonteCarlo(params, 300, FIXED_SEED);
      for (const yr of res.data) {
        expect(yr.median).toBeCloseTo(yr.deterministic, 1);
        expect(yr.p5).toBeCloseTo(yr.deterministic, 1);
        expect(yr.p95).toBeCloseTo(yr.deterministic, 1);
      }
    });

    it("Proportional Withdrawals matches deterministic baseline across all percentiles", () => {
      const params: SimulationParams = {
        ...baseZeroNoiseParams,
        proportionalWithdrawals: true,
        deferred: 500_000,
        taxable: 500_000,
        roth: 200_000,
      };

      const res = runMonteCarlo(params, 300, FIXED_SEED);
      for (const yr of res.data) {
        expect(yr.median).toBeCloseTo(yr.deterministic, 1);
        expect(yr.p5).toBeCloseTo(yr.deterministic, 1);
        expect(yr.p95).toBeCloseTo(yr.deterministic, 1);
      }
    });

    it("Roth Conversion series matches deterministic baseline across all percentiles", () => {
      const params: SimulationParams = {
        ...baseZeroNoiseParams,
        rothConversionEnabled: true,
        rothConversionAmount: 40_000,
        rothConversionEndAge: 62,
        currentAge: 55,
        retirementAge: 65,
        deferred: 800_000,
        taxable: 300_000,
      };

      const res = runMonteCarlo(params, 300, FIXED_SEED);
      for (const yr of res.data) {
        expect(yr.median).toBeCloseTo(yr.deterministic, 1);
        expect(yr.p5).toBeCloseTo(yr.deterministic, 1);
        expect(yr.p95).toBeCloseTo(yr.deterministic, 1);
      }
    });
  });

  describe("Cross-Check 5: Inflation Stochasticity Contraction", () => {
    it("collapses real purchasing power distribution to deterministic line as inflation vol -> 0", () => {
      const inflVols = [0.03, 0.015, 0.005, 0.0];
      const spreads: number[] = [];

      for (const iv of inflVols) {
        const params: SimulationParams = {
          ...baseZeroNoiseParams,
          stochasticInflationEnabled: iv > 0,
          inflationVolatility: iv,
        };

        const res = runMonteCarlo(params, 500, FIXED_SEED);
        const lastYear = res.data[res.data.length - 1];
        spreads.push(lastYear.p90 - lastYear.p10);
      }

      // Spreads must strictly decrease as inflation volatility is reduced
      for (let i = 0; i < spreads.length - 1; i++) {
        expect(spreads[i + 1]).toBeLessThan(spreads[i]);
      }

      // At zero inflation volatility, the spread must be 0
      expect(spreads[spreads.length - 1]).toBeCloseTo(0, 1);
    });
  });

  describe("Cross-Check 6: LTC Catastrophic Shock Actuarial Convergence", () => {
    it("converges to zero-shock baseline as lifetime probability -> 0", () => {
      const noShockParams: SimulationParams = {
        ...baseZeroNoiseParams,
        healthcareEnabled: false,
        ltcShockEnabled: false,
      };

      const zeroProbParams: SimulationParams = {
        ...baseZeroNoiseParams,
        healthcareEnabled: false,
        ltcShockEnabled: true,
        ltcShockLifetimeProbability: 0.0,
      };

      const runNoShock = runMonteCarlo(noShockParams, 300, FIXED_SEED);
      const runZeroProb = runMonteCarlo(zeroProbParams, 300, FIXED_SEED);

      const termNoShock = runNoShock.data[runNoShock.data.length - 1];
      const termZeroProb = runZeroProb.data[runZeroProb.data.length - 1];

      // With 0 probability, the stochastic engine and deterministic engine must be bitwise identical
      expect(termZeroProb.deterministic).toBe(termNoShock.deterministic);
      expect(termZeroProb.median).toBe(termNoShock.median);
      expect(termZeroProb.p5).toBe(termNoShock.p5);
      expect(termZeroProb.p95).toBe(termNoShock.p95);
    });
  });

  describe("Cross-Check 7: Glidepath Rebalancing Convergence", () => {
    it("linearly transitions asset mix with deterministic exactness in zero-noise limit", () => {
      const params: SimulationParams = {
        ...baseZeroNoiseParams,
        currentAge: 50,
        retirementAge: 65,
        deathAge: 70,
        glidepathEnabled: true,
        bondAllocation: 0.4, // 40% bonds at retirement
        deferred: 1_000_000,
        taxable: 0,
        roth: 0,
      };

      const res = runMonteCarlo(params, 300, FIXED_SEED);

      for (const yr of res.data) {
        expect(yr.median).toBeCloseTo(yr.deterministic, 1);
        expect(yr.p5).toBeCloseTo(yr.deterministic, 1);
        expect(yr.p95).toBeCloseTo(yr.deterministic, 1);
      }
    });
  });
});
