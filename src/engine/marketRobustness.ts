import type {SimulationParams} from "../types";
import {collectMonteCarloSamples,validateMonteCarloSamples,type MonteCarloSamples} from "./monteCarloSamples";
import {marketRobustnessScenarios,MARKET_ROBUSTNESS_CASES,assertValidMarketRobustness,type MarketRobustnessComparison} from "./marketRobustnessContract";
import {parameterHash,MODEL_VERSION,SCENARIO_VERSION} from "../utils/scenario";
import {BUILD_IDENTITY,ASSUMPTION_SPEC_ID,executionArtifact} from "../utils/buildIdentity";
import {RNG_VERSION} from "./rng";
import {pairedSuccessDifference,successInterval} from "./statistics";
import {PLANNING_MARKET_MODEL} from "./planningModel";
import {freezeScenario} from "../utils/accountHistory";

const average=(values:Float64Array):number=>{let sum=0;for(const v of values)sum+=v;return sum/values.length;};
function summarize(samples:MonteCarloSamples) {
  const terminal=samples.buffers.path.slice((samples.duration-1)*samples.count).sort(),index=(samples.count-1)*.1,lo=Math.floor(index);
  return {meanRealConsumption:average(samples.realConsumption),meanRealShortfall:average(samples.realShortfalls),
    meanRealSpendingCuts:average(samples.realSpendingCuts),p10TerminalWealth:terminal[lo]+(terminal[Math.ceil(index)]-terminal[lo])*(index-lo)};
}
/** Sequential cases retain only the reference and one current sample batch. */
export function runMarketRobustness(params:SimulationParams,count:number,seed:number):MarketRobustnessComparison {
  assertValidMarketRobustness(params,count,seed);
  const scenarios=marketRobustnessScenarios(params),reference=collectMonteCarloSamples(scenarios[0],count,seed);
  validateMonteCarloSamples(scenarios[0],reference);
  const rows=scenarios.map((scenario,index)=>{
    const samples=index===0?reference:collectMonteCarloSamples(scenario,count,seed);
    validateMonteCarloSamples(scenario,samples);
    let improves=0,worsens=0;
    for(let id=0;id<count;id++) {
      const a=reference.firstShortfallAges[id]<0,b=samples.firstShortfallAges[id]<0;
      if(b&&!a)improves++;if(a&&!b)worsens++;
    }
    const successCount=count-samples.failures;
    return {id:MARKET_ROBUSTNESS_CASES[index].id,parameterHash:parameterHash(scenario,count),successCount,
      successPercent:successCount/count*100,successInterval:successInterval(successCount,count),
      pairedDifference:pairedSuccessDifference(improves,worsens,count),...summarize(samples)};
  });
  return {version:1,modelId:PLANNING_MARKET_MODEL.id,modelVersion:MODEL_VERSION,schemaVersion:SCENARIO_VERSION,rngVersion:RNG_VERSION,
    calibrationVersion:ASSUMPTION_SPEC_ID,build:BUILD_IDENTITY,executionArtifact:executionArtifact(),seed,pathsPerCase:count,
    sourceHash:parameterHash(params,count),sourceScenario:freezeScenario(params),rows};
}
