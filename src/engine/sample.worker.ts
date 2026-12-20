import type {ChildRequest,ChildResponse} from "./childProtocol";
import {collectMonteCarloSamples,sampleTransferBuffers} from "./monteCarloSamples";
import {assertValidRun,parameterHash} from "../utils/scenario";
import {assertCurrentBuild,BUILD_IDENTITY} from "../utils/buildIdentity";
import {processWorkerRequest} from "./workerProcessor";
self.onmessage=(event:MessageEvent<ChildRequest>)=>{
  const input=event.data;
  try {
    if(input?.type!=="sample_range"){self.postMessage(processWorkerRequest(input));return;}
    assertCurrentBuild(input.buildIdentity);assertValidRun(input.params,input.numSimulations);
    if(!Number.isSafeInteger(input.requestId)||input.requestId<1||parameterHash(input.params,input.numSimulations)!==input.parameterHash||
      !Number.isInteger(input.startPath)||!Number.isInteger(input.rangeCount)||input.startPath<0||input.rangeCount<1||input.startPath+input.rangeCount>input.numSimulations)throw new Error("Invalid child path range");
    const samples=collectMonteCarloSamples(input.params,input.rangeCount,input.seed,input.startPath);
    const result:ChildResponse={type:"samples",requestId:input.requestId,parameterHash:input.parameterHash,samples,buildIdentity:BUILD_IDENTITY};
    self.postMessage(result,{transfer:sampleTransferBuffers(samples)});
  }catch(error){self.postMessage({type:"error",requestId:input?.requestId??-1,parameterHash:input?.parameterHash??"",error:error instanceof Error?error.message:"Child simulation failed"} satisfies ChildResponse);}
};
