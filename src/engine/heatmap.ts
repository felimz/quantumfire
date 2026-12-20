import type {SimulationParams} from "../types";
import {assertValidRun,parameterHash,MODEL_VERSION,SCENARIO_VERSION} from "../utils/scenario";
import {RNG_VERSION} from "./rng";
import {sampleMortalityWeightedSuccess} from "./outcomeSampling";
import {SURVIVAL_REFERENCE_ID,supportsSurvivalReference} from "./mortality";
import type {HeatmapCell,HeatmapMetadata} from "./workerProtocol";
import {BUILD_IDENTITY,ASSUMPTION_SPEC_ID,executionArtifact,assertCurrentBuild,assertExecutionArtifact} from "../utils/buildIdentity";

export const HEATMAP_BONDS=[0,0.1,0.2,0.3,0.4,0.6,0.8] as const;
export const HEATMAP_WITHDRAWAL_RATES=[0.025,0.03,0.035,0.04,0.045,0.05,0.055] as const;
export function heatmapSpendingValues(params:SimulationParams):number[] {
  if(params.withdrawalStrategy==="percentage")return [...HEATMAP_WITHDRAWAL_RATES];
  if(params.withdrawalStrategy==="amount") {
    const step=Math.max(1000,Math.round(params.retirementAnnualSpending*.1/1000)*1000);
    const start=Math.min(1e10-6*step,Math.max(0,params.retirementAnnualSpending-3*step));
    return Array.from({length:7},(_,i)=>start+i*step);
  }
  return [...new Set([-3,-2,-1,0,1,2,3].map(offset=>Number(Math.max(0,Math.min(2,params.retirementSpendReplacement+0.05*offset)).toFixed(6))))];
}
export function heatmapScenario(params:SimulationParams,cell:{x:number;y:number}):SimulationParams {
  if(params.withdrawalStrategy==="amount")return {...params,bondAllocation:cell.x,retirementAnnualSpending:cell.y};
  return params.withdrawalStrategy==="percentage"
    ? {...params,bondAllocation:cell.x,initialWithdrawalRate:cell.y}
    : {...params,bondAllocation:cell.x,retirementSpendReplacement:cell.y};
}
/** Income and success are objectives; bond weight is a choice, not an objective. */
export function paretoFrontierFlags(cells:readonly {y:number;value:number}[]):boolean[] {
  return cells.map(cell=>!cells.some(other=>other.y>=cell.y&&other.value>=cell.value&&(other.y>cell.y||other.value>cell.value)));
}
export function runHeatmap(params:SimulationParams,cells:{x:number;y:number}[],count:number,seed:number):{data:HeatmapCell[];metadata:HeatmapMetadata} {
  assertValidRun(params,count);
  if(!supportsSurvivalReference(params.currentAge,params.deathAge))throw new Error("Mortality-weighted comparisons require a starting age below 120 and a horizon through age 120.");
  if(!Array.isArray(cells)||cells.length<1||cells.length>100||cells.length*count>200000)throw new Error("Invalid or oversized heatmap request");
  const scenarios=cells.map(cell=>{
    if(!cell||typeof cell!=="object"||!Number.isFinite(cell.x)||!Number.isFinite(cell.y))throw new Error("Invalid heatmap cell");
    const scenario=heatmapScenario(params,cell);assertValidRun(scenario,count);return scenario;
  });
  // Validate the complete batch first; every cell shares identical market stream IDs.
  const data=scenarios.map((scenario,index)=>{
    const value=sampleMortalityWeightedSuccess(scenario,count,seed);
    return {...cells[index],parameterHash:parameterHash(scenario,count),value,mortalityWeightedSuccessRate:value,pareto:false,simulationsRun:count};
  });
  const flags=paretoFrontierFlags(data);data.forEach((cell,i)=>{cell.pareto=flags[i];});
  return {metadata:{version:2,metric:"mortalityWeightedSuccess",survivalReferenceId:SURVIVAL_REFERENCE_ID,
    modelVersion:MODEL_VERSION,schemaVersion:SCENARIO_VERSION,rngVersion:RNG_VERSION,seed,
    calibrationVersion:ASSUMPTION_SPEC_ID,build:BUILD_IDENTITY,executionArtifact:executionArtifact(),
    sourceHash:parameterHash(params,count),simulationsRun:count,spendingAxis:params.withdrawalStrategy,
    spendingPolicy:params.spendingPolicy,allocation:params.glidepathEnabled?"glidepath":"static"},data};
}
export function assertHeatmapResult(params:SimulationParams,cells:{x:number;y:number}[],count:number,seed:number,result:{data:HeatmapCell[];metadata:HeatmapMetadata}):void {
  const meta=result.metadata;
  assertCurrentBuild(meta?.build);assertExecutionArtifact(meta?.executionArtifact);
  if(!meta||meta.version!==2||meta.metric!=="mortalityWeightedSuccess"||meta.survivalReferenceId!==SURVIVAL_REFERENCE_ID
    ||meta.modelVersion!==MODEL_VERSION||meta.schemaVersion!==SCENARIO_VERSION||meta.rngVersion!==RNG_VERSION
    ||meta.seed!==seed||meta.calibrationVersion!==ASSUMPTION_SPEC_ID||meta.sourceHash!==parameterHash(params,count)||meta.simulationsRun!==count
    ||meta.spendingAxis!==params.withdrawalStrategy||meta.spendingPolicy!==params.spendingPolicy||meta.allocation!==(params.glidepathEnabled?"glidepath":"static"))throw new Error("Invalid heatmap metadata");
  if(!Array.isArray(result.data)||result.data.length!==cells.length)throw new Error("Invalid heatmap cells");
  const flags=paretoFrontierFlags(result.data);
  if(result.data.some((cell,i)=>cell.x!==cells[i].x||cell.y!==cells[i].y||cell.simulationsRun!==count
    ||cell.parameterHash!==parameterHash(heatmapScenario(params,cells[i]),count)||!Number.isFinite(cell.value)||cell.value<0||cell.value>100
    ||cell.mortalityWeightedSuccessRate!==cell.value||cell.pareto!==flags[i]))throw new Error("Invalid heatmap cells");
}
