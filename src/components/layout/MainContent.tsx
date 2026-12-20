import React, { useMemo, useState } from "react";
import {
  TrendingUp,
  Target,
  AlertOctagon,
  BarChart2,
  Flame,
  Activity,
  ArrowDown,
} from "lucide-react";

import { useShallow } from "zustand/react/shallow";
import { useSimulationStore } from "../../store/useSimulationStore";
import { formatCurrency } from "../../utils/format";
import {BUILD_IDENTITY} from "../../utils/buildIdentity";

import ResultsChart from "../charts/ResultsChart";
import TaxTorpedoChart from "../charts/TaxTorpedoChart";
import SensitivityHeatmap from "../charts/SensitivityHeatmap";
import MetricsCard from "../metrics/MetricsCard";
import SummaryTable from "../tables/SummaryTable";
import MarketRobustness from "../charts/MarketRobustness";
import TaxStrategyCheck from "../charts/TaxStrategyCheck";
import {PLANNING_MARKET_MODEL} from "../../engine/planningModel";
import {retirementIncomeProjection} from "../../utils/retirementIncome";

type TabId = "overview" | "cashflow" | "stress";

interface Tab {
  id: TabId;
  label: string;
  icon: React.ElementType;
}

const TABS: Tab[] = [
  { id: "overview", label: "Overview", icon: Activity },
  { id: "cashflow", label: "Cash Flow & Taxes", icon: Flame },
  { id: "stress", label: "Stress Testing", icon: BarChart2 },
];

/**
 * Main Content Control Center
 *
 * Orchestrates the visualization and analysis of the Monte Carlo simulation.
 * Tabbed architecture separates distinct analytical domains:
 * 1. Overview: Growth trajectories, fan charts, and top-line probabilistic KPIs.
 * 2. Cash Flow & Taxes: Deterministic mapping of withdrawal strategies and the progressive tax torpedo.
 * 3. Stress Testing: 2D Safe Withdrawal Rate heatmaps and system sensitivity metrics.
 */
const MainContent: React.FC = () => {
  const { params, results, status, error, validationIssues, migrationNotice, numSimulations, retry, resetDefaults, cancelRun } = useSimulationStore(
    useShallow((state) => ({
      params: state.resultParams ?? state.params, results: state.results, status: state.status,
      error: state.error, validationIssues: state.validationIssues, migrationNotice: state.migrationNotice,
      numSimulations: state.numSimulations, retry: state.retry, resetDefaults: state.resetDefaults, cancelRun: state.cancelRun,
    })),
  );
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [stressView,setStressView]=useState<"allocation"|"market"|"tax">("allocation");
  const retirementIncome=useMemo(()=>results?retirementIncomeProjection(results):undefined,[results]);
  const busy = status === "queued" || status === "running";
  const assumptionsDisclosure = (
    <details className="plan-assumptions"><summary>Plan assumptions &amp; calculation details</summary>
      <p className="text-slate-200" data-testid="planning-market-model">{params.copulaEnabled?"Experimental asset tail model":params.jumpDiffusionEnabled?"Joint market model with experimental jump stress":params.stochasticInflationEnabled?PLANNING_MARKET_MODEL.name:"Joint market + fixed inflation"}.
        Planning estimates depend on your return, risk and spending assumptions.</p>
      <p className="text-xs text-slate-400" data-testid="tax-planning-mode">{params.taxCalculation==="automatic"?"Automatic annual tax planning":"Detailed annual tax planning"}. Change this in Strategy to check the effect of tighter tax calculations.</p>
      {params.taxable>0&&params.taxableEquityYield===0&&params.taxableBondYield===0&&<p className="text-xs text-amber-100" data-testid="taxable-yield-notice">
        Taxable dividend and bond-income yields are zero. Set your holdings’ income yields in Market to include annual distribution taxes.</p>}
      <p className="text-xs text-amber-100" data-testid="account-access-scope">{params.accountAccessMode==="legacyUnqualified"
        ? "Legacy illustrative access: Roth tax-free treatment and deferred early access are unqualified. Review Account Access History in Wealth & Savings."
        : params.deferredRolloverAtRetirement
          ? "Planning assumes an eligible 401k → IRA rollover at retirement for unconfirmed employer-plan funds. Supplied account history overrides that assumption; Roth and HSA rules still apply."
          : "History-based access: unknown components use conservative treatment; unconfirmed deferred voluntary distributions are blocked. Review Account Access History in Wealth & Savings."}</p>
      {results && <p className="text-xs text-slate-400">Scenario {results.provenance.parameterHash} · Seed {results.provenance.seed} · Model {results.provenance.modelVersion}</p>}
      {results && <details className="text-xs text-slate-400">
        <summary className="cursor-pointer text-slate-300">Model assumptions · Opening year {results.provenance.baseTaxYear} · Birth cohort {results.provenance.birthYear}</summary>
        <ul className="list-disc ml-5 mt-2 space-y-1">{results.provenance.approximations.map(assumption => <li key={assumption}>{assumption}</li>)}</ul>
      </details>}
      {results && <p className="text-xs text-slate-300" data-testid="success-sampling-interval">
        Fixed-horizon success {results.successRate.toFixed(1)}% · 95% Monte Carlo sampling interval {results.successInterval.lower.toFixed(1)}–{results.successInterval.upper.toFixed(1)}% · {results.simulationsRun.toLocaleString()} paths.
        Sampling error excludes uncertainty in model assumptions.
      </p>}
      {results && params.spendingPolicy!=="fixedReal" && <p className="text-xs text-slate-300" data-testid="spending-policy-outcomes">
        Success includes the selected spending adjustments. Median cumulative target cuts: {formatCurrency(results.outcomeDistributions.realSpendingCuts.median)} in today's dollars;
        median largest reduction: {(100*results.outcomeDistributions.maximumRealSpendingReduction.median).toFixed(1)}%.
        Essential floor: {formatCurrency(params.essentialSpendingFloorAnnual)} per year, excluding healthcare.
      </p>}
    </details>
  );

  const statusNotice=<div className="run-notices" aria-live="polite">
    {migrationNotice?<p>{migrationNotice}</p>:null}
    {validationIssues.length>0?<p role="alert" className="error-notice">{validationIssues.map(issue=>`${issue.field}: ${issue.message}`).join("; ")}</p>:null}
    {error?<p role="alert" className="error-notice">{error}</p>:null}
    {results&&status!=="ready"?<p className="previous-result-notice">Previous result shown. Current inputs are pending.</p>:null}
    {busy?<div className="run-progress" data-testid="simulation-progress"><span className="progress-dot"/>Running {numSimulations.toLocaleString()} paths…<button onClick={cancelRun} className="text-button">Cancel run</button></div>:null}
    {status==="error"||status==="cancelled"?<div className="recovery-actions"><button onClick={retry} className="primary-button">Retry simulation</button><button onClick={resetDefaults} className="quiet-button">Reset defaults</button></div>:null}
  </div>;

  return <main id="outlook" tabIndex={-1} data-run-status={status} data-result-paths={results?.simulationsRun} data-build-spec={BUILD_IDENTITY.buildSpecId??"unbound"} className="outlook-main">
    <div className="outlook-content">
      <div className="outlook-heading"><h1>Retirement outlook</h1><button className="quiet-button income-shortcut" aria-label="See your annual income" onClick={()=>{const title=document.getElementById("retirement-income-title"),main=title?.closest("main");if(title&&main)main.scrollTo({top:main.scrollTop+title.getBoundingClientRect().top-main.getBoundingClientRect().top-16,behavior:"instant"});}}>Annual income<ArrowDown size={14} aria-hidden="true"/></button></div>
      <nav className="outlook-nav" aria-label="Outlook views">
        {TABS.map(({id,label,icon:Icon})=><button key={id} aria-pressed={activeTab===id} onClick={()=>setActiveTab(id)} disabled={!results}><Icon size={16} aria-hidden="true"/>{label}</button>)}
        <span className="dollar-basis">All amounts in today’s dollars</span>
      </nav>
      {statusNotice}
      {!results?<div className="initial-state">{busy?<><div className="loading-orbit" aria-hidden="true"/><h2>Calculating outlook</h2><p>{numSimulations.toLocaleString()} market paths</p></>:<><h2>No completed simulation.</h2><p>Review your inputs and retry.</p></>}</div>:<>
        {activeTab==="overview"?<div className="overview-content">
          <section className="income-hero" aria-label="Retirement income totals">
            <div className="income-primary" data-testid="retirement-investment-withdrawals"><p className="income-label">Retirement investment withdrawals</p><h4>{formatCurrency(retirementIncome!.investmentCash)}</h4><p className="income-definition">Before tax · today’s dollars</p></div>
            <div className="income-secondary" data-testid="retirement-spendable-income"><p className="income-label">Retirement spendable income</p><h4>{formatCurrency(retirementIncome!.spendableIncome)}</h4><p className="income-definition">After tax · includes Social Security / pension</p></div>
          </section>
          <ResultsChart data={results.data} retirementAge={params.retirementAge} percentilePaths={results.percentilePaths} percentileDetails={results.percentileDetails}/>
          <section className="outcome-strip" aria-label="Retirement outcomes">
            <MetricsCard label="Mortality-Weighted Success" value={results.mortalityWeightedSuccessRate===undefined?"Unavailable":`${results.mortalityWeightedSuccessRate.toFixed(1)}%`} icon={Target} trend={(results.mortalityWeightedSuccessRate??0)>90?"positive":(results.mortalityWeightedSuccessRate??0)>75?"neutral":"negative"} subtext={`To age ${params.deathAge} · SSA period table`}/>
            <MetricsCard label="Median Estimated Estate" value={formatCurrency(results.terminalEstateApproximation.median)} icon={TrendingUp} subtext="Approximate heir tax and basis treatment"/>
            <MetricsCard label="10th Percentile Gross Wealth" value={formatCurrency(results.worstCaseTerminalWealth)} icon={AlertOctagon} trend={results.worstCaseTerminalWealth>0?"positive":"negative"} subtext="End-of-plan liquid wealth"/>
          </section>
          <SummaryTable result={results} projection={retirementIncome!}/>
        </div>:null}
        {activeTab==="cashflow"?<div className="analysis-content"><TaxTorpedoChart/></div>:null}
        {activeTab==="stress"?<div className="analysis-content"><div role="tablist" aria-label="Stress test category" className="analysis-tabs">
          <button role="tab" aria-selected={stressView==="allocation"} onClick={()=>setStressView("allocation")}>Allocation &amp; spending</button>
          <button role="tab" aria-selected={stressView==="market"} onClick={()=>setStressView("market")}>Market conditions</button>
          <button role="tab" aria-selected={stressView==="tax"} onClick={()=>setStressView("tax")}>Taxes &amp; costs</button>
        </div>{stressView==="market"?<MarketRobustness/>:stressView==="tax"?<TaxStrategyCheck/>:<SensitivityHeatmap/>}</div>:null}
      </>}
      {assumptionsDisclosure}
      <footer className="outlook-footer"><span>QuantumFire<span className="brand-dot">.</span></span><span>{params.baseTaxYear} / ANNUAL PLAN</span></footer>
    </div>
  </main>;
};
export default MainContent;
