import {describe,it,expect} from "vitest";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import {planContributions} from "../contributions";
import {runPath} from "../simulation";
import {runMonteCarlo} from "../monteCarlo";
import {baselineProjectionRows} from "../../utils/projectionExport";

const clean = () => ({...DEFAULT_PARAMS,currentAge:65,retirementAge:65,deathAge:68,taxable:0,deferred:0,roth:100,hsa:0,cashBuffer:0,
  accountAccessMode:"legacyUnqualified" as const,salary:0,contribution401k:0,contributionRoth:0,contributionHSA:0,contributionBrokerage:0,
  companyMatchRate:0,companyDiscretionaryRate:0,socialSecurityMonthly:0,pensionEnabled:false,realEstateDownsizeEnabled:false,
  healthcareEnabled:false,ltcShockEnabled:false,rothConversionEnabled:false,taxAwareBracketFill:false,
  advancedTaxEnabled:false,taxRateIncome:0,taxRateCapGains:0,meanReturn:0,volatility:0,bondMeanReturn:0,bondVolatility:0,
  inflationRate:0,stochasticInflationEnabled:false,jumpDiffusionEnabled:false,copulaEnabled:false,glidepathEnabled:false,
  bondAllocation:0,initialWithdrawalRate:.6,essentialSpendingFloorAnnual:30});

describe("independent supported policy acceptance",()=>{
  it("caps regular wrappers, redirects only employee money and excludes excess employer deposits",()=>{
    expect(planContributions(40,1,200000,40000,100000,10000,6000,1000)).toEqual({
      employeeDeferred:24500,employerDeferred:47500,roth:7500,hsa:4400,brokerage:20600,
      redirectedEmployeeSavings:19600,excludedEmployerDeposit:52500});
    const older=planContributions(55,1.1,200000,50000,0,20000,10000,0);
    expect(older.employeeDeferred).toBeCloseTo(26950,8);
    expect(older.roth).toBeCloseTo(9460,8);
    expect(older.hsa).toBeCloseTo(5840,8);
    expect(older.employeeDeferred+older.roth+older.hsa+older.brokerage).toBeCloseTo(80000,8);
    expect(planContributions(40,1,5000,10000,10000,1000,0,0)).toMatchObject({employeeDeferred:5000,employerDeferred:0,roth:0,brokerage:6000});
    expect(()=>planContributions(40,NaN,5000,0,0,0,0,0)).toThrow("contribution plan");
  });
  it("deposits planned external savings once, with no salary deposit or invented employer cash",()=>{
    const params={...clean(),currentAge:40,retirementAge:41,deathAge:41,roth:0,salary:100000,
      contribution401k:40000,contributionRoth:10000,contributionHSA:6000,contributionBrokerage:1000,
      companyMatchRate:1,essentialSpendingFloorAnnual:0};
    const result=runPath(params,true),record=result.annualRecords![0];
    // Employee saving: $57,000; allowed employer: $47,500. Salary is tax context.
    expect(record.closingWealth).toBe(104500);
    expect(record.externalInflows).toBe(104500);
    expect(record.closing).toMatchObject({deferred:72000,roth:7500,hsa:4400,taxable:20600});
    expect(record.conservationResidual).toBe(0);
  });
  it("limits employer percentage deposits to the published $360,000 compensation base",()=>{
    const params={...clean(),currentAge:40,retirementAge:41,deathAge:41,roth:0,salary:1000000,
      companyMatchRate:.1,essentialSpendingFloorAnnual:0};
    const record=runPath(params,true).annualRecords![0];
    expect(record.closingWealth).toBe(36000);
    expect(record.contributions).toMatchObject({employerDeferred:36000,excludedEmployerDeposit:64000});
    expect(record.externalInflows).toBe(36000);
  });
  it("reports guardrail cuts separately from exact funding and essential-floor shortfalls",()=>{
    const params={...clean(),spendingPolicy:"guytonKlinger" as const};
    const result=runMonteCarlo(params,3,42),path=runPath(params,true);
    expect(path.annualRecords!.map(row=>row.requiredConsumption)).toEqual([60,54,30]);
    expect(path.annualRecords!.map(row=>row.fundedConsumption)).toEqual([60,40,0]);
    expect(path.totalRealSpendingCuts).toBe(36);
    expect(path.spendingCutYears).toBe(2);
    expect(path.maximumRealSpendingReduction).toBe(.5);
    expect(path.totalRealEssentialSpendingShortfall).toBe(30);
    expect(path.totalRealShortfall).toBe(44);
    expect(result.successCount).toBe(0);
    expect(result.outcomeDistributions.realSpendingCuts.mean).toBe(36);
    expect(baselineProjectionRows(result).map(row=>row.spendingCutReal)).toEqual([0,0,6,30]);
  });
  it("Vanguard-style real floor produces a $100 real cut from a $4,000 target under 2% CPI",()=>{
    const params={...clean(),deathAge:67,roth:100000,initialWithdrawalRate:.04,essentialSpendingFloorAnnual:0,
      spendingPolicy:"vanguardDynamic" as const,inflationRate:.02};
    const result=runPath(params,true);
    // No investment return: 96,000 remains, so 3,840 is below 4,000*1.02*.975.
    expect(result.annualRecords![1].requiredConsumption).toBeCloseTo(3978,8);
    expect(result.totalRealSpendingCuts).toBeCloseTo(100,8);
    expect(result.maximumRealSpendingReduction).toBeCloseTo(.025,8);
  });
  it("uses selected medical inflation for care costs even when baseline medical spending is disabled",()=>{
    const params={...clean(),currentAge:80,retirementAge:80,deathAge:83,roth:10000,initialWithdrawalRate:0,
      essentialSpendingFloorAnnual:0,healthcareInflationRate:.1,ltcShockEnabled:true,ltcShockLifetimeProbability:1,
      ltcShockAnnualCost:100,ltcShockDuration:3,ltcShockStartAge:80,healthcareAnnualBaseCost:0};
    expect(runPath(params,true).annualRecords!.map(row=>row.requiredConsumption)).toEqual([100,110.00000000000001,121.00000000000001]);
    expect(runPath({...params,healthcareEnabled:true},true).totalRealConsumption).toBeCloseTo(331,8);
  });
});
