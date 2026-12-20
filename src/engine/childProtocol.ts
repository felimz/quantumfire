import type {SimulateRequest,HeatmapBatchRequest,HeatmapResult,RunFailure} from "./workerProtocol";
import type {MonteCarloSamples} from "./monteCarloSamples";
export interface SampleRangeRequest extends Omit<SimulateRequest,"type"> {type:"sample_range";startPath:number;rangeCount:number}
export type ChildRequest=SampleRangeRequest|HeatmapBatchRequest;
export interface SampleRangeResult {type:"samples";requestId:number;parameterHash:string;samples:MonteCarloSamples;buildIdentity:SimulateRequest["buildIdentity"]}
export type ChildResponse=SampleRangeResult|HeatmapResult|RunFailure;
