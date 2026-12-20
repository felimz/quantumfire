import React, { useEffect, useState } from "react";
import type { prepareWealthPlot } from "./wealthPlot";

export function useWealthAxis(
  { sanitizedData, isLogScale, visibleMaximum, logMinimum }: ReturnType<typeof prepareWealthPlot>,
  viewMode: "netWorth" | "breakdown",
  isBandsVisible: boolean,
) {
  const [yAxisMax, setYAxisMax] = useState<number | "auto">("auto");
  const previousViewModeRef = React.useRef(viewMode);
  const previousScaleRef = React.useRef(isLogScale);
  const previousBandsRef = React.useRef(isBandsVisible);

  // Cushion the axis ceiling to prevent jitter during plan edits.
  useEffect(() => {
    if (sanitizedData.length === 0) return;

    let forceSnap = false;
    // Reset snap instantly if user completely changes view paradigm
    if (
      previousViewModeRef.current !== viewMode ||
      previousScaleRef.current !== isLogScale ||
      previousBandsRef.current !== isBandsVisible
    ) {
      forceSnap = true;
      previousViewModeRef.current = viewMode;
      previousScaleRef.current = isLogScale;
      previousBandsRef.current = isBandsVisible;
    }

    let currentMax = 0;
    for (let i = 0; i < sanitizedData.length; i++) {
      const d = sanitizedData[i];
      if (viewMode === "netWorth") {
        if (isBandsVisible && d.rangeOuter && d.rangeOuter[1] > currentMax) currentMax = d.rangeOuter[1];
        else if (!isBandsVisible && d.median > currentMax) currentMax = d.median;

        if (d.deterministic > currentMax) currentMax = d.deterministic;
        if (d.scrubPath && d.scrubPath > currentMax) currentMax = d.scrubPath;
      } else {
        const total = d.detTaxable + d.detDeferred + d.detRoth + d.detHsa + d.detCash;
        if (total > currentMax) currentMax = total;
      }
    }

    if (currentMax < 10) {
      setYAxisMax("auto");
      return;
    }

    const paddedMax = currentMax * 1.1; // 10% breathing room over the highest peak

    setYAxisMax((prev) => {
      if (forceSnap || prev === "auto") return paddedMax;

      // Only force an axis rescale if the new point breaches the ceiling,
      // or massively drops underneath it (to prevent scaling locking way too high if parameters shrink hugely)
      if (paddedMax > prev || paddedMax < prev * 0.6) {
        return paddedMax;
      }
      return prev;
    });
  }, [sanitizedData, viewMode, isLogScale, isBandsVisible]);

  // Label decades, rather than crowding the log axis with intermediate ticks.
  const logMaximum = Math.max(
    logMinimum * 10,
    typeof yAxisMax === "number" ? yAxisMax : visibleMaximum * 1.1,
  );
  const logTicks: number[] = [];
  for (let tick = logMinimum; tick <= logMaximum; tick *= 10) logTicks.push(tick);

  return { logTicks, logMaximum };
}
