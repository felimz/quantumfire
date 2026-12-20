import {useCallback,useEffect,useRef,useState} from "react";
import SimulationWorker from "../../engine/simulation.worker?worker";
import {useSimulationStore} from "../../store/useSimulationStore";
import {createWorkerJobController,type JobWorker} from "../../store/workerJobController";
import type {MarketRobustnessRequest,WorkerResponse} from "../../engine/workerProtocol";
import {MARKET_ROBUSTNESS_PATHS,MARKET_ROBUSTNESS_CASES,assertValidMarketRobustness,assertMarketRobustnessComparison,type MarketRobustnessComparison} from "../../engine/marketRobustnessContract";
import {parameterHash} from "../../utils/scenario";
import {BUILD_IDENTITY} from "../../utils/buildIdentity";
import {PLANNING_MARKET_MODEL} from "../../engine/planningModel";
import {formatCurrency} from "../../utils/format";

const SEED=20261015;
type Controller=ReturnType<typeof createWorkerJobController<MarketRobustnessRequest,WorkerResponse>>;
interface Job {hash:string;running:boolean;result:MarketRobustnessComparison|null;error:string|null}

export default function MarketRobustness() {
  const params=useSimulationStore(state=>state.params);
  const mainBusy=useSimulationStore(state=>state.status==="queued"||state.status==="running");
  const hash=parameterHash(params,MARKET_ROBUSTNESS_PATHS);
  const [job,setJob]=useState<Job|null>(null);
  const controllerRef=useRef<Controller|null>(null);
  const stop=useCallback(()=>{controllerRef.current?.dispose();controllerRef.current=null;},[]);
  useEffect(()=>{setJob(null);return stop;},[hash,stop]);
  useEffect(()=>{if(mainBusy){stop();setJob(null);}},[mainBusy,stop]);
  const visible=!mainBusy&&job?.hash===hash?job:null;
  const run=useCallback(()=>{
    if(mainBusy)return;
    stop();
    const controller=createWorkerJobController<MarketRobustnessRequest,WorkerResponse>({
      createWorker:()=>new SimulationWorker() as unknown as JobWorker<MarketRobustnessRequest,WorkerResponse>,
      validate:request=>{try{assertValidMarketRobustness(request.params,request.numSimulations,request.seed);return null;}catch(e){return e instanceof Error?e.message:"Invalid market check";}},
      queued:()=>setJob({hash,running:true,result:null,error:null}),running:()=>{},
      validateResponse:response=>{
        if(response.type!=="market_robustness")throw new Error("Invalid market check response");
        assertMarketRobustnessComparison(params,MARKET_ROBUSTNESS_PATHS,SEED,response.comparison);
      },
      complete:(_id,response)=>{if(response.type==="market_robustness")setJob({hash,running:false,result:response.comparison,error:null});},
      fail:(_id,error)=>setJob({hash,running:false,result:null,error}),cancelled:()=>setJob(null),timeoutMs:90000,
    });
    controllerRef.current=controller;
    controller.queue({type:"market_robustness",parameterHash:hash,params,numSimulations:MARKET_ROBUSTNESS_PATHS,seed:SEED,buildIdentity:BUILD_IDENTITY},true);
  },[hash,params,mainBusy,stop]);
  return <section className="analysis-panel space-y-3" aria-label="Market robustness">
    <div>
      <h3 className="text-ink font-semibold">Market robustness</h3>
      <p className="text-xs text-slate-400 mt-1">Lower returns, higher inflation &amp; stock/bond dependence · {MARKET_ROBUSTNESS_PATHS.toLocaleString()} paired paths</p>
      <details className="text-xs text-slate-400"><summary>Comparison assumptions</summary><p className="mt-2">Model: {PLANNING_MARKET_MODEL.name}. Adverse assumptions, not predictions. Experimental jumps and copulas are excluded.</p></details>
    </div>
    <div className="flex items-center gap-4">
      <button type="button" onClick={run} disabled={mainBusy||visible?.running}
        className="rounded bg-indigo-600 px-4 py-2 text-sm text-on-forest disabled:opacity-40 disabled:cursor-not-allowed">
        {visible?.running?"Checking markets…":"Run market check"}
      </button>
      {visible?.running&&<button type="button" onClick={()=>controllerRef.current?.cancel()} className="text-sm text-indigo-300 underline">Cancel market check</button>}
      {visible?.result&&<button type="button" onClick={()=>{
        const url=URL.createObjectURL(new Blob([JSON.stringify(visible.result,null,2)],{type:"application/json"}));
        const link=document.createElement("a");link.href=url;link.download="quantumfire-market-check.json";link.click();setTimeout(()=>URL.revokeObjectURL(url),0);
      }} className="text-sm text-indigo-300 underline">Export market check</button>}
      {mainBusy&&<span className="text-xs text-slate-400">Available when the main simulation finishes.</span>}
    </div>
    <div aria-live="polite">
      {visible?.error&&<p role="alert" className="text-sm text-rose-300">{visible.error}</p>}
      {visible?.result&&<>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left" data-testid="market-robustness-results">
            <caption className="sr-only">Fixed-horizon funding success and real spending outcomes by market condition</caption>
            <thead className="text-slate-400 border-b border-slate-700"><tr>
              <th scope="col" className="py-3 pr-4">Market condition</th><th scope="col" className="pr-4">Funded through age {params.deathAge}</th>
              <th scope="col" className="pr-4">Paired change</th><th scope="col" className="pr-4">Average shortfall</th>
              <th scope="col" className="pr-4">Average spending cuts</th><th scope="col">10th-percentile wealth</th>
            </tr></thead>
            <tbody>{visible.result.rows.map((row,index)=><tr key={row.id} className="border-b border-slate-800 text-slate-200">
              <th scope="row" className="py-3 pr-4 font-medium min-w-48"><span>{MARKET_ROBUSTNESS_CASES[index].label}</span>
                <span className="block mt-1 text-slate-400 font-normal">{MARKET_ROBUSTNESS_CASES[index].description}</span></th>
              <td className="pr-4 tabular-nums whitespace-nowrap">{row.successPercent.toFixed(1)}%<span className="block text-slate-400">95% range {row.successInterval.lower.toFixed(1)}–{row.successInterval.upper.toFixed(1)}%</span></td>
              <td className="pr-4 tabular-nums whitespace-nowrap" title={`95% paired sampling range: ${row.pairedDifference.lower.toFixed(1)} to ${row.pairedDifference.upper.toFixed(1)} percentage points`}>
                {index===0?"Reference":`${row.pairedDifference.difference>=0?"+":""}${row.pairedDifference.difference.toFixed(1)} pp`}</td>
              <td className="pr-4 tabular-nums">{formatCurrency(row.meanRealShortfall)}</td><td className="pr-4 tabular-nums">{formatCurrency(row.meanRealSpendingCuts)}</td>
              <td className="tabular-nums">{formatCurrency(row.p10TerminalWealth)}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <p className="text-xs text-slate-400 mt-3">Shortfalls and cuts are cumulative amounts in today’s dollars; terminal wealth is measured at the horizon.
          Dynamic spending can preserve funding by cutting spending. The ranges measure Monte Carlo sampling error, not uncertainty in the assumptions.</p>
      </>}
    </div>
  </section>;
}
