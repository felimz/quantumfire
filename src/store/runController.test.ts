import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PARAMS } from "../plan/defaults";
import type { MonteCarloResult } from "../types";
import type { SimulateRequest } from "../engine/workerProtocol";
import { createRunController, type RunWorker } from "./runController";
import { runMonteCarlo } from "../engine/monteCarlo";
import { useSimulationStore } from "./useSimulationStore";

class FakeWorker implements RunWorker {
  onmessage: RunWorker["onmessage"] = null;
  onerror: RunWorker["onerror"] = null;
  postMessage = vi.fn<(request: SimulateRequest) => void>();
  terminate = vi.fn();
}
function setup() {
  const workers: FakeWorker[] = [];
  const callbacks = {
    createWorker: vi.fn(() => { const worker = new FakeWorker(); workers.push(worker); return worker; }),
    queued: vi.fn(), running: vi.fn(), complete: vi.fn(), fail: vi.fn(), cancelled: vi.fn(), timeoutMs: 1000,
  };
  return { controller: createRunController(callbacks), callbacks, workers };
}
const result: MonteCarloResult = runMonteCarlo(DEFAULT_PARAMS, 10, 42);
const respond = (worker: FakeWorker) => {
  const request = worker.postMessage.mock.calls[0][0];
  worker.onmessage?.({ data: { type: "result", requestId: request.requestId, parameterHash: request.parameterHash,
    result: runMonteCarlo(request.params, request.numSimulations, request.seed) } });
};

describe("run lifecycle", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it("snapshots nested account history before debounce and preserves the accepted scenario", () => {
    const { controller, callbacks, workers } = setup();
    const params = structuredClone(DEFAULT_PARAMS);
    params.accountHistory.roth.firstVerifiedTaxYear = 2010;
    params.accountHistory.roth.regularContributionBasis = 1000;
    params.accountHistory.roth.conversions = [{ taxYear:2024, taxable:2000, nontaxable:500 }];
    controller.queue(params,10,42);
    params.accountHistory.roth.regularContributionBasis = 9000;
    params.accountHistory.roth.conversions[0].taxable = 8000;
    vi.advanceTimersByTime(250);
    const request = workers[0].postMessage.mock.calls[0][0];
    expect(request.params.accountHistory.roth.regularContributionBasis).toBe(1000);
    expect(request.params.accountHistory.roth.conversions[0].taxable).toBe(2000);
    respond(workers[0]);
    expect(callbacks.fail).not.toHaveBeenCalled();
    expect(callbacks.complete).toHaveBeenCalledOnce();
    expect(callbacks.complete.mock.calls[0][2].accountHistory.roth.regularContributionBasis).toBe(1000);
    expect(callbacks.complete.mock.calls[0][1].scenario.accountHistory.roth.conversions[0].taxable).toBe(2000);
  });
  it("invalidates a previous worker immediately during debounce", () => {
    const { controller, callbacks, workers } = setup();
    controller.queue(DEFAULT_PARAMS, 10, 42, true);
    controller.queue({ ...DEFAULT_PARAMS, salary: 1 }, 10, 42);
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    respond(workers[0]);
    expect(callbacks.complete).not.toHaveBeenCalled();
    vi.advanceTimersByTime(250);
    respond(workers[1]);
    expect(callbacks.complete).toHaveBeenCalledOnce();
    expect(callbacks.complete.mock.calls[0][2].salary).toBe(1);
    expect(workers[1].terminate).toHaveBeenCalledOnce();
  });
  it("ignores mismatched and duplicate responses", () => {
    const { controller, callbacks, workers } = setup();
    controller.queue(DEFAULT_PARAMS, 10, 42, true);
    workers[0].onmessage?.({ data: { type: "result", requestId: 99, parameterHash: "wrong", result } });
    expect(callbacks.complete).not.toHaveBeenCalled();
    respond(workers[0]); respond(workers[0]);
    expect(callbacks.complete).toHaveBeenCalledOnce();
  });
  it("rejects malformed or mismatched result payloads with the right outer request identity", () => {
    for (const invalid of [
      { ...result, successRate: NaN },
      { ...result, simulationsRun: 11 },
      { ...result, provenance: { ...result.provenance, seed: 43 } },
      { ...result, provenance: { ...result.provenance, parameterHash: "wrong" } },
      { ...result, provenance: { ...result.provenance, modelVersion: "annual-account-access-9" } },
      { ...result, provenance: { ...result.provenance, build: { ...result.provenance.build, sourceDigest: "sha256:stale" } } },
      { ...result, provenance: { ...result.provenance, calibrationVersion: "qualified-without-evidence" } },
      { ...result, provenance: { ...result.provenance, qualification: "qualified" as const } },
      { ...result, provenance: { ...result.provenance, marketSource: {
        kind: "suppliedTape" as const, tapeId: "unexpected", sourceVersion: "fixture-v1", definition: "Unexpected tape in ordinary worker response",
        cashDefinition: "assumedDepositInterest" as const, periods: result.data.length - 1, fingerprint: "fnv1a32:12345678",
      } } },
      { ...result, data: result.data.slice(1) },
      { ...result, successInterval: { ...result.successInterval, lower: result.successRate, upper: result.successRate } },
    ]) {
      const { controller, callbacks, workers } = setup();
      controller.queue(DEFAULT_PARAMS, 10, 42, true);
      const request = workers[0].postMessage.mock.calls[0][0];
      workers[0].onmessage?.({ data: { type: "result", requestId: request.requestId, parameterHash: request.parameterHash, result: invalid } });
      expect(callbacks.complete).not.toHaveBeenCalled();
      expect(callbacks.fail).toHaveBeenCalledOnce();
      expect(workers[0].terminate).toHaveBeenCalledOnce();
      controller.dispose();
    }
  });
  it("cleans up on error, timeout, cancellation and disposal", () => {
    const { controller, callbacks, workers } = setup();
    controller.queue(DEFAULT_PARAMS, 10, 42, true);
    workers[0].onerror?.({ message: "crash" });
    expect(callbacks.fail).toHaveBeenLastCalledWith(1, "crash");
    controller.queue(DEFAULT_PARAMS, 10, 42, true);
    vi.advanceTimersByTime(1000);
    expect(callbacks.fail.mock.calls[1][1]).toContain("timed out");
    controller.queue(DEFAULT_PARAMS, 10, 42, true);
    controller.cancel(); respond(workers[2]);
    expect(callbacks.cancelled).toHaveBeenCalledOnce();
    controller.queue(DEFAULT_PARAMS, 10);
    controller.dispose(); vi.runAllTimers();
    expect(workers).toHaveLength(3);
    expect(callbacks.complete).not.toHaveBeenCalled();
  });
  it("reports validation or worker creation errors without a synchronous fallback", () => {
    const { controller, callbacks } = setup();
    controller.queue(DEFAULT_PARAMS, Infinity, 42, true);
    expect(callbacks.createWorker).not.toHaveBeenCalled();
    expect(callbacks.fail.mock.calls[0][1]).toContain("numSimulations");
    callbacks.createWorker.mockImplementation(() => { throw new Error("worker disabled"); });
    controller.queue(DEFAULT_PARAMS, 10, 42, true);
    expect(callbacks.fail.mock.calls[1][1]).toBe("worker disabled");
  });
  it("dispatches the detailed40k boundary and rejects oversized interactive jobs before creating a worker",()=>{
    const {controller,callbacks,workers}=setup();
    controller.queue(DEFAULT_PARAMS,40000,42,true);
    expect(workers[0].postMessage.mock.calls[0][0].numSimulations).toBe(40000);
    controller.queue(DEFAULT_PARAMS,40001,42,true);
    expect(workers).toHaveLength(1);
    expect(workers[0].terminate).toHaveBeenCalledOnce();
    expect(callbacks.fail).toHaveBeenLastCalledWith(2,expect.stringContaining("40,000"));
    controller.dispose();
  });
  it("keeps the accepted store count when an oversized interactive selection is rejected",()=>{
    const initial=useSimulationStore.getState();
    try {
      initial.setNumSimulations(40000);
      expect(useSimulationStore.getState()).toMatchObject({numSimulations:40000,status:"queued"});
      useSimulationStore.getState().setNumSimulations(40001);
      expect(useSimulationStore.getState().numSimulations).toBe(40000);
      expect(useSimulationStore.getState().validationIssues).toEqual([{field:"numSimulations",message:expect.stringContaining("40,000")}]);
    } finally { useSimulationStore.setState(initial,true); }
  });
  it("allows completion to schedule the next scenario without cancelling it", () => {
    const { controller, callbacks, workers } = setup();
    callbacks.complete.mockImplementationOnce(() => controller.queue({ ...DEFAULT_PARAMS, salary: 1 }, 10));
    controller.queue(DEFAULT_PARAMS, 10, 42, true);
    respond(workers[0]);
    vi.advanceTimersByTime(250);
    expect(workers).toHaveLength(2);
    respond(workers[1]);
    expect(callbacks.complete).toHaveBeenCalledTimes(2);
  });
});
