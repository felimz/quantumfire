import SampleWorker from "./sample.worker?worker";
import {runWorkerPair,runWorkerPool,MAX_SAMPLE_WORKERS,type PoolWorker} from "./workerPool";
import type {ChildRequest,ChildResponse,SampleRangeResult} from "./childProtocol";
import type {WorkerResponse} from "./workerProtocol";
import {processWorkerRequest,validateWorkerRequest} from "./workerProcessor";
import {aggregateMonteCarloSamples} from "./monteCarlo";
import {mergeMonteCarloSamples,validateMonteCarloSamples} from "./monteCarloSamples";
import {assertCurrentBuild,executionArtifact} from "../utils/buildIdentity";
import {estimateRunBytes,MAX_RUN_BYTES} from "../utils/scenario";
import {heatmapScenario,assertHeatmapResult,paretoFrontierFlags} from "./heatmap";
import {assertValidRun} from "../utils/scenario";

export function parallelRunBytes(params:Parameters<typeof estimateRunBytes>[0],count:number,workers=2):number {
  // Parent merged arrays plus transferred shards and outcome auxiliaries,
  // with a separate runtime allowance for the coordinator and every child.
  return 2*(estimateRunBytes(params,count)-32*1024*1024)+(workers+1)*32*1024*1024;
}
/** Enough paths amortize startup; reserve a core and bound all worker runtimes. */
export function simulationWorkerCount(params:Parameters<typeof estimateRunBytes>[0],count:number,cores:number):number {
  if(!Number.isFinite(cores)||cores<2||count<5000||(cores<4&&count<10000))return 1;
  let workers=Math.min(MAX_SAMPLE_WORKERS,Math.max(2,Math.floor(cores)-1),Math.floor(count/2500));
  while(workers>1&&parallelRunBytes(params,count,workers)>MAX_RUN_BYTES)workers--;
  return workers;
}
export async function processParallelWorkerRequest(input:unknown):Promise<WorkerResponse> {
  let request:ReturnType<typeof validateWorkerRequest>;
  try {request=validateWorkerRequest(input);}catch{return processWorkerRequest(input);}
  if(request.type==="market_robustness"||request.type==="tax_strategy")return processWorkerRequest(input);
  const canParallel=typeof Worker!=="undefined"&&(navigator.hardwareConcurrency??1)>=2;
  if(!canParallel)return processWorkerRequest(input);
  const create=()=>new SampleWorker() as unknown as PoolWorker<ChildRequest,ChildResponse>;
  try {
    if(request.type==="simulate"){
      const workers=simulationWorkerCount(request.params,request.numSimulations,navigator.hardwareConcurrency??1);
      if(workers<2)return processWorkerRequest(input);
      const requests:ChildRequest[]=Array.from({length:workers},(_,index)=>{
        const startPath=Math.floor(index*request.numSimulations/workers);
        return {...request,type:"sample_range",startPath,rangeCount:Math.floor((index+1)*request.numSimulations/workers)-startPath};
      });
      const result=await runWorkerPool(requests,create,(response,index)=>{
        if(response.type==="error")throw new Error(response.error);
        if(response.type!=="samples"||response.requestId!==request.requestId||response.parameterHash!==request.parameterHash)throw new Error("Invalid child sample response");
        assertCurrentBuild(response.buildIdentity);validateMonteCarloSamples(request.params,response.samples);
        const expected=requests[index];if(expected.type!=="sample_range"||response.samples.startPath!==expected.startPath||response.samples.count!==expected.rangeCount||response.samples.seed!==request.seed)throw new Error("Mismatched child sample range");
      });
      const samples=mergeMonteCarloSamples(request.params,result.map(r=>(r as SampleRangeResult).samples),request.numSimulations,request.seed);
      return {type:"result",requestId:request.requestId,parameterHash:request.parameterHash,result:aggregateMonteCarloSamples(request.params,samples)};
    }
    if(!Array.isArray(request.cells)||request.cells.length<2)return processWorkerRequest(input);
    if(request.cells.length>100||request.cells.length*request.numSimulations>200000)throw new Error("Invalid or oversized heatmap request");
    for(const cell of request.cells){if(!cell||!Number.isFinite(cell.x)||!Number.isFinite(cell.y))throw new Error("Invalid heatmap cell");assertValidRun(heatmapScenario(request.params,cell),request.numSimulations);}
    const first=Math.ceil(request.cells.length/2);
    const requests:ChildRequest[]=[{...request,cells:request.cells.slice(0,first)},{...request,cells:request.cells.slice(first)}];
    const result=await runWorkerPair(requests,create,(response,index)=>{
      if(response.type==="error")throw new Error(response.error);
      if(response.type!=="heatmap"||response.requestId!==request.requestId||response.parameterHash!==request.parameterHash)throw new Error("Invalid child heatmap response");
      const child=requests[index];if(child.type!=="heatmap_batch")throw new Error("Invalid heatmap child request");
      assertHeatmapResult(request.params,child.cells,request.numSimulations,request.seed,response);
    });
    if(result[0].type!=="heatmap"||result[1].type!=="heatmap")throw new Error("Missing child heatmap");
    const firstMetadata={...result[0].metadata,executionArtifact:null},secondMetadata={...result[1].metadata,executionArtifact:null};
    if(JSON.stringify(firstMetadata)!==JSON.stringify(secondMetadata))throw new Error("Child heatmap metadata mismatch");
    const data=[...result[0].data,...result[1].data],flags=paretoFrontierFlags(data);
    data.forEach((cell,index)=>{cell.pareto=flags[index];});
    return {type:"heatmap",requestId:request.requestId,parameterHash:request.parameterHash,data,
      metadata:{...result[0].metadata,executionArtifact:executionArtifact()}};
  }catch{
    // The pool closes all children before rejecting. A smaller/single-worker
    // environment retains the ordinary cancellable dedicated-worker path.
    return processWorkerRequest(input);
  }
}
