import {describe,it,expect} from "vitest";
import {applyPlanningAssumptions} from "../../plan/planningAssumptions";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import type {SimulationParams} from "../../types";
import {TaxableLotTracker} from "../portfolio";
import {TwoAssetTaxableAccount} from "../assetAllocation";
import {prepareTradeDate as date} from "../tradeDate";
import {createPathRunner,runPath} from "../simulation";
import {runMonteCarlo} from "../monteCarlo";
import {assertValidResult} from "../resultContract";
import {baselineProjectionRows,baselineProjectionCsv} from "../../utils/projectionExport";
import {parseScenarioQuery,serializeScenarioQuery} from "../../utils/url";
import {validateScenario} from "../../plan/scenario";
import {suppliedIraHistory} from "./fixtures/accountHistory";

const base=():SimulationParams=>({...DEFAULT_PARAMS,currentAge:65,retirementAge:65,deathAge:66,
  accountHistory:suppliedIraHistory(),taxable:0,deferred:0,roth:0,hsa:0,cashBuffer:0,
  taxableBasisRatio:0,taxableBasisSource:"providedAggregate",taxablePurchaseYear:2024,
  salary:0,salaryGrowth:0,contribution401k:0,contributionRoth:0,contributionBrokerage:0,contributionHSA:0,
  companyMatchRate:0,companyDiscretionaryRate:0,socialSecurityMonthly:0,pensionEnabled:false,realEstateDownsizeEnabled:false,
  healthcareEnabled:false,ltcShockEnabled:false,cashBufferEnabled:false,rothConversionEnabled:false,taxAwareBracketFill:false,
  proportionalWithdrawals:false,withdrawalStrategy:"percentage",initialWithdrawalRate:0,spendingPolicy:"fixedReal",
  meanReturn:0,volatility:0,bondMeanReturn:0,bondVolatility:0,bondAllocation:0,glidepathEnabled:false,
  inflationRate:0,stochasticInflationEnabled:false,jumpDiffusionEnabled:false,copulaEnabled:false,cashBufferTargetYield:0,
  advancedTaxEnabled:false,taxRateIncome:0,taxRateCapGains:0,taxDragBrokerage:0,heirTaxRate:0,
  brokeragePurchaseCostRate:0.01,brokerageSaleCostRate:0.01});
const fee=(record:NonNullable<ReturnType<typeof runPath>["annualRecords"]>[number])=>
  record.entries.reduce((sum,entry)=>sum+(entry.kind==="external" && entry.category==="fee" ? -entry.amount : 0),0);

describe("brokerage basis and net sale proceeds",()=>{
  it("carries 1010 acquisition basis into a 1200 sale with 12 selling cost",()=>{
    const book=new TaxableLotTracker(0,1,date("2025-01-01"));
    book.addPurchase(1000,date("2025-01-01"),1010);book.applyGrowth(1.2,date("2026-12-31"));
    const sale=book.prepareSale(date("2026-12-31"),"HIFO",0.01);
    const quote=sale.quote(1200);
    expect(quote).toEqual({grossSold:1200,netProceeds:1188,transactionCost:12,
      realizedGains:178,realizedLosses:0,shortTermGains:0,longTermGains:178});
    expect(sale.commit(1200)).toEqual(quote);expect(book.getTotalValue()).toBe(0);expect(book.getTotalBasis()).toBe(0);
  });
  it("can turn a small gross gain into a net loss and removes only the sold basis",()=>{
    const book=new TaxableLotTracker(1000,0.995,-2),sale=book.prepareSale(0,"HIFO",0.01);
    expect(sale.quote(500)).toMatchObject({grossSold:500,netProceeds:495,transactionCost:5,
      realizedGains:0,realizedLosses:2.5,longTermGains:-2.5});
    sale.commit(500);expect(book.getTotalValue()).toBe(500);expect(book.getTotalBasis()).toBe(497.5);
  });
  it("allocates selling expenses to actual short and long lots while retaining pending losses once",()=>{
    const book=new TaxableLotTracker(200,1,-2);book.applyGrowth(0,0);
    book.addPurchase(100,0,101);book.addPurchase(200,1,200);
    const sale=book.prepareSale(2,"FIFO",0.01),quote=sale.quote(300);
    expect(quote).toMatchObject({grossSold:300,netProceeds:297,transactionCost:3,
      realizedGains:0,realizedLosses:204,longTermGains:-202,shortTermGains:-2});
    expect(sale.commit(300)).toEqual(quote);
    expect(book.prepareSale(2,"FIFO",0.01).quote(0).realizedLosses).toBe(0);
    expect(book.getTotalBasis()).toBe(0);
  });
  it("preserves both books when the second asset cannot accept another distinct lot",()=>{
    const account=new TwoAssetTaxableAccount(0,1,-2,0,0.01,0.01);
    for(let i=0;i<500;i++) {account.applyMarketGrowth(1,1.001,0);account.addContribution(1,0);}
    account.setTargetEquity(0.5);
    const positions=account.positions(),basis=account.getTotalBasis(),sale=account.prepareSale(0),quote=sale.quote(10);
    expect(()=>account.addContribution(1000,0)).toThrow("capacity");
    expect(account.positions()).toEqual(positions);expect(account.getTotalBasis()).toBe(basis);
    expect(sale.quote(10)).toEqual(quote);
  });
  it("rebalances actual holdings after both fees and retains the acquisition basis",()=>{
    const account=new TwoAssetTaxableAccount(1000,1,-2,0.5,0.01,0.01);
    account.applyMarketGrowth(1.2,0.9,0);
    const trade=account.prepareRebalance(0.5,0),quote=trade.quote;
    expect(quote.sold).toBeCloseTo(75.75,8);expect(quote.purchased).toBeCloseTo(74.25,8);
    expect(quote.transactionCost).toBeCloseTo(1.5,8);expect(quote.purchaseCost).toBeCloseTo(0.7425,8);
    expect(quote.basisAdded).toBeCloseTo(74.9925,8);expect(quote.sale.netProceeds).toBeCloseTo(74.9925,8);
    expect(quote.sale.longTermGains).toBeCloseTo(11.8675,8);
    trade.commit();expect(account.positions()).toEqual({equity:524.25,bonds:524.25});
    expect(account.getTotalBasis()).toBeCloseTo(1011.8675,8);
    expect(()=>trade.commit()).toThrow("Stale");
  });
  it("rejects invalid purchase basis and sale rates before changing lots",()=>{
    const book=new TaxableLotTracker(1000,1,-2),quote=book.prepareSale(0).quote(100);
    for(const rate of [-1,1,NaN,Infinity]) expect(()=>book.prepareSale(0,"HIFO",rate)).toThrow();
    expect(()=>book.assertPurchase(0,0,1)).toThrow();expect(()=>book.addPurchase(0,0,1)).toThrow();
    expect(()=>book.addPurchase(100,0,Infinity)).toThrow();expect(()=>book.addPurchase(-1,0)).toThrow();
    expect(book.getTotalBasis()).toBe(1000);expect(book.prepareSale(0).quote(100)).toEqual(quote);
  });
});

describe("independent integrated brokerage funding",()=>{
  it("sells 100 to fund 79.20 consumption, 1 expense and 19.80 tax",()=>{
    const result=runPath({...base(),taxable:1000,initialWithdrawalRate:0.0792,taxRateCapGains:0.2},true),record=result.annualRecords![0];
    expect(record.fundedConsumption).toBeCloseTo(79.2,6);expect(record.portfolioTaxPaid).toBeCloseTo(19.8,6);
    expect(fee(record)).toBeCloseTo(1,6);expect(record.closing.taxable).toBeCloseTo(900,6);
    expect(record.income.longTermGains).toBeCloseTo(99,6);expect(record.conservationResidual).toBeCloseTo(0,6);
    expect(result.totalShortfall).toBe(0);
  });
  it.each([[0.792,0],[1,20.8]])("handles exact depletion and fee/tax exhaustion at withdrawal fraction %s",(initialWithdrawalRate,shortfall)=>{
    const result=runPath({...base(),taxable:100,initialWithdrawalRate,taxRateCapGains:0.2},true),record=result.annualRecords![0];
    expect(record.closingWealth).toBeCloseTo(0,6);expect(record.fundedConsumption).toBeCloseTo(79.2,6);
    expect(record.portfolioTaxPaid).toBeCloseTo(19.8,6);expect(fee(record)).toBeCloseTo(1,6);
    expect(result.totalShortfall).toBeCloseTo(shortfall,6);expect(result.isBankrupt).toBe(shortfall>0);
    expect(record.unpaidTax).toBeCloseTo(0,6);expect(record.conservationResidual).toBeCloseTo(0,6);
  });
  it.each(["contribution","housing"] as const)("invests a 1010 %s cash budget with one 10 acquisition cost",source=>{
    const params={...base(),currentAge:60,retirementAge:65,deathAge:61,
      salary:source==="contribution" ? 100000 : 0,contributionBrokerage:source==="contribution" ? 1010 : 0,
      realEstateDownsizeEnabled:source==="housing",realEstateDownsizeAge:60,realEstateDownsizeNetProceeds:1010};
    const record=runPath(params,true).annualRecords![0];
    expect(record.externalInflows).toBe(1010);expect(fee(record)).toBe(10);
    expect(record.closing.taxable).toBe(1000);expect(record.taxLiability).toBe(0);
    expect(record.conservationResidual).toBeCloseTo(0,8);
  });
  it("jointly funds conversion tax using net brokerage proceeds",()=>{
    const record=runPath({...base(),taxable:1000,deferred:20000,taxRateIncome:0.2,taxRateCapGains:0.2,
      rothConversionEnabled:true,rothConversionAmount:1000,rothConversionEndAge:65},true).annualRecords![0];
    // .99G - .2(1000 + .99G) = 0, so G = 200/.792.
    const gross=200/0.792;
    expect(record.conversion).toBe(1000);expect(record.closing.taxable).toBeCloseTo(1000-gross,6);
    expect(record.portfolioTaxPaid).toBeCloseTo(gross*0.99,6);expect(fee(record)).toBeCloseTo(gross*0.01,6);
    expect(record.closing.deferred).toBe(19000);expect(record.closing.roth).toBe(1000);
    expect(record.shortfall).toBe(0);expect(record.conservationResidual).toBeCloseTo(0,6);
  });
  it("records both rebalance fees as external uses and pays its gain tax from cash",()=>{
    const params={...base(),deathAge:67,taxable:1000,taxableBasisRatio:1,bondAllocation:0.5,cashBufferEnabled:true,cashBuffer:100,taxRateCapGains:0.2};
    const market={id:"fee-oracle",sourceVersion:"v1",definition:"Independent two-period equity/bond example",cashDefinition:"assumedDepositInterest" as const,
      periods:[{sourceYear:2020,equityReturn:0.2,bondReturn:-0.1,cashInterestRate:0,inflationRate:0},
        {sourceYear:2021,equityReturn:0,bondReturn:0,cashInterestRate:0,inflationRate:0}]};
    const record=createPathRunner(params,{marketTape:market})(true).annualRecords![0];
    expect(record.allocation.closing.taxable).toEqual({equity:524.25,bonds:524.25});
    expect(fee(record)).toBeCloseTo(1.5,8);expect(record.investmentGain).toBeCloseTo(50,8);
    expect(record.taxLiability).toBeCloseTo(2.3735,8);expect(record.closing.cash).toBeCloseTo(97.6265,8);
    expect(record.closingWealth).toBeCloseTo(1146.1265,8);expect(record.conservationResidual).toBeCloseTo(0,6);
  });
  it("refills a 200 net reserve using a gross sale of 200/.99",()=>{
    const params={...base(),deathAge:67,taxable:1000,taxableBasisRatio:1,initialWithdrawalRate:0.1,cashBufferEnabled:true};
    const market={id:"reserve-fee-oracle",sourceVersion:"v1",definition:"Positive first year triggers next opening reserve refill",cashDefinition:"assumedDepositInterest" as const,
      periods:[{sourceYear:2020,equityReturn:0.1,bondReturn:0,cashInterestRate:0,inflationRate:0},
        {sourceYear:2021,equityReturn:0,bondReturn:0,cashInterestRate:0,inflationRate:0}]};
    const record=createPathRunner(params,{marketTape:market})(true).annualRecords![1];
    const reserve=record.entries.find(entry=>entry.kind==="transfer" && entry.reason==="reserve");
    expect(reserve).toMatchObject({from:"taxable",to:"cash",amount:expect.closeTo(200/0.99,6)});
    expect(record.closing.cash).toBeCloseTo(200,6);expect(fee(record)).toBeCloseTo(300/0.99*0.01,6);
    expect(record.shortfall).toBe(0);expect(record.conservationResidual).toBeCloseTo(0,6);
  });
  it("round trips costs and reconciles the ledger, table, CSV and result contract",()=>{
    const params={...base(),taxable:1000,initialWithdrawalRate:0.0792,taxRateCapGains:0.2};
    const result=runMonteCarlo(params,10,42);expect(()=>assertValidResult(result)).not.toThrow();
    const row=baselineProjectionRows(result)[1];
    expect(row.brokerageTradingCost).toBeCloseTo(1,6);expect(row.externalUses).toBeCloseTo(100,6);
    expect(row.investmentDistributions).toBeCloseTo(100,6);expect(row.closingWealth).toBeCloseTo(900,6);
    const csv=baselineProjectionCsv(result);expect(csv).toContain('"brokerageTradingCost_nominal_usd"');
    expect(csv).toContain('""brokerageSaleCostRate"":0.01');
    expect(parseScenarioQuery(serializeScenarioQuery(params))).toMatchObject({params:applyPlanningAssumptions(params),issues:[],migrationNotice:null});
    const corrupted=structuredClone(result);corrupted.baselineRecords[0].entries.push({kind:"external",account:"cash",amount:-10,category:"fee"});
    expect(()=>assertValidResult(corrupted)).toThrow();
  });
  it("retains zero-cost v7 history and rejects unsupported cost-rate domains",()=>{
    const migrated=parseScenarioQuery("?v=7&taxablePurchaseYear=2025&taxablePurchaseDate=2025-01-01&accountAccessMode=historyBased");
    expect(migrated).toMatchObject({issues:[],params:{taxablePurchaseDate:"",brokeragePurchaseCostRate:0,brokerageSaleCostRate:0}});
    expect(migrated.migrationNotice).toContain("zero commission");
    for(const key of ["brokeragePurchaseCostRate","brokerageSaleCostRate"] as const)
      for(const value of [-1,NaN,Infinity]) expect(validateScenario({...base(),[key]:value}).some(issue=>issue.field===key)).toBe(true);
    expect(validateScenario({...base(),brokerageSaleCostRate:1}).length).toBeGreaterThan(0);
  });
});
