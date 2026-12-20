import type {SimulationParams} from "../types";
import {assertValidRun,estimateRunBytes,MAX_RUN_BYTES,parameterHash,MODEL_VERSION,SCENARIO_VERSION} from "../utils/scenario";
import {assertCurrentBuild,assertExecutionArtifact,ASSUMPTION_SPEC_ID,type BuildIdentity} from "../utils/buildIdentity";
import {successInterval,pairedSuccessDifference,type SuccessInterval,type PairedSuccessDifference} from "./statistics";
import {RNG_VERSION} from "./rng";
import {BRACKETS_INCOME} from "./taxEngine";

export const TAX_STRATEGY_PATHS=2000;
export const TAX_STRATEGY_CASES=[
  {id:"selected",label:"Selected plan",description:"Your current conversion, withdrawal and fund-cost assumptions."},
  {id:"noConversions",label:"No Roth conversions",description:"Disable both the fixed conversion target and bracket filling."},
  {id:"bracket12",label:"Fill the 12% bracket",description:"Replace the fixed target with conversions up to the indexed 12% ordinary-income bracket."},
  {id:"bracket22",label:"Fill the 22% bracket",description:"Replace the fixed target with conversions up to the indexed 22% ordinary-income bracket."},
  {id:"proportional",label:"Proportional withdrawals",description:"Spread voluntary withdrawals across available brokerage, pretax and Roth assets; keep your conversion policy."},
  {id:"proportional12",label:"Proportional + 12% filling",description:"Combine proportional withdrawals with 12% bracket filling."},
  {id:"higherCosts",label:"Higher fund costs",description:"Add 0.50 percentage points to annual fund expenses. Sensitivity only."},
] as const;
export type TaxStrategyId=typeof TAX_STRATEGY_CASES[number]["id"];
export const ANNUAL_MATERIALITY=Object.freeze({successPercentagePoints:1,consumptionFraction:.01,
  shortfallOrCutsPerRetirementYear:250,estateFraction:.05,estateMinimum:5000});
export interface TaxStrategyRow {
  id:TaxStrategyId;parameterHash:string;successCount:number;successPercent:number;successInterval:SuccessInterval;
  pairedDifference:PairedSuccessDifference;meanRealConsumption:number;meanRealPortfolioTax:number;
  meanRealShortfall:number;meanRealSpendingCuts:number;p10RealEstate:number;
  activity:"reference"|"evaluated"|"sameAsSelected"|"inactiveConversion";
  outcomeChange:boolean;
}
export interface TaxStrategyComparison {
  version:1;modelVersion:string;schemaVersion:number;rngVersion:string;calibrationVersion:string;
  build:Readonly<BuildIdentity>;executionArtifact:string|null;seed:number;pathsPerCase:number;
  sourceHash:string;sourceScenario:SimulationParams;materiality:typeof ANNUAL_MATERIALITY;rows:TaxStrategyRow[];
}
function conversionActive(p:SimulationParams):boolean {
  const first=Math.max(p.currentAge,p.retirementAge);
  const futurePretax=p.currentAge<Math.min(p.retirementAge,p.deathAge)&&p.salary>0
    &&p.contribution401k+p.salary*(p.companyMatchRate+p.companyDiscretionaryRate)>0;
  return first<p.deathAge&&p.rothConversionEndAge>=first&&(p.deferred>0||futurePretax);
}
export function taxStrategyPatch(p:SimulationParams,id:TaxStrategyId):Partial<SimulationParams> {
  const bracket=(rate:number)=>BRACKETS_INCOME.find(b=>b.rate===rate)!.max*p.baseTaxBracketIndex;
  const fill12=conversionActive(p)?{taxAwareBracketFill:true,rothConversionEnabled:false,taxAwareBracketCap:bracket(.12)}:{};
  switch(id) {
    case "selected":return {};
    case "noConversions":return conversionActive(p)?{taxAwareBracketFill:false,rothConversionEnabled:false}:{};
    case "bracket12":return fill12;
    case "bracket22":return conversionActive(p)?{taxAwareBracketFill:true,rothConversionEnabled:false,taxAwareBracketCap:bracket(.22)}:{};
    case "proportional":return {proportionalWithdrawals:true};
    case "proportional12":return {...fill12,proportionalWithdrawals:true};
    case "higherCosts":return {annualFundFee:Math.min(.05,p.annualFundFee+.005)};
  }
}
export function taxStrategyScenarios(p:SimulationParams):SimulationParams[] {
  return TAX_STRATEGY_CASES.map(c=>({...p,...taxStrategyPatch(p,c.id)}));
}
export function taxStrategyActivity(p:SimulationParams,id:TaxStrategyId,count:number):TaxStrategyRow["activity"] {
  if(id==="selected")return "reference";
  if(["noConversions","bracket12","bracket22"].includes(id)&&!conversionActive(p))return "inactiveConversion";
  return parameterHash({...p,...taxStrategyPatch(p,id)},count)===parameterHash(p,count)?"sameAsSelected":"evaluated";
}
/** Descriptive prioritization only. A lower tax bill alone never passes this screen. */
export function annualOutcomeChange(reference:TaxStrategyRow,row:TaxStrategyRow,p:SimulationParams):boolean {
  const years=Math.max(1,p.deathAge-Math.max(p.currentAge,p.retirementAge)),m=ANNUAL_MATERIALITY;
  return Math.abs(row.successPercent-reference.successPercent)>=m.successPercentagePoints
    ||Math.abs(row.meanRealConsumption-reference.meanRealConsumption)>=Math.max(1,m.consumptionFraction*reference.meanRealConsumption)
    ||Math.abs(row.meanRealShortfall-reference.meanRealShortfall)>=m.shortfallOrCutsPerRetirementYear*years
    ||Math.abs(row.meanRealSpendingCuts-reference.meanRealSpendingCuts)>=m.shortfallOrCutsPerRetirementYear*years
    ||Math.abs(row.p10RealEstate-reference.p10RealEstate)>=Math.max(m.estateMinimum,m.estateFraction*reference.p10RealEstate);
}
export function assertValidTaxStrategy(p:SimulationParams,count:number,seed:number):void {
  assertValidRun(p,count);
  if(count>TAX_STRATEGY_PATHS||!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw new Error("Tax check requires 1–2,000 paths and a valid seed");
  if(!p.advancedTaxEnabled)throw new Error("Tax strategy comparison requires progressive federal taxes");
  for(const scenario of taxStrategyScenarios(p)) {
    assertValidRun(scenario,count);
    if(2*estimateRunBytes(scenario,count)+32*1024*1024>MAX_RUN_BYTES)throw new Error("Tax check exceeds combined memory budget");
  }
}
export function assertTaxStrategyComparison(p:SimulationParams,count:number,seed:number,result:TaxStrategyComparison):void {
  assertValidTaxStrategy(p,count,seed);
  if(!result)throw new Error("Missing tax check");
  assertCurrentBuild(result.build);assertExecutionArtifact(result.executionArtifact);
  if(result.version!==1||result.modelVersion!==MODEL_VERSION||result.schemaVersion!==SCENARIO_VERSION||result.rngVersion!==RNG_VERSION
    ||result.calibrationVersion!==ASSUMPTION_SPEC_ID||result.seed!==seed||result.pathsPerCase!==count||result.sourceHash!==parameterHash(p,count)
    ||JSON.stringify(result.materiality)!==JSON.stringify(ANNUAL_MATERIALITY)||!Array.isArray(result.rows)||result.rows.length!==TAX_STRATEGY_CASES.length)
    throw new Error("Invalid tax check identity");
  assertValidRun(result.sourceScenario,count);
  if(parameterHash(result.sourceScenario,count)!==result.sourceHash)throw new Error("Invalid tax source scenario");
  const scenarios=taxStrategyScenarios(p),reference=result.rows[0];
  for(const [i,row] of result.rows.entries()) {
    if(!row||row.id!==TAX_STRATEGY_CASES[i].id||row.parameterHash!==parameterHash(scenarios[i],count)
      ||!Number.isSafeInteger(row.successCount)||row.successCount<0||row.successCount>count||!Number.isFinite(row.successPercent)
      ||Math.abs(row.successPercent-row.successCount/count*100)>1e-9
      ||[row.meanRealConsumption,row.meanRealPortfolioTax,row.meanRealShortfall,row.meanRealSpendingCuts,row.p10RealEstate].some(v=>!Number.isFinite(v)||v<0)
      ||row.activity!==taxStrategyActivity(p,row.id,count)||row.outcomeChange!==annualOutcomeChange(reference,row,p)
      ||JSON.stringify(row.successInterval)!==JSON.stringify(successInterval(row.successCount,count)))throw new Error("Invalid tax check row");
    const pair=row.pairedDifference;
    if(!pair||pair.improves>count-reference.successCount||pair.worsens>reference.successCount
      ||pair.improves-pair.worsens!==row.successCount-reference.successCount
      ||JSON.stringify(pair)!==JSON.stringify(pairedSuccessDifference(pair.improves,pair.worsens,count)))throw new Error("Invalid paired tax check");
    if(i===0&&(pair.improves!==0||pair.worsens!==0))throw new Error("Invalid tax reference");
    if(row.activity!=="evaluated"&&i>0&&(["successCount","meanRealConsumption","meanRealPortfolioTax","meanRealShortfall","meanRealSpendingCuts","p10RealEstate"] as const).some(k=>row[k]!==reference[k]))
      throw new Error("Inactive tax case differs from reference");
  }
}
