import React from "react";
import { TooltipProps } from "recharts";
import { YearResult } from "../../types";
import { formatCurrency } from "../../utils/format";
import {CHART_PALETTE} from "./chartPalette";

type CustomTooltipProps = TooltipProps<number, string> & {
  active?: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload?: any[];
  label?: number;
  showBands?: boolean;
};

const CustomTooltip: React.FC<CustomTooltipProps> = ({
  active,
  payload,
  label,
  showBands = true,
}) => {
  if (!active || !payload?.length) return null;

  const data: YearResult & { scrubPath?: number } = payload[0].payload;
  const isBreakdown = payload.some((p) => p.dataKey === "detDeferred");

  return (
    <div className="chart-tooltip">
      <p className="chart-tooltip-heading">
        <span>Age {label}</span><span>Today’s dollars</span>
      </p>

      {isBreakdown ? (
        <>
          <div className="flex justify-between items-center mb-1">
            <span className="font-medium" style={{color:CHART_PALETTE.deferred}}>401k/Deferred</span>
            <span className="text-ink font-mono">
              {formatCurrency(data.detDeferred)}
            </span>
          </div>
          <div className="flex justify-between items-center mb-1">
            <span className="font-medium" style={{color:CHART_PALETTE.brokerage}}>Brokerage</span>
            <span className="text-ink font-mono">
              {formatCurrency(data.detTaxable)}
            </span>
          </div>
          <div className="flex justify-between items-center mb-2 pb-2 border-b border-slate-800">
            <span className="font-medium" style={{color:CHART_PALETTE.roth}}>Roth</span>
            <span className="text-ink font-mono">
              {formatCurrency(data.detRoth)}
            </span>
          </div>
          {data.detHsa > 0 && (
            <div className="flex justify-between items-center mb-2 pb-2 border-b border-slate-800">
              <span className="font-medium" style={{color:CHART_PALETTE.hsa}}>HSA</span>
              <span className="text-ink font-mono">
                {formatCurrency(data.detHsa)}
              </span>
            </div>
          )}
          <div className="flex justify-between items-center mb-2"><span className="text-slate-400">Cash</span><span className="text-ink font-mono">{formatCurrency(data.detCash)}</span></div>
          <div
            className={`flex justify-between items-center pt-1 ${data.detHsa === 0 ? "border-t border-slate-800 mt-2" : ""}`}
          >
            <span className="text-slate-400 font-bold">Total (Base)</span>
            <span className="text-ink font-mono font-bold">
              {formatCurrency(data.deterministic)}
            </span>
          </div>
        </>
      ) : (
        <>
          {data.scrubPath !== undefined && <div className="flex justify-between items-center mb-2"><span style={{color:CHART_PALETTE.selected}}>Selected actual path</span><span className="text-ink font-mono">{formatCurrency(data.scrubPath)}</span></div>}
          {/* Median */}
          <div className="flex justify-between items-center mb-2">
            <div className="flex items-center gap-2">
              <span className="chart-key" style={{borderColor:CHART_PALETTE.median}} />
              <span className="text-slate-400 font-medium">Median</span>
            </div>
            <span className="font-mono font-bold" style={{color:CHART_PALETTE.median}}>
              {formatCurrency(data.median)}
            </span>
          </div>

          {/* Deterministic Baseline */}
          <div className="flex justify-between items-center mb-2">
            <div className="flex items-center gap-2">
              <span className="chart-key is-dashed" style={{borderColor:CHART_PALETTE.baseline}} />
              <span className="text-slate-400 font-medium">
                Baseline
              </span>
            </div>
            <span className="font-mono font-bold" style={{color:CHART_PALETTE.baseline}}>
              {formatCurrency(data.deterministic)}
            </span>
          </div>

          {/* Range */}
          {showBands && <div className="mt-3 pt-2 border-t border-slate-800" data-testid="tooltip-outer-band">
            <div className="flex items-center gap-2 mb-1">
              <span className="chart-key is-band" style={{backgroundColor:CHART_PALETTE.rangeFill,borderColor:CHART_PALETTE.range}} />
              <span className="text-slate-400 font-medium">
                10th–90th percentile
              </span>
            </div>
            <div className="flex justify-between font-mono text-slate-500 pl-4">
              <span>{formatCurrency(data.p10)}</span>
              <span>-</span>
              <span>{formatCurrency(data.p90)}</span>
            </div>
          </div>}
        </>
      )}

    </div>
  );
};

export default React.memo(CustomTooltip);
