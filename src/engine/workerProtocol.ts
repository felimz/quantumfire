import type { MonteCarloResult, SimulationParams } from "../types";

export interface SimulateRequest {
  type: "simulate";
  requestId: number;
  parameterHash: string;
  params: SimulationParams;
  numSimulations: number;
  seed: number;
  buildIdentity: MonteCarloResult["provenance"]["build"];
}
export interface RunFailure { type: "error"; requestId: number; parameterHash: string; error: string }
export interface SimulateResult { type: "result"; requestId: number; parameterHash: string; result: MonteCarloResult }
export type SimulateResponse = SimulateResult | RunFailure;
export interface HeatmapCell {
  x: number; y: number; value: number;
  mortalityWeightedSuccessRate:number;
  pareto:boolean;
  simulationsRun: number;
  parameterHash:string;
}
export interface HeatmapMetadata {
  version:2;metric:"mortalityWeightedSuccess";survivalReferenceId:string;modelVersion:string;schemaVersion:number;rngVersion:string;seed:number;
  calibrationVersion:string;build:MonteCarloResult["provenance"]["build"];executionArtifact:string|null;
  sourceHash:string;simulationsRun:number;
  spendingAxis:SimulationParams["withdrawalStrategy"];spendingPolicy:SimulationParams["spendingPolicy"];
  allocation:"glidepath"|"static";
}
export interface HeatmapBatchRequest {
  type: "heatmap_batch";
  requestId: number;
  parameterHash: string;
  params: SimulationParams;
  cells: { x: number; y: number }[];
  numSimulations: number;
  seed: number;
  buildIdentity: MonteCarloResult["provenance"]["build"];
}
export interface HeatmapResult { type: "heatmap"; requestId: number; parameterHash: string; data: HeatmapCell[];metadata:HeatmapMetadata }
export interface MarketRobustnessRequest extends Omit<SimulateRequest,"type"> { type:"market_robustness" }
export interface MarketRobustnessResult {
  type:"market_robustness";requestId:number;parameterHash:string;comparison:import("./marketRobustnessContract").MarketRobustnessComparison;
}
export interface TaxStrategyRequest extends Omit<SimulateRequest,"type"> {type:"tax_strategy"}
export interface TaxStrategyResult {type:"tax_strategy";requestId:number;parameterHash:string;comparison:import("./taxStrategyContract").TaxStrategyComparison}
export type WorkerRequest = SimulateRequest | HeatmapBatchRequest | MarketRobustnessRequest | TaxStrategyRequest;
export type WorkerResponse = SimulateResponse | HeatmapResult | MarketRobustnessResult | TaxStrategyResult;
