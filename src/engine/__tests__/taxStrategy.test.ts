import {describe,it,expect} from "vitest";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import type {SimulationParams} from "../../types";
import {runTaxStrategyCheck} from "../taxStrategy";
import {taxStrategyScenarios,assertTaxStrategyComparison,assertValidTaxStrategy,annualOutcomeChange} from "../taxStrategyContract";
import {runMonteCarlo} from "../monteCarlo";
import {processWorkerRequest} from "../workerProcessor";
import {BUILD_IDENTITY} from "../../plan/buildIdentity";
import {parameterHash} from "../../plan/scenario";

const plan=():SimulationParams=>({...structuredClone(DEFAULT_PARAMS),currentAge:65,retirementAge:65,deathAge:95,
  taxable:300000,deferred:900000,roth:300000,hsa:0,cashBuffer:0,salary:0,socialSecurityMonthly:2000,
  contribution401k:0,contributionRoth:0,contributionBrokerage:0,contributionHSA:0,companyMatchRate:0,companyDiscretionaryRate:0,
  healthcareEnabled:false,ltcShockEnabled:false,realEstateDownsizeEnabled:false,cashBufferEnabled:false,
  bondAllocation:.4,glidepathEnabled:false,meanReturn:.07,volatility:.18,bondMeanReturn:.035,bondVolatility:.07,
  initialWithdrawalRate:.04,spendingPolicy:"fixedReal",essentialSpendingFloorAnnual:30000,
  accountHistory:{...structuredClone(DEFAULT_PARAMS.accountHistory),birthMonthDay:{month:1,day:1},
    roth:{mode:"documented",firstVerifiedTaxYear:2010,regularContributionBasis:0,conversions:[]}}});

describe("annual tax strategy check",()=>{
  it("matches full annual-engine outcomes for all seven paired policies without mutating the plan",()=>{
    const p=plan(),before=structuredClone(p),result=runTaxStrategyCheck(p,64,20261015);
    assertTaxStrategyComparison(p,64,20261015,result);
    for(const [i,scenario] of taxStrategyScenarios(p).entries()) {
      const direct=runMonteCarlo(scenario,64,20261015),row=result.rows[i];
      expect(row.successCount).toBe(direct.successCount);
      expect(row.meanRealConsumption).toBe(direct.outcomeDistributions.realConsumption.mean);
      expect(row.meanRealPortfolioTax).toBe(direct.outcomeDistributions.realPortfolioTax.mean);
      expect(row.meanRealShortfall).toBe(direct.outcomeDistributions.realShortfall.mean);
      expect(row.meanRealSpendingCuts).toBe(direct.outcomeDistributions.realSpendingCuts.mean);
      expect(row.p10RealEstate).toBe(direct.terminalEstateApproximation.p10);
    }
    expect(p).toEqual(before);
    expect(result.rows[1].meanRealPortfolioTax).not.toBe(result.rows[2].meanRealPortfolioTax);
  });
  it("does not pursue conversion comparisons when pretax exposure or the conversion window is absent",()=>{
    for(const p of [{...plan(),deferred:0},{...plan(),rothConversionEndAge:64}]) {
      const result=runTaxStrategyCheck(p,8,19);
      assertTaxStrategyComparison(p,8,19,result);
      for(const row of result.rows.slice(1,4)) {
        expect(row.activity).toBe("inactiveConversion");expect(row.parameterHash).toBe(result.sourceHash);
        expect(row.meanRealConsumption).toBe(result.rows[0].meanRealConsumption);expect(row.outcomeChange).toBe(false);
      }
    }
    const working={...plan(),currentAge:50,retirementAge:65,deferred:0,salary:100000,contribution401k:10000};
    expect(runTaxStrategyCheck(working,1,19).rows[2].activity).toBe("evaluated");
  });
  it("never treats a lower tax bill alone as an improved retirement outcome",()=>{
    const p=plan(),reference=runTaxStrategyCheck(p,1,123).rows[0];
    expect(annualOutcomeChange(reference,{...reference,meanRealPortfolioTax:0},p)).toBe(false);
    expect(annualOutcomeChange(reference,{...reference,meanRealConsumption:reference.meanRealConsumption*1.02},p)).toBe(true);
    expect(annualOutcomeChange(reference,{...reference,meanRealShortfall:reference.meanRealShortfall+10000},p)).toBe(true);
  });
  it("rejects stale, malformed, mispaired, inactive-but-changed and oversized results",()=>{
    const p=plan(),result=runTaxStrategyCheck(p,8,19);
    for(const mutate of [
      (r:typeof result)=>{r.rows[1].meanRealPortfolioTax=NaN;},
      (r:typeof result)=>{r.rows[1].pairedDifference.improves=9;},
      (r:typeof result)=>{r.rows[2].outcomeChange=!r.rows[2].outcomeChange;},
      (r:typeof result)=>{r.sourceScenario.annualFundFee=.01;},
      (r:typeof result)=>{Object.assign(r.materiality,{estateMinimum:1});},
    ]) {const bad=structuredClone(result);mutate(bad);expect(()=>assertTaxStrategyComparison(p,8,19,bad)).toThrow();}
    expect(()=>assertValidTaxStrategy(p,2001,1)).toThrow(/2,000/);
    expect(()=>assertValidTaxStrategy({...p,advancedTaxEnabled:false},8,1)).toThrow(/progressive/);
    expect(()=>assertValidTaxStrategy(p,8,-1)).toThrow(/seed/);
  });
  it("executes as a bounded worker job and preserves conversion stop age and all other market/spending rules",()=>{
    const p=plan(),request={type:"tax_strategy",requestId:1,parameterHash:parameterHash(p,4),params:p,numSimulations:4,seed:19,buildIdentity:BUILD_IDENTITY};
    const result=processWorkerRequest(request);expect(result.type).toBe("tax_strategy");
    if(result.type==="tax_strategy")assertTaxStrategyComparison(p,4,19,result.comparison);
    expect(processWorkerRequest({...request,numSimulations:2001,parameterHash:parameterHash(p,2001)}).type).toBe("error");
    for(const s of taxStrategyScenarios(p)) {
      expect(s.rothConversionEndAge).toBe(p.rothConversionEndAge);expect(s.meanReturn).toBe(p.meanReturn);
      expect(s.spendingPolicy).toBe(p.spendingPolicy);expect(s.accountHistory).toEqual(p.accountHistory);
    }
  });
});
