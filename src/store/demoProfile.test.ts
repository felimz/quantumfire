import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_PARAMS } from "../plan/defaults";
import { parseScenarioQuery } from "../utils/url";
import { AVERAGE_AMERICAN_PARAMS } from "./demoProfile";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("opens a demo link with the demo profile and no private plan to restore", async () => {
  const search = "?demoMode=true&salary=100000";
  vi.stubGlobal("window", { location: { search }, history: { replaceState: vi.fn() } });
  expect(parseScenarioQuery(search)).toMatchObject({
    isDemoMode: true, params: { salary: 100_000 }, issues: [],
  });
  const { useSimulationStore } = await import("./useSimulationStore");
  expect(useSimulationStore.getState().params.salary).toBe(AVERAGE_AMERICAN_PARAMS.salary);
  useSimulationStore.getState().toggleDemoMode();
  expect(useSimulationStore.getState().params.salary).toBe(DEFAULT_PARAMS.salary);
});

it("restores the active user's plan when switching the demo off in the same session", async () => {
  const { useSimulationStore } = await import("./useSimulationStore");
  const { updateParam, toggleDemoMode } = useSimulationStore.getState();
  updateParam("salary", 123_456);
  const plan = useSimulationStore.getState().params;
  expect(plan.salary).toBe(123_456);
  toggleDemoMode();
  expect(useSimulationStore.getState().isDemoMode).toBe(true);
  expect(useSimulationStore.getState().params.salary).toBe(AVERAGE_AMERICAN_PARAMS.salary);
  toggleDemoMode();
  expect(useSimulationStore.getState().params).toEqual(plan);
});
