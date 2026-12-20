import React from "react";
import InputSlider from "../inputs/InputSlider";
import ToggleSwitch from "../ui/ToggleSwitch";
import AccountAccessPanel from "./AccountAccessPanel";
import { SimulationParams } from "../../types";

interface WealthSavingsTabProps {
  params: SimulationParams;
  updateParam: <K extends keyof SimulationParams>(key: K, value: SimulationParams[K]) => void;
  mode: "simple" | "pro";
}

const WealthSavingsTab: React.FC<WealthSavingsTabProps> = ({ params, updateParam, mode }) => (
  <div className="space-y-3">
    <div>
      <h3 className="text-ink font-semibold mb-2 text-sm">Current Balances</h3>
      <InputSlider
        label="401k Balance"
        value={params.deferred}
        min={0}
        max={2000000}
        step={1000}
        onChange={(v) => updateParam("deferred", v)}
        unit="$"
        type="number"
        tooltip="Current pretax retirement balance. Withdrawals are taxable. Required minimum distributions are calculated automatically from your birth cohort and the prior year-end balance."
      />
      <InputSlider
        label="Brokerage Balance"
        value={params.taxable}
        min={0}
        max={2000000}
        step={1000}
        onChange={(v) => updateParam("taxable", v)}
        unit="$"
        type="number"
        tooltip="Current brokerage value. We assume it has doubled from its original investment, so half is principal and half is unrealized gain. Realized gains use long-term capital-gains treatment; new contributions add their full amount to basis."
      />

      {mode === "pro" && (
        <>
          <InputSlider
            label="Roth IRA Balance"
            value={params.roth}
            min={0}
            max={1000000}
            step={1000}
            onChange={(v) => updateParam("roth", v)}
            unit="$"
            type="number"
            tooltip="Opening Roth IRA value. History-based rules use regular contribution basis, conversion components and qualification clocks. Unknown components are treated conservatively; legacy illustrative access remains explicitly unqualified."
          />
          <InputSlider
            label="HSA Balance"
            value={params.hsa}
            min={0}
            max={200000}
            step={1000}
            onChange={(v) => updateParam("hsa", v)}
            unit="$"
            type="number"
            tooltip="Opening HSA value. History-based rules distinguish confirmed paid expense reimbursement, the declared qualified medical subset and nonmedical distributions. Ordinary healthcare or premiums do not automatically qualify."
          />
        </>
      )}
    </div>

    <div className="h-px bg-slate-800 my-3" />

    <div>
      <h3 className="text-ink font-semibold mb-2 text-sm">Annual Contributions</h3>
      <InputSlider
        label="Employee 401k Contrib."
        value={params.contribution401k}
        min={0}
        max={75000}
        step={500}
        onChange={(v) => updateParam("contribution401k", v)}
        unit="$"
        type="number"
        tooltip="Externally funded employee pretax saving, capped at the regular 2026 $24,500 limit and modeled wages. Limits track CPI. 401k catch-ups are excluded; excess planned employee savings go to brokerage."
      />

      {mode === "pro" && (
        <div className="space-y-3 border-l-2 border-indigo-500/30 pl-3 ml-1 mb-3 mt-3">
          <InputSlider
            label="Employer Match"
            value={parseFloat((params.companyMatchRate * 100).toFixed(1))}
            min={0}
            max={15}
            step={0.5}
            onChange={(v) => updateParam("companyMatchRate", v / 100)}
            unit="%"
            tooltip="Employer deposit as a percentage of eligible salary, capped at the $360,000 2026 compensation base and the combined contribution limit. Future limits track CPI. This assumes the specified match is earned and vested."
          />
          <InputSlider
            label="Employer Discretionary"
            value={parseFloat((params.companyDiscretionaryRate * 100).toFixed(1))}
            min={0}
            max={15}
            step={0.5}
            onChange={(v) => updateParam("companyDiscretionaryRate", v / 100)}
            unit="%"
            tooltip="Additional employer deposit as a percentage of eligible salary, subject to the same compensation and combined contribution caps. Enter the expected eligible, vested amount as a rate."
          />
        </div>
      )}

      {mode === "pro" && (
        <>
          <InputSlider
            label="Brokerage Contrib."
            value={params.contributionBrokerage}
            min={0}
            max={100000}
            step={500}
            onChange={(v) => updateParam("contributionBrokerage", v)}
            unit="$"
            type="number"
            tooltip="Additional annual savings deposited directly into the taxable brokerage account. No contribution limits. Gains are taxed as capital gains at withdrawal, not ordinary income, giving it a tax advantage over the 401k at higher income levels."
          />
          <InputSlider
            label="Roth IRA Contrib."
            value={params.contributionRoth}
            min={0}
            max={40000}
            step={500}
            onChange={(v) => updateParam("contributionRoth", v)}
            unit="$"
            type="number"
            tooltip="Eligible externally funded Roth IRA saving, capped at $7,500 plus $1,100 at age 50+ under 2026 limits. Income eligibility must be supplied by you. This is not a Roth 401k or backdoor contribution model. Access follows supplied basis and qualification clocks."
          />
          <InputSlider
            label="HSA Contrib."
            value={params.contributionHSA}
            min={0}
            max={8750}
            step={50}
            onChange={(v) => updateParam("contributionHSA", v)}
            unit="$"
            type="number"
            tooltip="Eligible externally funded HSA saving under the single-person $4,400 2026 cap, plus the unindexed $1,000 age-55 catch-up. Assumes eligible coverage; Medicare enrollment and coverage months are not inferred. Excess planned saving goes to brokerage."
          />
        </>
      )}

      {mode === "pro" && <div className="h-px bg-slate-800 my-3" />}

      {mode === "pro" && (
        <>
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-ink font-semibold text-sm">Real Estate Downsize</h3>
            <ToggleSwitch
              label="Include home downsizing"
              checked={params.realEstateDownsizeEnabled}
              onChange={(v) => updateParam("realEstateDownsizeEnabled", v)}
            />
          </div>
          {params.realEstateDownsizeEnabled && (
            <div className="space-y-3 border-l-2 border-indigo-500/30 pl-3 ml-1 mb-3">
              <InputSlider
                label="Downsize Age"
                value={params.realEstateDownsizeAge}
                min={55}
                max={90}
                step={1}
                onChange={(v) => updateParam("realEstateDownsizeAge", v)}
                type="number"
                tooltip="Age at which you sell your home and move to a smaller property or rental. Injected as a lump-sum into the taxable brokerage at that age."
              />
              <InputSlider
                label="Net Cash Proceeds"
                value={params.realEstateDownsizeNetProceeds}
                min={0}
                max={2000000}
                step={10000}
                onChange={(v) => updateParam("realEstateDownsizeNetProceeds", v)}
                unit="$"
                type="number"
                tooltip="Supply the net cash remaining after sale costs, mortgages, taxes and replacement housing. It is invested once at the selected age, in today's dollars. This planner does not calculate property taxes, exclusions or a new mortgage. Include ongoing housing costs in your spending target."
              />
            </div>
          )}

          <div className="h-px bg-slate-800 my-3" />

          <div className="flex items-center justify-between mb-2">
            <h3 className="text-ink font-semibold text-sm">Healthcare & LTC Shock</h3>
            <ToggleSwitch
              label="Include a long-term care event"
              checked={params.ltcShockEnabled}
              onChange={(v) => updateParam("ltcShockEnabled", v)}
            />
          </div>
          {params.ltcShockEnabled && (
            <div className="space-y-3 border-l-2 border-indigo-500/30 pl-3 ml-1">
              <InputSlider
                label="Care Event Scenario"
                value={parseFloat((params.ltcShockLifetimeProbability * 100).toFixed(1))}
                min={0}
                max={100}
                step={1}
                onChange={(v) => updateParam("ltcShockLifetimeProbability", v / 100)}
                unit="%"
                tooltip="Assumed chance of a care-event candidate. Onset is sampled around the selected age with a three-year standard deviation; only years inside the retirement projection incur costs. This scenario probability is not a fitted estimate of needing care, and is independent of mortality and markets."
              />
              <InputSlider
                label="Annual Cost"
                value={params.ltcShockAnnualCost}
                min={0}
                max={300000}
                step={5000}
                onChange={(v) => updateParam("ltcShockAnnualCost", v)}
                unit="$/yr"
                type="number"
                tooltip="Annual cost of the LTC event in today's dollars ($100k–$150k for full-time nursing care). Inflated at the healthcare inflation rate during the simulation. Paid through the standard withdrawal waterfall, with HSA preserved as a last resort."
              />
            </div>
          )}
        </>
      )}
    </div>
    <AccountAccessPanel params={params} updateParam={updateParam}/>
    <details className="sidebar-notes"><summary>Saving assumptions</summary><p className="mt-2" data-testid="saving-eligibility-boundary">
      Enter eligible, externally funded deposits. Regular single-person caps apply; excess savings go to brokerage.
      Roth income limits, HSA coverage/Medicare eligibility, multiple plans and 401k catch-ups are not modeled.
    </p><p className="mt-2" data-testid="account-planning-assumptions">Opening brokerage basis: 50%. Trades assume zero commission. RMDs follow your birth cohort.</p></details>
  </div>
);

export default WealthSavingsTab;
