import { runMonteCarlo } from "./monteCarlo";
import { assertValidRun, parameterHash } from "../utils/scenario";
import type { WorkerRequest, WorkerResponse } from "./workerProtocol";
import {runHeatmap} from "./heatmap";
import {assertCurrentBuild} from "../utils/buildIdentity";
import {runMarketRobustness} from "./marketRobustness";
import {assertValidMarketRobustness} from "./marketRobustnessContract";
import {runTaxStrategyCheck} from "./taxStrategy";
import {assertValidTaxStrategy} from "./taxStrategyContract";

export function validateWorkerRequest(input:unknown):WorkerRequest {
  const raw=input&&typeof input==="object"?input as Record<string,unknown>:{};
  assertCurrentBuild(raw.buildIdentity);
  if(!Number.isSafeInteger(raw.requestId)||Number(raw.requestId)<1||typeof raw.seed!=="number"||!Number.isInteger(raw.seed)||raw.seed<0||raw.seed>0xffffffff)throw new Error("Invalid run identity or random seed");
  assertValidRun(raw.params,raw.numSimulations);
  const request=raw as unknown as WorkerRequest;
  if(raw.parameterHash!==parameterHash(request.params,request.numSimulations))throw new Error("Scenario identity mismatch");
  if(request.type!=="simulate"&&request.type!=="heatmap_batch"&&request.type!=="market_robustness"&&request.type!=="tax_strategy")throw new Error("Invalid or oversized heatmap request");
  if(request.type==="market_robustness")assertValidMarketRobustness(request.params,request.numSimulations,request.seed);
  if(request.type==="tax_strategy")assertValidTaxStrategy(request.params,request.numSimulations,request.seed);
  return request;
}

export function processWorkerRequest(input: unknown): WorkerResponse {
  const raw = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const requestId = typeof raw.requestId === "number" ? raw.requestId : -1;
  const hash = typeof raw.parameterHash === "string" ? raw.parameterHash : "";
  try {
    assertCurrentBuild(raw.buildIdentity);
    if (!Number.isSafeInteger(requestId) || requestId < 1 || typeof raw.seed !== "number" || !Number.isInteger(raw.seed) || raw.seed < 0 || raw.seed > 0xffffffff) {
      throw new Error("Invalid run identity or random seed");
    }
    assertValidRun(raw.params, raw.numSimulations);
    const request = raw as unknown as WorkerRequest;
    if (hash !== parameterHash(request.params, request.numSimulations)) throw new Error("Scenario identity mismatch");
    if (request.type === "simulate") {
      return { type: "result", requestId, parameterHash: hash, result: runMonteCarlo(request.params, request.numSimulations, request.seed) };
    }
    if(request.type==="market_robustness")return {type:"market_robustness",requestId,parameterHash:hash,
      comparison:runMarketRobustness(request.params,request.numSimulations,request.seed)};
    if(request.type==="tax_strategy")return {type:"tax_strategy",requestId,parameterHash:hash,
      comparison:runTaxStrategyCheck(request.params,request.numSimulations,request.seed)};
    if (request.type !== "heatmap_batch") {
      throw new Error("Invalid or oversized heatmap request");
    }
    return {
      type: "heatmap", requestId, parameterHash: hash,
      ...runHeatmap(request.params,request.cells,request.numSimulations,request.seed),
    };
  } catch (error) {
    return { type: "error", requestId, parameterHash: hash, error: error instanceof Error ? error.message : "Simulation failed" };
  }
}
