import {describe,it,expect} from "vitest";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import {createPathRunner} from "../simulation";
import {Mulberry32Rng} from "../rng";
import type {MarketTape} from "../marketTape";

describe("verified zero-withdrawal accumulation settlement",()=>{
  it("preserves rejection of unsupported flat-tax funding domains even with no withdrawal",()=>{
    const params={...DEFAULT_PARAMS,currentAge:67,retirementAge:70,deathAge:68,salary:0,
      advancedTaxEnabled:false,taxRateIncome:.9,healthcareEnabled:false,ltcShockEnabled:false};
    const run=createPathRunner(params);
    expect(()=>run(false,undefined,0,1,new Mulberry32Rng(42))).toThrow("monotone flat funding domain");
    expect(()=>run(false,{path:new Float64Array(2),inflationPath:new Float64Array(2)},0,1,new Mulberry32Rng(42))).toThrow("monotone flat funding domain");
  });
  it.each(["blocked-conversion","eligible-conversion","loss-refund","benefit-income","flat-tax"])(
    "matches full annual records for %s while preserving basis and later withdrawals",name=>{
      const params=structuredClone({...DEFAULT_PARAMS,currentAge:45,retirementAge:55,deathAge:65,
        bondAllocation:.4,taxableEquityYield:.015,taxableBondYield:.04});
      if(name==="eligible-conversion")params.accountHistory.deferred={...params.accountHistory.deferred,
        planType:"traditionalIRA",access:"available",accessDocumented:true,rolloverEligible:true};
      if(name==="benefit-income"){params.pensionEnabled=true;params.pensionStartAge=45;params.pensionMonthly=1000;}
      if(name==="flat-tax")params.advancedTaxEnabled=false;
      const marketTape:MarketTape={id:"accumulation-funding-oracle",sourceVersion:"1",definition:"Synthetic annual loss, recovery and later withdrawals",
        cashDefinition:"assumedDepositInterest",periods:Array.from({length:20},(_,i)=>({sourceYear:2000+i,
          equityReturn:name==="loss-refund" && i===0 ? -1 : .07,bondReturn:name==="loss-refund" && i===0 ? -1 : .03,
          cashInterestRate:0,inflationRate:.026}))};
      const run=createPathRunner(params,{marketTape});
      for(const seed of [42,12345]){
        const detailed=run(false,undefined,0,1,new Mulberry32Rng(seed));
        const buffers={path:new Float64Array(21),inflationPath:new Float64Array(21)};
        const summary=run(false,buffers,0,1,new Mulberry32Rng(seed));
        expect(summary.path).toEqual(detailed.path);expect(summary.inflationPath).toEqual(detailed.inflationPath);
        for(const key of ["estateValue","totalRealShortfall","totalRealConsumption","totalRealPortfolioTax",
          "isBankrupt","bankruptcyAge","shortfallYears","firstDepletionAge","marketCrashes"] as const)
          expect(summary[key]).toBe(detailed[key]);
      }
    });
});
