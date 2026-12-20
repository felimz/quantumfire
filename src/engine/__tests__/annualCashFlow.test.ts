import {describe,it,expect} from "vitest";
import {ScalarAnnualHoldings} from "../annualHoldings";
import {TwoAssetHoldings} from "../assetAllocation";
import {AnnualLedger} from "../ledger";
import {createTimeline} from "../timeline";
import {fundAnnualCashFlow,PlanTaxEstimates} from "../annualCashFlow";
import {calculateAnnualTax,emptyIncome,type AnnualTaxContext} from "../annualTax";
import {createRng} from "../rng";
import {AccountAccessState} from "../accountAccess";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import {suppliedIraHistory} from "./fixtures/accountHistory";
import {createPathRunner} from "../simulation";

describe("annual scalar cash-flow engine",()=>{
  it("consumes validated HSA credit once and rejects a reused summary quote",()=>{
    const p=structuredClone({...DEFAULT_PARAMS,currentAge:65,retirementAge:65,deathAge:70,hsa:10000,accountHistory:suppliedIraHistory()});
    p.accountHistory.hsa={mode:"documented",establishedDate:"2020-01-01",expenses:[]};
    const state=new AccountAccessState(p,true);state.restart();state.recordUnreimbursedMedical(2500,2026);
    const balances={taxable:0,deferred:0,roth:0,hsa:10000,cash:0},sources={...balances,hsa:3000};
    const access=state.atBoundary(balances,2026,"opening").prepare(balances,0);
    expect(access.taxEffect(sources)).toMatchObject({hsaNonmedical:500,access:{hsaQualified:2500,hsaAdditionalTax:0}});
    const quote=access.quote(sources);access.commit(quote);expect(()=>access.commit(quote)).toThrow("Stale");
    const next=state.atBoundary({...balances,hsa:7000},2026,"closing").prepare({...balances,hsa:7000},0);
    expect(next.taxEffect({...sources,hsa:1000})).toMatchObject({hsaNonmedical:1000,access:{hsaQualified:0}});
    state.restart();const reset=state.atBoundary(balances,2026,"opening").prepare(balances,0);
    expect(reset.taxEffect(sources).hsaNonmedical).toBe(3000);
  });
  it("matches summary and audit cash flows across Roth qualification and qualified care spending",()=>{
    const p=structuredClone({...DEFAULT_PARAMS,currentAge:55,retirementAge:55,deathAge:75,accountHistory:suppliedIraHistory(),hsa:1000,healthcareAnnualBaseCost:10000,
      retirementAnnualSpending:30000,withdrawalStrategy:"amount" as const,rothConversionAmount:15000});
    p.accountHistory.roth={mode:"documented",firstVerifiedTaxYear:2024,regularContributionBasis:20000,conversions:[]};
    p.accountHistory.hsa={mode:"documented",establishedDate:"2024-01-01",expenses:[]};
    p.accountHistory.qualifiedMedicalAnnualBase=8000;p.accountHistory.qualifiedMedicalConfirmed=true;
    const runner=createPathRunner(p),length=p.deathAge-p.currentAge+1;
    const audit=runner(false,undefined,0,1,createRng(812)),summary=runner(false,{path:new Float64Array(length),inflationPath:new Float64Array(length)},0,1,createRng(812));
    expect(summary.path).toEqual(audit.path);expect(summary.totalRealPortfolioTax).toBe(audit.totalRealPortfolioTax);
    expect(summary.totalRealConsumption).toBe(audit.totalRealConsumption);
  });
  it.each([0,.4,1])("preserves rebalancing, drift and common growth at equity weight %s",target=>{
    const scalar=new ScalarAnnualHoldings(200000,target),reference=new TwoAssetHoldings(200000,target),rng=createRng(91);
    for(let year=0;year<45;year++) {
      const next=year%5===0?.6:target;
      scalar.rebalance(next);reference.rebalance(next);
      scalar.contribute(3000,next);reference.contribute(3000,next);
      scalar.withdraw(1000,next);reference.withdraw(1000,next);
      const e=.6+rng.next(),b=.9+rng.next()*.2,factor=next*e+(1-next)*b;
      scalar.applyGrowth(e,b,factor);reference.applyGrowth(e,b);
      // Terminal funding may occur while assets are drifted.
      scalar.withdraw(500,next);reference.withdraw(500,next);
      scalar.contribute(700,next);reference.contribute(700,next);
      expect(scalar.getTotalValue()).toBeCloseTo(reference.getTotalValue(),5);
      expect(scalar.snapshot().equity).toBeCloseTo(reference.snapshot().equity,5);
      expect(scalar.snapshot().bonds).toBeCloseTo(reference.snapshot().bonds,5);
    }
    scalar.withdraw(scalar.getTotalValue(),target);expect(scalar.snapshot()).toEqual({equity:0,bonds:0});
  });
  it.each([true,false])("retains audit totals and budget priority with medicalFirst=%s",medicalFirst=>{
    const opening={taxable:10000,deferred:20000,roth:5000,hsa:3000,cash:500};
    const period=createTimeline(67,68,2026)[0],audit=new AnnualLedger(period,opening,1,true),summary=new AnnualLedger(period,opening,1,false);
    for(const taxDue of [1200,-400]) {
      const sources={taxable:2000,deferred:1000,roth:300,hsa:0,cash:0};
      expect(summary.applyAnnualFunding(500,sources,10,taxDue)).toBe(audit.applyAnnualFunding(500,sources,10,taxDue));
    }
    expect(summary.consumeAnnualBudget(medicalFirst?800:0,1500,9000,medicalFirst)).toEqual(audit.consumeAnnualBudget(medicalFirst?800:0,1500,9000,medicalFirst));
    audit.recordTax(1200,100,800);summary.recordTax(1200,100,800);
    expect(summary.balances()).toEqual(audit.balances());
    const detail=audit.close(1.03);const totals=summary.closeSummary(1.03);
    for(const key of Object.keys(totals) as (keyof typeof totals)[])expect(totals[key]).toBe(detail[key]);
  });
  it("rejects an invalid funding movement before changing balances",()=>{
    const ledger=new AnnualLedger(createTimeline(65,66,2026)[0],{cash:0,taxable:100,deferred:50,roth:0,hsa:0},1,false),before=ledger.balances();
    expect(()=>ledger.applyAnnualFunding(60,{cash:0,taxable:0,deferred:0,roth:0,hsa:0},0,0)).toThrow("available");
    expect(()=>ledger.applyAnnualFunding(0,{cash:0,taxable:100,deferred:0,roth:0,hsa:0},101,0)).toThrow("fee");
    expect(ledger.balances()).toEqual(before);
  });
  it("corrects a bad tax estimate across source cliffs and reports real exhaustion",()=>{
    const net=(gross:number)=>Math.min(gross,1000)+Math.max(0,gross-1000)*.6;
    const funded=fundAnnualCashFlow(8000,20000,0,0,10000,net,25);
    expect(funded.shortfall).toBe(0);expect(funded.netCash).toBeGreaterThanOrEqual(8000);expect(funded.netCash-8000).toBeLessThanOrEqual(50);
    const exhausted=fundAnnualCashFlow(20000,10000,0,0,10000,net,25);
    expect(exhausted).toMatchObject({exhausted:true,funded:6400,shortfall:13600});
    expect(()=>fundAnnualCashFlow(100,1000,0,NaN,100,net,25)).toThrow("Invalid annual");
    expect(()=>fundAnnualCashFlow(100,1000,0,0,100,()=>NaN,25)).toThrow("Nonfinite");
  });
  it("changes tax estimates with actual income, gains, CPI and source eligibility",()=>{
    const planner=new PlanTaxEstimates(),context:AnnualTaxContext={year:2035,age:70,bracketIndex:1,mode:"singleAge2026",incomeRate:.22,capitalGainsRate:.15,withholding:0,carryforward:{shortTerm:0,longTerm:0}};
    const income=emptyIncome();income.pension=80000;const base=calculateAnnualTax(income,context);
    const sale={grossSold:10000,netProceeds:10000,transactionCost:0,realizedGains:5000,realizedLosses:0,shortTermGains:0,longTermGains:5000};
    const sources={cash:0,taxable:10000,deferred:0,roth:0,hsa:0};
    const gains=planner.withdrawalTax(base,context,sources,sale,0,undefined,0);
    expect(gains).toBeGreaterThan(0);
    expect(planner.withdrawalTax(base,context,{...sources,taxable:0,roth:10000},{...sale,longTermGains:0},0,undefined,0)).toBe(0);
    income.pension=250000;const high=calculateAnnualTax(income,context);
    expect(planner.withdrawalTax(high,context,{...sources,deferred:50000},sale,0,undefined,0)).toBeGreaterThan(gains);
    expect(planner.withdrawalTax(base,{...context,bracketIndex:2},sources,sale,0,undefined,0)).toBeLessThan(gains);
  });
});
