import type {SimulationParams} from "../types";
import {createPathRunner,getGlidepathEquityRatio,type PathResult} from "./simulation";
import {Mulberry32Rng,pathSeedAt} from "./rng";
import {TwoAssetTaxableAccount} from "./assetAllocation";
import {openingTaxablePurchaseDate} from "./tradeDate";
import {HealthEngine} from "./healthcare";
import {type SpendingPolicy,GuytonKlingerSpending,VanguardDynamicSpending} from "./spending";
import {assertValidRun,parameterHash} from "../utils/scenario";
import {freezeScenario} from "../utils/accountHistory";
import type {MarketTape} from "./marketTape";
import {MAX_SAMPLE_WORKERS} from "./workerPool";

export function collectMonteCarloSamples(input:SimulationParams,count:number,seed:number,startPath=0,marketTape?:MarketTape,onPhase?:(name:string)=>void) {
  assertValidRun(input,count);pathSeedAt(seed,startPath);
  if(!Number.isInteger(startPath)||startPath<0||startPath+count>100000) throw new Error("Invalid path shard range");
  const params=freezeScenario(input),duration=params.deathAge-params.currentAge+1,totalElements=count*duration;
  const runValidatedPath=createPathRunner(params,{marketTape});
  // Wealth and realized CPI are sufficient for marginal stocks and actual paths.
  // Cash-flow views use one detailed ledger; path outcome totals are accumulated.
  const buffers = {
    path: new Float64Array(totalElements),
    inflationPath: new Float64Array(totalElements),
  };

  let failures = 0;
  const failuresByAge = new Int32Array(duration);
  const actualSeed = seed;
  const pathRng = new Mulberry32Rng();
  const pathSeeds = new Uint32Array(count);
  const estateValues = new Float64Array(count);
  const realShortfalls = new Float64Array(count);
  const shortfallDurations = new Float64Array(count);
  const realConsumption = new Float64Array(count);
  const realPortfolioTax = new Float64Array(count);
  const realSpendingCuts = new Float64Array(count), spendingCutYears = new Float64Array(count);
  const maximumRealSpendingReduction = new Float64Array(count), realEssentialSpendingShortfall = new Float64Array(count);
  const firstShortfallAges = new Int16Array(count).fill(-1);
  const firstDepletionAges = new Int16Array(count).fill(-1);
  const marketCrashCounts = new Uint16Array(count);
  const reusableTracker = new TwoAssetTaxableAccount(
    params.taxable,
    params.taxableBasisRatio,
    openingTaxablePurchaseDate(params.taxablePurchaseYear,params.baseTaxYear,params.taxablePurchaseDate),
    params.glidepathEnabled ? getGlidepathEquityRatio(params.currentAge,params.retirementAge,params.bondAllocation) : 1-params.bondAllocation,
  );
  const reusableHealth = new HealthEngine(
    params.ltcShockEnabled,
    params.ltcShockLifetimeProbability,
    params.ltcShockAnnualCost,
    params.ltcShockDuration,
    params.ltcShockStartAge,
    false,
  );
  let reusableSpending: SpendingPolicy | undefined;
  if (params.spendingPolicy === "guytonKlinger") {
    reusableSpending = new GuytonKlingerSpending(
      params.gkCapitalPreservationThreshold,
      params.gkProsperityThreshold,
      params.gkAdjustmentRate,
    );
  } else if (params.spendingPolicy === "vanguardDynamic") {
    reusableSpending = new VanguardDynamicSpending(
      params.vanguardCeilingPct,
      params.vanguardFloorPct,
    );
  }
  const reusableCopulaBuffer = new Float64Array(3);
  const outResult: PathResult = {
    isBankrupt: false,
    bankruptcyAge: null,
    estateValue: 0,
    totalShortfall: 0,
    totalRealShortfall: 0,
    totalRealConsumption: 0,
    totalRealPortfolioTax: 0,
    marketCrashes: 0,
    shortfallYears: 0,
    firstDepletionAge: null,
  };
  onPhase?.("allocateAndPrepare");

  // 2. Run Monte Carlo stochastic paths into the buffers
  for (let i = 0; i < count; i++) {
    // Stateless path identity and isolated annual component streams.
    pathSeeds[i] = pathSeedAt(actualSeed,startPath+i);
    pathRng.reset(pathSeeds[i],true);

    const res = runValidatedPath(
      false,
      buffers,
      i,
      count,
      pathRng,
      reusableTracker,
      reusableHealth,
      reusableSpending,
      reusableCopulaBuffer,
      outResult,
    );

    if (res.isBankrupt) {
      failures++;
      if (res.bankruptcyAge !== null) {
        const failureYr = res.bankruptcyAge - params.currentAge;
        if (failureYr >= 0 && failureYr + 1 < duration) {
          failuresByAge[failureYr + 1]++;
        }
      }
    }
    estateValues[i] = res.estateValue;
    realShortfalls[i] = res.totalRealShortfall;
    shortfallDurations[i] = res.shortfallYears;
    realConsumption[i] = res.totalRealConsumption;
    realPortfolioTax[i] = res.totalRealPortfolioTax;
    realSpendingCuts[i] = res.totalRealSpendingCuts ?? 0;
    spendingCutYears[i] = res.spendingCutYears ?? 0;
    maximumRealSpendingReduction[i] = res.maximumRealSpendingReduction ?? 0;
    realEssentialSpendingShortfall[i] = res.totalRealEssentialSpendingShortfall ?? 0;
    firstShortfallAges[i] = res.bankruptcyAge ?? -1;
    firstDepletionAges[i] = res.firstDepletionAge ?? -1;
    marketCrashCounts[i] = res.marketCrashes;
  }
  onPhase?.("financialPaths");

  return {count,startPath,seed,duration,scenarioHash:parameterHash(params,1),failures,failuresByAge,buffers,pathSeeds,
    estateValues,realShortfalls,shortfallDurations,realConsumption,realPortfolioTax,realSpendingCuts,spendingCutYears,
    maximumRealSpendingReduction,realEssentialSpendingShortfall,firstShortfallAges,firstDepletionAges,marketCrashCounts};
}
export type MonteCarloSamples=ReturnType<typeof collectMonteCarloSamples>;

const FLOAT_OUTCOMES=["estateValues","realShortfalls","shortfallDurations","realConsumption","realPortfolioTax",
  "realSpendingCuts","spendingCutYears","maximumRealSpendingReduction","realEssentialSpendingShortfall"] as const;
const PATH_OUTCOMES=[...FLOAT_OUTCOMES,"pathSeeds","firstShortfallAges","firstDepletionAges","marketCrashCounts"] as const;
/** Validate transferred shapes and cross-field identities before aggregation. */
export function validateMonteCarloSamples(params:SimulationParams,s:MonteCarloSamples):void {
  if(!s||typeof s!=="object")throw new Error("Missing path samples");
  assertValidRun(params,s.count);pathSeedAt(s.seed,s.startPath);
  const duration=params.deathAge-params.currentAge+1;
  if(s.startPath+s.count>100000||s.duration!==duration||s.scenarioHash!==parameterHash(params,1))throw new Error("Mismatched path sample identity");
  for(const key of ["path","inflationPath"] as const)if(!(s.buffers?.[key] instanceof Float64Array)||s.buffers[key].length!==duration*s.count)throw new Error("Invalid path sample buffer");
  for(const key of FLOAT_OUTCOMES)if(!(s[key] instanceof Float64Array)||s[key].length!==s.count)throw new Error("Invalid path outcome buffer");
  if(!(s.pathSeeds instanceof Uint32Array)||!(s.firstShortfallAges instanceof Int16Array)||!(s.firstDepletionAges instanceof Int16Array)||!(s.marketCrashCounts instanceof Uint16Array)||
    !(s.failuresByAge instanceof Int32Array)||s.failuresByAge.length!==duration||PATH_OUTCOMES.some(key=>s[key].length!==s.count))throw new Error("Invalid path identity buffers");
  const failureCounts=new Int32Array(duration);let failures=0;
  for(let id=0;id<s.count;id++) {
    if(s.pathSeeds[id]!==pathSeedAt(s.seed,s.startPath+id))throw new Error("Invalid path stream identity");
    for(const key of FLOAT_OUTCOMES)if(!Number.isFinite(s[key][id])||(key!=="realPortfolioTax"&&s[key][id]<0))throw new Error("Nonfinite or negative path outcome");
    if(s.maximumRealSpendingReduction[id]>1||s.spendingCutYears[id]>duration-1||!Number.isInteger(s.spendingCutYears[id])||s.shortfallDurations[id]>duration-1||!Number.isInteger(s.shortfallDurations[id]))throw new Error("Invalid path outcome count");
    const age=s.firstShortfallAges[id],depleted=s.firstDepletionAges[id];
    if(age!==-1){if(age<params.currentAge||age>=params.deathAge)throw new Error("Invalid first shortfall age");failures++;failureCounts[age-params.currentAge+1]++;}
    if(depleted!==-1&&(depleted<params.currentAge||depleted>params.deathAge))throw new Error("Invalid depletion age");
    if(s.marketCrashCounts[id]>duration-1)throw new Error("Invalid crash count");
  }
  if(failures!==s.failures||failureCounts.some((value,index)=>value!==s.failuresByAge[index]))throw new Error("Inconsistent failure counts");
  for(let i=0;i<s.buffers.path.length;i++)if(!Number.isFinite(s.buffers.path[i])||s.buffers.path[i]<0||!Number.isFinite(s.buffers.inflationPath[i])||s.buffers.inflationPath[i]<=0)throw new Error("Invalid sampled wealth or CPI");
}

/** Preserve path-ID order before ordinary means, quantiles and selection. */
export function mergeMonteCarloSamples(params:SimulationParams,parts:MonteCarloSamples[],count:number,seed:number):MonteCarloSamples {
  assertValidRun(params,count);pathSeedAt(seed,0);
  if(!Array.isArray(parts)||parts.length<1||parts.length>MAX_SAMPLE_WORKERS)throw new Error("Invalid path shard count");
  const ordered=[...parts].sort((a,b)=>a.startPath-b.startPath);let end=0;
  for(const part of ordered){validateMonteCarloSamples(params,part);if(part.startPath!==end||part.seed!==seed)throw new Error("Missing, overlapping or foreign path shards");end+=part.count;}
  if(end!==count)throw new Error("Incomplete path shards");
  const duration=params.deathAge-params.currentAge+1;
  const merged={...ordered[0],count,startPath:0,failures:0,failuresByAge:new Int32Array(duration),
    buffers:{path:new Float64Array(count*duration),inflationPath:new Float64Array(count*duration)}};
  for(const key of PATH_OUTCOMES){const original=ordered[0][key];
    const array=original instanceof Float64Array?new Float64Array(count):original instanceof Uint32Array?new Uint32Array(count):original instanceof Uint16Array?new Uint16Array(count):new Int16Array(count);
    // Each key retains the validated constructor above.
    Object.assign(merged,{[key]:array});
  }
  for(const part of ordered){
    for(const key of ["path","inflationPath"] as const)for(let year=0;year<duration;year++)merged.buffers[key].set(part.buffers[key].subarray(year*part.count,(year+1)*part.count),year*count+part.startPath);
    for(const key of PATH_OUTCOMES)merged[key].set(part[key],part.startPath);
    merged.failures+=part.failures;for(let y=0;y<duration;y++)merged.failuresByAge[y]+=part.failuresByAge[y];
  }
  return merged;
}

export function sampleTransferBuffers(samples:MonteCarloSamples):ArrayBuffer[] {
  return [samples.buffers.path.buffer,samples.buffers.inflationPath.buffer,samples.failuresByAge.buffer,
    ...PATH_OUTCOMES.map(key=>samples[key].buffer)] as ArrayBuffer[];
}
