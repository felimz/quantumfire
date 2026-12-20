import {describe,it,expect} from "vitest";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import {estimateSocialSecurityPIA,AnnualSocialSecurity} from "../socialSecurity";
import {runPath,createPathRunner} from "../simulation";
import {baselineProjectionRows} from "../../utils/projectionExport";
import {runMonteCarlo} from "../monteCarlo";

const base=()=>({...DEFAULT_PARAMS,currentAge:55,retirementAge:55,deathAge:56,taxable:0,deferred:20000,roth:0,hsa:0,cashBuffer:0,
  salary:10000,salaryGrowth:0,contribution401k:0,contributionRoth:0,contributionBrokerage:0,contributionHSA:0,
  companyMatchRate:0,companyDiscretionaryRate:0,socialSecurityMonthly:0,pensionEnabled:false,realEstateDownsizeEnabled:false,
  healthcareEnabled:false,ltcShockEnabled:false,rothConversionEnabled:false,taxAwareBracketFill:false,
  proportionalWithdrawals:false,withdrawalStrategy:"replacement" as const,retirementSpendReplacement:1,
  meanReturn:0,volatility:0,bondMeanReturn:0,bondVolatility:0,bondAllocation:0,glidepathEnabled:false,
  inflationRate:0,stochasticInflationEnabled:false,jumpDiffusionEnabled:false,copulaEnabled:false,
  advancedTaxEnabled:false,taxRateIncome:0,taxRateCapGains:0});

describe("automatic retirement rollover",()=>{
  it("rolls deferred dollars tax-free without waiving the IRA's early cash-withdrawal tax",()=>{
    const result=runPath(base(),true),row=result.annualRecords![0];
    expect(row.deferredRollover).toBe(20000);
    expect(row.income.conversions).toBe(0);
    expect(row.income.deferred).toBeCloseTo(10000/0.9,2);
    expect(row.income.deferredAdditionalTax).toBeCloseTo(10000/9,2);
    expect(row.closing.deferred).toBeCloseTo(20000-10000/0.9,2);
    expect(row.shortfall).toBe(0);
    expect(row.conservationResidual).toBeCloseTo(0,8);
  });
  it("keeps an unconfirmed employer plan inaccessible before retirement, then permits taxable conversions",()=>{
    const params={...base(),currentAge:54,retirementAge:55,deathAge:57,salary:0,taxable:10000,deferred:50000,
      rothConversionEnabled:true,rothConversionAmount:5000,taxRateIncome:0.2};
    const runner=createPathRunner(params),result=runner(true);
    expect(result.annualRecords!.map(row=>row.deferredRollover)).toEqual([0,50000,0]);
    expect(result.annualRecords!.map(row=>row.conversion)).toEqual([0,5000,5000]);
    expect(result.annualRecords![1].taxLiability).toBe(1000);
    expect(result.annualRecords![1].income.deferredAdditionalTax).toBe(0);
    expect(result.closingAccessHistory!.roth.conversions).toEqual([
      {taxYear:2027,taxable:5000,nontaxable:0},{taxYear:2028,taxable:5000,nontaxable:0}]);
    expect(runner(true)).toEqual(result); // Reusing a path must reset the rollover/clock state.
  });
  it("excludes RMDs from the rollover amount and conversion budget, and exports the wrapper transition",()=>{
    const params={...base(),currentAge:75,retirementAge:75,deathAge:76,deferred:246000,salary:0,
      rothConversionEnabled:true,rothConversionAmount:500000,rothConversionEndAge:80};
    const result=runMonteCarlo(params,2,42),row=result.baselineRecords[0];
    expect(row.income.deferred).toBe(10000);
    expect(row.deferredRollover).toBe(236000);
    expect(row.conversion).toBe(236000);
    expect(row.closingWealth).toBe(246000);
    expect(row.taxLiability).toBe(0);
    expect(baselineProjectionRows(result)[1].deferredRollover).toBe(236000);
  });
  it("retains explicitly disabled rollover assumptions",()=>{
    const row=runPath({...base(),deferredRolloverAtRetirement:false},true).annualRecords![0];
    expect(row.deferredRollover).toBe(0);
    expect(row.shortfall).toBe(10000);
    expect(row.closingWealth).toBe(20000);
  });
});

describe("salary-based single-worker Social Security estimate",()=>{
  const params={...DEFAULT_PARAMS,currentAge:26,retirementAge:67,socialSecurityAge:67,salary:12000,salaryGrowth:0,inflationRate:0};
  it("uses the highest 35 years and the statutory 2026 PIA formula",()=>{
    expect(estimateSocialSecurityPIA(params)).toBe(900); // AIME 1000, entirely at 90%.
    expect(estimateSocialSecurityPIA({...params,salary:24000})).toBe(1385.8);
  });
  it("fills missing computation years with zeros and requires 40 estimated credits",()=>{
    expect(estimateSocialSecurityPIA({...params,retirementAge:35})).toBe(0);
    expect(estimateSocialSecurityPIA({...params,retirementAge:36})).toBe(256.5);
    expect(estimateSocialSecurityPIA({...params,salary:0})).toBe(0);
  });
  it("caps covered earnings and excludes earnings after the initial claiming age",()=>{
    expect(estimateSocialSecurityPIA({...params,salary:184500})).toBe(estimateSocialSecurityPIA({...params,salary:1e9}));
    expect(estimateSocialSecurityPIA({...params,currentAge:60,retirementAge:70,socialSecurityAge:62})).toBe(
      estimateSocialSecurityPIA({...params,currentAge:60,retirementAge:62,socialSecurityAge:62}));
  });
  it("backtracks from the current salary at 6.9% and uses a separate 3.75% future rate",()=>{
    const input={...DEFAULT_PARAMS,currentAge:40,retirementAge:55,socialSecurityAge:67,salary:183652,salaryGrowth:0.0375,inflationRate:0.026};
    const earnings=Array.from({length:29},(_,index)=>{
      const age=26+index,nominal=age<40 ? 183652/Math.pow(1.069,40-age) : 183652*Math.pow(1.0375,age-40);
      const real=nominal/Math.pow(1.026,age-40);
      return Math.min(184500,real);
    });
    const aime=Math.floor(earnings.reduce((sum,value)=>sum+value,0)/420);
    const independent=Math.floor((0.9*Math.min(1286,aime)+0.32*Math.max(0,Math.min(7749,aime)-1286)+0.15*Math.max(0,aime-7749))*10)/10;
    expect(estimateSocialSecurityPIA(input)).toBe(independent);
  });
  it("reduces early benefits and increases delayed benefits once",()=>{
    expect(new AnnualSocialSecurity(62,1986).payment(62,1000,0,1)).toBeCloseTo(8400,8);
    expect(new AnnualSocialSecurity(70,1986).payment(70,1000,0,1)).toBeCloseTo(14880,8);
    expect(new AnnualSocialSecurity(62,1986,true).payment(62,700,0,1)).toBeCloseTo(8400,8);
  });
  it("credits fully withheld early months at FRA and applies no post-FRA earnings limit",()=>{
    const schedule=new AnnualSocialSecurity(62,1986);
    for(let age=62;age<67;age++) expect(schedule.payment(age,1000,200000,1)).toBe(0);
    expect(schedule.payment(67,1000,200000,1)).toBe(12000);
    expect(new AnnualSocialSecurity(67,1986).payment(67,1000,1e7,1)).toBe(12000);
  });
  it("uses only earnings before the fractional FRA and the higher FRA-year limit",()=>{
    const schedule=new AnnualSocialSecurity(62,1959,true); // FRA 66 years 10 months.
    const payment=schedule.payment(66,800,60000,1); // Before-FRA earnings 50k < 65,160.
    expect(payment).toBeCloseTo(9600,8);
  });
});
