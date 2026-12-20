import {describe,it,expect} from "vitest";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import type {SimulationParams} from "../../types";
import {runMarketRobustness} from "../marketRobustness";
import {marketRobustnessScenarios,assertMarketRobustnessComparison,assertValidMarketRobustness} from "../marketRobustnessContract";
import {runMonteCarlo} from "../monteCarlo";
import {processWorkerRequest} from "../workerProcessor";
import {BUILD_IDENTITY} from "../../plan/buildIdentity";
import {parameterHash} from "../../plan/scenario";

const reference=():SimulationParams=>({...structuredClone(DEFAULT_PARAMS),currentAge:65,retirementAge:65,deathAge:95,
  taxable:0,deferred:0,roth:1000000,hsa:0,cashBuffer:0,salary:0,socialSecurityMonthly:0,pensionEnabled:false,
  contribution401k:0,contributionRoth:0,contributionBrokerage:0,contributionHSA:0,companyMatchRate:0,companyDiscretionaryRate:0,
  healthcareEnabled:false,ltcShockEnabled:false,realEstateDownsizeEnabled:false,cashBufferEnabled:false,rothConversionEnabled:false,
  taxAwareBracketFill:false,advancedTaxEnabled:false,taxRateIncome:0,taxRateCapGains:0,taxDragBrokerage:0,
  bondAllocation:.4,glidepathEnabled:false,meanReturn:.07,volatility:.18,bondMeanReturn:.035,bondVolatility:.07,
  inflationRate:.025,stochasticInflationEnabled:true,spendingPolicy:"fixedReal",initialWithdrawalRate:.04,essentialSpendingFloorAnnual:30000,
  accountHistory:{...structuredClone(DEFAULT_PARAMS.accountHistory),birthMonthDay:{month:1,day:1},
    roth:{mode:"documented",firstVerifiedTaxYear:2010,regularContributionBasis:0,conversions:[]}}});

describe("production market robustness",()=>{
  it("matches direct engine results for every market case in a bond-exposed portfolio",()=>{
    const params=reference(),before=structuredClone(params),result=runMarketRobustness(params,128,20261015);
    assertMarketRobustnessComparison(params,128,20261015,result);
    for(const [i,p] of marketRobustnessScenarios(params).entries()) {
      const direct=runMonteCarlo(p,128,20261015),row=result.rows[i];
      expect(row.successCount).toBe(direct.successCount);
      expect(row.meanRealShortfall).toBe(direct.outcomeDistributions.realShortfall.mean);
      expect(row.meanRealConsumption).toBe(direct.outcomeDistributions.realConsumption.mean);
      expect(row.meanRealSpendingCuts).toBe(direct.outcomeDistributions.realSpendingCuts.mean);
      expect(row.p10TerminalWealth).toBe(direct.worstCaseTerminalWealth);
    }
    expect(params).toEqual(before);
  });
  it("joint dependence affects 20%,40%,60% and80% bond portfolios",()=>{
    for(const bondAllocation of [.2,.4,.6,.8]) {
      const result=runMarketRobustness({...reference(),bondAllocation},128,20261015);
      const positive=result.rows[4],negative=result.rows[5];
      expect(Math.abs(positive.p10TerminalWealth-negative.p10TerminalWealth)+Math.abs(positive.meanRealShortfall-negative.meanRealShortfall)).toBeGreaterThan(1);
      expect(positive.parameterHash).not.toBe(negative.parameterHash);
    }
  });
  it("reconciles an independent two-year, zero-noise cash-flow example",()=>{
    const params={...reference(),deathAge:67,volatility:0,bondVolatility:0,inflationVolatility:0};
    const result=runMarketRobustness(params,1,123),growth=1+.6*.07+.4*.035;
    const expected=((1000000-40000)*growth-40000*1.025)*growth/1.025**2;
    expect(result.rows[0].p10TerminalWealth).toBeCloseTo(expected,7);
    expect(result.rows[0].meanRealConsumption).toBeCloseTo(80000,8);
    expect(result.rows[0].meanRealShortfall).toBe(0);
  });
  it("rejects oversize requests and invalid paired/financial identities",()=>{
    const params=reference();
    expect(()=>assertValidMarketRobustness(params,2001,1)).toThrow(/2,000/);
    expect(()=>assertValidMarketRobustness(params,10,-1)).toThrow(/seed/);
    const result=runMarketRobustness(params,16,123);
    for(const mutate of [
      (r:typeof result)=>{r.rows[1].meanRealShortfall=NaN;},
      (r:typeof result)=>{r.rows[2].parameterHash="foreign";},
      (r:typeof result)=>{r.rows[1].pairedDifference.improves=17;},
      (r:typeof result)=>{r.sourceHash="stale";},
    ]){const bad=structuredClone(result);mutate(bad);expect(()=>assertMarketRobustnessComparison(params,16,123,bad)).toThrow();}
  });
  it("runs as a bounded worker job and rejects oversized worker requests",()=>{
    const params=reference(),request={type:"market_robustness",requestId:1,parameterHash:parameterHash(params,16),params,numSimulations:16,seed:123,buildIdentity:BUILD_IDENTITY};
    const result=processWorkerRequest(request);
    expect(result.type).toBe("market_robustness");
    if(result.type==="market_robustness")assertMarketRobustnessComparison(params,16,123,result.comparison);
    expect(processWorkerRequest({...request,numSimulations:2001,parameterHash:parameterHash(params,2001)}).type).toBe("error");
  });
});
