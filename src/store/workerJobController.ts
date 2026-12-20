export interface JobIdentity { requestId: number; parameterHash: string }
export interface JobWorker<Request, Response> {
  onmessage: ((event: { data: Response }) => void) | null;
  onerror: ((event: { message: string }) => void) | null;
  postMessage(request: Request): void;
  terminate(): void;
}
interface JobCallbacks<Request, Response> {
  createWorker: () => JobWorker<Request, Response>;
  validate: (request: Request) => string | null;
  queued: () => void;
  running: (id: number) => void;
  complete: (id: number, response: Response) => void;
  validateResponse?: (response: Response) => void;
  fail: (id: number, error: string) => void;
  cancelled: () => void;
  debounceMs?: number;
  timeoutMs?: number;
}

/** Shared scheduler for simulations and comparisons. Invalidation always precedes debounce. */
export function createWorkerJobController<Request extends JobIdentity, Response extends JobIdentity & { type: string }>(callbacks: JobCallbacks<Request, Response>) {
  let revision = 0;
  let disposed = false;
  let worker: JobWorker<Request, Response> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let watchdog: ReturnType<typeof setTimeout> | null = null;
  const clear = () => {
    if (timer) clearTimeout(timer);
    if (watchdog) clearTimeout(watchdog);
    timer = watchdog = null;
    worker?.terminate();
    worker = null;
  };
  return {
    queue(input: Omit<Request, "requestId">, immediate = false) {
      if (disposed) return;
      const id = ++revision;
      clear();
      const request = { ...input, requestId: id } as Request;
      callbacks.queued();
      const dispatch = () => {
        timer = null;
        if (disposed || id !== revision) return;
        callbacks.running(id);
        const fail = (message: string) => {
          if (disposed || id !== revision) return;
          ++revision;
          clear();
          callbacks.fail(id, message);
        };
        try {
          const validationError = callbacks.validate(request);
          if (validationError) { fail(validationError); return; }
          worker = callbacks.createWorker();
          worker.onmessage = ({ data }) => {
            if (disposed || id !== revision || !data || data.requestId !== id || data.parameterHash !== request.parameterHash) return;
            if (data.type === "error") { fail((data as Response & { error: string }).error); return; }
            try {
              callbacks.validateResponse?.(data);
            } catch (error) { fail(error instanceof Error ? error.message : "Invalid worker result"); }
            if (id !== revision) return;
            const completedRevision = ++revision;
            clear();
            try { callbacks.complete(id, data); }
            catch (error) {
              if (revision === completedRevision) callbacks.fail(id, error instanceof Error ? error.message : "Could not accept worker result");
            }
          };
          worker.onerror = event => fail(event.message || "Simulation worker failed. Retry the run.");
          watchdog = setTimeout(() => fail("Simulation timed out. Reduce the path count or retry."), callbacks.timeoutMs ?? 120_000);
          worker.postMessage(request);
        } catch (error) { fail(error instanceof Error ? error.message : "Web Workers are unavailable. Enable them and retry."); }
      };
      if (immediate) dispatch();
      else timer = setTimeout(dispatch, callbacks.debounceMs ?? 250);
    },
    cancel() { ++revision; clear(); callbacks.cancelled(); },
    dispose() { disposed = true; ++revision; clear(); },
  };
}
