import React, { useState, useRef, useCallback, useEffect } from "react";
import { useSimulationStore } from "../../store/useSimulationStore";
import { Play,Maximize2,Minimize2 } from "lucide-react";
import {useChartFullscreen} from "./useChartFullscreen";
import SimulationWorker from "../../engine/simulation.worker?worker";
import { parameterHash, validateRun } from "../../utils/scenario";
import { createWorkerJobController, type JobWorker } from "../../store/workerJobController";
import type { HeatmapBatchRequest, HeatmapCell, HeatmapMetadata, WorkerResponse } from "../../engine/workerProtocol";
import {HEATMAP_BONDS,heatmapSpendingValues,assertHeatmapResult} from "../../engine/heatmap";
import {BUILD_IDENTITY} from "../../utils/buildIdentity";
import {supportsSurvivalReference} from "../../engine/mortality";
import {formatCurrency} from "../../utils/format";

const bondAllocations = HEATMAP_BONDS;
type HeatmapController = ReturnType<typeof createWorkerJobController<HeatmapBatchRequest, WorkerResponse>>;

const SensitivityHeatmap: React.FC = () => {
  const {frameRef,isMaximized,toggleFullscreen}=useChartFullscreen();
  const params = useSimulationStore(state => state.params);
  const mainBusy = useSimulationStore(state => state.status==="queued"||state.status==="running");
  const withdrawalRates=heatmapSpendingValues(params);
  const cells=withdrawalRates.flatMap(y=>bondAllocations.map(x=>({x,y})));
  const axis=params.withdrawalStrategy==="amount" ? "Annual living budget" : params.withdrawalStrategy==="percentage" ? "Portfolio withdrawal" : "Salary replacement";
  const spendingLabel=(value:number)=>params.withdrawalStrategy==="amount"?`${formatCurrency(value)} / yr`:`${(value*100).toFixed(params.withdrawalStrategy==="percentage"?1:0)}% ${params.withdrawalStrategy==="percentage"?"WR":"salary"}`;
  const policyLabel=params.spendingPolicy==="guytonKlinger" ? "Simple Spending Guardrails" : params.spendingPolicy==="vanguardDynamic" ? "Vanguard dynamic" : "fixed real";
  const [pathsPerCell, setPathsPerCell] = useState(500);
  const hash = parameterHash(params, pathsPerCell);
  const [job, setJob] = useState<{ hash: string; data: HeatmapCell[]; metadata:HeatmapMetadata|null; running: boolean; error: string | null } | null>(null);
  const controllerRef = useRef<HeatmapController | null>(null);
  const stop = useCallback(() => {
    controllerRef.current?.dispose();
    controllerRef.current = null;
  }, []);
  useEffect(() => {
    // Discard completed data too: returning to a previous hash must not revive it.
    setJob(null);
    return stop;
  }, [hash, stop]);
  useEffect(()=>{if(mainBusy){stop();setJob(null);}},[mainBusy,stop]);
  const data = job?.hash === hash ? job.data : [];
  const isCalculating = job?.hash === hash && job.running;
  const error = job?.hash === hash ? job.error : null;
  const metadata=job?.hash===hash ? job.metadata : null;
  const mortalityAvailable=supportsSurvivalReference(params.currentAge,params.deathAge);

  const handleRun = useCallback(() => {
    if(mainBusy)return;
    stop();
    const controller = createWorkerJobController<HeatmapBatchRequest, WorkerResponse>({
      createWorker: () => new SimulationWorker() as unknown as JobWorker<HeatmapBatchRequest, WorkerResponse>,
      validate: request => {
        const issues = validateRun(request.params, request.numSimulations);
        return issues.length ? issues.map(issue => issue.message).join("; ") : null;
      },
      queued: () => setJob({ hash, data: [], metadata:null, running: true, error: null }),
      running: () => {},
      validateResponse: response => {
        if(response.type!=="heatmap")throw new Error("Invalid heatmap response");
        assertHeatmapResult(params,cells,pathsPerCell,20261012,response);
      },
      complete: (_, response) => {
        if (response.type === "heatmap") setJob({ hash, data: response.data, metadata:response.metadata, running: false, error: null });
      },
      fail: (_, message) => setJob({ hash, data: [], metadata:null, running: false, error: message }),
      cancelled: () => setJob({ hash, data: [], metadata:null, running: false, error: null }),
      timeoutMs: 180_000,
    });
    controllerRef.current = controller;
    controller.queue({
      type: "heatmap_batch", buildIdentity:BUILD_IDENTITY, parameterHash: hash, params,
      cells,
      numSimulations: pathsPerCell, seed: 20261012,
    }, true);
  }, [params, hash, pathsPerCell, stop, cells, mainBusy]);
  return <section ref={frameRef} className={`sensitivity-panel ${isMaximized?"fixed inset-0 z-50":""}`} role={isMaximized?"dialog":undefined} aria-modal={isMaximized||undefined} aria-labelledby="sensitivity-title" data-testid="heatmap-metadata"
    data-metric="mortalityWeightedSuccess" data-build-spec={metadata?.build.buildSpecId??undefined}
    data-calibration-version={metadata?.calibrationVersion} data-execution-artifact={metadata?.executionArtifact??undefined}>
    <div className="sensitivity-heading"><div><h3 id="sensitivity-title">Strategy sensitivity</h3>
      <p>Mortality-weighted success · {pathsPerCell.toLocaleString()} paths/cell</p>
      <p className="sensitivity-policy">{axis} · {policyLabel} · {params.glidepathEnabled?"glidepath":"static allocation"}</p>
    </div><div className="sensitivity-actions"><label>Map precision<select value={pathsPerCell} onChange={event=>setPathsPerCell(Number(event.target.value))}><option value={500}>Preview · 500 per cell</option><option value={2000}>Refined · 2,000 per cell</option></select></label>
      <button onClick={handleRun} disabled={isCalculating||mainBusy||!mortalityAvailable} className="primary-button">{isCalculating?"Calculating...":<><Play size={14} aria-hidden="true"/>Generate Map</>}</button>
      <button type="button" data-chart-fullscreen onClick={toggleFullscreen} className="chart-expand text-slate-400 hover:text-ink hover:bg-slate-800 p-2 rounded-lg"
        aria-label={isMaximized?"Minimize chart":"Maximize chart"}>{isMaximized?<Minimize2 size={20}/>:<Maximize2 size={20}/>}</button>
      {isCalculating?<button onClick={()=>controllerRef.current?.cancel()} className="text-button">Cancel map</button>:null}
    </div></div>
    {!mortalityAvailable?<p role="status">Lifespan weighting requires a starting age below 120 and a horizon through age 120.</p>:null}
    {error?<p role="alert" className="field-error">{error}</p>:null}
    {data.length>0?<>
      <p className="frontier-legend"><span aria-hidden="true">◆</span><strong>Pareto frontier</strong> · No tested mix improves {params.withdrawalStrategy==="percentage"?"withdrawal rate":"spending"} or success without reducing the other.</p>
      <div className="sensitivity-scroll" tabIndex={0} role="region" aria-label="Withdrawal income versus bond allocation, scroll horizontally for all columns">
        <table className="sensitivity-grid"><caption className="sr-only">Mortality-weighted success by withdrawal income and bond allocation. Diamond-marked cells lie on the estimated Pareto frontier.</caption>
          <thead><tr><th scope="col">{params.withdrawalStrategy==="percentage"?"Withdrawal rate":params.withdrawalStrategy==="amount"?"Annual budget":"Salary replacement"}</th>{bondAllocations.map(bond=><th scope="col" key={bond}>{Math.round(bond*100)}% bonds</th>)}</tr></thead>
          <tbody>{withdrawalRates.map(rate=><tr key={rate}><th scope="row" data-testid="heatmap-spending">{spendingLabel(rate)}</th>{bondAllocations.map(bond=>{
            const cell=data.find(cell=>cell.x===bond&&cell.y===rate)!;
            return <td key={bond} data-testid="heatmap-cell" data-simulations={cell.simulationsRun} data-parameter-hash={cell.parameterHash}
              data-value={cell.value} data-pareto={cell.pareto} data-tone={cell.value<75?"risk":cell.value<90?"caution":"good"} className={cell.pareto?"is-frontier":""}
              title={`${spendingLabel(rate)}, ${Math.round(bond*100)}% bonds: ${cell.value.toFixed(3)}% mortality-weighted success${cell.pareto?"; Pareto frontier":""}`}
              style={{"--success":cell.value} as React.CSSProperties}>
              <span data-field="success">{cell.value.toFixed(1)}%</span>{cell.pareto?<span className="frontier-marker" aria-hidden="true">◆</span>:null}
            </td>;
          })}</tr>)}</tbody>
        </table>
      </div>
    </>:null}
  </section>;
};
export default React.memo(SensitivityHeatmap);
