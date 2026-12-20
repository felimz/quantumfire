import type { SimulationParams, MonteCarloResult } from "../types";
import type { SimulateRequest, SimulateResponse } from "../engine/workerProtocol";
import { validateInteractiveRun, parameterHash } from "../utils/scenario";
import { applyPlanningAssumptions } from "../utils/planningAssumptions";
import { createWorkerJobController, type JobWorker } from "./workerJobController";
import { assertValidResult } from "../engine/resultContract";
import {BUILD_IDENTITY} from "../utils/buildIdentity";

export type RunWorker = JobWorker<SimulateRequest, SimulateResponse>;
interface RunCallbacks {
  createWorker: () => RunWorker;
  queued: () => void;
  running: (id: number) => void;
  complete: (id: number, result: MonteCarloResult, params: SimulationParams) => void;
  fail: (id: number, error: string) => void;
  cancelled: () => void;
  debounceMs?: number;
  timeoutMs?: number;
}

export function createRunController(callbacks: RunCallbacks) {
  let paramsSnapshot: SimulationParams | null = null;
  let expectedCount = 0, expectedSeed = 0;
  const job = createWorkerJobController<SimulateRequest, SimulateResponse>({
    ...callbacks,
    validate: request => {
      const issues = validateInteractiveRun(request.params, request.numSimulations);
      return issues.length ? issues.map(issue => issue.field + ": " + issue.message).join("; ") : null;
    },
    validateResponse: response => {
      if (response.type !== "result" || !paramsSnapshot) throw new Error("Unexpected simulation response");
      assertValidResult(response.result);
      const result = response.result;
      if (result.simulationsRun !== expectedCount || result.provenance.seed !== expectedSeed ||
        result.provenance.marketSource.kind !== "generated" ||
        result.provenance.accountAccessMode!==paramsSnapshot.accountAccessMode ||
        result.provenance.parameterHash !== response.parameterHash || result.provenance.baseTaxYear !== paramsSnapshot.baseTaxYear ||
        result.provenance.birthYear !== paramsSnapshot.baseTaxYear - paramsSnapshot.currentAge ||
        result.data.length !== paramsSnapshot.deathAge - paramsSnapshot.currentAge + 1 ||
        result.data.some((year, index) => year.age !== paramsSnapshot!.currentAge + index)) throw new Error("Worker result does not match the requested scenario");
    },
    complete: (id, response) => {
      if (response.type !== "result" || !paramsSnapshot) throw new Error("Unexpected simulation response");
      callbacks.complete(id, response.result, paramsSnapshot);
    },
  });
  return {
    queue(params: SimulationParams, count: number, seed = 20261012, immediate = false) {
      paramsSnapshot = structuredClone(applyPlanningAssumptions(params));
      expectedCount = count; expectedSeed = seed;
      job.queue({ type: "simulate", buildIdentity:BUILD_IDENTITY, parameterHash: parameterHash(paramsSnapshot, count), params: paramsSnapshot, numSimulations: count, seed }, immediate);
    },
    cancel: job.cancel,
    dispose: job.dispose,
  };
}
