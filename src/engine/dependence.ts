import { Rng, defaultRng } from "./rng";

/**
 * Calculates the inverse of the standard normal cumulative distribution function.
 * Uses the Beasley-Springer-Moro approximation.
 */
export const normInv = (p: number): number => {
  const a1 = 2.50662823884;
  const a2 = -18.61500062529;
  const a3 = 41.39119773534;
  const a4 = -25.44106049637;
  const b1 = -8.4735109309;
  const b2 = 23.08336743743;
  const b3 = -21.06224101826;
  const b4 = 3.13082909833;
  const c1 = 0.3374754822726147;
  const c2 = 0.9761690190917186;
  const c3 = 0.1607979714918209;
  const c4 = 0.0276438810333863;
  const c5 = 0.0038405729373609;
  const c6 = 0.0003951896511919;
  const c7 = 0.0000321767881768;
  const c8 = 0.0000002888167364;
  const c9 = 0.00000003960315187;

  // Clamp p to [1e-15, 1 - 1e-15] to avoid returning 0 on boundary extremes
  const clampedP = Math.min(Math.max(p, 1e-15), 1 - 1e-15);

  let x: number;
  let r: number;
  const split = 0.42;

  if (Math.abs(clampedP - 0.5) < split) {
    r = (clampedP - 0.5) * (clampedP - 0.5);
    x =
      ((clampedP - 0.5) * (((a4 * r + a3) * r + a2) * r + a1)) /
      ((((b4 * r + b3) * r + b2) * r + b1) * r + 1);
  } else {
    r = clampedP;
    if (clampedP > 0.5) r = 1 - clampedP;
    r = Math.log(-Math.log(r));
    x =
      c1 +
      r *
        (c2 +
          r *
            (c3 +
              r * (c4 + r * (c5 + r * (c6 + r * (c7 + r * (c8 + r * c9)))))));
    if (clampedP < 0.5) x = -x;
  }

  return x;
};

/**
 * Generates correlated uniform random variables using a Clayton Copula.
 * Clayton copulas exhibit strong lower tail dependence, meaning negative shocks
 * are more likely to occur together (simulating market crashes where correlations spike).
 *
 * @param theta The dependence parameter (theta > 0).
 *              As theta -> 0, variables become independent.
 *              As theta -> infinity, variables perfectly covary conditionally on the lower tail.
 * @param dimensions Number of variables to generate (e.g., 3 for Taxable, Deferred, Roth).
 * @param rng Optional Rng instance for deterministic sampling
 * @returns An array of correlated uniform variables [0, 1].
 */
export const generateClaytonCopulaUniforms = (
  theta: number,
  dimensions: number,
  rng?: Rng,
): number[] => {
  const r = rng ?? defaultRng;

  // If theta is very small, assume independence to avoid division by zero
  if (theta < 0.001) {
    return Array.from({ length: dimensions }, () => r.next());
  }

  // 1. Generate a Gamma-distributed frailty variable V ~ Gamma(1/theta, 1)
  // For shape parameter < 1, we use the Ahrens-Dieter acceptance-rejection method
  const alpha = 1 / theta;
  let v = 0;

  if (alpha < 1) {
    const c = (Math.E + alpha) / Math.E;
    let accepted = false;
    while (!accepted) {
      const u1 = r.next();
      const u2 = r.next();
      const w = c * u1;

      if (w <= 1) {
        v = Math.pow(w, 1 / alpha);
        if (u2 <= Math.exp(-v)) {
          accepted = true;
        }
      } else {
        v = -Math.log((c - w) / alpha);
        if (u2 <= Math.pow(v, alpha - 1)) {
          accepted = true;
        }
      }
    }
  } else {
    // For alpha >= 1, we use the Marsaglia-Tsang method
    const d = alpha - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    let accepted = false;
    while (!accepted) {
      const z = r.nextGaussian(0, 1);

      if (z > -1 / c) {
        const v_temp = Math.pow(1 + c * z, 3);
        const y = r.next();
        if (Math.log(y) < 0.5 * z * z + d - d * v_temp + d * Math.log(v_temp)) {
          v = d * v_temp;
          accepted = true;
        }
      }
    }
  }

  // 2. Map standard uniforms through the inverse Laplace transform given V
  const uniforms = new Array(dimensions);
  for (let i = 0; i < dimensions; i++) {
    let u = r.next();
    while (u === 0) u = r.next();
    const e = -Math.log(u); // Standard exponential
    // Inverse Laplace transform for Clayton: (1 + e / v)^(-1/theta)
    uniforms[i] = Math.pow(1 + e / v, -1 / theta);
  }

  return uniforms;
};

/**
 * Generates correlated standard normal shocks using a Clayton Copula.
 * This combines the uniform copula generation with the inverse normal CDF.
 *
 * @param theta Copula dependence parameter
 * @param dimensions Number of assets
 * @param rng Optional Rng instance
 * @returns Array of standard normal Z-scores with lower tail dependence
 */
export const generateCorrelatedShocks = (
  theta: number,
  dimensions: number,
  rng?: Rng,
): number[] => {
  const uniforms = generateClaytonCopulaUniforms(theta, dimensions, rng);
  return uniforms.map((u) => normInv(u));
};

/**
 * Fast zero-allocation version of generateCorrelatedShocks specialized for 2 dimensions (Equities & Bonds).
 * Writes standard normal shocks directly into `out[0]` and `out[1]`.
 */
export const generateCorrelatedShocks2D = (
  theta: number,
  rng: Rng | undefined,
  out: Float64Array,
): void => {
  const r = rng ?? defaultRng;

  if (theta < 0.001) {
    out[0] = normInv(r.next());
    out[1] = normInv(r.next());
    return;
  }

  const alpha = 1 / theta;
  let v = 0;

  if (alpha < 1) {
    const c = (Math.E + alpha) / Math.E;
    let accepted = false;
    while (!accepted) {
      const u1 = r.next();
      const u2 = r.next();
      const w = c * u1;

      if (w <= 1) {
        v = Math.pow(w, 1 / alpha);
        if (u2 <= Math.exp(-v)) {
          accepted = true;
        }
      } else {
        v = -Math.log((c - w) / alpha);
        if (u2 <= Math.pow(v, alpha - 1)) {
          accepted = true;
        }
      }
    }
  } else {
    const d = alpha - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    let accepted = false;
    while (!accepted) {
      const z = r.nextGaussian(0, 1);
      if (z > -1 / c) {
        const v_temp = Math.pow(1 + c * z, 3);
        const y = r.next();
        if (Math.log(y) < 0.5 * z * z + d - d * v_temp + d * Math.log(v_temp)) {
          v = d * v_temp;
          accepted = true;
        }
      }
    }
  }

  let u0 = r.next();
  while (u0 === 0) u0 = r.next();
  const e0 = -Math.log(u0);
  const unif0 = Math.pow(1 + e0 / v, -alpha);

  let u1 = r.next();
  while (u1 === 0) u1 = r.next();
  const e1 = -Math.log(u1);
  const unif1 = Math.pow(1 + e1 / v, -alpha);

  out[0] = normInv(unif0);
  out[1] = normInv(unif1);
};
