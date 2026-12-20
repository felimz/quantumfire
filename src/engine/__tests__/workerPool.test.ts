import {describe,it,expect,vi,afterEach} from "vitest";
import {runWorkerPair,runWorkerPool,type PoolWorker} from "../workerPool";
type Response={id:number};
class FakeWorker implements PoolWorker<number,Response>{
  onmessage:((event:{data:Response})=>void)|null=null;onerror:((event:{message:string})=>void)|null=null;
  terminate=vi.fn();postMessage=vi.fn();
}
afterEach(()=>vi.useRealTimers());
describe("bounded child worker lifecycle",()=>{
  it.each([4,8])("keeps %i child results ordered and closes every worker",async count=>{
    const workers=Array.from({length:count},()=>new FakeWorker());let next=0;
    const pending=runWorkerPool(workers.map((_,i)=>i),()=>workers[next++],(response,index)=>{if(response.id!==index)throw new Error("Wrong child");});
    for(let i=count-1;i>=0;i--)workers[i].onmessage!({data:{id:i}});
    expect(await pending).toEqual(workers.map((_,id)=>({id})));
    for(const worker of workers){expect(worker.terminate).toHaveBeenCalledOnce();expect(worker.onmessage).toBeNull();}
  });
  it("bounds the pool and closes all seven created workers if the eighth fails",async()=>{
    const workers=Array.from({length:7},()=>new FakeWorker());let next=0;
    await expect(runWorkerPool(Array.from({length:8},(_,i)=>i),()=>{if(next===7)throw new Error("Unavailable child");return workers[next++];},()=>{})).rejects.toThrow("Unavailable child");
    for(const worker of workers)expect(worker.terminate).toHaveBeenCalledOnce();
    await expect(runWorkerPool([0],()=>new FakeWorker(),()=>{})).rejects.toThrow("bounded");
    await expect(runWorkerPool(Array(9).fill(0),()=>new FakeWorker(),()=>{})).rejects.toThrow("bounded");
  });
  it("keeps request order, ignores duplicates and closes both after completion",async()=>{
    const a=new FakeWorker(),b=new FakeWorker(),workers=[a,b];
    const result=runWorkerPair([0,1],()=>workers.shift()!,(response,index)=>{if(response.id!==index)throw new Error("Wrong child");});
    b.onmessage!({data:{id:1}});b.onmessage!({data:{id:1}});a.onmessage!({data:{id:0}});
    expect(await result).toEqual([{id:0},{id:1}]);expect(a.terminate).toHaveBeenCalledOnce();expect(b.terminate).toHaveBeenCalledOnce();
    expect(a.onmessage).toBeNull();expect(b.onerror).toBeNull();
  });
  it("releases a partially created pool before rejecting for fallback",async()=>{
    const worker=new FakeWorker();let creates=0;
    await expect(runWorkerPair([0,1],()=>{if(creates++)throw new Error("Unavailable child");return worker;},()=>{})).rejects.toThrow("Unavailable child");
    expect(worker.terminate).toHaveBeenCalledOnce();expect(worker.onmessage).toBeNull();
  });
  it("closes both on child errors, invalid responses and timeout",async()=>{
    vi.useFakeTimers();
    for(const failure of ["error","invalid","timeout"]){
      const a=new FakeWorker(),b=new FakeWorker(),workers=[a,b];
      const pending=runWorkerPair([0,1],()=>workers.shift()!,()=>{if(failure==="invalid")throw new Error("Invalid result");},100);
      const rejection=expect(pending).rejects.toThrow();
      if(failure==="error")b.onerror!({message:"Crashed"});
      else if(failure==="invalid")a.onmessage!({data:{id:99}});
      else await vi.advanceTimersByTimeAsync(100);
      await rejection;expect(a.terminate).toHaveBeenCalledOnce();expect(b.terminate).toHaveBeenCalledOnce();
    }
  });
});
