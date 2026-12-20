import type {SimulationParams} from "../types";
import {assertValidRun,estimateRunBytes,MAX_RUN_BYTES,parameterHash,MODEL_VERSION,SCENARIO_VERSION} from "../utils/scenario";
import {assertCurrentBuild,assertExecutionArtifact,type BuildIdentity} from "../utils/buildIdentity";
import {pairedSuccessDifference,successInterval,type PairedSuccessDifference,type SuccessInterval} from "./statistics";
import {RNG_VERSION} from "./rng";
import {ASSUMPTION_SPEC_ID} from "../utils/buildIdentity";
import {PLANNING_MARKET_MODEL} from "./planningModel";

export const MARKET_ROBUSTNESS_PATHS=2000;
export const MARKET_ROBUSTNESS_CASES=[
  {id:"selected",label:"Selected assumptions",description:"Your financial plan and market inputs, using the joint planning model."},
  {id:"lowerReturns",label:"Lower returns",description:"Expected stock returns 2 percentage points lower; bond returns 1 point lower."},
  {id:"higherInflation",label:"Higher inflation",description:"General and medical inflation 2 percentage points higher."},
  {id:"higherVolatility",label:"Higher volatility",description:"Stock and bond log-return volatility 25% higher; arithmetic expected returns unchanged."},
  {id:"positiveDependence",label:"Stocks and bonds move together",description:"Innovation correlations: stock/bond +0.60; stock/CPI −0.20; bond/CPI −0.40."},
  {id:"negativeDependence",label:"Bonds diversify stocks",description:"Innovation correlations: stock/bond −0.40; stock/CPI −0.20; bond/CPI −0.40."},
  {id:"adverseJoint",label:"Adverse joint conditions",description:"Lower returns, higher volatility, higher persistent inflation, and stocks/bonds moving together for the projection."},
] as const;
export type MarketRobustnessCaseId=typeof MARKET_ROBUSTNESS_CASES[number]["id"];
export interface MarketRobustnessRow {
  id:MarketRobustnessCaseId;parameterHash:string;successCount:number;successPercent:number;successInterval:SuccessInterval;
  pairedDifference:PairedSuccessDifference;meanRealConsumption:number;meanRealShortfall:number;meanRealSpendingCuts:number;p10TerminalWealth:number;
}
export interface MarketRobustnessComparison {
  version:1;modelId:string;modelVersion:string;schemaVersion:number;rngVersion:string;calibrationVersion:string;
  build:Readonly<BuildIdentity>;executionArtifact:string|null;seed:number;pathsPerCase:number;sourceHash:string;sourceScenario:SimulationParams;rows:MarketRobustnessRow[];
}
export function marketRobustnessScenarios(params:SimulationParams):SimulationParams[] {
  // Compare one coherent model. Optional jump/copula experiments are separate.
  const base={...params,jumpDiffusionEnabled:false,copulaEnabled:false};
  const lower={meanReturn:Math.max(-.99,base.meanReturn-.02),bondMeanReturn:Math.max(-.99,base.bondMeanReturn-.01)};
  const higher={inflationRate:Math.min(1,base.inflationRate+.02),healthcareInflationRate:Math.min(1,base.healthcareInflationRate+.02)};
  const volatile={volatility:Math.min(3,base.volatility*1.25),bondVolatility:Math.min(3,base.bondVolatility*1.25)};
  const positive={stockBondCorrelation:.6,stockInflationCorrelation:-.2,bondInflationCorrelation:-.4};
  return [base,{...base,...lower},{...base,...higher},{...base,...volatile},{...base,...positive},
    {...base,...positive,stockBondCorrelation:-.4},
    {...base,...lower,...higher,...volatile,...positive,stochasticInflationEnabled:true,inflationReversionSpeed:Math.min(base.inflationReversionSpeed,.15)}];
}
export function assertValidMarketRobustness(params:SimulationParams,count:number,seed:number):void {
  assertValidRun(params,count);
  if(count>MARKET_ROBUSTNESS_PATHS||!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw new Error("Market robustness requires 1–2,000 paths per case and a valid seed");
  for(const scenario of marketRobustnessScenarios(params)) {
    assertValidRun(scenario,count);
    if(2*estimateRunBytes(scenario,count)+32*1024*1024>MAX_RUN_BYTES)throw new Error("Market robustness exceeds the combined memory budget");
  }
}
export function assertMarketRobustnessComparison(params:SimulationParams,count:number,seed:number,result:MarketRobustnessComparison):void {
  assertValidMarketRobustness(params,count,seed);
  if(!result)throw new Error("Missing market robustness result");
  assertCurrentBuild(result.build);assertExecutionArtifact(result.executionArtifact);
  if(result.version!==1||result.modelId!==PLANNING_MARKET_MODEL.id||result.modelVersion!==MODEL_VERSION||result.schemaVersion!==SCENARIO_VERSION
    ||result.rngVersion!==RNG_VERSION||result.calibrationVersion!==ASSUMPTION_SPEC_ID||result.seed!==seed||result.pathsPerCase!==count
    ||result.sourceHash!==parameterHash(params,count)||!Array.isArray(result.rows)||result.rows.length!==MARKET_ROBUSTNESS_CASES.length)
    throw new Error("Invalid market robustness identity");
  assertValidRun(result.sourceScenario,count);
  if(parameterHash(result.sourceScenario,count)!==result.sourceHash)throw new Error("Invalid market source scenario");
  const scenarios=marketRobustnessScenarios(params),reference=result.rows[0]?.successCount;
  for(const [i,row] of result.rows.entries()) {
    if(!row||row.id!==MARKET_ROBUSTNESS_CASES[i].id||row.parameterHash!==parameterHash(scenarios[i],count)
      ||!Number.isSafeInteger(row.successCount)||row.successCount<0||row.successCount>count||!Number.isFinite(row.successPercent)
      ||Math.abs(row.successPercent-row.successCount/count*100)>1e-9
      ||[row.meanRealConsumption,row.meanRealShortfall,row.meanRealSpendingCuts,row.p10TerminalWealth].some(x=>!Number.isFinite(x)||x<0)
      ||JSON.stringify(row.successInterval)!==JSON.stringify(successInterval(row.successCount,count)))throw new Error("Invalid market robustness row");
    const pair=row.pairedDifference;
    if(!pair||pair.improves>count-reference||pair.worsens>reference||pair.improves-pair.worsens!==row.successCount-reference
      ||JSON.stringify(pair)!==JSON.stringify(pairedSuccessDifference(pair.improves,pair.worsens,count)))throw new Error("Invalid paired market comparison");
    if(i===0&&(pair.improves!==0||pair.worsens!==0))throw new Error("Invalid market reference comparison");
  }
}
