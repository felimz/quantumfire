import {useCallback,useEffect,useRef,useState} from "react";
import SimulationWorker from "../../engine/simulation.worker?worker";
import {useSimulationStore} from "../../store/useSimulationStore";
import {createWorkerJobController,type JobWorker} from "../../store/workerJobController";
import type {TaxStrategyRequest,WorkerResponse} from "../../engine/workerProtocol";
import {TAX_STRATEGY_PATHS,TAX_STRATEGY_CASES,taxStrategyPatch,assertValidTaxStrategy,assertTaxStrategyComparison,type TaxStrategyComparison,type TaxStrategyId} from "../../engine/taxStrategyContract";
import {parameterHash} from "../../utils/scenario";
import {BUILD_IDENTITY} from "../../utils/buildIdentity";
import {formatCurrency} from "../../utils/format";

const SEED=20261015;
type Controller=ReturnType<typeof createWorkerJobController<TaxStrategyRequest,WorkerResponse>>;
interface Job {hash:string;running:boolean;result:TaxStrategyComparison|null;error:string|null}

export default function TaxStrategyCheck() {
  const params=useSimulationStore(state=>state.params);
  const mainBusy=useSimulationStore(state=>state.status==="queued"||state.status==="running");
  const hash=parameterHash(params,TAX_STRATEGY_PATHS);
  const [job,setJob]=useState<Job|null>(null);
  const controllerRef=useRef<Controller|null>(null);
  const stop=useCallback(()=>{controllerRef.current?.dispose();controllerRef.current=null;},[]);
  useEffect(()=>{setJob(null);return stop;},[hash,stop]);
  useEffect(()=>{if(mainBusy){stop();setJob(null);}},[mainBusy,stop]);
  const visible=!mainBusy&&job?.hash===hash?job:null;
  const run=useCallback(()=>{
    if(mainBusy)return;
    stop();
    const controller=createWorkerJobController<TaxStrategyRequest,WorkerResponse>({
      createWorker:()=>new SimulationWorker() as unknown as JobWorker<TaxStrategyRequest,WorkerResponse>,
      validate:request=>{try{assertValidTaxStrategy(request.params,request.numSimulations,request.seed);return null;}catch(e){return e instanceof Error?e.message:"Invalid tax check";}},
      queued:()=>setJob({hash,running:true,result:null,error:null}),running:()=>{},
      validateResponse:response=>{
        if(response.type!=="tax_strategy")throw new Error("Invalid tax check response");
        assertTaxStrategyComparison(params,TAX_STRATEGY_PATHS,SEED,response.comparison);
      },
      complete:(_id,response)=>{if(response.type==="tax_strategy")setJob({hash,running:false,result:response.comparison,error:null});},
      fail:(_id,error)=>setJob({hash,running:false,result:null,error}),cancelled:()=>setJob(null),timeoutMs:90000,
    });
    controllerRef.current=controller;
    controller.queue({type:"tax_strategy",parameterHash:hash,params,numSimulations:TAX_STRATEGY_PATHS,seed:SEED,buildIdentity:BUILD_IDENTITY},true);
  },[hash,params,mainBusy,stop]);
  const apply=(id:TaxStrategyId)=>{
    const state=useSimulationStore.getState();
    if(!visible?.result||state.status!=="ready"||parameterHash(state.params,TAX_STRATEGY_PATHS)!==visible.result.sourceHash)return;
    state.updateParams(taxStrategyPatch(state.params,id));
  };
  return <section className="analysis-panel space-y-3" aria-label="Tax and cost strategies">
    <div>
      <h3 className="text-ink font-semibold">Taxes, spending and legacy</h3>
      <p className="text-xs text-slate-400 mt-1">Conversion &amp; withdrawal policies · {TAX_STRATEGY_PATHS.toLocaleString()} paired paths</p>
      <details className="text-xs text-slate-400"><summary>Comparison assumptions</summary><p className="mt-2">Single-filer federal rules; conversions end at age {params.rothConversionEndAge}. Markets, spending and account history stay fixed. Higher fund costs are tested separately.</p></details>
    </div>
    <div className="flex flex-wrap items-center gap-4">
      <button type="button" onClick={run} disabled={mainBusy||visible?.running}
        className="rounded bg-indigo-600 px-4 py-2 text-sm text-on-forest disabled:opacity-40 disabled:cursor-not-allowed">
        {visible?.running?"Checking tax strategies…":"Compare tax strategies"}
      </button>
      {visible?.running&&<button type="button" onClick={()=>controllerRef.current?.cancel()} className="text-sm text-indigo-300 underline">Cancel tax check</button>}
      {visible?.result&&<button type="button" onClick={()=>{
        const url=URL.createObjectURL(new Blob([JSON.stringify(visible.result,null,2)],{type:"application/json"}));
        const link=document.createElement("a");link.href=url;link.download="quantumfire-tax-check.json";link.click();setTimeout(()=>URL.revokeObjectURL(url),0);
      }} className="text-sm text-indigo-300 underline">Export tax check</button>}
      {mainBusy&&<span className="text-xs text-slate-400">Available when the main simulation finishes.</span>}
    </div>
    <div aria-live="polite">
      {visible?.error&&<p role="alert" className="text-sm text-rose-300">{visible.error}</p>}
      {visible?.result&&<>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left" data-testid="tax-strategy-results">
            <caption className="sr-only">Annual tax policies compared by funding, spending, taxes, shortfalls and estimated estate</caption>
            <thead className="text-slate-400 border-b border-slate-700"><tr>
              <th scope="col" className="py-3 pr-4">Policy</th><th scope="col" className="pr-4">Funded through {params.deathAge}</th>
              <th scope="col" className="pr-4">Average funded spending</th><th scope="col" className="pr-4">Portfolio-funded taxes</th>
              <th scope="col" className="pr-4">Shortfall / spending cuts</th><th scope="col" className="pr-4">10th-percentile estate</th><th scope="col">Use policy</th>
            </tr></thead>
            <tbody>{visible.result.rows.map((row,index)=><tr key={row.id} className="border-b border-slate-800 text-slate-200">
              <th scope="row" className="py-3 pr-4 font-medium min-w-48"><span>{TAX_STRATEGY_CASES[index].label}</span>
                <span className="block mt-1 text-slate-400 font-normal">{TAX_STRATEGY_CASES[index].description}</span>
                <span className="block mt-1 text-indigo-200">{row.activity==="reference"?"Reference":row.activity==="inactiveConversion"?"No active conversion window or pretax saving":row.activity==="sameAsSelected"?"Already selected":row.outcomeChange?"Outcome change — review tradeoffs":"Small outcome change in this sample"}</span></th>
              <td className="pr-4 tabular-nums whitespace-nowrap">{row.successPercent.toFixed(1)}%
                <span className="block text-slate-400">95% range {row.successInterval.lower.toFixed(1)}–{row.successInterval.upper.toFixed(1)}%</span>
                {index>0&&<span className="block text-slate-400" title={`95% paired sampling range ${row.pairedDifference.lower.toFixed(1)} to ${row.pairedDifference.upper.toFixed(1)} percentage points`}>
                  {row.pairedDifference.difference>=0?"+":""}{row.pairedDifference.difference.toFixed(1)} pp</span>}</td>
              <td className="pr-4 tabular-nums">{formatCurrency(row.meanRealConsumption)}</td><td className="pr-4 tabular-nums">{formatCurrency(row.meanRealPortfolioTax)}</td>
              <td className="pr-4 tabular-nums">{formatCurrency(row.meanRealShortfall)}<span className="block text-slate-400">Cuts {formatCurrency(row.meanRealSpendingCuts)}</span></td>
              <td className="pr-4 tabular-nums">{formatCurrency(row.p10RealEstate)}</td>
              <td>{row.activity==="evaluated"&&row.id!=="higherCosts"&&<button type="button" onClick={()=>apply(row.id)}
                aria-label={`Apply ${TAX_STRATEGY_CASES[index].label}`} className="rounded border border-indigo-500/50 px-3 py-2 text-indigo-200">Apply</button>}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <p className="text-xs text-slate-400 mt-3">Amounts are cumulative in today’s dollars. Taxes include portfolio-funded federal liabilities and additional taxes;
          external wage withholding is excluded. Estate includes the selected heir-tax approximation. Success can include spending cuts.</p>
        <details className="text-xs text-slate-400 mt-3"><summary className="cursor-pointer text-slate-300">How to read the outcome screen</summary>
          <p className="mt-2">An outcome change means at least 1 percentage point of funding success, 1% of average funded spending,
            $250 per retirement year of cumulative shortfall or cuts, or 5% of the 10th-percentile estate (at least $5,000).
            These are practical review thresholds, not statistical significance or an automatic recommendation.
            Sampling ranges exclude uncertainty in market assumptions and future law. A small difference here is not proof that the policy never matters.</p>
        </details>
      </>}
    </div>
  </section>;
}
