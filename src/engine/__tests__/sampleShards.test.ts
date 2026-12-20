import {describe,it,expect} from "vitest";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import {collectMonteCarloSamples,mergeMonteCarloSamples,validateMonteCarloSamples} from "../monteCarloSamples";
import {runMonteCarlo,aggregateMonteCarloSamples} from "../monteCarlo";

describe("ordered raw path shards",()=>{
  it("preserves every financial result across eight uneven, shuffled shards",()=>{
    const params={...DEFAULT_PARAMS,currentAge:55,retirementAge:55,deathAge:75,bondAllocation:.4,
      annualFundFee:.0025,taxableEquityYield:.015,taxableBondYield:.04};
    const parts=Array.from({length:8},(_,i)=>{
      const start=Math.floor(i*37/8),end=Math.floor((i+1)*37/8);
      return collectMonteCarloSamples(params,end-start,42,start);
    });
    expect(aggregateMonteCarloSamples(params,mergeMonteCarloSamples(params,parts.reverse(),37,42))).toEqual(runMonteCarlo(params,37,42));
    expect(()=>mergeMonteCarloSamples(params,Array(9).fill(parts[0]),37,42)).toThrow("shard count");
  });
  it.each(["fixedReal","guytonKlinger","vanguardDynamic"] as const)("preserves every %s financial output across uneven, reversed shards",spendingPolicy=>{
    const params={...DEFAULT_PARAMS,currentAge:55,retirementAge:55,deathAge:75,spendingPolicy,
      essentialSpendingFloorAnnual:30000,proportionalWithdrawals:true,initialWithdrawalRate:.09};
    const expected=runMonteCarlo(params,37,20261013);
    const second=collectMonteCarloSamples(params,20,20261013,17),first=collectMonteCarloSamples(params,17,20261013,0);
    const merged=mergeMonteCarloSamples(params,[second,first],37,20261013);
    expect(aggregateMonteCarloSamples(params,merged)).toEqual(expected);
    expect([...merged.pathSeeds]).toEqual([...collectMonteCarloSamples(params,37,20261013).pathSeeds]);
  });
  it("preserves zero-period results and rejects incomplete, overlapping or foreign samples",()=>{
    const params={...DEFAULT_PARAMS,deathAge:DEFAULT_PARAMS.currentAge};
    const a=collectMonteCarloSamples(params,2,42,0),b=collectMonteCarloSamples(params,1,42,2);
    expect(aggregateMonteCarloSamples(params,mergeMonteCarloSamples(params,[b,a],3,42))).toEqual(runMonteCarlo(params,3,42));
    expect(()=>mergeMonteCarloSamples(params,[a],3,42)).toThrow("Incomplete");
    expect(()=>mergeMonteCarloSamples(params,[a,a],4,42)).toThrow("overlapping");
    expect(()=>mergeMonteCarloSamples(params,[a,b],3,43)).toThrow("foreign");
    expect(()=>collectMonteCarloSamples(params,2,42,99999)).toThrow("range");
    const bad=structuredClone(a);bad.buffers.inflationPath[0]=0;
    expect(()=>validateMonteCarloSamples(params,bad)).toThrow("CPI");
    const mismatched=structuredClone(a);mismatched.pathSeeds[0]^=1;
    expect(()=>validateMonteCarloSamples(params,mismatched)).toThrow("stream");
    const failed=structuredClone(a);failed.failures=1;
    expect(()=>validateMonteCarloSamples(params,failed)).toThrow("failure counts");
  });
});
