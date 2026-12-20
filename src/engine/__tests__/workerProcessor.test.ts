import { describe, it, expect, vi } from "vitest";
import * as monteCarlo from "../monteCarlo";
import * as heatmap from "../heatmap";
import { DEFAULT_PARAMS } from "../../plan/defaults";
import { parameterHash } from "../../plan/scenario";
import { processWorkerRequest } from "../workerProcessor";
import {BUILD_IDENTITY} from "../../plan/buildIdentity";
const request = { type: "simulate", buildIdentity:BUILD_IDENTITY, requestId: 1, parameterHash: parameterHash(DEFAULT_PARAMS, 10), params: DEFAULT_PARAMS, numSimulations: 10, seed: 42 };
describe("worker protocol", () => {
  it("rejects another app build before running any simulation or heatmap",()=>{
    const simulation=vi.spyOn(monteCarlo,"runMonteCarlo"),map=vi.spyOn(heatmap,"runHeatmap");
    for(const type of ["simulate","heatmap_batch"]) {
      const response=processWorkerRequest({...request,type,cells:[{x:.4,y:.04}],buildIdentity:{...BUILD_IDENTITY,sourceDigest:"sha256:stale"}});
      expect(response).toMatchObject({type:"error",error:"Result source/build identity does not match this application"});
    }
    expect(simulation).not.toHaveBeenCalled();expect(map).not.toHaveBeenCalled();
    simulation.mockRestore();map.mockRestore();
  });
  it("returns errors for untrusted invalid messages", () => {
    for (const invalid of [null, {}, { ...request, seed: -1 }, { ...request, type: "unknown" }, { ...request, parameterHash: "wrong" }, { ...request, params: { ...DEFAULT_PARAMS, salary: Infinity } }]) {
      expect(processWorkerRequest(invalid).type).toBe("error");
    }
  });
  it("replays a request with the same seed and preserves its identity", () => {
    const first = processWorkerRequest(request);
    expect(first).toEqual(processWorkerRequest(request));
    expect(first).toMatchObject({ type: "result", requestId: 1, parameterHash: request.parameterHash });
  });
  it("validates every heatmap cell and enforces a bounded batch", () => {
    expect(processWorkerRequest({ ...request, type: "heatmap_batch", cells: [{ x: 0.4, y: 0.04 }, { x: Infinity, y: 0.04 }] }).type).toBe("error");
    expect(processWorkerRequest({ ...request, type: "heatmap_batch", cells: Array.from({ length: 101 }, () => ({ x: 0, y: 0.04 })) }).type).toBe("error");
  });
  it("returns mortality-weighted success and frontier status without intervals or plan deltas", () => {
    const response = processWorkerRequest({ ...request, type: "heatmap_batch", cells: [{ x: 0.4, y: 0.04 }] });
    expect(response.type).toBe("heatmap");
    if (response.type !== "heatmap") throw new Error("Expected heatmap result");
    const [cell] = response.data;
    expect(cell.simulationsRun).toBe(10);
    expect(cell.value).toBeGreaterThanOrEqual(0);expect(cell.value).toBeLessThanOrEqual(100);
    expect(cell.value).toBe(cell.mortalityWeightedSuccessRate);expect(cell.pareto).toBe(true);
    expect(response.metadata.metric).toBe("mortalityWeightedSuccess");
    expect(cell).not.toHaveProperty("successInterval");expect(cell).not.toHaveProperty("pairedDifference");
    expect(response.metadata).not.toHaveProperty("referenceSuccesses");
  });
});
