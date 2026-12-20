/** Bounded owned child workers. Any partial failure closes all before fallback. */
export const MAX_SAMPLE_WORKERS=8;
export interface PoolWorker<Request,Response> {
  onmessage:((event:{data:Response})=>void)|null;
  onerror:((event:{message:string})=>void)|null;
  postMessage(request:Request):void;
  terminate():void;
}
export function runWorkerPair<Request,Response>(requests:readonly Request[],createWorker:()=>PoolWorker<Request,Response>,
  validate:(response:Response,index:number)=>void,timeoutMs=120000):Promise<Response[]> {
  if(requests.length!==2)return Promise.reject(new Error("Worker pool requires two bounded requests"));
  return runWorkerPool(requests,createWorker,validate,timeoutMs);
}
export function runWorkerPool<Request,Response>(requests:readonly Request[],createWorker:()=>PoolWorker<Request,Response>,
  validate:(response:Response,index:number)=>void,timeoutMs=120000):Promise<Response[]> {
  if(requests.length<2||requests.length>MAX_SAMPLE_WORKERS)return Promise.reject(new Error("Worker pool requires 2 to 8 bounded requests"));
  return new Promise((resolve,reject)=>{
    const workers:PoolWorker<Request,Response>[]=[],results:Response[]=[],completed=new Set<number>();let settled=false;
    const close=()=>{for(const worker of workers){worker.onmessage=null;worker.onerror=null;worker.terminate();}clearTimeout(watchdog);};
    const fail=(error:unknown)=>{if(settled)return;settled=true;close();reject(error instanceof Error?error:new Error(String(error)));};
    const watchdog=setTimeout(()=>fail(new Error("Child simulation workers timed out")),timeoutMs);
    try {
      for(let index=0;index<requests.length;index++){
        if(settled)break;
        const worker=createWorker();workers.push(worker);
        worker.onerror=event=>fail(new Error(event.message||"Child simulation worker failed"));
        worker.onmessage=event=>{
          if(settled||completed.has(index))return;
          try {validate(event.data,index);}catch(error){fail(error);return;}
          results[index]=event.data;completed.add(index);
          if(completed.size===requests.length){settled=true;close();resolve(results);}
        };
        worker.postMessage(requests[index]);
      }
    }catch(error){fail(error);}
  });
}
