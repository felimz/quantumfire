import type { SimulationParams } from "../types";
import type { PathRandomStreams } from "./rng";
import type { AnnualMarketObservation } from "./marketTape";
import { gaussianRandom, poissonRandom, getGeometricRate } from "./math";
import { generateCorrelatedShocks2D } from "./dependence";
import { jointCorrelationFactor, correlateJointNormals, stationaryLogInflationMean } from "./jointMarket";

/** Prepare coefficients once per runner. Reset only path-dependent inflation and scratch space. */
export function prepareMarket(params: SimulationParams, random: PathRandomStreams) {
  const {
    meanReturn,
    volatility: deferredEqVol,
    stochasticInflationEnabled,
    inflationRate,
    inflationReversionSpeed,
    inflationVolatility,
    jumpDiffusionEnabled,
    jumpIntensity,
    jumpMean,
    jumpVol,
    copulaEnabled,
    copulaTheta,
    bondMeanReturn,
    bondVolatility,
  } = params;
  const detDeferredEqFactor = getGeometricRate(
    meanReturn,
    deferredEqVol,
    jumpDiffusionEnabled ? jumpIntensity : 0,
    jumpMean,
    jumpVol,
  );
  const detBondFactor = getGeometricRate(bondMeanReturn, bondVolatility);
  const compensator =
    jumpDiffusionEnabled && jumpIntensity > 0
      ? jumpIntensity * (Math.exp(jumpMean + 0.5 * jumpVol * jumpVol) - 1)
      : 0;
  const driftDeferredEq = Math.log(1 + meanReturn) - compensator - 0.5 * (deferredEqVol * deferredEqVol);
  const driftBond = Math.log(1 + bondMeanReturn) - 0.5 * (bondVolatility * bondVolatility);
  const jointFactor = copulaEnabled
    ? undefined
    : jointCorrelationFactor(
        params.stockBondCorrelation,
        params.stockInflationCorrelation,
        params.bondInflationCorrelation,
      );
  const logInflationMean = stochasticInflationEnabled
    ? stationaryLogInflationMean(inflationRate, inflationReversionSpeed, inflationVolatility)
    : 0;
  const initialLogInflation = Math.log1p(inflationRate);
  const scratch = new Float64Array(3);
  let copulaBuffer: Float64Array = scratch;
  let jointBuffer: Float64Array = scratch;
  const state = { logInflation: initialLogInflation, inflationRate, equityFactor: 1, bondFactor: 1 };

  function restart(buffer?: Float64Array) {
    state.logInflation = initialLogInflation;
    copulaBuffer = buffer ?? scratch;
    jointBuffer = copulaBuffer.length >= 3 ? copulaBuffer : scratch;
  }

  // The result is valid until the next step. No per-year market object is allocated.
  function advance(year: number, isDeterministic: boolean, suppliedMarket?: AnnualMarketObservation) {
    if (!isDeterministic && !suppliedMarket) random.prepareYear(year);
    let zEquity = 0,
      zBond = 0,
      zInflation = 0;
    if (!isDeterministic && !suppliedMarket) {
      zInflation = gaussianRandom(0, 1, random.inflation);
      if (jointFactor) {
        // Component draws do not depend on whether inflation/care is enabled.
        // A policy toggle cannot change an unrelated equity/bond sequence.
        correlateJointNormals(
          jointFactor,
          gaussianRandom(0, 1, random.diffusion),
          gaussianRandom(0, 1, random.diffusion),
          zInflation,
          jointBuffer,
        );
        zEquity = jointBuffer[0];
        zBond = jointBuffer[1];
        zInflation = jointBuffer[2];
      } else {
        generateCorrelatedShocks2D(copulaTheta, random.copula, copulaBuffer);
        zEquity = copulaBuffer[0];
        zBond = copulaBuffer[1];
      }
    }
    if (suppliedMarket) {
      state.inflationRate = suppliedMarket.inflationRate;
    } else if (isDeterministic || !stochasticInflationEnabled) {
      state.inflationRate = inflationRate;
    } else {
      state.logInflation =
        logInflationMean +
        (1 - inflationReversionSpeed) * (state.logInflation - logInflationMean) +
        inflationVolatility * zInflation;
      state.inflationRate = Math.expm1(state.logInflation);
    }

    // Discrete Jump Component (drawn once per period across all equity buckets)
    let equityJumpShock = 0;
    if (!isDeterministic && !suppliedMarket && jumpDiffusionEnabled && jumpIntensity > 0) {
      const numJumps = poissonRandom(jumpIntensity, random.jumpCount);
      for (let i = 0; i < numJumps; i++) {
        equityJumpShock += gaussianRandom(jumpMean, jumpVol, random.jumpSize);
      }
    }

    if (suppliedMarket) {
      state.equityFactor = 1 + suppliedMarket.equityReturn;
      state.bondFactor = 1 + suppliedMarket.bondReturn;
    } else if (isDeterministic) {
      state.equityFactor = detDeferredEqFactor;
      state.bondFactor = detBondFactor;
    } else {
      state.equityFactor = Math.exp(driftDeferredEq + deferredEqVol * zEquity + equityJumpShock);
      state.bondFactor = Math.exp(driftBond + bondVolatility * zBond);
    }
    return state;
  }
  return { restart, advance };
}
