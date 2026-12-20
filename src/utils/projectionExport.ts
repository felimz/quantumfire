import type { MonteCarloResult } from "../types";
import {getGlidepathEquityRatio} from "../engine/allocationPolicy";

export interface BaselineProjectionRow {
  kind: "opening" | "period";
  taxYear: number; openingAge: number; closingAge: number;
  openingWealth: number; closingWealth: number;
  taxable: number; deferred: number; roth: number; hsa: number; cash: number;
  wagesTaxContext: number; contributions: number; socialSecurity: number; pension: number;
  rmd: number; deferredRollover:number; investmentDistributions: number; conversions: number;
  investmentGain: number; fundCostsNominal:number; externalReceipts: number; externalUses: number;
  requiredConsumption: number; fundedConsumption: number; shortfall: number;
  taxLiability: number; externalWithholding: number; portfolioTax: number; unpaidTax: number;
  conservationResidual: number;qualifiedDividends:number;taxableInterest:number;
  rothGross:number;rothRegularBasis:number;rothTaxableConversionBasis:number;rothNontaxableConversionBasis:number;rothTaxableEarnings:number;rothQualified:number;rothLegacyTaxFree:number;
  hsaQualified:number;hsaNonmedical:number;deferredAdditionalTax:number;rothAdditionalTax:number;hsaAdditionalTax:number;
  investedEquity:number;investedBonds:number;targetBondSharePct:number;investedBondSharePct:number|null;liquidBondSharePct:number|null;
  rebalanceSales:number;rebalanceShortTermGain:number;rebalanceLongTermGain:number;rebalanceCost:number;
  rebalanceTradeDate:string;
  brokerageTradingCost:number;
  spendingReferenceReal:number;spendingTargetReal:number;spendingCutReal:number;essentialFloorReal:number;essentialShortfallReal:number;
  redirectedEmployeeSavings:number;excludedEmployerDeposit:number;
}
function allocationFields(positions:Record<string,Readonly<{equity:number;bonds:number}>>,cash:number,targetEquity:number) {
  const assets=Object.values(positions),investedEquity=assets.reduce((sum,asset)=>sum+asset.equity,0),investedBonds=assets.reduce((sum,asset)=>sum+asset.bonds,0);
  const invested=investedEquity+investedBonds,liquid=invested+cash;
  return {investedEquity,investedBonds,targetBondSharePct:100*(1-targetEquity),
    investedBondSharePct:invested>0 ? 100*investedBonds/invested : null,liquidBondSharePct:liquid>0 ? 100*investedBonds/liquid : null};
}

function openingAllocation(result:MonteCarloResult) {
  const record=result.baselineRecords[0];
  if(record) return {positions:record.allocation.opening,targetEquity:record.allocation.targetEquity};
  const params=result.scenario,first=result.data[0];
  const targetEquity=params.glidepathEnabled ? getGlidepathEquityRatio(params.currentAge,params.retirementAge,params.bondAllocation) : 1-params.bondAllocation;
  const position=(total:number)=>{const equity=total*targetEquity;return {equity,bonds:total-equity};};
  return {targetEquity,positions:{taxable:position(first.detTaxable),deferred:position(first.detDeferred),roth:position(first.detRoth),hsa:position(first.detHsa)}};
}

/** One deterministic nominal ledger. No independently aggregated medians. */
export function baselineProjectionRows(result: MonteCarloResult): BaselineProjectionRow[] {
  const first = result.data[0];
  const assets=openingAllocation(result);
  const opening: BaselineProjectionRow = {
    spendingReferenceReal:0,spendingTargetReal:0,spendingCutReal:0,essentialFloorReal:0,essentialShortfallReal:0,
    redirectedEmployeeSavings:0,excludedEmployerDeposit:0,
    kind: "opening", taxYear: result.provenance.baseTaxYear, openingAge: first.age, closingAge: first.age,
    openingWealth: first.deterministic, closingWealth: first.deterministic,
    taxable: first.detTaxable, deferred: first.detDeferred, roth: first.detRoth, hsa: first.detHsa, cash: first.detCash,
    wagesTaxContext: 0, contributions: 0, socialSecurity: 0, pension: 0, rmd: 0, deferredRollover:0, investmentDistributions: 0, conversions: 0,
    investmentGain: 0, fundCostsNominal:0, externalReceipts: 0, externalUses: 0, requiredConsumption: 0, fundedConsumption: 0,
    shortfall: 0, taxLiability: 0, externalWithholding: 0, portfolioTax: 0, unpaidTax: 0, conservationResidual: 0,qualifiedDividends:0,taxableInterest:0,
    rothGross:0,rothRegularBasis:0,rothTaxableConversionBasis:0,rothNontaxableConversionBasis:0,rothTaxableEarnings:0,rothQualified:0,rothLegacyTaxFree:0,
    hsaQualified:0,hsaNonmedical:0,deferredAdditionalTax:0,rothAdditionalTax:0,hsaAdditionalTax:0,
    ...allocationFields(assets.positions,first.detCash,assets.targetEquity),
    rebalanceSales:0,rebalanceShortTermGain:0,rebalanceLongTermGain:0,rebalanceCost:0,rebalanceTradeDate:"",brokerageTradingCost:0,
  };
  return [opening, ...result.baselineRecords.map(record => ({
    spendingReferenceReal:record.spending?.referenceReal ?? 0,spendingTargetReal:record.spending?.targetReal ?? 0,
    spendingCutReal:record.spending?.cutReal ?? 0,essentialFloorReal:record.spending?.essentialFloorReal ?? 0,
    essentialShortfallReal:record.spending?.essentialShortfallReal ?? 0,
    redirectedEmployeeSavings:record.contributions?.redirectedEmployeeSavings ?? 0,
    excludedEmployerDeposit:record.contributions?.excludedEmployerDeposit ?? 0,
    kind: "period" as const, taxYear: record.period.taxYear, openingAge: record.period.age, closingAge: record.period.closingAge,
    openingWealth: record.openingWealth, closingWealth: record.closingWealth,
    taxable: record.closing.taxable, deferred: record.closing.deferred, roth: record.closing.roth, hsa: record.closing.hsa, cash: record.closing.cash,
    wagesTaxContext: record.income.wages, deferredRollover:record.deferredRollover,
    contributions: record.entries.reduce((sum, entry) => sum + (entry.kind === "external" && (entry.category === "contribution" || entry.category === "employerContribution") ? entry.amount : 0), 0),
    socialSecurity: record.income.socialSecurity, pension: record.income.pension,
    rmd: record.entries.reduce((sum, entry) => sum + (entry.kind === "transfer" && entry.reason === "rmd" ? entry.amount : 0), 0),
    investmentDistributions: record.entries.reduce((sum, entry) => sum + (entry.kind === "transfer" && (entry.reason === "withdrawal" || entry.reason==="qualifiedHsaMedical") ? entry.amount : 0), 0),
    conversions: record.conversion,
    investmentGain: record.investmentGain, fundCostsNominal:record.fundCostsNominal, externalReceipts: record.externalInflows, externalUses: record.externalOutflows,
    requiredConsumption: record.requiredConsumption, fundedConsumption: record.fundedConsumption, shortfall: record.shortfall,
    taxLiability: record.taxLiability, externalWithholding: record.externalWithholding,
    portfolioTax: record.portfolioTaxPaid, unpaidTax: record.unpaidTax, conservationResidual: record.conservationResidual,qualifiedDividends:record.income.qualifiedDividends,taxableInterest:record.income.interest,
    rothGross:record.accountDistributions.rothGross,rothRegularBasis:record.accountDistributions.rothRegularBasis,
    rothTaxableConversionBasis:record.accountDistributions.rothTaxableConversionBasis,
    rothNontaxableConversionBasis:record.accountDistributions.rothNontaxableConversionBasis,
    rothLegacyTaxFree:record.accountDistributions.rothLegacyTaxFree,
    rothTaxableEarnings:record.income.rothEarnings,rothQualified:record.accountDistributions.rothQualified,
    hsaQualified:record.income.hsaQualified,hsaNonmedical:record.income.hsaNonmedical,
    deferredAdditionalTax:record.income.deferredAdditionalTax,rothAdditionalTax:record.income.rothAdditionalTax,hsaAdditionalTax:record.income.hsaAdditionalTax,
    ...allocationFields(record.allocation.closing,record.closing.cash,record.allocation.closingTargetEquity),
    rebalanceSales:record.allocation.taxableRebalance?.sold ?? 0,
    rebalanceShortTermGain:record.allocation.taxableRebalance?.sale.shortTermGains ?? 0,
    rebalanceLongTermGain:record.allocation.taxableRebalance?.sale.longTermGains ?? 0,
    rebalanceCost:record.allocation.taxableRebalance?.transactionCost ?? 0,
    rebalanceTradeDate:record.allocation.taxableRebalance?.tradeDate ?? "",
    brokerageTradingCost:record.entries.reduce((sum,entry)=>sum+(entry.kind==="external" && entry.category==="fee" ? -entry.amount : 0),0),
  }))];
}

export const BASELINE_COLUMNS: { key: keyof BaselineProjectionRow; label: string; money?: boolean;percent?:boolean }[] = [
  { key: "kind", label: "Record" }, { key: "taxYear", label: "Tax year" },
  {key:"spendingReferenceReal",label:"Initial retirement spending (real)",money:true},
  {key:"spendingTargetReal",label:"Policy spending target (real)",money:true},
  {key:"spendingCutReal",label:"Policy target cut (real)",money:true},
  {key:"essentialFloorReal",label:"Essential floor (real)",money:true},
  {key:"essentialShortfallReal",label:"Essential floor shortfall (real)",money:true},
  {key:"redirectedEmployeeSavings",label:"Excess employee savings to brokerage",money:true},
  {key:"excludedEmployerDeposit",label:"Employer deposit above modeled limit",money:true},
  { key: "openingAge", label: "Opening age" }, { key: "closingAge", label: "Closing age" },
  { key: "openingWealth", label: "Opening wealth", money: true },
  { key: "wagesTaxContext", label: "Wages (tax context)", money: true },
  { key: "contributions", label: "External contributions", money: true },
  { key: "socialSecurity", label: "Social Security", money: true }, { key: "pension", label: "Pension", money: true },
  { key: "rmd", label: "RMD transfer", money: true },
  { key: "deferredRollover", label: "401k → IRA rollover", money: true },
  { key: "investmentDistributions", label: "Other investment distributions", money: true },
  { key: "conversions", label: "Roth conversion", money: true },
  { key: "investmentGain", label: "Investment gain/loss", money: true },
  { key: "requiredConsumption", label: "Required consumption", money: true },
  { key: "fundedConsumption", label: "Funded consumption", money: true },
  { key: "fundCostsNominal", label: "Fund costs (included in net investment gain)", money: true },
  { key:"qualifiedDividends",label:"Reinvested qualified dividends",money:true },
  { key:"taxableInterest",label:"Taxable interest (bonds and cash)",money:true },
  { key: "taxLiability", label: "Total tax liability", money: true },
  { key: "externalWithholding", label: "External wage withholding", money: true },
  { key: "portfolioTax", label: "Portfolio tax settlement", money: true },
  { key:"brokerageTradingCost",label:"Brokerage trading cost",money:true },
  { key: "unpaidTax", label: "Unpaid tax", money: true },
  { key: "shortfall", label: "Total shortfall", money: true },
  { key: "externalReceipts", label: "All external receipts", money: true },
  { key: "externalUses", label: "All external uses", money: true },
  { key: "taxable", label: "Closing brokerage", money: true }, { key: "deferred", label: "Closing deferred", money: true },
  { key: "roth", label: "Closing Roth", money: true }, { key: "hsa", label: "Closing HSA", money: true },
  { key: "cash", label: "Closing cash", money: true }, { key: "closingWealth", label: "Closing gross wealth", money: true },
  { key: "conservationResidual", label: "Conservation residual", money: true },
  { key:"rothGross",label:"Roth gross distribution",money:true },
  { key:"rothRegularBasis",label:"Roth regular basis used",money:true },
  { key:"rothTaxableConversionBasis",label:"Roth previously taxed conversion basis",money:true },
  { key:"rothNontaxableConversionBasis",label:"Roth nontaxable conversion basis",money:true },
  { key:"rothTaxableEarnings",label:"Roth taxable earnings",money:true },
  { key:"rothQualified",label:"Roth qualified distribution",money:true },
  { key:"rothLegacyTaxFree",label:"Legacy Roth assumed tax-free",money:true },
  { key:"hsaQualified",label:"HSA qualified distribution",money:true },
  { key:"hsaNonmedical",label:"HSA nonmedical distribution",money:true },
  { key:"deferredAdditionalTax",label:"Deferred additional tax",money:true },
  { key:"rothAdditionalTax",label:"Roth additional tax",money:true },
  { key:"hsaAdditionalTax",label:"HSA additional tax",money:true },
  { key:"investedEquity",label:"Closing invested equity",money:true },
  { key:"investedBonds",label:"Closing invested bonds",money:true },
  { key:"targetBondSharePct",label:"Target invested bond share",percent:true },
  { key:"investedBondSharePct",label:"Actual invested bond share",percent:true },
  { key:"liquidBondSharePct",label:"Bond share including cash reserve",percent:true },
  { key:"rebalanceSales",label:"Brokerage rebalance sales",money:true },
  {key:"rebalanceTradeDate",label:"Rebalance trade date"},
  { key:"rebalanceShortTermGain",label:"Rebalance ST gain/loss",money:true },
  { key:"rebalanceLongTermGain",label:"Rebalance LT gain/loss",money:true },
  { key:"rebalanceCost",label:"Rebalance trading cost",money:true },
];

const csvCell = (value: string | number | null) => `"${(value===null ? "" : String(value)).replaceAll('"', '""')}"`;
export function baselineProjectionCsv(result: MonteCarloResult): string {
  const headers = [...BASELINE_COLUMNS.map(column => `${column.key}${column.money ? "_nominal_usd" : ""}`), "view", "provenance_json", "metric_definitions_json","scenario_json","allocation_json"];
  const metadata = ["deterministic_nominal_tax_year_ledger", JSON.stringify(result.provenance), JSON.stringify(result.metricDefinitions)];
  return [headers, ...baselineProjectionRows(result).map((row,index) => [...BASELINE_COLUMNS.map(column => row[column.key]), ...metadata,index===0 ? JSON.stringify(result.scenario) : "",
    JSON.stringify(index===0 ? {policy:"proportionalByAccount",opening:openingAllocation(result).positions} : result.baselineRecords[index-1].allocation)] )]
    .map(row => row.map(csvCell).join(",")).join("\r\n");
}
