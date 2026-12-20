import {describe,it,expect,vi,afterEach} from "vitest";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import {BUILD_IDENTITY} from "../../plan/buildIdentity";
import {parameterHash} from "../../plan/scenario";
import {processParallelWorkerRequest,simulationWorkerCount,parallelRunBytes} from "../parallelWorkerProcessor";
import {MAX_RUN_BYTES} from "../../plan/scenario";
import {processWorkerRequest} from "../workerProcessor";
import {collectMonteCarloSamples} from "../monteCarloSamples";
import type {ChildRequest,ChildResponse} from "../childProtocol";
const instances:FakeChild[]=[];let failCreation=-1,invalid=false;
class FakeChild {
  onmessage:((event:{data:ChildResponse})=>void)|null=null;onerror:((event:{message:string})=>void)|null=null;
  terminate=vi.fn();
  constructor(){if(instances.length===failCreation)throw new Error("Child unavailable");instances.push(this);}
  postMessage(request:ChildRequest){queueMicrotask(()=>{
    if(request.type==="heatmap_batch"){this.onmessage?.({data:processWorkerRequest(request) as ChildResponse});return;}
    const samples=collectMonteCarloSamples(request.params,request.rangeCount,request.seed,request.startPath);
    this.onmessage?.({data:{type:"samples",requestId:request.requestId,parameterHash:invalid?"stale":request.parameterHash,samples,buildIdentity:BUILD_IDENTITY}});
  });}
}
afterEach(()=>{vi.unstubAllGlobals();instances.length=0;failCreation=-1;invalid=false;});
const request=()=>{const params={...DEFAULT_PARAMS,deathAge:DEFAULT_PARAMS.currentAge};return {type:"simulate" as const,
  requestId:1,buildIdentity:BUILD_IDENTITY,params,numSimulations:10000,seed:42,parameterHash:parameterHash(params,10000)};};
function enable(){vi.stubGlobal("Worker",FakeChild);vi.stubGlobal("navigator",{hardwareConcurrency:8});}
describe("parallel coordinator and serial recovery",()=>{
  it("recomputes the frontier over both heatmap chunks",async()=>{
    enable();const params={...DEFAULT_PARAMS,currentAge:65,retirementAge:65,deathAge:65,withdrawalStrategy:"percentage" as const};
    const input={type:"heatmap_batch" as const,requestId:1,buildIdentity:BUILD_IDENTITY,params,numSimulations:5,seed:42,parameterHash:parameterHash(params,5),cells:[{x:0,y:.025},{x:.7,y:.025},{x:0,y:.055},{x:.7,y:.055}]};
    const result=await processParallelWorkerRequest(input);
    expect(result).toEqual(processWorkerRequest(input));expect(instances).toHaveLength(2);
    if(result.type!=="heatmap")throw new Error("Expected heatmap");
    expect(result.data.map(cell=>cell.pareto)).toEqual([false,false,true,true]);
  });
  it("scales with supported counts and cores while bounding aggregate memory",()=>{
    expect([5000,10000,20000,40000].map(count=>simulationWorkerCount(DEFAULT_PARAMS,count,16))).toEqual([2,4,8,8]);
    expect(simulationWorkerCount(DEFAULT_PARAMS,5000,2)).toBe(1);
    expect(simulationWorkerCount(DEFAULT_PARAMS,40000,2)).toBe(2);
    expect(simulationWorkerCount(DEFAULT_PARAMS,40000,4)).toBe(3);
    expect(simulationWorkerCount(DEFAULT_PARAMS,40000,1)).toBe(1);
    expect(simulationWorkerCount(DEFAULT_PARAMS,40000,NaN)).toBe(1);
    const long={...DEFAULT_PARAMS,currentAge:0,deathAge:125};
    const workers=simulationWorkerCount(long,100000,16);
    expect(workers).toBeLessThan(8);if(workers>1)expect(parallelRunBytes(long,100000,workers)).toBeLessThanOrEqual(MAX_RUN_BYTES);
  });
  it.each([20000,40000])("merges %i paths exactly and terminates every child",async count=>{
    enable();vi.stubGlobal("navigator",{hardwareConcurrency:16});
    const input={...request(),numSimulations:count,parameterHash:parameterHash(request().params,count)};
    expect(await processParallelWorkerRequest(input)).toEqual(processWorkerRequest(input));
    expect(instances).toHaveLength(8);for(const child of instances)expect(child.terminate).toHaveBeenCalledOnce();
  });
  it("aggregates original path IDs exactly and terminates every child",async()=>{
    enable();const input=request();
    expect(await processParallelWorkerRequest(input)).toEqual(processWorkerRequest(input));
    expect(instances).toHaveLength(4);for(const child of instances)expect(child.terminate).toHaveBeenCalledOnce();
  });
  it.each(["partialCreation","invalidResponse"])("closes %s children before exact serial fallback",async failure=>{
    enable();if(failure==="partialCreation")failCreation=1;else invalid=true;
    const input=request();expect(await processParallelWorkerRequest(input)).toEqual(processWorkerRequest(input));
    expect(instances).toHaveLength(failure==="partialCreation"?1:4);for(const child of instances)expect(child.terminate).toHaveBeenCalledOnce();
  });
  it("rejects invalid input before creating any child",async()=>{
    enable();expect((await processParallelWorkerRequest({...request(),numSimulations:100001})).type).toBe("error");
    expect(instances).toHaveLength(0);
  });
});
