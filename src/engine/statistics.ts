/**
 * Linearly interpolate a percentile from a sorted array.
 * Matches NumPy's default "linear" method for smooth results at any N.
 */
export const interpolatePercentile = (sorted: Float64Array, p: number): number => {
  const n = sorted.length;
  const idx = p * (n - 1);
  const lo = Math.floor(idx);
  const hi = Math.min(lo + 1, n - 1);
  const frac = idx - lo;
  return sorted[lo] + frac * (sorted[hi] - sorted[lo]);
};

export interface SuccessInterval {
  method: "wilson";
  confidenceLevel: 0.95;
  lower: number;
  upper: number;
}

export interface PairedSuccessDifference {
  method:"paired-hoeffding";
  confidenceLevel:0.95;
  difference:number;lower:number;upper:number;
  improves:number;worsens:number;trials:number;
}
/** D_i = cell_i - reference_i in [-1,1]. Hoeffding (1963), Theorem 2:
 * P(|mean(D)-E(D)| >= e) <= 2 exp(-n e²/2).
 * Conservative pointwise bounds; independent path IDs conditional on the model.
 * Unlike a normal plug-in interval, zero observed discordance has nonzero width.
 * https://www.cs.rpi.edu/academics/courses/spring06/random/hoefding.pdf
 */
export function pairedSuccessDifference(improves:number,worsens:number,trials:number):PairedSuccessDifference {
  if(!Number.isSafeInteger(trials) || trials<1 || !Number.isSafeInteger(improves) || !Number.isSafeInteger(worsens)
    || improves<0 || worsens<0 || improves+worsens>trials) throw new Error("Invalid paired success counts");
  const difference=(improves-worsens)/trials,half=Math.sqrt(2*Math.log(40)/trials);
  return {method:"paired-hoeffding",confidenceLevel:0.95,difference:difference*100,
    lower:Math.max(-1,difference-half)*100,upper:Math.min(1,difference+half)*100,improves,worsens,trials};
}

/** Linear empirical quantiles (p*(N-1)); does not mutate the observations. */
export function distributionSummary(values: Float64Array): import("../types").DistributionSummary {
  if (!values.length || values.some(value => !Number.isFinite(value))) throw new Error("Distribution requires finite observations");
  const sorted = values.slice().sort();
  const quantile = (p: number) => interpolatePercentile(sorted, p);
  let sum = 0;
  for (const value of values) sum += value;
  return { p5: quantile(0.05), p10: quantile(0.1), p25: quantile(0.25), median: quantile(0.5), mean: sum / values.length,
    p75: quantile(0.75), p90: quantile(0.9), p95: quantile(0.95) };
}

/** Two-sided 95% Wilson score interval in percent; conditional on the specified model.
 * NIST: https://www.itl.nist.gov/div898/handbook/prc/section2/prc241.htm
 * Paths within a run must be independent. This excludes parameter/model uncertainty.
 */
export function successInterval(successes: number, trials: number): SuccessInterval {
  if (!Number.isSafeInteger(trials) || trials < 1 || !Number.isSafeInteger(successes) || successes < 0 || successes > trials) {
    throw new Error("Invalid binomial success count");
  }
  const z = 1.959963984540054;
  const p = successes / trials;
  const denominator = 1 + z * z / trials;
  const center = (p + z * z / (2 * trials)) / denominator;
  const halfWidth = z * Math.sqrt(p * (1 - p) / trials + z * z / (4 * trials * trials)) / denominator;
  return {
    method: "wilson", confidenceLevel: 0.95,
    lower: successes === 0 ? 0 : Math.max(0, center - halfWidth) * 100,
    upper: successes === trials ? 100 : Math.min(1, center + halfWidth) * 100,
  };
}

/** Select the upper middle value, matching Float64Array.sort()[floor(n / 2)].
 * Mutates the scratch array; callers retain their original samples.
 */
export function selectMedian(values: Float64Array): number {
  const middle = Math.floor(values.length / 2);
  let left = 0;
  let right = values.length - 1;
  let remaining = 2 * Math.ceil(Math.log2(values.length + 1));

  // Three-way partitioning handles the constant/duplicate cash-flow samples
  // without sorting every simulation for every reported year.
  while (left < right && remaining-- > 0) {
    const a = values[left];
    const b = values[(left + right) >>> 1];
    const c = values[right];
    const pivot = Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
    // Typed-array sorting puts NaN last. Keep that behavior for invalid samples.
    if (Number.isNaN(pivot)) break;
    let lower = left;
    let current = left;
    let upper = right;
    let negativeZeros = 0;
    while (current <= upper) {
      const value = values[current];
      if (Number.isNaN(value)) {
        values.sort();
        return values[middle];
      }
      if (value < pivot) {
        values[current] = values[lower];
        values[lower++] = value;
        current++;
      } else if (value > pivot) {
        values[current] = values[upper];
        values[upper--] = value;
      } else {
        if (Object.is(value, -0)) negativeZeros++;
        current++;
      }
    }
    if (middle < lower) right = lower - 1;
    else if (middle > upper) left = upper + 1;
    else return pivot === 0 ? (middle - lower < negativeZeros ? -0 : 0) : values[middle];
  }
  if (left === right) return values[middle];
  // Bound worst-case partition work for unusual/adversarial distributions.
  values.sort();
  return values[middle];
}
