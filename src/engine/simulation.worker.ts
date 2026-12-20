import { processParallelWorkerRequest } from "./parallelWorkerProcessor";
export type { WorkerRequest, HeatmapBatchRequest, HeatmapCell, HeatmapResult } from "./workerProtocol";

self.onmessage = async (event: MessageEvent<unknown>) => {
  self.postMessage(await processParallelWorkerRequest(event.data));
};
