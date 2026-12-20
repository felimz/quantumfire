/// <reference types="vite/client" />

declare const __QF_BUILD_IDENTITY__: import("./utils/buildIdentity").BuildIdentity;
declare const __QF_EXECUTION_ARTIFACT__: string | null;

// Vite ?worker imports resolve to a class constructor that returns a Worker
declare module "*?worker" {
  const workerConstructor: {
    new (): Worker;
  };
  export default workerConstructor;
}
