import {describe,it,expect} from "vitest";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import {TwoAssetTaxableAccount} from "../assetAllocation";
import {runPath} from "../simulation";
import {runMarketReplay} from "../replay";

const plan=()=>({...structuredClone(DEFAULT_PARAMS),currentAge:65,retirementAge:65,deathAge:66,
  taxable:100000,taxableBasisRatio:1,deferred:0,roth:0,hsa:0,cashBuffer:0,salary:0,socialSecurityMonthly:0,
  healthcareEnabled:false,ltcShockEnabled:false,realEstateDownsizeEnabled:false,cashBufferEnabled:false,
  initialWithdrawalRate:0,essentialSpendingFloorAnnual:0,rothConversionEnabled:false,taxAwareBracketFill:false,
  contribution401k:0,contributionRoth:0,contributionBrokerage:0,contributionHSA:0,companyMatchRate:0,companyDiscretionaryRate:0,
  advancedTaxEnabled:false,taxRateIncome:.2,taxRateCapGains:.15,taxDragBrokerage:0,annualFundFee:0,
  meanReturn:.04,bondMeanReturn:.04,volatility:0,bondVolatility:0,stochasticInflationEnabled:false,inflationRate:0,glidepathEnabled:false});

describe("annual reinvested taxable income",()=>{
  it("adds distribution basis without extra wealth and invalidates prepared tax sales",()=>{
    const account=new TwoAssetTaxableAccount(1000,.5,-2,1,0,0,true);
    account.applyMarketGrowth(1.1,1,0);const prepared=account.prepareSale(0);
    expect(account.reinvestAnnualIncome(20,0,0).qualifiedDividends).toBe(20);
    expect(account.getTotalValue()).toBe(1100);expect(account.getTotalBasis()).toBe(520);
    expect(()=>prepared.commit(100)).toThrow();expect(account.prepareSale(0).quote(1100).longTermGains).toBeCloseTo(580,8);
    const before=[account.getTotalValue(),account.getTotalBasis()];expect(()=>account.reinvestAnnualIncome(1,-1,0)).toThrow();
    expect([account.getTotalValue(),account.getTotalBasis()]).toEqual(before);
  });
  it("matches independent ordinary bond-income tax and reinvestment arithmetic",()=>{
    const record=runPath({...plan(),bondAllocation:1,taxableBondYield:.04},true).annualRecords![0];
    expect(record.income.interest).toBe(4000);expect(record.tax.totalTax).toBeCloseTo(800,7);
    expect(record.income.longTermGains).toBeCloseTo(0,7);expect(record.closing.taxable).toBeCloseTo(103200,6);
    expect(record.investmentGain).toBeCloseTo(4000,7);expect(Math.abs(record.conservationResidual)).toBeLessThan(1e-7);
  });
  it("taxes qualified dividends preferentially and leaves sheltered growth untaxed",()=>{
    const record=runPath({...plan(),bondAllocation:0,taxableEquityYield:.04,deferred:100000,roth:100000,hsa:100000},true).annualRecords![0];
    expect(record.income.qualifiedDividends).toBe(4000);expect(record.income.interest).toBe(0);
    expect(record.tax.ordinaryTax).toBe(0);expect(record.tax.capitalGainsTax).toBeCloseTo(600,7);
    expect(record.closing.taxable).toBeCloseTo(103400,6);
    for(const a of ["deferred","roth","hsa"] as const)expect(record.closing[a]).toBeCloseTo(104000,7);
  });
  it("does not invent distributions or revive principal after a supplied total loss",()=>{
    const replay=runMarketReplay({...plan(),bondAllocation:0,taxableEquityYield:.02},{id:"total-loss",sourceVersion:"v1",
      definition:"Independent zero NAV fixture",cashDefinition:"assumedDepositInterest",periods:[{sourceYear:2026,equityReturn:-1,bondReturn:0,cashInterestRate:0,inflationRate:0}]});
    const record=replay.path.annualRecords![0];expect(record.income.qualifiedDividends).toBe(0);expect(record.closing.taxable).toBe(0);
  });
});
