import type { SimulationParams } from "../types";
import { parameterHash,MODEL_VERSION,SCENARIO_VERSION } from "../utils/scenario";
import { createPathRunner, type SimulationBuffers } from "./simulation";
import { createRng,RNG_VERSION } from "./rng";
import { prepareMarketTape, marketProvenance, type MarketTape } from "./marketTape";
import {BUILD_IDENTITY,ASSUMPTION_SPEC_ID,executionArtifact} from "../utils/buildIdentity";

export interface ReplayOptions { careMode: "expectedCost" | "seeded"; seed: number }

/** Historical markets under the selected projected tax law, not historical tax law. */
export function runMarketReplay(params: SimulationParams, input: MarketTape,
  options: ReplayOptions = { careMode: "expectedCost", seed: 0 }) {
  if (!["expectedCost", "seeded"].includes(options.careMode) || !Number.isInteger(options.seed) || options.seed < 0 || options.seed > 0xffffffff) throw new Error("Invalid replay care mode or seed");
  const tape = prepareMarketTape(input, params.deathAge - params.currentAge);
  const path = createPathRunner(params, { marketTape: tape })<SimulationBuffers>(options.careMode === "expectedCost", undefined, 0, 1, createRng(options.seed));
  return { path, provenance: {
    qualification: "provisional" as const, marketSource: marketProvenance(tape),
    build:BUILD_IDENTITY,calibrationVersion:ASSUMPTION_SPEC_ID,executionArtifact:executionArtifact(),
    modelVersion:MODEL_VERSION,schemaVersion:SCENARIO_VERSION,rngVersion:RNG_VERSION,accountAccessMode:params.accountAccessMode,
    parameterHash: parameterHash(params, 1), seed: options.seed, careMode: options.careMode,
    careDefinition:options.careMode==="expectedCost" ? "Probability-weighted cost at mean onset, not mean stochastic cash flow" : "Seeded independent candidate event and rounded normal onset; horizon-truncated costs",
    projectedBaseTaxYear: params.baseTaxYear,
    taxScope: "Selected projection tax law and calendar; source market years do not select historical tax law",
    accountScope: "Existing account allocation, access, total-return tax drag and care approximations remain unqualified",
  } };
}

function chronologicalHistory(input: MarketTape) {
  const history = prepareMarketTape(input);
  if (!history.periods.length || history.periods.some((period, index) => index > 0 && period.sourceYear !== history.periods[index - 1].sourceYear + 1)) {
    throw new Error("Historical source must have unique consecutive ascending calendar years");
  }
  return history;
}
const validHorizon = (periods: number) => Number.isInteger(periods) && periods >= 1 && periods <= 125;

/** Complete rolling cohorts only. Never pad an incomplete historical horizon. */
export function rollingMarketTapes(input: MarketTape, horizon: number) {
  const history = chronologicalHistory(input);
  if (!validHorizon(horizon) || horizon > history.periods.length) throw new Error("Insufficient historical coverage for the requested horizon");
  const count = history.periods.length - horizon + 1;
  const tapes = Array.from({ length: count }, (_, start) => prepareMarketTape({ ...history,
    id: `${history.id}:cohort:${history.periods[start].sourceYear}-${history.periods[start + horizon - 1].sourceYear}`,
    periods: history.periods.slice(start, start + horizon),
  }, horizon));
  return { tapes, horizon, completeCohorts: count,
    excludedIncompleteStartYears: history.periods.slice(count).map(period => period.sourceYear),
    independentCohorts: false as const };
}

/** Paired joint observations; noncircular full blocks, truncated final sampled block. */
export function sampleMovingBlockTape(input: MarketTape, horizon: number, blockLength: number, seed: number) {
  const history = chronologicalHistory(input);
  if (!validHorizon(horizon) || !Number.isInteger(blockLength) || blockLength < 1 || blockLength > history.periods.length ||
    !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error("Invalid moving-block horizon, length or seed");
  const rng = createRng(seed), sourceIndices: number[] = [], blockStarts: number[] = [];
  const starts = history.periods.length - blockLength + 1;
  while (sourceIndices.length < horizon) {
    const start = Math.floor(rng.next() * starts);
    blockStarts.push(start);
    for (let offset = 0; offset < blockLength && sourceIndices.length < horizon; offset++) sourceIndices.push(start + offset);
  }
  const tape = prepareMarketTape({ ...history,
    id: `${history.id}:moving-block:${blockLength}:${horizon}:${seed}`,
    definition: `${history.definition}; joint noncircular moving blocks; complete source blocks; truncated final sampled block; boundary years have lower inclusion weight`,
    periods: sourceIndices.map(index => history.periods[index]),
  }, horizon);
  return { tape, sourceIndices, blockStarts, blockLength, seed,
    method: "movingBlockNonCircular" as const,
    sourceFirstYear: history.periods[0].sourceYear, sourceLastYear: history.periods.at(-1)!.sourceYear };
}
