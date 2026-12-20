import { expect, it } from "vitest";
import { prepareWealthPlot, type PlotOptions } from "./wealthPlot";
import type { YearResult } from "../../types";

function year(age: number, wealth: number): YearResult {
  return {
    age, p5: 0, p10: 0, p25: wealth, median: wealth, average: wealth,
    p75: wealth, p90: wealth, p95: wealth, deterministic: wealth,
    detTaxable: wealth, detDeferred: 0, detRoth: 0, detHsa: 0, detCash: 0, detInflationMultiplier: 1,
    survivalRate: 100, positiveWealthRate: 100, adequacyThroughRate: 100,
  };
}

const options: PlotOptions = {
  data: [year(60, 570), year(61, 150000), year(62, 0)],
  narrowPlot: true, isBandsVisible: true, isScrubbing: true, scrubPercentile: 50,
  percentilePaths: { 50: [570, 15, 0] }, requestedLogScale: true, retirementAge: 62,
};

it("clips only plotting coordinates while retaining actual values and the small opening balance", () => {
  const plot = prepareWealthPlot(options);
  expect(plot.logMinimum).toBe(100);
  expect(plot.sanitizedData[0].plottedMedian).toBe(570);
  expect(plot.sanitizedData[1].rangeOuter).toEqual([100, 150000]);
  expect(plot.sanitizedData[1].scrubPath).toBe(15);
  expect(plot.sanitizedData[1].plottedScrubPath).toBeNull();
  expect(plot.sanitizedData[2].plottedBaseline).toBeNull();
  expect(options.data[1]).not.toHaveProperty("scrubPath");
  expect(plot.ageTicks).toEqual([60, 61, 62]);
});

it("keeps zero visible without a positive log domain", () => {
  const plot = prepareWealthPlot({ ...options, data: [year(60, 0)], isScrubbing: false });
  expect(plot.isLogScale).toBe(false);
  expect(plot.sanitizedData[0].plottedMedian).toBe(0);
});
