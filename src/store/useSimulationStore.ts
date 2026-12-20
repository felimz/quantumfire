import { create } from "zustand";
import type { SimulationParams, MonteCarloResult } from "../types";
import { getParamsFromUrl, updateUrlWithParams } from "../utils/url";
import { validateInteractiveRun, type ValidationIssue } from "../plan/scenario";
import { DEFAULT_PARAMS, INTERACTIVE_SIMULATION_COUNTS } from "../plan/defaults";
import { AVERAGE_AMERICAN_PARAMS } from "./demoProfile";
import { freezeScenario } from "../plan/accountHistory";
import { applyPlanningAssumptions } from "../plan/planningAssumptions";

export type RunStatus = "queued" | "running" | "ready" | "error" | "cancelled";
export interface SimulationState {
  params: SimulationParams;
  results: MonteCarloResult | null;
  resultParams: SimulationParams | null;
  status: RunStatus;
  error: string | null;
  validationIssues: ValidationIssue[];
  migrationNotice: string | null;
  requestId: number;
  isSimulating: boolean;
  numSimulations: number;
  isDemoMode: boolean;
  savedUserParams: SimulationParams | null;
  updateParam: <K extends keyof SimulationParams>(key: K, value: SimulationParams[K]) => void;
  updateParams: (values: Partial<SimulationParams>) => void;
  updateStrategy: (strategy: SimulationParams["withdrawalStrategy"]) => void;
  setNumSimulations: (num: number) => void;
  toggleDemoMode: () => void;
  resetDefaults: () => void;
  retry: () => void;
  retryToken: number;
  markQueued: () => void;
  markRunning: (requestId: number) => void;
  completeRun: (requestId: number, results: MonteCarloResult, params: SimulationParams) => void;
  failRun: (requestId: number, error: string) => void;
  cancelRun: () => void;
}

const initial = getParamsFromUrl();
const initialParams = freezeScenario(applyPlanningAssumptions(initial.isDemoMode ? { ...initial.params, ...AVERAGE_AMERICAN_PARAMS } : initial.params));
const pending = { status: "queued" as const, isSimulating: true, error: null, validationIssues: [] };

export const useSimulationStore = create<SimulationState>((set, get) => ({
  params: initialParams,
  results: null,
  resultParams: null,
  status: initial.issues.length ? "error" : "queued",
  error: initial.issues.length ? "The scenario link contains invalid inputs. Reset defaults to recover." : null,
  validationIssues: initial.issues,
  migrationNotice: initial.migrationNotice,
  requestId: 0,
  isSimulating: !initial.issues.length,
  numSimulations: INTERACTIVE_SIMULATION_COUNTS[0],
  isDemoMode: initial.isDemoMode,
  savedUserParams: initial.isDemoMode ? { ...DEFAULT_PARAMS } : null,
  retryToken: 0,

  updateParam: (key, value) => get().updateParams({[key]:value}),
  updateParams: values => {
    const state = get();
    const candidate = applyPlanningAssumptions({ ...state.params, ...values });
    const issues = validateInteractiveRun(candidate, state.numSimulations);
    if (issues.length) { set({ validationIssues: issues }); return; }
    const params=freezeScenario(candidate);
    updateUrlWithParams(params);
    set({ ...pending, params, isDemoMode: false, savedUserParams: null });
  },
  updateStrategy: strategy => get().updateParam("withdrawalStrategy", strategy),
  setNumSimulations: numSimulations => {
    const issues = validateInteractiveRun(get().params, numSimulations);
    if (issues.length) { set({ validationIssues: issues }); return; }
    set({ ...pending, numSimulations });
  },
  toggleDemoMode: () => {
    const state = get();
    const isDemoMode = !state.isDemoMode;
    const params = freezeScenario(applyPlanningAssumptions(isDemoMode
      ? { ...state.params, ...AVERAGE_AMERICAN_PARAMS,accountHistory:structuredClone(DEFAULT_PARAMS.accountHistory) }
      : { ...(state.savedUserParams ?? DEFAULT_PARAMS) }));
    const issues = validateInteractiveRun(params, state.numSimulations);
    if (issues.length) { set({ validationIssues: issues }); return; }
    updateUrlWithParams(params, isDemoMode);
    set({ ...pending, params, isDemoMode, savedUserParams: isDemoMode ? state.params : null });
  },
  resetDefaults: () => {
    const params = freezeScenario(applyPlanningAssumptions(structuredClone(DEFAULT_PARAMS)));
    updateUrlWithParams(params);
    set({ ...pending, params, isDemoMode: false, savedUserParams: null, migrationNotice: null });
  },
  retry: () => set(state => ({ ...pending, retryToken: state.retryToken + 1 })),
  markQueued: () => set(pending),
  markRunning: requestId => set({ requestId, status: "running", isSimulating: true, error: null }),
  completeRun: (requestId, results, resultParams) => {
    if (requestId === get().requestId) set({ results, resultParams, status: "ready", isSimulating: false, error: null });
  },
  failRun: (requestId, error) => {
    if (requestId === get().requestId) set({ status: "error", isSimulating: false, error });
  },
  cancelRun: () => set({ status: "cancelled", isSimulating: false, error: null }),
}));
