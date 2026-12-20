import type { YearResult } from "../../types";
import { CHART_PALETTE } from "./chartPalette";

export interface PlotOptions {
  data: YearResult[];
  retirementAge: number;
  percentilePaths?: Record<number, number[]>;
  isScrubbing: boolean;
  scrubPercentile: number;
  isBandsVisible: boolean;
  requestedLogScale: boolean;
  narrowPlot: boolean;
}

/** Preserve original values for tooltips while deriving safe plotting coordinates. */
export function prepareWealthPlot({
  data,
  retirementAge,
  percentilePaths,
  isScrubbing,
  scrubPercentile,
  isBandsVisible,
  requestedLogScale,
  narrowPlot,
}: PlotOptions) {
  const plottedWealth = data.flatMap((row) =>
    isBandsVisible ? [row.p10, row.median, row.p90, row.deterministic] : [row.median, row.deterministic],
  );
  if (isScrubbing && percentilePaths?.[scrubPercentile])
    plottedWealth.push(...percentilePaths[scrubPercentile]);
  // Keep large retirement portfolios on a useful scale. Small portfolios use
  // a lower decade so an opening balance below $100k does not disappear.
  const positiveWealth = plottedWealth.filter((value) => Number.isFinite(value) && value >= 1);
  const logAllowed = positiveWealth.length > 0;
  const isLogScale = requestedLogScale && logAllowed;
  const visibleMaximum = logAllowed ? Math.max(...positiveWealth) : 1;
  const standardLogFloor =
    visibleMaximum >= 100_000 ? 100_000 : Math.max(1, 10 ** (Math.floor(Math.log10(visibleMaximum)) - 1));
  const firstPositiveYear = data.find((row) => row.median >= 1 || row.deterministic >= 1);
  const openingMinimum = Math.min(
    ...[firstPositiveYear?.median, firstPositiveYear?.deterministic].filter(
      (value): value is number => value !== undefined && value >= 1,
    ),
  );
  const openingLogFloor = Number.isFinite(openingMinimum)
    ? 10 ** Math.floor(Math.log10(openingMinimum))
    : standardLogFloor;
  const logMinimum = Math.max(1, Math.min(standardLogFloor, openingLogFloor));
  const hasBelowLogFloor = plottedWealth.some((value) => value < logMinimum);

  const firstAge = data[0]?.age ?? 0;
  const lastAge = data[data.length - 1]?.age ?? firstAge;
  const ageStep =
    lastAge - firstAge <= 8 ? 1 : lastAge - firstAge <= 20 ? (narrowPlot ? 5 : 2) : narrowPlot ? 10 : 5;
  const ageTicks = data
    .filter((row, index) => index === 0 || index === data.length - 1 || row.age % ageStep === 0)
    .map((row) => row.age);
  const retirementLabel = {
    value: `Retire · ${retirementAge}`,
    fill: CHART_PALETTE.retirement,
    fontSize: 12,
    position:
      retirementAge >= firstAge + (lastAge - firstAge) * 0.8
        ? ("insideTopRight" as const)
        : ("insideTopLeft" as const),
  };

  const sanitizedData = data.map((d, i) => {
    const newItem = {
      ...d,
    } as YearResult & {
      scrubPath?: number;
      plottedMedian?: number | null;
      plottedBaseline?: number | null;
      plottedScrubPath?: number | null;
      rangeOuter?: [number, number];
    };

    if (isScrubbing && percentilePaths && percentilePaths[scrubPercentile]) {
      const scrubVal = percentilePaths[scrubPercentile][i] ?? 0;
      newItem.scrubPath = scrubVal;
    }

    // Preserve raw wealth for tooltips. A log axis has no zero coordinate:
    // clip bands at the displayed lower boundary and break lines below it.
    const plotValue = (value: number) => (isLogScale && value < logMinimum ? null : value);
    const plotRange = (lower: number, upper: number): [number, number] | undefined =>
      isLogScale ? (upper >= logMinimum ? [Math.max(lower, logMinimum), upper] : undefined) : [lower, upper];
    newItem.plottedMedian = plotValue(d.median);
    newItem.plottedBaseline = plotValue(d.deterministic);
    if (newItem.scrubPath !== undefined) newItem.plottedScrubPath = plotValue(newItem.scrubPath);
    newItem.rangeOuter = plotRange(d.p10, d.p90);

    return newItem;
  });

  return {
    sanitizedData,
    logAllowed,
    isLogScale,
    logMinimum,
    visibleMaximum,
    hasBelowLogFloor,
    ageTicks,
    retirementLabel,
  };
}
