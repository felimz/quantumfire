import { prepareWealthPlot } from "./wealthPlot";
import { useWealthAxis } from "./useWealthAxis";
import React, { useMemo, useState } from "react";
import {
  ComposedChart,
  AreaChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import {
  Maximize2,
  Minimize2,
  Layers,
  LineChart,
  Activity,
  Eye,
  EyeOff,
} from "lucide-react";
import { YearResult, SelectedPathDetails } from "../../types";
import { formatCurrency } from "../../utils/format";
import CustomTooltip from "./CustomTooltip";
import {CHART_PALETTE} from "./chartPalette";
import {useChartFullscreen} from "./useChartFullscreen";

/**
 * Core Visualization Engine for the Monte Carlo Simulation.
 *
 * Features:
 * - Wealth range chart (10th to 90th percentiles) with a subtle percentile range.
 * - Logarithmic Y-axis by default, with an optional linear view.
 * - "Path Dependency Scrubber": Allows users to natively interact with the fan chart,
 *   displaying one actual wealth path at a selected terminal order rank.
 */
const axisCurrency = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1,
});
const formatAxisCurrency = (value: number) => axisCurrency.format(value).replace("K", "k");

interface ResultsChartProps {
  data: YearResult[];
  retirementAge: number;
  percentilePaths?: Record<number, number[]>;
  percentileDetails?: Record<number, SelectedPathDetails>;
}

const ResultsChart: React.FC<ResultsChartProps> = ({
  data,
  retirementAge,
  percentilePaths,
  percentileDetails,
}) => {
  const chartId = React.useId().replace(/:/g, "");
  const {frameRef,isMaximized,toggleFullscreen}=useChartFullscreen();
  const [narrowPlot,setNarrowPlot]=useState(false);
  const handlePlotResize=React.useCallback((width:number)=>setNarrowPlot(width<520),[]);
  const [viewMode, setViewMode] = useState<"netWorth" | "breakdown">(
    "netWorth",
  );
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubPercentile, setScrubPercentile] = useState(50);
  const [isBandsVisible, setIsBandsVisible] = useState(true);
  const [requestedLogScale, setIsLogScale] = useState(true);
  const plot = useMemo(() => prepareWealthPlot({
    data, retirementAge, percentilePaths, isScrubbing, scrubPercentile,
    isBandsVisible, requestedLogScale, narrowPlot,
  }), [data, retirementAge, percentilePaths, isScrubbing, scrubPercentile,
    isBandsVisible, requestedLogScale, narrowPlot]);
  const { sanitizedData, logAllowed, isLogScale, logMinimum,
    hasBelowLogFloor, ageTicks, retirementLabel } = plot;
  const { logTicks, logMaximum } = useWealthAxis(plot, viewMode, isBandsVisible);

  return (
    <div
      data-testid="results-chart"
      ref={frameRef}
      role={isMaximized?"dialog":"region"}
      aria-modal={isMaximized||undefined}
      aria-labelledby={`${chartId}-title`}
      aria-describedby={`${chartId}-description`}
      data-scrubbing={isScrubbing && viewMode === "netWorth"}
      data-y-scale={viewMode==="netWorth" && isLogScale ? "log" : "linear"}
      className={`
        results-chart flex flex-col
        ${
          isMaximized
            ? "fixed inset-0 z-50 bg-slate-950 p-6 md:p-10"
            : "h-[400px] lg:h-[500px] w-full bg-slate-900 p-4 rounded-xl border border-slate-800 shadow-none relative"
        }
      `}
    >
      <p id={`${chartId}-description`} className="sr-only">
        {viewMode === "netWorth"
          ? `Wealth in today's dollars by age.${isBandsVisible ? " The shaded range shows the 10th to 90th percentile in each year." : ""}`
          : "Baseline account balances in today's dollars by age, stacked by account."}
        {" "}Use the arrow keys on the plot to inspect annual values.
      </p>
      <div className="chart-toolbar">
        <div className="chart-heading">
          <h3
            id={`${chartId}-title`}
            className={`font-bold text-ink ${isMaximized ? "text-2xl" : "text-lg"}`}
          >
            {viewMode === "netWorth"
              ? "Projected net worth"
              : "Baseline account balances"}
          </h3>
          <p className="text-xs text-slate-500 flex flex-wrap items-center gap-2 mt-1">
            <span>Today’s dollars</span>
              <span
                data-testid="chart-scale-badge"
                className={`shrink-0 whitespace-nowrap text-indigo-400 font-mono text-[10px] bg-indigo-500/10 px-1 rounded border border-indigo-500/20 ${viewMode === "netWorth" && isLogScale ? "" : "invisible"}`}
                title={`Logarithmic Y-axis from ${formatCurrency(logMinimum)}${hasBelowLogFloor ? "; lower values are clipped, and tooltips show actual wealth" : ""}`}
                tabIndex={viewMode === "netWorth" && isLogScale ? 0 : -1}
              >
                LOG SCALE
              </span>
          </p>
        </div>

        <div className="chart-controls" data-testid="chart-controls">
          {/* View Toggle */}
          <div
            className="flex bg-slate-800 rounded-lg p-1"
            role="group"
            aria-label="Chart view"
          >
            <button
              onClick={() => setViewMode("netWorth")}
              className={`p-1.5 rounded-md transition-colors duration-100 ${viewMode === "netWorth" ? "bg-forest text-on-forest" : "text-slate-400 hover:text-ink"}`}
              title="Net Worth Projection"
              aria-pressed={viewMode === "netWorth"}
            >
              <LineChart size={16} aria-hidden="true" /><span>Projection</span>
            </button>
            <button
              onClick={() => {
                setViewMode("breakdown");
                setIsScrubbing(false);
              }}
              className={`p-1.5 rounded-md transition-colors duration-100 ${viewMode === "breakdown" ? "bg-forest text-on-forest" : "text-slate-400 hover:text-ink"}`}
              title="Account Breakdown"
              aria-pressed={viewMode === "breakdown"}
            >
              <Layers size={16} aria-hidden="true" /><span>Accounts</span>
            </button>
            {viewMode === "netWorth" && (
              <div className="chart-divider w-px bg-slate-700 mx-1" />
            )}
            {viewMode === "netWorth" && (
              <button
                onClick={() => setIsScrubbing(!isScrubbing)}
                className={`p-1.5 rounded-md transition-colors duration-100 border ${isScrubbing ? "bg-rose-500/20 text-rose-400 border-rose-500/50" : "border-transparent text-slate-400 hover:text-ink"}`}
                title="Explore a simulated path"
                aria-expanded={isScrubbing}
                aria-controls={`${chartId}-path`}
                aria-pressed={isScrubbing}
                disabled={!percentilePaths?.[scrubPercentile] || !percentileDetails?.[scrubPercentile]}
              >
                <Activity size={16} />
              </button>
            )}
            {viewMode === "netWorth" && (
              <button
                disabled={!logAllowed}
                aria-pressed={isLogScale}
                onClick={() => {
                  setIsLogScale(!isLogScale);
                }}
                className={`p-1.5 rounded-md transition-colors duration-100 border ${isLogScale ? "bg-indigo-500/20 text-indigo-400 border-indigo-500/50" : "border-transparent text-slate-400 hover:text-ink"}`}
                aria-label={!logAllowed ? "Logarithmic scale requires wealth of at least $1" : isLogScale
                  ? "Log scale: Switch to Linear Scale" : "Log scale: Switch to Logarithmic Scale"}
                title={
                  !logAllowed ? "Logarithmic scale requires wealth of at least $1" : isLogScale
                    ? "Switch to Linear Scale"
                    : "Switch to Logarithmic Scale"
                }
              >
                <span className="chart-scale-toggle">Log</span>
              </button>
            )}
            {viewMode === "netWorth" && (
              <button
                aria-pressed={isBandsVisible}
                onClick={() => setIsBandsVisible(!isBandsVisible)}
                className={`p-1.5 rounded-md transition-colors duration-100 border ${!isBandsVisible ? "bg-slate-700 text-slate-300 border-slate-600" : "border-transparent text-slate-400 hover:text-ink"}`}
                title={
                  isBandsVisible
                    ? "Hide outcome range"
                    : "Show outcome range"
                }
              >
                {isBandsVisible ? <Eye size={16} /> : <EyeOff size={16} />}
              </button>
            )}
          </div>

        </div>
          <button
            data-chart-fullscreen
            onClick={toggleFullscreen}
            className="chart-expand text-slate-400 hover:text-ink hover:bg-slate-800 p-2 rounded-lg transition-colors"
            title={isMaximized ? "Minimize Graph" : "Maximize Graph"}
            aria-label={isMaximized ? "Minimize chart" : "Maximize chart"}
          >
            {isMaximized ? <Minimize2 size={20} /> : <Maximize2 size={20} />}
          </button>

          {/* Legend — visible on all sizes */}
          <div className="chart-legend" aria-label="Chart legend">
            {viewMode === "netWorth" ? (
              <>
                <div className="flex items-center gap-1">
                  <span className="chart-key" data-series="median" style={{borderColor:CHART_PALETTE.median}} />
                  Median
                </div>
                <div className="flex items-center gap-1">
                  <span className="chart-key is-dashed" data-series="baseline" style={{borderColor:CHART_PALETTE.baseline}} />
                  Baseline
                </div>
                {isScrubbing && <div className="flex items-center gap-1"><span className="chart-key" style={{borderColor:CHART_PALETTE.selected}} />Selected path</div>}
                {isBandsVisible && (
                  <div className="flex items-center gap-1">
                    <span className="chart-key is-band" style={{backgroundColor:CHART_PALETTE.rangeFill,borderColor:CHART_PALETTE.range}} />
                    10th–90th percentile
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="flex items-center gap-1">
                  <span className="chart-key is-band" style={{backgroundColor:CHART_PALETTE.deferred}} />401k
                </div>
                <div className="flex items-center gap-1">
                  <span className="chart-key is-band" style={{backgroundColor:CHART_PALETTE.brokerage}} />Brokerage
                </div>
                <div className="flex items-center gap-1">
                  <span className="chart-key is-band" style={{backgroundColor:CHART_PALETTE.roth}} />Roth
                </div>
                <div className="flex items-center gap-1">
                  <span className="chart-key is-band" style={{backgroundColor:CHART_PALETTE.hsa}} />HSA
                </div>
                <div className="flex items-center gap-1"><span className="chart-key is-band" style={{backgroundColor:CHART_PALETTE.cash}} />Cash</div>
              </>
            )}
          </div>
      </div>

      <div className="flex-1 w-full min-h-0">
        <ResponsiveContainer width="100%" height="100%" onResize={handlePlotResize}>
          {viewMode === "netWorth" ? (
            <ComposedChart
              key={isLogScale ? "log" : "linear"}
              accessibilityLayer
              aria-label="Projected net worth by age"
              data={sanitizedData}
              margin={{ top: 10, right: 10, left: 0, bottom: 0 }}
            >
              <CartesianGrid
                syncWithTicks
                stroke={CHART_PALETTE.grid}
                vertical={false}
                opacity={0.8}
              />

              <XAxis
                dataKey="age"
                ticks={ageTicks}
                tickMargin={8}
                height={32}
                tick={{ fontSize: 13, fill: CHART_PALETTE.neutral }}
                tickLine={{stroke:CHART_PALETTE.tick,strokeWidth:1}}
                tickSize={4}
                axisLine={{stroke:CHART_PALETTE.axis,strokeWidth:1}}
                interval="preserveStartEnd"
                minTickGap={10}
              />

              <YAxis
                tickFormatter={formatAxisCurrency}
                tick={{ fontSize: 13, fill: CHART_PALETTE.neutral }}
                tickLine={{stroke:CHART_PALETTE.tick,strokeWidth:1}}
                tickSize={4}
                axisLine={false}
                tickMargin={7}
                width={62}
                scale={isLogScale ? "log" : "linear"}
                domain={isLogScale ? [logMinimum, logMaximum] : [0, "auto"]}
                ticks={isLogScale ? logTicks : undefined}
              />

              <Tooltip
                position={narrowPlot?{x:0,y:8}:undefined}
                isAnimationActive={false}
                content={<CustomTooltip showBands={isBandsVisible} />}
                cursor={{ stroke: CHART_PALETTE.retirement, strokeWidth: 1, strokeOpacity:0.65 }}
              />

              <ReferenceLine
                x={retirementAge}
                stroke={CHART_PALETTE.retirement}
                strokeWidth={1.25}
                strokeDasharray="5 5"
                label={retirementLabel}
              />


              {/* 1. Outer Range Fan (Bottom Layer) */}
              {isBandsVisible && (
                <Area
                  type="linear"
                  dataKey="rangeOuter"
                  activeDot={false}
                  stroke={CHART_PALETTE.range}
                  strokeWidth={0.75}
                  strokeOpacity={0.4}
                  fill={CHART_PALETTE.range}
                  fillOpacity={0.18}
                  isAnimationActive={false}
                  name="10th–90th Percentile"
                />
              )}


              {/* Reference plan is drawn below the median at intersections. */}
              <Line
                type="linear"
                dataKey="plottedBaseline"
                stroke={CHART_PALETTE.baseline}
                strokeDasharray="6 4"
                strokeWidth={isScrubbing ? 1.25 : 1.75}
                strokeOpacity={isScrubbing ? 0.4 : 0.95}
                dot={false}
                activeDot={{ r: 4, fill: CHART_PALETTE.baseline, stroke: CHART_PALETTE.surface, strokeWidth: 2 }}
                name="Baseline"

                isAnimationActive={false}
              />

              {/* Primary series remains crisp where the two projections overlap. */}
              <Line
                type="linear"
                dataKey="plottedMedian"
                stroke={CHART_PALETTE.median}
                strokeWidth={isScrubbing?2:2.75}
                strokeOpacity={isScrubbing ? 0.65 : 1}
                dot={data.length===1?{r:3}:false}
                activeDot={{ r: 5, fill: CHART_PALETTE.median, stroke: CHART_PALETTE.surface, strokeWidth: 2 }}
                strokeLinecap="round"
                strokeLinejoin="round"
                name="Median"
                isAnimationActive={false}
              />

              {/* Selected actual path, without a blur that could obscure annual changes. */}
              {isScrubbing && (
                <Line
                  type="linear"
                  dataKey="plottedScrubPath"
                  stroke={CHART_PALETTE.selected}
                  strokeWidth={3}
                  dot={false}
                  activeDot={{ r: 6, fill: CHART_PALETTE.selected, stroke: CHART_PALETTE.surface }}
                  name="Selected actual path"
                  animationDuration={0} // instant update while scrubbing
                  isAnimationActive={false}
                />
              )}
            </ComposedChart>
          ) : (
            <AreaChart
              accessibilityLayer
              aria-label="Baseline account balances by age"
              data={sanitizedData}
              margin={{ top: 10, right: 10, left: 0, bottom: 0 }}
            >
              <CartesianGrid
                syncWithTicks
                stroke={CHART_PALETTE.grid}
                vertical={false}
                opacity={0.8}
              />
              <XAxis
                dataKey="age"
                ticks={ageTicks}
                tickMargin={8}
                height={32}
                tick={{ fontSize: 13, fill: CHART_PALETTE.neutral }}
                tickLine={{stroke:CHART_PALETTE.tick,strokeWidth:1}}
                tickSize={4}
                axisLine={{stroke:CHART_PALETTE.axis,strokeWidth:1}}
                interval="preserveStartEnd"
                minTickGap={10}
              />
              <YAxis
                tickFormatter={formatAxisCurrency}
                tick={{ fontSize: 13, fill: CHART_PALETTE.neutral }}
                tickLine={{stroke:CHART_PALETTE.tick,strokeWidth:1}}
                tickSize={4}
                axisLine={false}
                tickMargin={7}
                width={62}
                domain={[0,"auto"]}
              />
              <Tooltip
                position={narrowPlot?{x:0,y:8}:undefined}
                isAnimationActive={false}
                content={<CustomTooltip />}
                cursor={{ stroke: CHART_PALETTE.retirement, strokeWidth: 1, strokeOpacity:0.65 }}
              />
              <ReferenceLine
                x={retirementAge}
                stroke={CHART_PALETTE.retirement}
                strokeWidth={1.25}
                strokeDasharray="5 5"
                label={retirementLabel}
              />


              <Area type="linear" dataKey="detCash" stackId="1" stroke={CHART_PALETTE.cash} fill={CHART_PALETTE.cash} name="Cash" isAnimationActive={false} />
              <Area
                type="linear"
                dataKey="detHsa"
                stackId="1"
                stroke={CHART_PALETTE.hsa}
                fill={CHART_PALETTE.hsa}
                fillOpacity={0.8}
                name="HSA"
                isAnimationActive={false}
              />
              <Area
                type="linear"
                dataKey="detRoth"
                stackId="1"
                stroke={CHART_PALETTE.roth}
                fill={CHART_PALETTE.roth}
                fillOpacity={0.8}
                name="Roth"
                isAnimationActive={false}
              />
              <Area
                type="linear"
                dataKey="detTaxable"
                stackId="1"
                stroke={CHART_PALETTE.brokerage}
                fill={CHART_PALETTE.brokerage}
                fillOpacity={0.8}
                name="Brokerage"
                isAnimationActive={false}
              />
              <Area
                type="linear"
                dataKey="detDeferred"
                stackId="1"
                stroke={CHART_PALETTE.deferred}
                fill={CHART_PALETTE.deferred}
                fillOpacity={0.8}
                name="401k/Deferred"
                isAnimationActive={false}
              />
            </AreaChart>
          )}
        </ResponsiveContainer>
      </div>

      <div className="chart-axis-caption">
        <span>{viewMode === "netWorth" && isLogScale && hasBelowLogFloor
          ? `Values below ${formatCurrency(logMinimum)} are off scale.` : ""}</span>
        <span>Age</span>
      </div>

      {viewMode === "netWorth" && isScrubbing && percentileDetails?.[scrubPercentile] && (
        <div id={`${chartId}-path`} className="chart-path-panel">
          <div className="chart-path-slider">
            <div className="chart-path-rank"><span>Terminal wealth rank</span>
              <strong>Path {percentileDetails[scrubPercentile].pathId} · {scrubPercentile}%</strong></div>
            <input aria-label="Selected terminal percentile" aria-describedby={`${chartId}-path-definition`}
              type="range" min="1" max="99" step="1" value={scrubPercentile}
              onChange={event=>setScrubPercentile(Number(event.target.value))}/>
            <div className="chart-path-ends"><span>1st</span><span>99th</span></div>
          </div>
          <dl className="chart-path-stats">
            <div><dt>Crashes</dt><dd data-testid="path-crashes">{percentileDetails[scrubPercentile].crashes}</dd></div>
            <div><dt>Max drawdown</dt><dd>{(percentileDetails[scrubPercentile].maxDrawdown*100).toFixed(1)}%</dd></div>
            <div><dt>Inflation / yr</dt><dd>{(percentileDetails[scrubPercentile].avgInflation*100).toFixed(2)}%</dd></div>
          </dl>
          <p id={`${chartId}-path-definition`} className="sr-only">An actual simulation path ranked by final wealth.
            This differs from the median in each year. Crashes are equity returns at or below minus 15 percent.
            Drawdown uses real wealth including cash flows. Inflation is the realized annualized rate.</p>
          {percentileDetails[scrubPercentile].depletionAge !== null && <p className="chart-path-depletion">
            Depleted at age {percentileDetails[scrubPercentile].depletionAge}</p>}
        </div>
      )}
    </div>
  );
};

export default React.memo(ResultsChart);
