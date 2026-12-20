import type {SimulationParams} from "../types";
import {assertValidRun} from "../utils/scenario";
import {createPathRunner,getGlidepathEquityRatio,type PathResult} from "./simulation";
import {Mulberry32Rng,pathSeedAt} from "./rng";
import {TwoAssetTaxableAccount} from "./assetAllocation";
import {openingTaxablePurchaseDate} from "./tradeDate";
import {HealthEngine} from "./healthcare";
import {GuytonKlingerSpending,VanguardDynamicSpending} from "./spending";
import {getSurvivalProbability,supportsSurvivalReference} from "./mortality";

/** Same production financial paths/stream IDs, retaining only paired adequacy.
 * The ordinary Monte Carlo result still constructs its full charts/ledger.
 */
export function sampleSuccesses(params:SimulationParams,count:number,seed:number,failuresByAge?:Int32Array):Uint8Array {
  assertValidRun(params,count);pathSeedAt(seed,0);
  const run=createPathRunner(params),duration=params.deathAge-params.currentAge+1;
  if(failuresByAge&&failuresByAge.length!==duration)throw new Error("Invalid failure-age buffer");
  const buffers={path:new Float64Array(duration),inflationPath:new Float64Array(duration)};
  const target=params.glidepathEnabled ? getGlidepathEquityRatio(params.currentAge,params.retirementAge,params.bondAllocation) : 1-params.bondAllocation;
  const tracker=new TwoAssetTaxableAccount(params.taxable,params.taxableBasisRatio,
    openingTaxablePurchaseDate(params.taxablePurchaseYear,params.baseTaxYear,params.taxablePurchaseDate),target);
  const health=new HealthEngine(false,params.ltcShockLifetimeProbability,params.ltcShockAnnualCost,params.ltcShockDuration,params.ltcShockStartAge,false);
  const spending=params.spendingPolicy==="guytonKlinger" ? new GuytonKlingerSpending(params.gkCapitalPreservationThreshold,params.gkProsperityThreshold,params.gkAdjustmentRate)
    : params.spendingPolicy==="vanguardDynamic" ? new VanguardDynamicSpending(params.vanguardCeilingPct,params.vanguardFloorPct) : undefined;
  const rng=new Mulberry32Rng(),copula=new Float64Array(3),success=new Uint8Array(count);
  const result:PathResult={isBankrupt:false,bankruptcyAge:null,estateValue:0,totalShortfall:0,totalRealShortfall:0,
    totalRealConsumption:0,totalRealPortfolioTax:0,marketCrashes:0,shortfallYears:0,firstDepletionAge:null};
  for(let id=0;id<count;id++) {
    rng.reset(pathSeedAt(seed,id),true);
    run(false,buffers,0,1,rng,tracker,health,spending,copula,result);
    success[id]=result.isBankrupt ? 0 : 1;
    if(failuresByAge&&result.bankruptcyAge!==null)failuresByAge[result.bankruptcyAge-params.currentAge+1]++;
  }
  return success;
}

/** Matches the main Monte Carlo headline, including closing-boundary failure ages. */
export function sampleMortalityWeightedSuccess(params:SimulationParams,count:number,seed:number):number {
  assertValidRun(params,count);
  if(!supportsSurvivalReference(params.currentAge,params.deathAge))throw new Error("Mortality-weighted comparisons require a starting age below 120 and a horizon through age 120.");
  const failures=new Int32Array(params.deathAge-params.currentAge+1);
  sampleSuccesses(params,count,seed,failures);
  let weightedFailures=0;
  for(let year=0;year<failures.length;year++)weightedFailures+=failures[year]*getSurvivalProbability(params.currentAge,params.currentAge+year);
  return (count-weightedFailures)/count*100;
}
