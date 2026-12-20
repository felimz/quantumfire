/** Public entry for a provenance-bound, browser-free replay build. */
export {runMonteCarlo,regenerateSelectedPath} from "./monteCarlo";
export {runHeatmap} from "./heatmap";
export {runMarketReplay,rollingMarketTapes,sampleMovingBlockTape} from "./replay";
export {assertValidResult} from "./resultContract";
export {baselineProjectionCsv,baselineProjectionRows} from "../utils/projectionExport";
export {DEFAULT_PARAMS} from "../plan/defaults";
export {MODEL_VERSION,SCENARIO_VERSION,parameterHash,validateScenario} from "../plan/scenario";
export {BUILD_IDENTITY,ASSUMPTION_SPEC_ID} from "../plan/buildIdentity";
export {runMarketRobustness} from "./marketRobustness";
export {marketRobustnessScenarios,assertMarketRobustnessComparison} from "./marketRobustnessContract";
export {PLANNING_MARKET_MODEL} from "./planningModel";
export {runTaxStrategyCheck} from "./taxStrategy";
export {taxStrategyScenarios,taxStrategyPatch,assertTaxStrategyComparison,ANNUAL_MATERIALITY} from "./taxStrategyContract";
