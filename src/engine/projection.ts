import type { SimulationParams, YearResult, SelectedPathDetails } from "../types";
import type { MonteCarloSamples } from "./monteCarloSamples";
import type { SimulationBuffers } from "./simulationBuffers";
import { getSurvivalProbability } from "./mortality";
import { MONEY_TOLERANCE } from "./ledger";
import { interpolatePercentile } from "./statistics";

const getPercentiles = (arr: Float64Array, sortBuffer: Float64Array, priceIndices: Float64Array) => {
  sortBuffer.set(arr);
  sortBuffer.sort();

  // Use the ledger's nominal one-cent depletion tolerance. Pair each unsorted
  // real wealth observation with its own CPI, rather than counting float dust.
  let survivors = 0;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] > MONEY_TOLERANCE / priceIndices[i]) survivors++;
  }

  return {
    p5: interpolatePercentile(sortBuffer, 0.05),
    p10: interpolatePercentile(sortBuffer, 0.1),
    p25: interpolatePercentile(sortBuffer, 0.25),
    median: interpolatePercentile(sortBuffer, 0.5),
    p75: interpolatePercentile(sortBuffer, 0.75),
    p90: interpolatePercentile(sortBuffer, 0.9),
    p95: interpolatePercentile(sortBuffer, 0.95),
    survivors,
  };
};

const getAverage = (arr: Float64Array) => {
  if (arr.length === 0) return 0;
  let sum = 0;
  // Loop unrolling for sum
  const len = arr.length;
  let i = 0;
  for (; i <= len - 4; i += 4) {
    sum += arr[i] + arr[i + 1] + arr[i + 2] + arr[i + 3];
  }
  for (; i < len; i++) sum += arr[i];
  return sum / len;
};

/** Marginal statistics use every path at one age, independent of terminal rank. */
export function summarizeYears(
  params: SimulationParams,
  samples: MonteCarloSamples,
  detBuffers: SimulationBuffers,
  survivalReferenceAvailable: boolean,
) {
  const { buffers, count: numSimulations, failuresByAge } = samples;
  const duration = detBuffers.path.length;
  const data: YearResult[] = [];
  const sortBuffer = new Float64Array(numSimulations);

  let cumulativeMortalityWeightedFailuresPerYear = 0;
  let cumulativeFailures = 0;

  for (let year = 0; year < duration; year++) {
    const age = params.currentAge + year;

    // Slice out the continuous block representing all simulations for THIS year
    const startIdx = year * numSimulations;
    const endIdx = startIdx + numSimulations;

    const yearWealth = buffers.path.subarray(startIdx, endIdx);
    const wealthStats = getPercentiles(
      yearWealth,
      sortBuffer,
      buffers.inflationPath.subarray(startIdx, endIdx),
    );
    const averageWealth = getAverage(yearWealth);
    const failuresThisYear = failuresByAge[year];
    cumulativeFailures += failuresThisYear;
    const survivalProb = survivalReferenceAvailable ? getSurvivalProbability(params.currentAge, age) : 1;

    cumulativeMortalityWeightedFailuresPerYear += failuresThisYear * survivalProb;

    const positiveWealthRate = (wealthStats.survivors / numSimulations) * 100;
    const adequacyThroughRate = ((numSimulations - cumulativeFailures) / numSimulations) * 100;
    const mortalityWeightedSuccessRate =
      ((numSimulations - cumulativeMortalityWeightedFailuresPerYear) / numSimulations) * 100;

    data.push({
      age,
      p5: wealthStats.p5,
      p10: wealthStats.p10,
      p25: wealthStats.p25,
      median: wealthStats.median,
      average: averageWealth,
      p75: wealthStats.p75,
      p90: wealthStats.p90,
      p95: wealthStats.p95,
      deterministic: detBuffers.path[year],

      detTaxable: detBuffers.taxablePath[year],
      detDeferred: detBuffers.deferredPath[year],
      detRoth: detBuffers.rothPath[year],
      detHsa: detBuffers.hsaPath[year],
      detCash: detBuffers.cashPath[year],
      detInflationMultiplier: detBuffers.inflationPath[year],

      survivalRate: positiveWealthRate, // Legacy alias; never label this as adequacy.
      positiveWealthRate,
      adequacyThroughRate,
      mortalityWeightedSuccessRate: survivalReferenceAvailable ? mortalityWeightedSuccessRate : undefined,
    });
  }

  return { data, sortBytes: sortBuffer.byteLength };
}

/** Return actual histories in terminal wealth order, breaking ties by path ID. */
export function selectTerminalPaths(samples: MonteCarloSamples, duration: number) {
  const {
    buffers,
    count: numSimulations,
    pathSeeds,
    marketCrashCounts,
    firstDepletionAges,
    firstShortfallAges,
    estateValues,
  } = samples;
  const finalYearOffset = (duration - 1) * numSimulations;
  const terminalWealths = buffers.path.subarray(finalYearOffset, finalYearOffset + numSimulations);

  // Select one actual order-statistic path. Ties use path ID, never a synthetic
  // cohort average. Selection and interpolation of marginal quantiles differ.
  const sortedIndices = new Int32Array(numSimulations);
  for (let i = 0; i < numSimulations; i++) sortedIndices[i] = i;
  sortedIndices.sort((a, b) => terminalWealths[a] - terminalWealths[b] || a - b);
  const percentilePaths: Record<number, number[]> = {};
  const percentileDetails: Record<number, SelectedPathDetails> = {};
  for (let p = 1; p <= 99; p++) {
    const rank = Math.round(((numSimulations - 1) * p) / 100);
    const id = sortedIndices[rank];
    const wealth = Array.from({ length: duration }, (_, year) => buffers.path[year * numSimulations + id]);
    let peak = 0,
      maxDrawdown = 0;
    for (const value of wealth) {
      peak = Math.max(peak, value);
      if (peak > 0) maxDrawdown = Math.max(maxDrawdown, (peak - value) / peak);
    }
    const closingIndex = buffers.inflationPath[(duration - 1) * numSimulations + id];
    percentilePaths[p] = wealth;
    percentileDetails[p] = {
      pathId: id,
      pathSeed: pathSeeds[id],
      rank: rank + 1,
      crashes: marketCrashCounts[id],
      maxDrawdown,
      avgInflation: duration > 1 ? Math.pow(closingIndex, 1 / (duration - 1)) - 1 : 0,
      depletionAge: firstDepletionAges[id] < 0 ? null : firstDepletionAges[id],
      firstShortfallAge: firstShortfallAges[id] < 0 ? null : firstShortfallAges[id],
      estateApproximation: estateValues[id],
    };
  }
  return { percentilePaths, percentileDetails, rankBytes: sortedIndices.byteLength };
}
