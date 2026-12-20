import React from "react";
import InputSlider from "../inputs/InputSlider";
import Tooltip from "../ui/Tooltip";
import ToggleSwitch from "../ui/ToggleSwitch";
import { SimulationParams } from "../../types";
import marketReference from "../../engine/marketReference.json";
import {PLANNING_MARKET_MODEL} from "../../engine/planningModel";
import {getGeometricRate,arithmeticMeanFromCompound} from "../../engine/math";

interface MarketTabProps {
  params: SimulationParams;
  updateParam: <K extends keyof SimulationParams>(key: K, value: SimulationParams[K]) => void;
  updateParams: (values: Partial<SimulationParams>) => void;
  mode: "simple" | "pro";
}

const MarketTab: React.FC<MarketTabProps> = ({ params, updateParam, updateParams, mode }) => {
  const [returnBasis,setReturnBasis]=React.useState<"arithmetic"|"compound">("arithmetic");
  const jumpIntensity=params.jumpDiffusionEnabled?params.jumpIntensity:0;
  const compound=getGeometricRate(params.meanReturn,params.volatility,jumpIntensity,params.jumpMean,params.jumpVol)-1;
  return (
  <div className="space-y-3">
    <div>
      <h3 className="text-ink font-semibold mb-2 text-sm">Economic Assumptions</h3>
      <details className="sidebar-notes mb-2"><summary>Model &amp; data</summary><p className="mt-2" data-testid="market-assessment-boundary">
        {PLANNING_MARKET_MODEL.name}. Joint stocks, bonds &amp; persistent inflation.
      </p><p className="mt-2">US stocks · 10-year Treasuries · December CPI. Retrospective reference; market inputs only.</p></details>
      {(params.copulaEnabled||params.jumpDiffusionEnabled||!params.stochasticInflationEnabled)&&<button type="button"
        onClick={()=>updateParams({copulaEnabled:false,jumpDiffusionEnabled:false,stochasticInflationEnabled:true})}
        className="text-xs text-indigo-300 border border-indigo-500/40 rounded px-3 py-2 mb-3">Use main joint planning model</button>}
      <button type="button" className="text-xs text-indigo-300 border border-indigo-500/40 rounded px-3 py-2 mb-3"
        onClick={()=>updateParams({...marketReference.parameters,jumpDiffusionEnabled:false,copulaEnabled:false,stochasticInflationEnabled:true})}>
        Use 1928–2025 historical reference
      </button>
      <div className="mb-3">
        <label htmlFor="equity-return-basis" className="block text-xs text-slate-400">Equity return basis</label>
        <select id="equity-return-basis" value={returnBasis} onChange={event=>setReturnBasis(event.target.value as "arithmetic"|"compound")}
          className="block mt-1 rounded border border-slate-700 bg-slate-800 text-slate-200 px-2 py-2 w-full">
          <option value="arithmetic">Arithmetic annual mean</option><option value="compound">Compound annual growth</option>
        </select>
      </div>
      <InputSlider
        label={returnBasis==="compound"?"Compound Return":"Mean Return"}
        value={parseFloat(((returnBasis==="compound"?compound:params.meanReturn) * 100).toFixed(1))}
        min={0}
        max={returnBasis==="compound"?15:30}
        step={0.1}
        onChange={(v) => updateParam("meanReturn",returnBasis==="compound"
          ?arithmeticMeanFromCompound(v/100,params.volatility,jumpIntensity,params.jumpMean,params.jumpVol):v/100)}
        unit="%"
        tooltip="Nominal expected equity total return. Arithmetic inputs are annual means. Compound inputs are converted to the annual mean using the selected log volatility and optional jump stress. Published forecasts may use a different volatility definition; match both units and horizon."
      />
      <InputSlider label="Annual Fund Costs" value={parseFloat((params.annualFundFee*100).toFixed(2))}
        min={0} max={2} step={0.01} unit="% / year" onChange={value=>updateParam("annualFundFee",value/100)}
        tooltip="Annual fund expenses reduce stock and bond growth in brokerage, pretax, Roth and HSA accounts. Enter zero if your return assumptions already include these costs. This is a fund NAV approximation, not a separate adviser invoice or tax deduction." />
      <InputSlider label="Taxable Equity Yield" value={parseFloat((params.taxableEquityYield*100).toFixed(2))}
        min={0} max={10} step={0.1} unit="% / year" onChange={value=>updateParam("taxableEquityYield",value/100)}
        tooltip="Qualified stock-dividend component of the total return in brokerage holdings. Reinvested annually and taxed at modeled preferential rates; adds tax basis without adding extra return. Zero omits ongoing dividends. This does not verify holding-period qualification or nonqualified distributions." />
      <InputSlider label="Taxable Bond Yield" value={parseFloat((params.taxableBondYield*100).toFixed(2))}
        min={0} max={15} step={0.1} unit="% / year" onChange={value=>updateParam("taxableBondYield",value/100)}
        tooltip="Taxable ordinary-income component of bond total return in brokerage holdings. Reinvested with added basis; tax is funded through the annual ledger. Use the income yield of your bond holdings, not their total return. Municipal exemptions and state taxes are outside this assumption." />
      <InputSlider
        label="Inflation"
        value={parseFloat((params.inflationRate * 100).toFixed(1))}
        min={0}
        max={10}
        step={0.1}
        onChange={(v) => updateParam("inflationRate", v / 100)}
        unit="%"
        tooltip="Annual general CPI assumption for purchasing power and indexed flows. Stochastic inflation uses its separately configured process; healthcare has a separate inflation rule. Market and inflation parameters remain uncalibrated."
      />
      <p className="text-xs text-slate-400" data-testid="equity-return-conversion">Implied compound growth: {(compound*100).toFixed(1)}%/yr before fund costs.</p>
      <InputSlider
        label="Volatility"
        value={parseFloat((params.volatility * 100).toFixed(1))}
        min={0}
        max={25}
        step={0.1}
        onChange={(v) => updateParam("volatility", v / 100)}
        unit="%"
        tooltip="Annual diffusion log-return standard deviation. It is not the total simple-return standard deviation when jumps are enabled. This scenario parameter controls market dispersion and remains uncalibrated."
      />
      <InputSlider
        label="Bond Allocation"
        value={parseFloat((params.bondAllocation * 100).toFixed(1))}
        min={0}
        max={100}
        step={5}
        onChange={(v) => updateParam("bondAllocation", v / 100)}
        unit="%"
          tooltip="Target bond share of brokerage, pretax retirement, Roth and HSA accounts. Each account follows the same target, and surplus income is invested in underweight holdings. Annual taxable rebalancing can realize gains. With Dynamic Glidepath, this is the target at retirement age."
      />
    </div>

    {mode === "pro" && (
      <>
        <div className="h-px bg-slate-800 my-3" />

        {/* Advanced Portfolio & Glidepath */}
        <div>
          <h3 className="text-ink font-semibold mb-2 text-sm">Advanced Portfolio Logic</h3>
          <InputSlider
            label="Bond Mean Return"
            value={parseFloat((params.bondMeanReturn * 100).toFixed(1))}
            min={0}
            max={8}
            step={0.1}
            onChange={(v) => updateParam("bondMeanReturn", v / 100)}
            unit="%"
            tooltip="Nominal arithmetic expected total return of the modeled bond instrument, before taxable-account drag. Bond volatility is a separate scenario parameter. The joint stock/bond law remains experimental; no fixed correlation is guaranteed."
          />
          <div className="flex items-center justify-between mt-3 mb-2 relative group">
            <span className="text-slate-400 text-xs inline-flex items-center">
              Dynamic Glidepath
              <Tooltip text="Linearly increases bond allocation from 0% start to your target Bond Allocation over the 15 years prior to Retirement Age (Target-Date Fund style)." />
            </span>
            <ToggleSwitch
              label="Adjust bond allocation over time"
              checked={params.glidepathEnabled}
              onChange={(v) => updateParam("glidepathEnabled", v)}
            />
          </div>
        </div>

        <div className="h-px bg-slate-800 my-3" />

        {/* Jump-Diffusion */}
        <div>
          <div className="flex items-center justify-between mb-3 relative group">
            <h3 className="text-ink font-semibold text-sm inline-flex items-center">
              Experimental Jump Stress
              <Tooltip text="Adds compensated Poisson normal log jumps to equity returns. This unfitted stress law can widen tails; it has not demonstrated better historical or predictive performance." />
            </h3>
            <ToggleSwitch
              label="Include experimental market jumps"
              checked={params.jumpDiffusionEnabled}
              onChange={(v) => updateParam("jumpDiffusionEnabled", v)}
            />
          </div>
          {params.jumpDiffusionEnabled && (
            <div className="space-y-3 border-l-2 border-indigo-500/30 pl-3 ml-1">
              <InputSlider
                label="Crash Intensity (λ)"
                value={parseFloat((params.jumpIntensity * 10).toFixed(1))}
                min={0}
                max={5}
                step={0.1}
                onChange={(v) => updateParam("jumpIntensity", v / 10)}
                unit="× 10⁻¹"
                tooltip="The Expected number of rare event 'jumps' per year. If set to 1.0 × 10⁻¹, that is roughly 1 crash per decade."
              />
              <InputSlider
                label="Avg Crash Magnitude"
                value={parseFloat((params.jumpMean * -100).toFixed(1))}
                min={5}
                max={50}
                step={1}
                onChange={(v) => updateParam("jumpMean", -(v / 100))}
                unit="%"
                tooltip="Negative mean log jump, not a simple percentage loss. A log jump of −0.2 multiplies wealth by exp(−0.2), about a 18% decline."
              />
            </div>
          )}
        </div>

        <div className="h-px bg-slate-800 my-3" />

        {/* Clayton Copula */}
        <div>
          <div className="flex items-center justify-between mb-3 relative group">
            <h3 className="text-ink font-semibold text-sm inline-flex items-center">
              Clayton Copula (Tail Dependence)
              <Tooltip text="Experimental Clayton lower-tail dependence between stock and bond shocks. It permits nonnegative dependence and cannot represent negative stock/bond correlation. It is not a calibrated regime model or a guarantee that correlation approaches one in a decline." />
            </h3>
            <ToggleSwitch
              label="Include experimental asset tail dependence"
              checked={params.copulaEnabled}
              onChange={(v) => updateParam("copulaEnabled", v)}
            />
          </div>
          {params.copulaEnabled && (
            <div className="border-l-2 border-indigo-500/30 pl-3 ml-1">
              <InputSlider
                label="Theta (θ)"
                value={params.copulaTheta}
                min={0.5}
                max={10}
                step={0.5}
                onChange={(v) => updateParam("copulaTheta", v)}
                tooltip="Controls lower-tail association between asset shocks. It does not increase their marginal shock sizes. Overrides the three Gaussian innovation correlations; CPI innovations remain independent in this experimental mode."
              />
            </div>
          )}
        </div>

        <div className="h-px bg-slate-800 my-3" />

        {/* Stochastic Inflation */}
        <div>
          <div className="flex items-center justify-between mb-3 relative group">
            <h3 className="text-ink font-semibold text-sm inline-flex items-center">
              Stochastic Inflation (Log AR1)
              <Tooltip text="Annual log CPI growth follows a stationary autoregression. The long-run arithmetic target is the selected inflation rate. Deflation is allowed and gross CPI growth stays positive. This fixed process cannot reproduce every inflation regime." />
            </h3>
            <ToggleSwitch
              label="Use persistent stochastic inflation"
              checked={params.stochasticInflationEnabled}
              onChange={(v) => updateParam("stochasticInflationEnabled", v)}
            />
          </div>
          {params.stochasticInflationEnabled && (
            <div className="space-y-3 border-l-2 border-indigo-500/30 pl-3 ml-1">
              <InputSlider
                label="Reversion Speed (a)"
                value={params.inflationReversionSpeed}
                min={0.05}
                max={1}
                step={0.05}
                onChange={(v) => updateParam("inflationReversionSpeed", v)}
                tooltip="How quickly a high or low inflation 'shock' is pulled back to the baseline mean. Higher number = faster normalization (less sustained inflation)."
              />
              <InputSlider
                label="Volatility (σ)"
                value={parseFloat((params.inflationVolatility * 100).toFixed(1))}
                min={0.1}
                max={5}
                step={0.1}
                onChange={(v) => updateParam("inflationVolatility", v / 100)}
                unit="%"
                tooltip="Standard deviation of annual log-CPI innovations, not the unconditional standard deviation of simple inflation."
              />
            </div>
          )}
        </div>
        {!params.copulaEnabled && <div>
          <h3 className="text-ink font-semibold mb-3 text-sm inline-flex items-center">Annual Innovation Correlations<Tooltip label="Annual Innovation Correlations" text="Dependence between asset log returns and CPI innovations. The three values must form a positive definite correlation matrix."/></h3>
          {([
            ["Stock / Bond","stockBondCorrelation"],
            ["Stock / CPI","stockInflationCorrelation"],
            ["Bond / CPI","bondInflationCorrelation"],
          ] as const).map(([label,key])=><InputSlider key={key} label={label} value={params[key]}
            min={-0.95} max={0.95} step={0.05} onChange={value=>updateParam(key,value)}
            tooltip="Gaussian innovation correlation. Era changes, nonlinear tails and serial asset dependence remain outside this fixed annual law."/>)}
          <InputSlider label="Bond Log Volatility" value={params.bondVolatility*100} min={0} max={25} step={0.1}
            unit="%" onChange={value=>updateParam("bondVolatility",value/100)}
            tooltip="Annual log-return dispersion of the selected bond total-return instrument, not yield volatility."/>
        </div>}
      </>
    )}
  </div>
);
};

export default MarketTab;
