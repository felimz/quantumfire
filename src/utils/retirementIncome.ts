import type { MonteCarloResult } from "../types";

export interface RetirementIncomeRow {
  year:number;age:number;investmentCash:number;benefits:number;taxes:number;
  spendableIncome:number;savingsLeft:number;shortfall:number;
}
export interface RetirementIncomeProjection {
  rows:RetirementIncomeRow[];
  investmentCash:number;spendableIncome:number;benefits:number;taxes:number;savingsLeft:number;
}

/** Cash available outside the portfolio, not gross account distributions.
 * Consumption is funded at the opening annual boundary. Tax cash flows retain
 * their opening/closing price index. Netting income and reinvestment prevents
 * RMDs, Roth conversions and reinvested dividends from inflating cash income.
 * Investment cash is before tax; spendable income includes benefits after tax.
 */
export function retirementIncomeProjection(result:MonteCarloResult):RetirementIncomeProjection {
  const rows:RetirementIncomeRow[]=[];
  let investmentCash=0,spendableIncome=0,benefits=0,taxes=0;
  for(const record of result.baselineRecords) {
    if(record.period.age<result.scenario.retirementAge)continue;
    let closing=false,taxCash=0;
    for(const entry of record.entries) {
      if(entry.kind==="return")closing=true;
      if(entry.kind==="external"&&entry.account==="cash"&&entry.category==="tax")
        taxCash-=entry.amount/(closing?record.closingPriceIndex:record.openingPriceIndex);
    }
    const income=(record.income.socialSecurity+record.income.pension)/record.openingPriceIndex;
    const spending=record.fundedConsumption/record.openingPriceIndex;
    const withdrawal=Math.max(0,spending+taxCash-income);
    const available=Math.max(0,withdrawal+income-taxCash);
    rows.push({year:record.period.taxYear,age:record.period.age,investmentCash:withdrawal,benefits:income,taxes:taxCash,
      spendableIncome:available,savingsLeft:record.closingRealWealth,
      shortfall:(record.requiredConsumption-record.fundedConsumption)/record.openingPriceIndex+record.unpaidTax/record.closingPriceIndex});
    investmentCash+=withdrawal;spendableIncome+=available;benefits+=income;taxes+=taxCash;
  }
  return {rows,investmentCash,spendableIncome,benefits,taxes,savingsLeft:rows.at(-1)?.savingsLeft??result.deterministicTerminalWealth};
}

export function retirementIncomeCsv(projection:RetirementIncomeProjection):string {
  const gap=projection.rows.some(r=>r.shortfall>.01);
  const headers=["Year","Age","From investments (today's USD)","Social Security and pension (today's USD)","Taxes paid (today's USD)","Spendable income (today's USD)","Savings left (today's USD)",...(gap?["Unfunded (today's USD)"]:[])];
  return [headers,...projection.rows.map(r=>[r.year,r.age,...[r.investmentCash,r.benefits,r.taxes,r.spendableIncome,r.savingsLeft,...(gap?[r.shortfall]:[])].map(v=>v.toFixed(2))])]
    .map(row=>row.map(v=>`"${String(v).replaceAll('"','""')}"`).join(",")).join("\r\n");
}
