import React, { useMemo } from "react";
import {
  ComposedChart,
  Line,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceDot,
} from "recharts";
import { useShallow } from "zustand/react/shallow";
import { useSimulationStore } from "../../store/useSimulationStore";
import { calculateTaxes, calculateTaxableSS } from "../../engine/taxEngine";
import { getSocialSecurityActuarialFactor } from "../../engine/math";
import { formatCurrency } from "../../utils/format";
import {Maximize2,Minimize2} from "lucide-react";
import {CHART_PALETTE} from "./chartPalette";
import {useChartFullscreen} from "./useChartFullscreen";

interface DataPoint {
  withdrawal: number;
  taxableSS: number;
  totalTax: number;
  marginalRate: number;
  effectiveRate: number;
}

const TaxTorpedoChart: React.FC = () => {
  const chartId=React.useId();
  const {frameRef,isMaximized,toggleFullscreen}=useChartFullscreen();
  const {socialSecurityAge,socialSecurityMonthly,pensionEnabled,pensionMonthly,deferred}=useSimulationStore(
    useShallow(state=>({socialSecurityAge:state.params.socialSecurityAge,socialSecurityMonthly:state.params.socialSecurityMonthly,
      pensionEnabled:state.params.pensionEnabled,pensionMonthly:state.params.pensionMonthly,deferred:state.params.deferred})),
  );

  const data = useMemo(() => {
    const ssActuarialFactor = getSocialSecurityActuarialFactor(
      socialSecurityAge,
    );
    const ssAnnual = socialSecurityMonthly * ssActuarialFactor * 12;
    // We'll hold pension/other income constant if they exist, but for the purest
    // torpedo visualization, we isolate IRA withdrawals vs SS.
    const pensionAnnual = pensionEnabled
      ? pensionMonthly * 12
      : 0;

    const points: DataPoint[] = [];
    const step = 2000; // $2k increments

    // Dynamically scale the x-axis based on the user's actual deferred balance,
    // assuming a max practical single-year withdrawal of ~10% of the balance,
    // bounded between $100k and $500k to maintain chart readability.
    const dynamicMax = Math.max(
      100_000,
      Math.min(500_000, deferred * 0.1),
    );
    const maxWithdrawal = Math.ceil(dynamicMax / 10000) * 10000; // Round to nearest 10k

    let prevWithdrawal = 0;
    let prevTax = 0;

    for (let w = 0; w <= maxWithdrawal; w += step) {
      const otherIncome = pensionAnnual + w;

      const taxableSS = calculateTaxableSS(ssAnnual, otherIncome);
      const ordinaryIncome = otherIncome + taxableSS;

      const taxRes = calculateTaxes(ordinaryIncome, 0);
      const totalTax = taxRes.ordinaryTax;

      let marginalRate = 0;
      if (w > 0) {
        const taxDelta = totalTax - prevTax;
        const incomeDelta = w - prevWithdrawal;
        marginalRate = incomeDelta > 0 ? (taxDelta / incomeDelta) * 100 : 0;
      }

      // Effective rate based on REAL cash flow (withdrawal + SS)
      const totalCashFlow = w + ssAnnual + pensionAnnual;
      const effectiveRate =
        totalCashFlow > 0 ? (totalTax / totalCashFlow) * 100 : 0;

      points.push({
        withdrawal: w,
        taxableSS,
        totalTax,
        marginalRate: Math.max(0, marginalRate),
        effectiveRate,
      });

      prevWithdrawal = w;
      prevTax = totalTax;
    }

    // Smooth out the first marginal point which is 0 due to 0 division/step
    if (points.length > 1) {
      points[0].marginalRate = points[1].marginalRate;
    }

    return points;
  }, [socialSecurityAge,socialSecurityMonthly,pensionEnabled,pensionMonthly,deferred]);

  // Find the exact tip of the torpedo (highest marginal rate)
  const maxMarginalPoint = useMemo(() => {
    if (!data || data.length === 0) return null;
    let max = data[0];
    for (const p of data) {
      if (p.marginalRate > max.marginalRate) max = p;
    }
    return max;
  }, [data]);

  return (
    <div ref={frameRef} className={`tax-chart chart-panel w-full ${isMaximized?"fixed inset-0 z-50":""}`}
      data-testid="tax-chart" role={isMaximized?"dialog":"region"} aria-modal={isMaximized||undefined}
      aria-labelledby={`${chartId}-title`} aria-describedby={`${chartId}-description`}>
      <div className="chart-toolbar">
        <div className="chart-heading">
          <h3 id={`${chartId}-title`}>Withdrawal tax rates</h3>
          <p className="text-xs text-slate-400 mt-1">Extra IRA withdrawals can make Social Security taxable.</p>
        </div>
        <button type="button" data-chart-fullscreen onClick={toggleFullscreen}
          className="chart-expand text-slate-400 hover:text-ink hover:bg-slate-800 p-2 rounded-lg transition-colors"
          aria-label={isMaximized?"Minimize chart":"Maximize chart"}>
          {isMaximized?<Minimize2 size={20}/>:<Maximize2 size={20}/>}
        </button>
        <div className="chart-legend" aria-label="Tax chart legend">
          <div className="flex items-center gap-1"><span className="chart-key" style={{borderColor:CHART_PALETTE.baseline,borderTopWidth:2.5}}/>Marginal rate</div>
          <div className="flex items-center gap-1"><span className="chart-key is-dashed" style={{borderColor:CHART_PALETTE.median}}/>Effective rate</div>
          <div className="flex items-center gap-1"><span className="chart-key is-band" style={{backgroundColor:CHART_PALETTE.taxFill,borderColor:CHART_PALETTE.taxSecondary}}/>Taxable Social Security</div>
        </div>
      </div>
      <p id={`${chartId}-description`} className="sr-only">Annual tax illustration with Social Security and pension held constant.
        Marginal rates are measured over each preceding $2,000 withdrawal interval. Use the plot's arrow keys to inspect values.</p>
      <div className="tax-axis-labels"><span>Tax rate (%)</span><span>Taxable Social Security ($)</span></div>
      <div className="tax-plot">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart accessibilityLayer aria-label="Tax rates and taxable Social Security by annual withdrawal"
            data={data} margin={{top:12,right:0,left:0,bottom:0}}>
            <CartesianGrid syncWithTicks stroke={CHART_PALETTE.grid} vertical={false} opacity={0.8}/>
            <XAxis type="number" dataKey="withdrawal" domain={[0,"dataMax"]} tickCount={5}
              tickFormatter={value=>formatCurrency(value).replace(/\.0+(?=[kMBT]?$)/,"")}
              tick={{fontSize:12,fill:CHART_PALETTE.neutral}} tickSize={4} tickMargin={7} height={32}
              tickLine={{stroke:CHART_PALETTE.tick}} axisLine={{stroke:CHART_PALETTE.axis}} minTickGap={20}/>
            <YAxis yAxisId="left" width={44} tickCount={5} tickFormatter={value=>`${value}%`}
              tick={{fontSize:12,fill:CHART_PALETTE.baseline}} tickSize={4} tickMargin={6}
              tickLine={{stroke:CHART_PALETTE.tick}} axisLine={false} domain={[0,"auto"]}/>
            <YAxis yAxisId="right" orientation="right" width={48} tickCount={5}
              tickFormatter={value=>formatCurrency(value).replace(/\.0+(?=[kMBT]?$)/,"")}
              tick={{fontSize:12,fill:CHART_PALETTE.taxSecondary}} tickSize={4} tickMargin={6}
              tickLine={{stroke:CHART_PALETTE.tick}} axisLine={false}/>
            <Tooltip isAnimationActive={false} cursor={{stroke:CHART_PALETTE.neutral,strokeOpacity:.5}}
              contentStyle={{backgroundColor:"var(--tooltip-bg)",borderColor:"var(--tooltip-border)",borderRadius:"8px",boxShadow:"var(--tooltip-shadow)",fontSize:"13px"}}
              itemStyle={{color:"var(--ink)",fontSize:"13px"}} labelStyle={{color:CHART_PALETTE.neutral,marginBottom:"8px"}}
              formatter={(value:number,name:string)=>name==="Marginal rate"||name==="Effective rate"?[`${value.toFixed(1)}%`,name]:[formatCurrency(value),name]}
              labelFormatter={(label:number)=>`Annual withdrawal: ${formatCurrency(label)}`}/>
            <Area yAxisId="right" type="linear" dataKey="taxableSS" name="Taxable Social Security"
              fill={CHART_PALETTE.taxSecondary} stroke="none" fillOpacity={0.15} activeDot={false} isAnimationActive={false}/>
            <Line yAxisId="left" type="linear" dataKey="effectiveRate" name="Effective rate"
              stroke={CHART_PALETTE.median} strokeDasharray="6 4" strokeWidth={1.75} dot={false} isAnimationActive={false}/>
            <Line yAxisId="left" type="stepBefore" dataKey="marginalRate" name="Marginal rate"
              stroke={CHART_PALETTE.baseline} strokeWidth={2.5} dot={false} isAnimationActive={false}/>
            {maxMarginalPoint&&<ReferenceDot yAxisId="left" x={maxMarginalPoint.withdrawal} y={maxMarginalPoint.marginalRate}
              r={4} fill={CHART_PALETTE.baseline} stroke={CHART_PALETTE.surface} strokeWidth={2}/>}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <p className="tax-axis-caption">Annual 401k / IRA withdrawal</p>
    </div>
  );
};

export default React.memo(TaxTorpedoChart);
