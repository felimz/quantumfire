import { useSimulationStore } from "./useSimulationStore";
import SimulationWorker from "../engine/simulation.worker?worker";
import { createRunController, type RunWorker } from "./runController";

let cleanup: (() => void) | null = null;

export function initSimulationCoordinator(): () => void {
  cleanup?.();
  if (typeof window === "undefined") return () => {};
  const state = () => useSimulationStore.getState();
  const controller = createRunController({
    createWorker: () => new SimulationWorker() as unknown as RunWorker,
    queued: () => state().markQueued(),
    running: id => state().markRunning(id),
    complete: (id, result, params) => state().completeRun(id, result, params),
    fail: (id, error) => state().failRun(id, error),
    cancelled: () => state().cancelRun(),
  });
  const initial = state();
  if (!initial.validationIssues.length) controller.queue(initial.params, initial.numSimulations, undefined, true);
  const unsubscribe = useSimulationStore.subscribe((next, previous) => {
    if (next.params !== previous.params || next.numSimulations !== previous.numSimulations || next.retryToken !== previous.retryToken) {
      controller.queue(next.params, next.numSimulations);
    }
    if (next.status === "cancelled" && previous.status !== "cancelled") controller.cancel();
  });
  const dispose = () => { unsubscribe(); controller.dispose(); if (cleanup === dispose) cleanup = null; };
  cleanup = dispose;
  return dispose;
}
