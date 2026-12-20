/**
 * Barrel export for the simulation engine.
 */

export { gaussianRandom, getMarketFactor, getGeometricRate } from "./math";
export { getRMDDivisor, getRMDStartAge } from "./rmd";
export { fullRetirementAgeMonths, retiredWorkerFactor } from "./socialSecurity";
export { runPath } from "./simulation";
export type { PathResult } from "./simulation";
export { runMonteCarlo } from "./monteCarlo";
export { runMarketReplay, rollingMarketTapes, sampleMovingBlockTape } from "./replay";
export type { MarketTape, AnnualMarketObservation, MarketProvenance } from "./marketTape";
export * from "./constants";
