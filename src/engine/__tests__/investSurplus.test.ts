import {describe,it,expect} from "vitest";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import type {SimulationParams} from "../../types";
import {createPathRunner,runPath} from "../simulation";
import {Mulberry32Rng,pathSeedAt} from "../rng";
import {suppliedIraHistory} from "./fixtures/accountHistory";

const base=():SimulationParams=>({...DEFAULT_PARAMS,accountHistory:suppliedIraHistory(),
  currentAge:65,retirementAge:65,deathAge:66,taxable:0,deferred:0,roth:0,hsa:0,cashBuffer:0,
  salary:0,salaryGrowth:0,contribution401k:0,contributionRoth:0,contributionBrokerage:0,
  contributionHSA:0,companyMatchRate:0,companyDiscretionaryRate:0,socialSecurityMonthly:0,
  pensionEnabled:false,realEstateDownsizeEnabled:false,healthcareEnabled:false,ltcShockEnabled:false,
  cashBufferEnabled:false,cashBufferTargetYield:0,rothConversionEnabled:false,taxAwareBracketFill:false,
  proportionalWithdrawals:false,withdrawalStrategy:"replacement",retirementSpendReplacement:1,
  meanReturn:0,volatility:0,bondMeanReturn:0,bondVolatility:0,bondAllocation:0.4,glidepathEnabled:false,
  inflationRate:0,stochasticInflationEnabled:false,jumpDiffusionEnabled:false,copulaEnabled:false,
  advancedTaxEnabled:false,taxRateIncome:0,taxRateCapGains:0});

describe("fully invested retirement cash policy",()=>{
  it("preserves imported opening cash as invested principal, including a zero-period horizon",()=>{
    const result=runPath({...base(),deathAge:65,taxable:100,cashBuffer:100},true);
    expect([...result.cashPath]).toEqual([0]);
    expect([...result.taxablePath]).toEqual([200]);
    expect([...result.path]).toEqual([200]);
    const spent=runPath({...base(),cashBuffer:100,salary:100,taxRateCapGains:0.2},true);
    expect(spent.annualRecords![0].income.longTermGains).toBe(0);
    expect(spent.annualRecords![0].tax.totalTax).toBe(0);
    expect(spent.totalShortfall).toBe(0);
    expect([...spent.path]).toEqual([100,0]);
  });

  it("invests pension surplus before returns at the selected mix and reconciles all receipts",()=>{
    const result=createPathRunner({...base(),salary:10000,pensionEnabled:true,pensionMonthly:1000,pensionStartAge:65},
      {marketTape:{id:"surplus-mix",sourceVersion:"1",definition:"controlled returns",cashDefinition:"assumedDepositInterest",
        periods:[{sourceYear:2020,equityReturn:0.2,bondReturn:-0.1,cashInterestRate:0.8,inflationRate:0}]}})(true);
    const row=result.annualRecords![0];
    expect(row.allocation.preReturn.taxable).toEqual({equity:1200,bonds:800});
    expect(row.investmentGain).toBeCloseTo(160,8);
    expect(row.closingWealth).toBeCloseTo(2160,8);
    expect(row.fundedConsumption).toBe(10000);
    expect(row.externalInflows).toBe(12000);
    expect(row.closing.cash).toBe(0);
    expect(row.income.interest).toBe(0);
    expect(row.cashInterestRate).toBe(0);
    expect(row.conservationResidual).toBeCloseTo(0,8);
    expect([...result.cashPath]).toEqual([0,0]);
  });

  it("taxes required distributions before investing their unused proceeds",()=>{
    const result=runPath({...base(),currentAge:75,retirementAge:75,deathAge:76,
      deferred:246000,taxRateIncome:0.2},true);
    const row=result.annualRecords![0];
    expect(row.income.deferred).toBeCloseTo(10000,8);
    expect(row.taxLiability).toBeCloseTo(2000,8);
    expect(row.closing).toMatchObject({deferred:236000,taxable:8000,cash:0});
    expect(row.allocation.preReturn.taxable).toEqual({equity:4800,bonds:3200});
    expect(row.conservationResidual).toBeCloseTo(0,8);
  });

  it("invests a closing tax refund without giving it the elapsed year's return",()=>{
    const params={...base(),currentAge:40,retirementAge:65,deathAge:42,salary:100000,
      taxable:10000,taxableBasisRatio:1,advancedTaxEnabled:true};
    const result=createPathRunner(params,{marketTape:{id:"refund",sourceVersion:"1",definition:"controlled loss",cashDefinition:"assumedDepositInterest",
      periods:[{sourceYear:2020,equityReturn:-0.1,bondReturn:-0.5,cashInterestRate:0,inflationRate:0},{sourceYear:2021,equityReturn:0,bondReturn:0,cashInterestRate:0,inflationRate:0}]}})(true);
    const row=result.annualRecords![0];
    expect(row.income.longTermGains).toBeLessThan(0);
    expect(row.portfolioTaxPaid).toBeLessThan(0);
    expect(row.investmentGain).toBe(-2600);
    expect(row.closing.taxable).toBeCloseTo(7400-row.portfolioTaxPaid,6);
    expect(row.closing.cash).toBe(0);
    expect(row.conservationResidual).toBeCloseTo(0,8);
    expect([...result.cashPath]).toEqual([0,0,0]);
  });

  it("keeps cash reserves available to explicitly configured headless scenarios",()=>{
    const result=runPath({...base(),cashBufferEnabled:true,cashBuffer:100,cashBufferTargetYield:0.1},true);
    expect(result.cashPath[0]).toBe(100);
    expect(result.cashPath[1]).toBeCloseTo(110,8);
    expect(result.annualRecords![0].income.interest).toBeCloseTo(10,8);
  });

  it("does not exceed Roth availability when proportional liquidation rounds upward",()=>{
    // Failed production comparison: root 20261013, path 17, proportional mode.
    const params={...DEFAULT_PARAMS,proportionalWithdrawals:true};
    const result=runPath(params,false,undefined,0,1,new Mulberry32Rng(pathSeedAt(20261013,17),true));
    expect(result.annualRecords).toHaveLength(params.deathAge-params.currentAge);
    for(const row of result.annualRecords!) {
      expect(row.conservationResidual).toBeCloseTo(0,5);
      expect(row.closing.cash).toBe(0);
    }
  });
});
