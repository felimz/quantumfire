import {describe,it,expect} from "vitest";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import {runPath} from "../simulation";
import {runMonteCarlo} from "../monteCarlo";
import {parseScenarioQuery,serializeScenarioQuery} from "../../utils/url";
import {validateScenario} from "../../plan/scenario";

const plan=()=>({...structuredClone(DEFAULT_PARAMS),currentAge:65,retirementAge:65,deathAge:67,
  taxable:0,deferred:0,roth:1000000,hsa:0,cashBuffer:0,salary:0,salaryGrowth:0,
  contribution401k:0,contributionRoth:0,contributionBrokerage:0,contributionHSA:0,companyMatchRate:0,companyDiscretionaryRate:0,
  socialSecurityMonthly:0,pensionEnabled:false,realEstateDownsizeEnabled:false,ltcShockEnabled:false,cashBufferEnabled:false,
  healthcareEnabled:true,healthcareAnnualBaseCost:8000,healthcareInflationRate:.05,
  withdrawalStrategy:"amount" as const,retirementAnnualSpending:60000,spendingPolicy:"fixedReal" as const,essentialSpendingFloorAnnual:0,
  taxAwareBracketFill:false,rothConversionEnabled:false,proportionalWithdrawals:false,advancedTaxEnabled:false,taxRateIncome:0,taxRateCapGains:0,
  inflationRate:.02,stochasticInflationEnabled:false,meanReturn:.05,bondMeanReturn:.03,volatility:0,bondVolatility:0,
  bondAllocation:.4,glidepathEnabled:false,jumpDiffusionEnabled:false,copulaEnabled:false,
  accountHistory:{...structuredClone(DEFAULT_PARAMS.accountHistory),birthMonthDay:{month:1,day:1},
    roth:{mode:"documented" as const,firstVerifiedTaxYear:2010,regularContributionBasis:0,conversions:[]}}});

describe("annual after-tax dollar budget",()=>{
  it("matches an independent two-year living/medical recurrence without tying the target to wealth or salary",()=>{
    const p=plan(),rows=runPath(p,true).annualRecords!;
    let balance=p.roth;
    for(const [i,row] of rows.entries()) {
      const living=60000*1.02**i,medical=8000*1.05**i;
      balance=(balance-living-medical)*1.042;
      expect(row.requirements.find(r=>r.category==="consumption")!.required).toBeCloseTo(living,8);
      expect(row.requiredConsumption).toBeCloseTo(living+medical,8);
      expect(row.fundedConsumption).toBeCloseTo(living+medical,8);
      expect(row.closingWealth).toBeCloseTo(balance,6);
      expect(row.taxLiability).toBe(0);
      expect(Math.abs(row.conservationResidual)).toBeLessThan(1e-7);
    }
    const other=runPath({...p,roth:2000000,salary:300000},true).annualRecords!;
    expect(other.map(r=>r.requiredConsumption)).toEqual(rows.map(r=>r.requiredConsumption));
  });
  it("indexes today's dollar goal through working years before the first retirement period",()=>{
    const rows=runPath({...plan(),currentAge:64,deathAge:66,inflationRate:.03},true).annualRecords!;
    expect(rows[0].requiredConsumption).toBe(0);
    expect(rows[1].requiredConsumption).toBeCloseTo(60000*1.03+8000*1.05,8);
    expect(rows[1].spending!.referenceReal).toBeCloseTo(60000,8);
  });
  it("grosses up living and healthcare together for ordinary tax rather than reducing the after-tax target",()=>{
    const row=runPath({...plan(),deathAge:66,roth:0,deferred:1000000,meanReturn:0,bondMeanReturn:0,
      taxRateIncome:.2},true).annualRecords![0];
    expect(row.requiredConsumption).toBe(68000);
    expect(row.fundedConsumption).toBe(68000);
    expect(row.income.deferred).toBeCloseTo(85000,2);
    expect(row.taxLiability).toBeCloseTo(17000,2);
    expect(row.closingWealth).toBeCloseTo(915000,2);
    expect(row.shortfall).toBe(0);
  });
  it("retains explicit policy cuts and essential-floor shortfalls for a dollar goal",()=>{
    const p={...plan(),deathAge:68,roth:100,retirementAnnualSpending:60,healthcareEnabled:false,
      essentialSpendingFloorAnnual:30,meanReturn:0,bondMeanReturn:0,inflationRate:0,spendingPolicy:"guytonKlinger" as const};
    const path=runPath(p,true),mc=runMonteCarlo(p,3,42);
    expect(path.annualRecords!.map(r=>r.requiredConsumption)).toEqual([60,54,30]);
    expect(path.annualRecords!.map(r=>r.fundedConsumption)).toEqual([60,40,0]);
    expect(path.totalRealSpendingCuts).toBe(36);
    expect(path.totalRealEssentialSpendingShortfall).toBe(30);
    expect(mc.successCount).toBe(0);
  });
  it("roundtrips the dollar and healthcare assumptions while preserving old selected spending modes",()=>{
    for(const withdrawalStrategy of ["percentage","replacement"] as const) {
      const old=parseScenarioQuery(`?v=14&withdrawalStrategy=${withdrawalStrategy}`);
      expect(old.issues).toEqual([]);expect(old.params.withdrawalStrategy).toBe(withdrawalStrategy);
      expect(old.params.retirementAnnualSpending).toBe(60000);
    }
    const p={...plan(),retirementAnnualSpending:72000,healthcareAnnualBaseCost:12000,healthcareInflationRate:.04};
    const query=serializeScenarioQuery(p),roundtrip=parseScenarioQuery(query);
    expect(query).toContain("v=16");expect(roundtrip.issues).toEqual([]);
    expect(roundtrip.params).toMatchObject({withdrawalStrategy:"amount",retirementAnnualSpending:72000,
      healthcareEnabled:true,healthcareAnnualBaseCost:12000,healthcareInflationRate:.04});
    for(const retirementAnnualSpending of [-1,NaN,Infinity,1e10+1])
      expect(validateScenario({...p,retirementAnnualSpending}).some(i=>i.field==="retirementAnnualSpending")).toBe(true);
  });
});
