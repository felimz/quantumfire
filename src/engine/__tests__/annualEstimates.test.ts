import {describe,it,expect} from "vitest";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import {AnnualHoldings,AnnualTaxableHoldings} from "../annualHoldings";
import {TwoAssetHoldings,TwoAssetTaxableAccount} from "../assetAllocation";
import {prepareTradeDate} from "../tradeDate";
import {createRng} from "../rng";
import {runPath} from "../simulation";
import {runMonteCarlo} from "../monteCarlo";
import {estimateCashFunding} from "../settlement";
import {parseScenarioQuery,serializeScenarioQuery} from "../../utils/url";
import {parameterHash,validateScenario} from "../../plan/scenario";
import {assertValidResult} from "../resultContract";
import {suppliedIraHistory} from "./fixtures/accountHistory";

describe("annual planning books",()=>{
  it("clears both assets and all basis exactly on full liquidation",()=>{
    const date=prepareTradeDate("2026-12-31"),book=new AnnualTaxableHoldings(1242600,.5,.37),holdings=new AnnualHoldings(1242600,.37);
    for(let i=0;i<7;i++){book.applyMarketGrowth(1.1234,.9876,date);holdings.applyGrowth(1.1234,.9876);}
    book.sellForCash(book.getTotalValue(),"HIFO",date);holdings.withdraw(holdings.getTotalValue(),.37);
    expect(book.positions()).toEqual({equity:0,bonds:0});expect(book.getTotalBasis()).toBe(0);
    expect(holdings.snapshot()).toEqual({equity:0,bonds:0});
  });
  it.each([0,.4,1])("preserves two-asset values and aggregate basis through annual operations at target %s",target=>{
    const opening=prepareTradeDate("2024-01-01"),fast=new AnnualTaxableHoldings(100000,.5,target),detailed=new TwoAssetTaxableAccount(100000,.5,opening,target,0,0,true);
    const f=new AnnualHoldings(200000,target),d=new TwoAssetHoldings(200000,target),rng=createRng(42);
    for(let i=0;i<40;i++) {
      const date=prepareTradeDate(`${2026+i}-01-01`),close=prepareTradeDate(`${2026+i}-12-31`),nextTarget=i%3===0?.3:target;
      fast.setTargetEquity(nextTarget);detailed.setTargetEquity(nextTarget);
      fast.addContribution(1000,date);detailed.addContribution(1000,date);f.contribute(1500,nextTarget);d.contribute(1500,nextTarget);
      const gross=Math.min(2000,fast.getTotalValue()/2),sale=fast.sellForCash(gross,"HIFO",date),reference=detailed.sellForCash(gross,"HIFO",date);
      expect(sale.longTermGains).toBeCloseTo(reference.longTermGains,5);
      f.withdraw(500,nextTarget);d.withdraw(500,nextTarget);
      const e=.7+rng.next()*.6,b=.95+rng.next()*.1,base=fast.positions();
      fast.applyMarketGrowth(e,b,close);detailed.applyMarketGrowth(e,b,close);f.applyGrowth(e,b);d.applyGrowth(e,b);
      fast.reinvestAnnualIncome(base.equity*.015,base.bonds*.04,close);detailed.reinvestAnnualIncome(base.equity*.015,base.bonds*.04,close);
      const rebalance=fast.prepareRebalance(nextTarget,close).commit(),referenceRebalance=detailed.prepareRebalance(nextTarget,close).commit();
      expect(rebalance.sale.longTermGains).toBeCloseTo(referenceRebalance.sale.longTermGains,5);
      f.rebalance(nextTarget);d.rebalance(nextTarget);
      expect(fast.getTotalBasis()).toBeCloseTo(detailed.getTotalBasis(),5);expect(fast.getTotalValue()).toBeCloseTo(detailed.getTotalValue(),5);
      expect(f.getTotalValue()).toBeCloseTo(d.getTotalValue(),5);
    }
    fast.restart(5000,.8,target);expect(fast.getTotalValue()).toBe(5000);expect(fast.getTotalBasis()).toBe(4000);
  });
  it("recognizes a total loss once and does not transfer old basis to new money",()=>{
    const book=new AnnualTaxableHoldings(100000,.5,.4),date=prepareTradeDate("2026-12-31");
    book.applyMarketGrowth(0,0,date);expect(book.hasRecognizedLoss()).toBe(true);
    expect(book.sellForCash(0,"HIFO",date).longTermGains).toBe(-50000);
    expect(book.sellForCash(0,"HIFO",date).longTermGains).toBe(0);
    book.addContribution(10000,date);expect(book.getTotalBasis()).toBe(10000);expect(book.getNetUnrealizedGain()).toBe(0);
  });
});

describe("automatic annual funding",()=>{
  it.each([0,.4,1])("retains identical generated market and persistent CPI sequences with bonds=%s",bondAllocation=>{
    const p={...DEFAULT_PARAMS,bondAllocation,annualFundFee:.0025,taxableEquityYield:.015,taxableBondYield:.04};
    const market=(taxCalculation:"automatic"|"detailed")=>runPath({...p,taxCalculation},false,undefined,0,1,createRng(907)).annualRecords!
      .map(r=>[r.equityMarketReturn,r.bondMarketReturn,r.inflationRate,r.requirements.filter(q=>q.category!=="consumption").map(q=>q.required)]);
    expect(market("automatic")).toEqual(market("detailed"));
  });
  it.each(["copula","jumps"])("preserves the optional %s market sequence",feature=>{
    const p={...DEFAULT_PARAMS,copulaEnabled:feature==="copula",jumpDiffusionEnabled:feature==="jumps",jumpIntensity:.5,bondAllocation:.4};
    const run=(taxCalculation:"automatic"|"detailed")=>runPath({...p,taxCalculation},false,undefined,0,1,createRng(908)).annualRecords!
      .map(r=>[r.equityMarketReturn,r.bondMarketReturn,r.inflationRate]);
    expect(run("automatic")).toEqual(run("detailed"));
  });
  it("keeps conversion room active through Social Security phase-in for a pretax-funded plan",()=>{
    const p={...DEFAULT_PARAMS,currentAge:65,retirementAge:65,deathAge:74,withdrawalStrategy:"amount" as const,retirementAnnualSpending:60000,
      taxable:0,deferred:1242600,roth:0,hsa:0,salary:0,accountHistory:suppliedIraHistory(),bondAllocation:.4,glidepathEnabled:false};
    const a=runPath({...p,taxCalculation:"automatic"},true),d=runPath({...p,taxCalculation:"detailed"},true);
    for(let year=0;year<8;year++) {
      expect(a.annualRecords![year].conversion).toBeGreaterThan(d.annualRecords![year].conversion*.95);
      expect(Math.abs(a.path[year+1]-d.path[year+1])/d.path[year+1]).toBeLessThan(.01);
    }
  });
  it("keeps a funded endpoint and reinvestable surplus across a source kink",()=>{
    const net=(gross:number)=>Math.min(gross,1000)+Math.max(0,gross-1000)*.7;
    const result=estimateCashFunding(8000,20000,net,25);
    expect(result.funded).toBe(8000);expect(result.shortfall).toBe(0);expect(result.netCash).toBeGreaterThanOrEqual(8000);
    expect(result.netCash-8000).toBeLessThanOrEqual(50);
    expect(estimateCashFunding(30000,20000,net,25)).toMatchObject({exhausted:true,funded:14300,shortfall:15700});
    expect(()=>estimateCashFunding(-1,100,net,25)).toThrow("Invalid annual");
  });
  it("distinguishes modes in links, worker identity and exported provenance",()=>{
    expect(DEFAULT_PARAMS.taxCalculation).toBe("automatic");
    expect(parseScenarioQuery("").params.taxCalculation).toBe("automatic");
    expect(parseScenarioQuery("?v=15").params.taxCalculation).toBe("detailed");
    const p={...DEFAULT_PARAMS,taxCalculation:"detailed" as const};
    expect(parseScenarioQuery(serializeScenarioQuery(p)).params.taxCalculation).toBe("detailed");
    expect(parameterHash(p,1)).not.toBe(parameterHash(DEFAULT_PARAMS,1));
    expect(validateScenario({...p,taxCalculation:"invalid"}).some(i=>i.field==="taxCalculation")).toBe(true);
    const result=runMonteCarlo({...DEFAULT_PARAMS,deathAge:41},2,42);expect(result.provenance.taxModel).toContain("/automatic");
    result.provenance.taxModel="singleAge2026/detailed";expect(()=>assertValidResult(result)).toThrow("tax planning mode");
  });
});
