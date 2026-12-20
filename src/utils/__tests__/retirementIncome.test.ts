import {describe,it,expect} from "vitest";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import {runMonteCarlo} from "../../engine/monteCarlo";
import {suppliedIraHistory} from "../../engine/__tests__/fixtures/accountHistory";
import {retirementIncomeProjection,retirementIncomeCsv} from "../retirementIncome";
import type {SimulationParams} from "../../types";

const base=():SimulationParams=>({...DEFAULT_PARAMS,currentAge:65,retirementAge:65,deathAge:67,
  salary:0,contribution401k:0,contributionRoth:0,contributionBrokerage:0,contributionHSA:0,companyMatchRate:0,companyDiscretionaryRate:0,
  taxable:0,deferred:0,roth:1000000,hsa:0,cashBuffer:0,accountHistory:suppliedIraHistory(),
  meanReturn:0,volatility:0,bondMeanReturn:0,bondVolatility:0,inflationRate:.1,stochasticInflationEnabled:false,
  healthcareEnabled:false,ltcShockEnabled:false,rothConversionEnabled:false,taxAwareBracketFill:false,
  advancedTaxEnabled:false,taxRateIncome:.2,taxRateCapGains:0,socialSecurityMonthly:0,pensionEnabled:true,
  pensionMonthly:10000/12,pensionStartAge:65,pensionInflationAdjusted:false,withdrawalStrategy:"amount",retirementAnnualSpending:60000});

describe("retiree income presentation",()=>{
  it("reports actual retirement cash in today's dollars, with gross withdrawals separate from take-home income",()=>{
    const p=retirementIncomeProjection(runMonteCarlo(base(),2,7));
    expect(p.rows.map(r=>r.age)).toEqual([65,66]);
    expect(p.rows[0].investmentCash).toBeCloseTo(52000,6);expect(p.rows[0].taxes).toBeCloseTo(2000,6);
    expect(p.rows[0].spendableIncome).toBeCloseTo(60000,6);
    expect(p.rows[1].investmentCash).toBeCloseTo(52727.272727,5);
    expect(p.investmentCash).toBeCloseTo(104727.272727,5);expect(p.spendableIncome).toBeCloseTo(120000,6);
    const csv=retirementIncomeCsv(p);expect(csv.split("\r\n")).toHaveLength(3);expect(csv).toContain("today's USD");expect(csv).not.toContain("conservationResidual");
  });
  it("excludes working years from lifetime totals",()=>{
    const p=retirementIncomeProjection(runMonteCarlo({...base(),currentAge:64,pensionStartAge:65,inflationRate:0},2,8));
    expect(p.rows.map(r=>r.age)).toEqual([65,66]);expect(p.investmentCash).toBeCloseTo(104000,5);
  });
  it("nets out reinvested RMDs and internal conversions rather than counting them as income",()=>{
    const result=runMonteCarlo({...base(),currentAge:80,retirementAge:80,deathAge:81,inflationRate:0,deferred:1000000,
      pensionMonthly:10000,pensionStartAge:80,rothConversionEnabled:true,rothConversionAmount:10000,rothConversionEndAge:90},2,9);
    const p=retirementIncomeProjection(result);
    expect(result.baselineRecords[0].entries.some(e=>e.kind==="transfer"&&e.reason==="rmd"&&e.amount>0)).toBe(true);
    expect(result.baselineRecords[0].conversion).toBe(10000);
    expect(p.investmentCash).toBe(0);expect(p.rows[0].benefits).toBe(120000);
    expect(p.spendableIncome).toBeCloseTo(120000-result.baselineRecords[0].portfolioTaxPaid,6);
    expect(p.spendableIncome).toBeGreaterThan(60000);
  });
  it("uses each actual tax-payment boundary's inflation index",()=>{
    const result=runMonteCarlo({...base(),deathAge:66,pensionEnabled:false,taxable:100000,roth:0,
      bondAllocation:1,glidepathEnabled:false,taxableBondYield:.04,taxDragBrokerage:0,retirementAnnualSpending:6000},2,10);
    // $94,000 earns $3,760 of bond interest; its $752 tax is paid at closing CPI 1.1.
    const p=retirementIncomeProjection(result);expect(p.rows[0].taxes).toBeCloseTo(752/1.1,6);
    expect(p.rows[0].investmentCash).toBeCloseTo(6000+752/1.1,6);
    expect(p.rows[0].spendableIncome).toBeCloseTo(6000,6);
  });
  it("retains unfunded years and handles a zero-period horizon without inventing income",()=>{
    const result=runMonteCarlo({...base(),roth:100,pensionEnabled:false,inflationRate:0,retirementAnnualSpending:60,deathAge:68},2,11);
    const p=retirementIncomeProjection(result);expect(p.rows.map(r=>r.spendableIncome)).toEqual([60,40,0]);
    expect(p.rows.map(r=>r.shortfall)).toEqual([0,20,60]);expect(p.investmentCash).toBe(100);expect(p.savingsLeft).toBe(0);
    expect(retirementIncomeCsv(p)).toContain("Unfunded");
    const empty=retirementIncomeProjection(runMonteCarlo({...base(),deathAge:65},2,11));
    expect(empty.rows).toEqual([]);expect(empty.investmentCash).toBe(0);expect(empty.savingsLeft).toBe(1000000);
  });
});
