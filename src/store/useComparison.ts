import { useEffect, useRef, useState } from "react";
import SimulationWorker from "../engine/simulation.worker?worker";
import type { WorkerRequest, WorkerResponse } from "../engine/workerProtocol";
import { BUILD_IDENTITY } from "../plan/buildIdentity";
import { parameterHash } from "../plan/scenario";
import { useSimulationStore } from "./useSimulationStore";
import { createWorkerJobController, type JobWorker } from "./workerJobController";

type Comparison = Exclude<WorkerRequest, { type: "simulate" }>;
type Input = Omit<Comparison, "requestId" | "parameterHash" | "buildIdentity">;
type ComparisonInput = Input &
  (
    | { type: "heatmap_batch"; cells: { x: number; y: number }[] }
    | { type: "market_robustness" | "tax_strategy" }
  );
type Job<T> = { hash: string; result: T | null; error: string | null; running: boolean };

/** A comparison belongs to the source plan and precision that requested it.
 * Do not revive an old result after an edit, cancellation or main run. */
export function useComparison<T>(
  input: ComparisonInput,
  validate: () => void,
  readResult: (response: WorkerResponse) => T,
) {
  const mainBusy = useSimulationStore((s) => s.status === "queued" || s.status === "running");
  const hash = parameterHash(input.params, input.numSimulations);
  const [job, setJob] = useState<Job<T> | null>(null);
  const active = useRef<{ dispose(): void; cancel(): void } | null>(null);

  useEffect(() => {
    setJob(null);
    return () => {
      active.current?.dispose();
      active.current = null;
    };
  }, [hash, mainBusy]);

  function run() {
    if (mainBusy) return;
    active.current?.dispose();
    const controller = createWorkerJobController<Comparison, WorkerResponse>({
      createWorker: () => new SimulationWorker() as JobWorker<Comparison, WorkerResponse>,
      validate: () => {
        validate();
        return null;
      },
      queued: () => setJob({ hash, running: true, result: null, error: null }),
      running: () => {},
      complete: (_, response) => {
        const result = readResult(response);
        setJob({ hash, running: false, result, error: null });
      },
      fail: (_, error) => setJob({ hash, running: false, result: null, error }),
      cancelled: () => setJob(null),
      timeoutMs: input.type === "heatmap_batch" ? 180_000 : 90_000,
    });
    active.current = controller;
    controller.queue({ ...input, parameterHash: hash, buildIdentity: BUILD_IDENTITY }, true);
  }
  return {
    run,
    cancel: () => active.current?.cancel(),
    mainBusy,
    visible: !mainBusy && job?.hash === hash ? job : null,
  };
}
