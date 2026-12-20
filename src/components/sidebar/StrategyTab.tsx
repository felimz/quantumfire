import React from "react";
import InputSlider from "../inputs/InputSlider";
import Tooltip from "../ui/Tooltip";
import ToggleSwitch from "../ui/ToggleSwitch";
import { SimulationParams } from "../../types";

interface StrategyTabProps {
  params: SimulationParams;
  updateParam: <K extends keyof SimulationParams>(key: K, value: SimulationParams[K]) => void;
  updateParams: (values: Partial<SimulationParams>) => void;
  updateStrategy: (strategy: SimulationParams["withdrawalStrategy"]) => void;
  mode: "simple" | "pro";
}

const StrategyTab: React.FC<StrategyTabProps> = ({ params, updateParam, updateParams, updateStrategy, mode }) => (
  <div className="space-y-3">
    <div>
      <div className="field-label"><label htmlFor="tax-calculation" className="block text-ink font-semibold mb-2 text-sm">Annual Tax Planning</label><Tooltip label="Annual Tax Planning" text={params.taxCalculation==="automatic"?"Estimates annual taxes from your income and accounts. Surplus stays invested. Both modes use the same market paths and annual compounding.":"Detailed annual tax calculation for close funding decisions. Both modes use the same market paths and annual compounding."}/></div>
      <select id="tax-calculation" value={params.taxCalculation}
        onChange={event=>updateParam("taxCalculation",event.target.value as SimulationParams["taxCalculation"])}
        className="w-full rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm text-ink">
        <option value="automatic">Automatic estimates · faster</option>
        <option value="detailed">Detailed calculation</option>
      </select>
    </div>
    <div>
      <h3 className="text-ink font-semibold mb-2 text-sm">Retirement Spending</h3>

      <div className="flex bg-slate-800 rounded-lg p-1 mb-3" role="tablist">
        <button
          onClick={() => updateStrategy("percentage")}
          className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors ${
            params.withdrawalStrategy === "percentage"
              ? "bg-forest text-on-forest shadow-sm"
              : "text-slate-400 hover:text-ink"
          }`}
          role="tab"
          aria-selected={params.withdrawalStrategy === "percentage"}
        >
          Portfolio %
        </button>
        <button
          onClick={() => updateStrategy("replacement")}
          className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors ${
            params.withdrawalStrategy === "replacement"
              ? "bg-forest text-on-forest shadow-sm"
              : "text-slate-400 hover:text-ink"
          }`}
          role="tab"
          aria-selected={params.withdrawalStrategy === "replacement"}
        >
          Salary %
        </button>
        <button onClick={()=>updateStrategy("amount")} role="tab" aria-selected={params.withdrawalStrategy==="amount"}
          className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors ${params.withdrawalStrategy==="amount"?"bg-forest text-on-forest shadow-sm":"text-slate-400 hover:text-ink"}`}>
          Annual $
        </button>
      </div>

      {params.withdrawalStrategy==="amount" ? <>
        <InputSlider label="Annual Living Budget" value={params.retirementAnnualSpending} min={0} max={500000} step={1000}
          unit="$" type="number" onChange={value=>updateParam("retirementAnnualSpending",value)}
          tooltip="Amount you want to spend after modeled taxes, in today's dollars. It follows CPI from today through retirement and stays independent of portfolio size. Taxes are funded separately; the healthcare budget below is added to this amount. Dynamic spending rules can still adjust it." />
      </> : params.withdrawalStrategy === "replacement" ? (
        <InputSlider
          label="Replacement Rate"
          value={Math.round(params.retirementSpendReplacement * 100)}
          min={20}
          max={120}
          step={5}
          onChange={(v) => updateParam("retirementSpendReplacement", v / 100)}
          unit="% of Final Salary"
          tooltip="The fraction of your final working salary you plan to spend each year in retirement. Most planners use 70–80%. Higher earners often need less due to reduced payroll taxes and savings contributions."
        />
      ) : (
        <InputSlider
          label="Initial Withdrawal Rate"
          value={parseFloat((params.initialWithdrawalRate * 100).toFixed(1))}
          min={1}
          max={10}
          step={0.1}
          onChange={(v) => updateParam("initialWithdrawalRate", v / 100)}
          unit="%"
          tooltip="The classic '4% Rule' starting withdrawal. This dollar amount is set at retirement and inflation-adjusted each year. 4% has historically provided 30-year portfolio survival with high confidence. Lower means more safety; higher means more lifestyle."
        />
      )}

      <InputSlider label="Essential Spending Floor" value={params.essentialSpendingFloorAnnual}
        min={0} max={150000} step={1000} unit="$ / year" type="number"
        onChange={value=>updateParam("essentialSpendingFloorAnnual",value)}
        tooltip="Minimum retirement spending in today's dollars, excluding separately modeled healthcare. Dynamic rules cannot cut below this amount. A zero floor allows spending to fall to zero; success then remains conditional on those cuts." />
      <InputSlider label="Annual Healthcare Budget" value={params.healthcareEnabled?params.healthcareAnnualBaseCost:0}
        min={0} max={150000} step={500} unit="$" type="number"
        onChange={value=>updateParams({healthcareAnnualBaseCost:value===0?params.healthcareAnnualBaseCost:value,healthcareEnabled:value>0})}
        tooltip="Additional annual out-of-pocket healthcare spending in today's dollars, including premiums and applicable personal costs after expected assistance. Taxes are funded separately. Set zero if healthcare is already included in your living budget. This does not calculate ACA subsidies or Medicare surcharges, or establish HSA qualification." />
      {params.accountHistory.qualifiedMedicalAnnualBase>0&&<p className="text-xs text-slate-400 mb-2">Before lowering a positive healthcare budget below your confirmed qualified medical amount, update that subset in Account Access History. Setting zero disables baseline healthcare without erasing that history.</p>}
      {mode==="pro"&&<InputSlider label="Healthcare Cost Growth" value={Number((params.healthcareInflationRate*100).toFixed(1))}
        min={0} max={15} step={0.1} unit="% / year" onChange={value=>updateParam("healthcareInflationRate",value/100)}
        tooltip="Annual cost growth for the healthcare budget and optional care event. General CPI separately adjusts living spending. This is your cost assumption, not an insurance premium schedule." />}
      {mode === "pro" && <div className="h-px bg-slate-800 my-3" />}

      {mode === "pro" && (
        <>
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-ink font-semibold text-sm inline-flex items-center">
              Tax-Aware Withdrawals
              <Tooltip text="Plans a Roth conversion using a preferred taxable ordinary-income ceiling, jointly with spending, required distributions and the complete modeled tax bill. This preference cannot cap mandatory income." />
            </h3>
            <ToggleSwitch
              label="Use tax-aware bracket filling"
              checked={params.taxAwareBracketFill}
              onChange={(v) => updateParam("taxAwareBracketFill", v)}
            />
          </div>
          {params.taxAwareBracketFill && (
            <div className="space-y-3 border-l-2 border-indigo-500/30 pl-3 ml-1 mb-2">
              <InputSlider
                label="Bracket Cap"
                value={params.taxAwareBracketCap}
                min={24800}
                max={550000}
                step={1000}
                onChange={(v) => updateParam("taxAwareBracketCap", v)}
                unit="$"
                type="number"
                tooltip="Preferred cap on taxable ordinary income after modeled deductions, using the single-filer rule set. Pension, taxable Social Security, required distributions, spending withdrawals and tax-funding sales share the same calculation. Required income can exceed this preference."
              />
            </div>
          )}

          <div className="flex items-center justify-between mb-2 mt-3">
            <div className="flex items-center gap-2">
              <h3 className="text-ink font-semibold text-sm">Proportional Withdrawals</h3>
              <Tooltip text="After benefits and required distributions, draw from brokerage, available pretax and Roth balances proportionally. This can spread taxable income across retirement; taxes, access restrictions and conversions determine whether it improves a particular scenario." />
            </div>
            <ToggleSwitch
              checked={params.proportionalWithdrawals}
              onChange={(v) => updateParam("proportionalWithdrawals", v)}
              label="Use Proportional Withdrawals"
            />
          </div>

          <div className="flex items-center justify-between mb-2">
            <h3 className="text-ink font-semibold text-sm inline-flex items-center">
              Simple Spending Guardrails
              <Tooltip text="Simplified guardrails inspired by Guyton-Klinger: compare prior spending with current wealth, cut and skip inflation above the upper rate, raise and apply inflation below the lower rate. This does not implement every published Guyton-Klinger rule or guarantee adequate spending." />
            </h3>
            <ToggleSwitch
              checked={params.spendingPolicy === "guytonKlinger"}
              onChange={(v) =>
                updateParam("spendingPolicy", v ? "guytonKlinger" : "fixedReal")
              }
              label="Enable Simple Spending Guardrails"
            />
          </div>

          {params.spendingPolicy === "guytonKlinger" && (
            <div className="space-y-3 border-l-2 border-indigo-500/30 pl-3 ml-1">
              <InputSlider
                label="Capital Preservation Rule (Cut Spend)"
                value={parseFloat(((params.gkCapitalPreservationThreshold - 1) * 100).toFixed(1))}
                min={0}
                max={50}
                step={5}
                onChange={(v) => updateParam("gkCapitalPreservationThreshold", 1 + v / 100)}
                unit="% over Init WR"
                tooltip="If the current withdrawal rate exceeds the initial rate by this %, spending is cut by the Adjustment Rate and the inflation adjustment is skipped. Typical: 20%. Prevents spending drift in bear markets."
              />
              <InputSlider
                label="Prosperity Rule (Raise Spend)"
                value={parseFloat(((1 - params.gkProsperityThreshold) * 100).toFixed(1))}
                min={0}
                max={50}
                step={5}
                onChange={(v) => updateParam("gkProsperityThreshold", 1 - v / 100)}
                unit="% under Init WR"
                tooltip="If the current withdrawal rate falls below the initial rate by this %, spending is raised by the Adjustment Rate. Typical: 20%. Allows lifestyle inflation in strong bull markets."
              />
              <InputSlider
                label="Adjustment Rate"
                value={parseFloat((params.gkAdjustmentRate * 100).toFixed(1))}
                min={1}
                max={20}
                step={1}
                onChange={(v) => updateParam("gkAdjustmentRate", v / 100)}
                unit="%"
                tooltip="The magnitude of each spending adjustment when a guardrail is triggered. 10% is standard. Applied symmetrically for cuts (Capital Preservation) and raises (Prosperity)."
              />
            </div>
          )}

          <div className="h-px bg-slate-800 my-3" />

          <div className="flex items-center justify-between mb-2">
            <h3 className="text-ink font-semibold text-sm inline-flex items-center">
              Fixed Roth Conversion Target
              <Tooltip text="After the assumed 401k-to-IRA rollover at retirement, convert deferred assets to Roth. Incremental tax includes wages, benefits and gains from sales funding the tax. Each conversion has its own five-tax-year early-withdrawal clock. Supplied eligible plan history can permit earlier conversions."
              />
            </h3>
            <ToggleSwitch
              checked={params.rothConversionEnabled}
              onChange={(v) => updateParam("rothConversionEnabled", v)}
              label="Enable Roth Conversions"
            />
          </div>

          {params.rothConversionEnabled && (
            <div className="space-y-3 border-l-2 border-indigo-500/30 pl-3 ml-1">
              <InputSlider
                label="Annual Target (Today $)"
                value={params.rothConversionAmount}
                min={0}
                max={200000}
                step={5000}
                onChange={(v) => updateParam("rothConversionAmount", v)}
                unit="$ / yr"
                type="number"
                tooltip="Annual conversion budget in today's dollars, increased with simulated inflation. Spending and tax funding must remain feasible. If bracket filling is enabled, the same conversion also follows that preference."
              />
            </div>
          )}
          {(params.rothConversionEnabled||params.taxAwareBracketFill)&&<div className="mt-3">
              <InputSlider
                label="Stop Conversions At Age"
                value={params.rothConversionEndAge}
                min={55}
                max={90}
                step={1}
                onChange={(v) => updateParam("rothConversionEndAge", v)}
                tooltip="Last opening age at which the fixed conversion or bracket-fill policy may convert. Required distributions are handled separately."
              />
            </div>}

          <div className="h-px bg-slate-800 my-3" />

          <details className="sidebar-notes"><summary>Tax &amp; withdrawal assumptions</summary>
          <p className="text-xs text-slate-400 mt-2" data-testid="rollover-assumption">Eligible 401k funds roll into an IRA at retirement. Roth conversions are taxable and have separate withdrawal clocks.</p>
          <div className="mb-2" data-testid="federal-tax-assumptions">
            <h3 className="text-ink font-semibold text-sm inline-flex items-center">
              Federal Taxes · Single Filer
              <Tooltip text="Progressive income tax, long-term capital gains, Social Security taxation, investment-income surtax and capital-loss offsets are calculated from modeled income. Standard and eligible age deductions apply automatically. Future brackets and standard deductions follow simulated inflation under the modeled 2026 rules. The temporary senior deduction expires after 2028. State taxes, itemized deductions, credits and Medicare surcharges are outside this estimate." />
            </h3>
            <p className="text-xs text-slate-400 mt-2">
              Standard deduction and eligible age deductions are automatic.
              Modeled pretax contributions and realized investment losses also reduce taxable income where applicable.
            </p>
          </div>
          <p className="text-xs text-slate-400 mb-2" data-testid="investment-cash-policy">
            Surplus income stays invested at your selected stock/bond allocation. No cash reserve is held.
          </p>
          </details>

          <div className="h-px bg-slate-800 my-3" />
          <h3 className="text-ink font-semibold mb-2 text-sm">Estimated Estate</h3>
          <InputSlider label="Heir Tax Assumption" value={Number((params.heirTaxRate * 100).toFixed(1))} min={0} max={100} step={1} unit="%" type="number"
            onChange={v => updateParam("heirTaxRate", v / 100)}
            tooltip="Approximate fixed haircut on inherited deferred and HSA balances. This is not a beneficiary distribution schedule, estate-tax calculation or individualized inheritance forecast. It affects estimated estate, not gross horizon wealth."
          />
          <label className="text-xs text-slate-300 flex items-center justify-between gap-2 mb-2">
            Brokerage Basis Step-Up
            <ToggleSwitch label="Brokerage Basis Step-Up" checked={params.stepUpInBasisEnabled} onChange={v => updateParam("stepUpInBasisEnabled", v)} />
          </label>
        </>
      )}
    </div>
  </div>
);

export default StrategyTab;
