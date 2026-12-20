import type {SimulationParams} from "../types";
import {collectMonteCarloSamples,validateMonteCarloSamples} from "./monteCarloSamples";
import {ANNUAL_MATERIALITY,TAX_STRATEGY_CASES,taxStrategyScenarios,taxStrategyActivity,annualOutcomeChange,assertValidTaxStrategy,type TaxStrategyComparison,type TaxStrategyRow} from "./taxStrategyContract";
import {parameterHash,MODEL_VERSION,SCENARIO_VERSION} from "../utils/scenario";
import {BUILD_IDENTITY,ASSUMPTION_SPEC_ID,executionArtifact} from "../utils/buildIdentity";
import {RNG_VERSION} from "./rng";
import {successInterval,pairedSuccessDifference} from "./statistics";
import {freezeScenario} from "../utils/accountHistory";

const mean=(a:Float64Array)=>{let sum=0;for(const v of a)sum+=v;return sum/a.length;};
/** Fixed, paired annual policy checks. Retain the reference and one current batch. */
export function runTaxStrategyCheck(p:SimulationParams,count:number,seed:number):TaxStrategyComparison {
  assertValidTaxStrategy(p,count,seed);
  const scenarios=taxStrategyScenarios(p),reference=collectMonteCarloSamples(p,count,seed);
  validateMonteCarloSamples(p,reference);
  const cached=new Map<string,TaxStrategyRow>();
  const rows:TaxStrategyRow[]=[];
  for(const [i,scenario] of scenarios.entries()) {
    const id=TAX_STRATEGY_CASES[i].id,hash=parameterHash(scenario,count),key=JSON.stringify(scenario),previous=cached.get(key);
    if(previous){rows.push({...previous,id,activity:taxStrategyActivity(p,id,count)});continue;}
    const samples=i===0?reference:collectMonteCarloSamples(scenario,count,seed);
    validateMonteCarloSamples(scenario,samples);
    let improves=0,worsens=0;
    for(let j=0;j<count;j++) {
      const a=reference.firstShortfallAges[j]<0,b=samples.firstShortfallAges[j]<0;
      if(b&&!a)improves++;if(a&&!b)worsens++;
    }
    const sorted=samples.estateValues.slice().sort(),at=(count-1)*.1,lo=Math.floor(at),successCount=count-samples.failures;
    const row:TaxStrategyRow={id,parameterHash:hash,successCount,successPercent:100*successCount/count,successInterval:successInterval(successCount,count),
      pairedDifference:pairedSuccessDifference(improves,worsens,count),meanRealConsumption:mean(samples.realConsumption),meanRealPortfolioTax:mean(samples.realPortfolioTax),
      meanRealShortfall:mean(samples.realShortfalls),meanRealSpendingCuts:mean(samples.realSpendingCuts),p10RealEstate:sorted[lo]+(sorted[Math.ceil(at)]-sorted[lo])*(at-lo),
      activity:taxStrategyActivity(p,id,count),outcomeChange:false};
    row.outcomeChange=annualOutcomeChange(rows[0]??row,row,p);rows.push(row);cached.set(key,row);
  }
  return {version:1,modelVersion:MODEL_VERSION,schemaVersion:SCENARIO_VERSION,rngVersion:RNG_VERSION,calibrationVersion:ASSUMPTION_SPEC_ID,
    build:BUILD_IDENTITY,executionArtifact:executionArtifact(),seed,pathsPerCase:count,sourceHash:parameterHash(p,count),sourceScenario:freezeScenario(p),materiality:ANNUAL_MATERIALITY,rows};
}
