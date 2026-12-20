import React from "react";
import { Download, Printer } from "lucide-react";
import type { MonteCarloResult } from "../../types";
import { baselineProjectionCsv } from "../../utils/projectionExport";
import { retirementIncomeCsv, type RetirementIncomeProjection } from "../../utils/retirementIncome";

const money=new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0});
interface SummaryTableProps {result:MonteCarloResult;projection:RetirementIncomeProjection}
const SummaryTable:React.FC<SummaryTableProps>=({result,projection})=>{
  const showGap=projection.rows.some(row=>row.shortfall>.01);
  const download=(csv:string,name:string)=>{
    const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8;"}));
    const link=document.createElement("a");link.href=url;link.download=name;
    document.body.appendChild(link);link.click();link.remove();URL.revokeObjectURL(url);
  };
  return <section className="income-table-panel print-container" aria-labelledby="retirement-income-title">
    <div className="table-heading"><div><h3 id="retirement-income-title">Your retirement income</h3><p>Annual baseline · today’s dollars{projection.rows.length>0?` · ages ${projection.rows[0].age}–${result.scenario.deathAge}`:""}</p></div>
      <div className="table-actions print-hidden"><button className="outline-button" onClick={()=>download(retirementIncomeCsv(projection),"quantumfire_retirement_income.csv")}><Download size={14} aria-hidden="true"/>CSV</button><button className="outline-button" onClick={()=>window.print()}><Printer size={14} aria-hidden="true"/>Print</button><details className="table-more"><summary>More</summary><div><button onClick={()=>download(baselineProjectionCsv(result),"quantumfire_baseline_nominal_ledger.csv")}>Detailed ledger CSV</button></div></details></div>
    </div>
    <div className="table-scroll print-expand" tabIndex={0} role="region" aria-label="Annual retirement income table, scroll horizontally for all columns">
      <table className="retirement-table" data-testid="retirement-income" data-has-shortfall={showGap}><caption className="sr-only">Annual retirement cash income, taxes, spendable income and savings remaining, in today’s dollars. Investment cash excludes money reinvested and internal transfers.</caption>
        <colgroup><col className="year-column"/><col className="investment-column"/><col className="benefits-column"/><col className="taxes-column"/><col className="spendable-column"/><col className="savings-column"/>{showGap?<col className="shortfall-column"/>:null}</colgroup>
        <thead><tr>{["Year / age","From investments","Social Security / pension","Taxes","Spendable income","Savings left",...(showGap?["Unfunded"]:[])].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{projection.rows.length===0?<tr><td colSpan={showGap?7:6} className="p-6 text-center">No completed retirement years in this plan.</td></tr>:projection.rows.map(row=><tr key={row.year} data-tax-year={row.year}>
          <th scope="row">{row.year}<span>Age {row.age}</span></th><td data-field="investmentCash">{money.format(row.investmentCash)}</td><td data-field="benefits">{money.format(row.benefits)}</td><td data-field="taxes">{money.format(row.taxes)}</td><td data-field="spendableIncome">{money.format(row.spendableIncome)}</td><td data-field="savingsLeft">{money.format(row.savingsLeft)}</td>{showGap?<td data-field="shortfall" className={row.shortfall>.01?"unfunded":""}>{row.shortfall>0&&row.shortfall<.5?"<$1":money.format(row.shortfall)}</td>:null}
        </tr>)}</tbody>
        {projection.rows.length>0?<tfoot><tr><th scope="row">Retirement total</th><td>{money.format(projection.investmentCash)}</td><td>{money.format(projection.benefits)}</td><td>{money.format(projection.taxes)}</td><td>{money.format(projection.spendableIncome)}</td><td>{money.format(projection.savingsLeft)}<span>End of plan</span></td>{showGap?<td className="unfunded">{money.format(projection.rows.reduce((s,r)=>s+r.shortfall,0))}</td>:null}</tr></tfoot>:null}
      </table>
    </div><p className="table-note">Spendable income includes healthcare. Surplus stays invested.</p>
  </section>;
};
export default React.memo(SummaryTable);
