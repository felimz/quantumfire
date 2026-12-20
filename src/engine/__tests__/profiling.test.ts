import { test, expect } from "vitest";
import { DEFAULT_PARAMS } from "../../plan/defaults";
import { runMonteCarlo, regenerateSelectedPath, type MonteCarloProfile } from "../monteCarlo";

// The previous diagnostic retained obsolete flow arrays, averaged path cohorts,
// benchmarked fake trackers, and ran 80k paths under a misleading 40k label.
// Instrument actual production phases; retain the existing 60-second limit.
test("profiles the actual 40,000-path production pipeline and retained arrays",()=>{
  let profile:MonteCarloProfile|undefined;
  const result=runMonteCarlo(DEFAULT_PARAMS,40000,42,{onProfile:value=>{profile=value;}});
  expect(profile).toBeDefined();
  const measured=profile!;
  expect(measured.version).toBe("production-phases-v1");
  expect(measured.paths).toBe(40000);
  expect(measured.retainedPathBytes).toBe(40000*result.data.length*2*8);
  expect(measured.baselineArrayBytes).toBe(result.data.length*14*8);
  expect(measured.auxiliaryArrayBytes).toBeGreaterThan(0);
  expect(measured.modelVersion).toBe(result.provenance.modelVersion);
  expect(measured.seed).toBe(42);
  expect(Object.keys(measured.phasesMs)).toEqual(["validateAndSnapshot","allocateAndPrepare","financialPaths","baseline",
    "marginalAggregation","actualPathSelection","outcomeAggregation","resultValidation"]);
  for (const time of Object.values(measured.phasesMs)) expect(time).toBeGreaterThanOrEqual(0);
  expect(Object.values(measured.phasesMs).reduce((sum,time)=>sum+time,0)).toBeCloseTo(measured.totalMs,4);
  const details=result.percentileDetails![50];
  const actual=regenerateSelectedPath(result.scenario,42,40000,details.pathId);
  expect([...actual.path]).toEqual(result.percentilePaths![50]);
  console.log(JSON.stringify({...measured,memoryScope:"Actual retained arrays, not measured peak process/browser memory"}));
},60000);

test("optional phase collection does not change financial results or random streams",()=>{
  const params={...DEFAULT_PARAMS,deathAge:60};
  const without=runMonteCarlo(params,12,42),profiles:MonteCarloProfile[]=[];
  const withProfile=runMonteCarlo(params,12,42,{onProfile:profile=>profiles.push(profile)});
  expect(withProfile).toEqual(without);
  expect(profiles).toHaveLength(1);
  expect(profiles[0].snapshotsPerPath).toBe(params.deathAge-params.currentAge+1);
});
