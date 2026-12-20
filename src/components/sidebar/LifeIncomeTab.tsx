import React from "react";
import InputSlider from "../inputs/InputSlider";
import ToggleSwitch from "../ui/ToggleSwitch";
import { SimulationParams } from "../../types";
import {retiredWorkerFactor} from "../../engine/socialSecurity";

interface LifeIncomeTabProps {
  params: SimulationParams;
  updateParam: <K extends keyof SimulationParams>(key: K, value: SimulationParams[K]) => void;
  mode: "simple" | "pro";
}

const LifeIncomeTab: React.FC<LifeIncomeTabProps> = ({ params, updateParam, mode }) => (
  <div className="space-y-3">
    <div>
      <h3 className="text-ink font-semibold mb-2 text-sm">Timeline <span className="section-value">{params.baseTaxYear}</span></h3>
      <InputSlider
        label="Age on December 31"
        value={params.currentAge}
        min={18}
        max={125}
        onChange={(v) => updateParam("currentAge", v)}
        type="number"
        tooltip={`Your age on December 31, ${params.baseTaxYear}. The model uses annual age approximations; no birth date is needed.`}
      />
      <InputSlider
        label="Retirement Age"
        value={params.retirementAge}
        min={18}
        max={125}
        onChange={(v) => updateParam("retirementAge", v)}
        type="number"
        tooltip="First retired age. It can be earlier than your current age for an already-retired projection."
      />
    </div>

    {mode === "pro" && (
      <>
        <div>
          <InputSlider
            label="Planning Horizon Age"
            value={params.deathAge}
            min={params.currentAge + 1}
            max={125}
            onChange={(v) => updateParam("deathAge", v)}
            type="number"
            tooltip="Closing age of the final modeled period. Spending stops at this boundary; this is a planning assumption, not a predicted age of death."
          />
        </div>
      </>
    )}

    <div className="h-px bg-slate-800 my-3" />

    <div>
      <h3 className="text-ink font-semibold mb-2 text-sm">Income</h3>
      <InputSlider
        label="Salary"
        value={params.salary}
        min={0}
        max={10000000}
        step={1000}
        onChange={(v) => updateParam("salary", v)}
        unit="$"
        type="number"
        tooltip="Your current gross pre-tax annual salary. Used to calculate accumulated contributions and the replacement-rate spending target at retirement."
      />
      {mode === "pro" && (
        <InputSlider
          label="Salary Growth"
          value={parseFloat((params.salaryGrowth * 100).toFixed(2))}
          min={0}
          max={10}
          step={0.05}
          onChange={(v) => updateParam("salaryGrowth", v / 100)}
          unit="%"
          tooltip="Annual nominal wage growth (before inflation). Raises both your future salary and the final income used to compute the retirement spending target."
        />
      )}

      <div className="h-px bg-slate-800 my-3" />

      <h3 className="text-ink font-semibold mb-2 text-sm">Social Security</h3>
      <InputSlider
        label="Start Social Security At Age"
        value={params.socialSecurityAge}
        min={62}
        max={70}
        step={1}
        onChange={(v) => updateParam("socialSecurityAge", v)}
        type="number"
        tooltip="Choose when to start benefits. The estimate uses your salary, salary growth, retirement age and birth cohort. Early or delayed claiming, annual earnings withholding and federal benefit taxation are handled automatically."
      />
      <p className="text-xs text-slate-400 mb-2" data-testid="social-security-estimate">
        Estimated benefit at {params.socialSecurityAge}: ${Math.floor(params.socialSecurityMonthly*retiredWorkerFactor(params.socialSecurityAge*12,params.baseTaxYear-params.currentAge)).toLocaleString()}/mo · today’s dollars · before tax
      </p>
      <details className="text-xs text-slate-500 mb-2"><summary>Benefit assumptions</summary><p className="mt-2">Assumes work from age 26, with past salaries backtracked at 6.9% and future salaries following your salary-growth setting. Before earnings withholding. This estimate may differ from your SSA record.</p></details>

      {mode === "pro" && (
        <>

          <div className="h-px bg-slate-800 my-3" />

          <div className="flex items-center justify-between mb-2">
            <h3 className="text-ink font-semibold text-sm">Pension Income</h3>
            <ToggleSwitch
              label="Include pension income"
              checked={params.pensionEnabled}
              onChange={(v) => updateParam("pensionEnabled", v)}
            />
          </div>
          {params.pensionEnabled && (
            <div className="space-y-3 border-l-2 border-indigo-500/30 pl-3 ml-1">
              <InputSlider
                label="Monthly Pension"
                value={params.pensionMonthly}
                min={0}
                max={10000}
                step={100}
                onChange={(v) => updateParam("pensionMonthly", v)}
                unit="$/mo"
                type="number"
                tooltip="Gross pension in opening-year dollars, paid for a full year from the selected start age. Future payments remain nominal or follow CPI according to the pension COLA setting. Survivor options and partial-year awards are outside this mode."
              />
              <label className="text-xs text-slate-300 flex items-center justify-between gap-2">
                Pension CPI Adjustment
                <ToggleSwitch label="Pension CPI Adjustment" checked={params.pensionInflationAdjusted} onChange={v => updateParam("pensionInflationAdjusted", v)} />
              </label>
              <InputSlider
                label="Start Age"
                value={params.pensionStartAge}
                min={50}
                max={75}
                step={1}
                onChange={(v) => updateParam("pensionStartAge", v)}
                type="number"
                tooltip="Age at which pension payments begin. Payments before Social Security age reduce the withdrawal burden on the portfolio during the early retirement years."
              />
            </div>
          )}
        </>
      )}
    </div>
  </div>
);

export default LifeIncomeTab;
