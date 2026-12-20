import {describe,it,expect} from "vitest";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import {createPathRunner} from "../simulation";
import {calculateAnnualTax,emptyIncome,type AnnualTaxContext} from "../annualTax";
import {Mulberry32Rng} from "../rng";
import type {MarketTape} from "../marketTape";
import {AnnualLedger} from "../ledger";
import {createTimeline} from "../timeline";
import {TaxableLotTracker} from "../portfolio";
import {tryAnnualCashFunding} from "../cashFlow";

describe("annual withdrawal and tax reuse",()=>{
  it("leaves pending capital losses and balances intact for ordinary funding",()=>{
    const lots=new TaxableLotTracker(10000,.7);lots.applyGrowth(0,0);
    const ledger=new AnnualLedger(createTimeline(70,71,2026)[0],{taxable:0,deferred:0,roth:0,hsa:0,cash:5000});
    const context:AnnualTaxContext={year:2026,age:70,bracketIndex:1,mode:"singleBasic2026",incomeRate:.22,
      capitalGainsRate:.15,withholding:0,carryforward:{shortTerm:0,longTerm:0}};
    const before=ledger.balances();
    expect(tryAnnualCashFunding(ledger,lots,emptyIncome(),context,1000,{priorityCash:5000,proportional:false},0)).toBeUndefined();
    expect(ledger.balances()).toEqual(before);expect(lots.hasRecognizedLoss()).toBe(true);
  });
  it.each(["benefit-funded","tax-needs-sale","conversion","qualified-medical"])(
    "preserves the full ledger and annual flows for %s",name=>{
      const params=structuredClone({...DEFAULT_PARAMS,currentAge:75,retirementAge:75,deathAge:80,
        salary:0,socialSecurityMonthly:0,pensionEnabled:true,pensionStartAge:75,pensionMonthly:10000,
        withdrawalStrategy:"amount" as const,retirementAnnualSpending:40000,
        rothConversionEnabled:false,taxAwareBracketFill:false,ltcShockEnabled:false});
      if(name==="tax-needs-sale"){params.pensionMonthly=5000;params.retirementAnnualSpending=52000;}
      if(name==="conversion"){params.rothConversionEnabled=true;params.rothConversionEndAge=80;}
      if(name==="qualified-medical"){
        params.accountHistory.qualifiedMedicalAnnualBase=4000;
        params.accountHistory.qualifiedMedicalConfirmed=true;
      }
      const run=createPathRunner(params),size=params.deathAge-params.currentAge+1;
      for(const seed of [42,12345]){
        const detailed=run(false,undefined,0,1,new Mulberry32Rng(seed));
        const buffers={path:new Float64Array(size),inflationPath:new Float64Array(size),
          totalWithdrawal:new Float64Array(size),taxPaid:new Float64Array(size)};
        const summary=run(false,buffers,0,1,new Mulberry32Rng(seed));
        for(const key of ["path","inflationPath","totalWithdrawal","taxPaid"] as const)
          expect(summary[key]).toEqual(detailed[key]);
        for(const key of ["estateValue","totalRealConsumption","totalRealPortfolioTax","totalRealShortfall",
          "isBankrupt","bankruptcyAge","shortfallYears","firstDepletionAge"] as const)
          expect(summary[key]).toBe(detailed[key]);
        for(const record of detailed.annualRecords!)expect(record.tax).toEqual(calculateAnnualTax(record.income,record.taxContext));
      }
    });

  it.each(["stock-distribution","bond-interest","rebalance","reserve-interest","total-loss"])(
    "settles actual closing income changes for %s",name=>{
      const params={...DEFAULT_PARAMS,currentAge:67,retirementAge:67,deathAge:70,
        salary:0,pensionEnabled:true,pensionStartAge:67,pensionMonthly:7000,
        withdrawalStrategy:"amount" as const,retirementAnnualSpending:40000,
        rothConversionEnabled:false,taxAwareBracketFill:false,ltcShockEnabled:false,
        bondAllocation:name==="rebalance"||name==="bond-interest" ? .4 : 0,
        taxableEquityYield:name==="stock-distribution" ? .025 : 0,
        taxableBondYield:name==="bond-interest" ? .04 : 0,
        cashBufferEnabled:name==="reserve-interest",cashBuffer:50000,cashBufferTargetYield:.04};
      const marketTape:MarketTape={id:"closing-income-reuse-oracle",sourceVersion:"1",definition:"Synthetic annual tax recognition cases",
        cashDefinition:"assumedDepositInterest",periods:Array.from({length:3},(_,i)=>({sourceYear:2000+i,
          equityReturn:name==="total-loss"&&i===0 ? -1 : .15,bondReturn:name==="total-loss"&&i===0 ? -1 : -.04,
          cashInterestRate:.04,inflationRate:.026}))};
      const result=createPathRunner(params,{marketTape})(false,undefined,0,1,new Mulberry32Rng(42));
      for(const record of result.annualRecords!){
        expect(record.tax).toEqual(calculateAnnualTax(record.income,record.taxContext));
        expect(Math.abs(record.conservationResidual)).toBeLessThan(.01);
      }
      const income=result.annualRecords![0].income;
      if(name==="stock-distribution")expect(income.qualifiedDividends).toBeGreaterThan(0);
      if(name==="bond-interest"||name==="reserve-interest")expect(income.interest).toBeGreaterThan(0);
      if(name==="rebalance")expect(result.annualRecords![0].allocation.taxableRebalance!.sale.realizedGains).toBeGreaterThan(0);
      if(name==="total-loss")expect(income.longTermGains).toBeLessThan(0);
    });
});
