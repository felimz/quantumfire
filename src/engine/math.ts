/**
 * Pure mathematical utilities for the simulation engine.
 * No financial domain logic — only statistics and distributions.
 */

import { Rng, defaultRng } from "./rng";
import { retiredWorkerFactor } from "./socialSecurity";

/**
 * Fast approximation of Math.exp(x) using Schryer's algorithm.
 * Kept for reference and benchmarks; Math.exp is used in the main engine for accuracy.
 */
export const fastExp = (x: number): number => {
  // e^x ≈ (1 + x/256)^256
  // This is highly accurate for small x (like annual returns).
  x = 1.0 + x / 256.0;
  x *= x;
  x *= x;
  x *= x;
  x *= x;
  x *= x;
  x *= x;
  x *= x;
  x *= x;
  return x;
};

/**
 * Generates normally distributed random numbers N(mean, stdev²).
 * Uses provided Rng instance or defaultRng.
 */
export const gaussianRandom = (
  mean: number,
  stdev: number,
  rng?: Rng,
): number => {
  return (rng ?? defaultRng).nextGaussian(mean, stdev);
};

/**
 * Generates a random number from a Poisson distribution.
 * Used for simulating the occurrences of rare events (jumps).
 * @param lambda The expected number of events (mean)
 * @returns Number of events
 */
export const poissonRandom = (lambda: number, rng?: Rng): number => {
  return (rng ?? defaultRng).nextPoisson(lambda);
};

/**
 * Converts an arithmetic mean return and volatility into a single-period
 * lognormal growth factor, shocked by the given z-score.
 *
 * @param mean      Arithmetic mean return (e.g. 0.10 for 10%)
 * @param volatility Annual volatility (e.g. 0.17)
 * @param zScore    Standard normal shock (0 = expected, negative = crash)
 * @returns Growth factor (e.g. 1.07 means +7% this period)
 */
export const getMarketFactor = (
  mean: number,
  volatility: number,
  zScore: number,
): number => {
  if (volatility === 0) return 1 + mean;

  const mu = Math.log1p(mean); // faster and more precise than Math.log(1 + x)
  const sigma = volatility;
  const drift = mu - 0.5 * (sigma * sigma);
  const shock = sigma * zScore;
  return Math.exp(drift + shock);
};

/**
 * Deterministic geometric mean approximation.
 * Accounts for volatility drag (geometric ≈ arithmetic × e^(-σ²/2))
 * and jump-diffusion crash drag if jump parameters are provided.
 *
 * @returns Growth factor (e.g. 1.08 means +8% annualized)
 */
export const getGeometricRate = (
  mean: number,
  volatility: number,
  jumpIntensity: number = 0,
  jumpMean: number = 0,
  jumpVol: number = 0,
): number => {
  if (jumpIntensity > 0) {
    const jumpCompensator =
      jumpIntensity * (Math.exp(jumpMean + 0.5 * jumpVol * jumpVol) - 1);
    const continuousMu = Math.log(1 + mean) - jumpCompensator;
    const expectedJump = jumpIntensity * jumpMean;
    return Math.exp(continuousMu - 0.5 * volatility * volatility + expectedJump);
  }
  return Math.exp(Math.log(1 + mean) - 0.5 * volatility * volatility);
};

/** Convert a compound-growth assumption to this engine's arithmetic annual mean. */
export const arithmeticMeanFromCompound = (compound:number,volatility:number,jumpIntensity=0,jumpMean=0,jumpVol=0):number => {
  if(![compound,volatility,jumpIntensity,jumpMean,jumpVol].every(Number.isFinite)||compound<=-1||volatility<0||jumpIntensity<0||jumpVol<0)
    throw new Error("Invalid compound-return conversion inputs");
  const compensation=jumpIntensity*(Math.exp(jumpMean+.5*jumpVol*jumpVol)-1);
  return Math.expm1(Math.log1p(compound)+.5*volatility*volatility+compensation-jumpIntensity*jumpMean);
};

/**
 * Merton Jump-Diffusion model for simulating asset returns with rare crashes.
 * Combines continuous lognormal drift with discrete Poisson-distributed jumps.
 *
 * @param mean Continuous arithmetic mean return
 * @param volatility Continuous annual volatility
 * @param zScore Standard normal shock for the continuous component
 * @param jumpIntensity Expected number of jumps per period (lambda)
 * @param jumpMean Average size of the jump (e.g., -0.20 for a 20% crash)
 * @param jumpVol Volatility of the jump size
 * @param rng Optional Rng instance for deterministic sampling
 * @returns Growth factor for the period
 */
export const getJumpDiffusionFactor = (
  mean: number,
  volatility: number,
  zScore: number,
  jumpIntensity: number,
  jumpMean: number,
  jumpVol: number,
  rng?: Rng,
  precomputedJumpShock?: number,
): number => {
  if (volatility === 0 && jumpIntensity === 0) return 1 + mean;

  // 1. Continuous Component (Brownian Motion)
  // Adjust continuous drift to compensate for expected jump impact
  // so that the overall expected return equals `mean`.
  const jumpCompensator =
    jumpIntensity * (Math.exp(jumpMean + 0.5 * jumpVol * jumpVol) - 1);
  const continuousMu = Math.log(1 + mean) - jumpCompensator;

  const continuousDrift = continuousMu - 0.5 * (volatility * volatility);
  const continuousShock = volatility * zScore;

  // 2. Jump Component (Compound Poisson Process)
  let aggregateJumpShock = 0;
  if (precomputedJumpShock !== undefined) {
    aggregateJumpShock = precomputedJumpShock;
  } else if (jumpIntensity > 0) {
    const numJumps = poissonRandom(jumpIntensity, rng);
    for (let i = 0; i < numJumps; i++) {
      aggregateJumpShock += gaussianRandom(jumpMean, jumpVol, rng);
    }
  }

  return Math.exp(continuousDrift + continuousShock + aggregateJumpShock);
};

/**
 * Calculates the actuarial adjustment factor for Social Security benefits based on claiming age.
 * Retired-worker PIA factor for an explicit birth cohort. The default retains
 * the public helper's born-1960-or-later convention.
 */
export const getSocialSecurityActuarialFactor = (
  claimingAge: number,
  birthYear = 1960,
): number => {
  return retiredWorkerFactor(claimingAge * 12, birthYear);
};
