import {describe,it,expect} from "vitest";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import {runPath} from "../simulation";
import {validateScenario} from "../../plan/scenario";
import {parseScenarioQuery,serializeScenarioQuery} from "../../utils/url";
import {runMarketReplay} from "../replay";
import {baselineProjectionRows,baselineProjectionCsv} from "../../utils/projectionExport";
import {runMonteCarlo} from "../monteCarlo";

const plan=()=>({...structuredClone(DEFAULT_PARAMS),currentAge:65,retirementAge:65,deathAge:67,
  taxable:100000,deferred:100000,roth:100000,hsa:100000,cashBuffer:100000,
  salary:0,socialSecurityMonthly:0,healthcareEnabled:false,ltcShockEnabled:false,realEstateDownsizeEnabled:false,
  contribution401k:0,contributionRoth:0,contributionBrokerage:0,contributionHSA:0,companyMatchRate:0,companyDiscretionaryRate:0,
  cashBufferEnabled:true,cashBufferTargetYield:0,initialWithdrawalRate:0,essentialSpendingFloorAnnual:0,
  taxAwareBracketFill:false,rothConversionEnabled:false,advancedTaxEnabled:false,taxRateIncome:0,taxRateCapGains:0,
  inflationRate:0,stochasticInflationEnabled:false,meanReturn:.06,bondMeanReturn:.03,volatility:0,bondVolatility:0,
  bondAllocation:.4,glidepathEnabled:false,annualFundFee:.01});

describe("annual fund expense approximation",()=>{
  it("matches an independent two-year recurrence across every invested account and excludes reserved cash",()=>{
    const p=plan(),result=runPath(p,true),gross=1+.6*.06+.4*.03,net=gross*.99;
    for(const [i,record] of result.annualRecords!.entries()) {
      for(const account of ["taxable","deferred","roth","hsa"] as const)expect(record.closing[account]).toBeCloseTo(100000*net**(i+1),6);
      expect(record.closing.cash).toBe(100000);
      expect(record.fundCostsNominal).toBeCloseTo(400000*net**i*gross*.01,6);
      expect(Math.abs(record.conservationResidual)).toBeLessThan(1e-7);
    }
  });
  it("charges the same expenses to supplied annual tapes and exports them once inside net investment gain",()=>{
    const p={...plan(),cashBufferEnabled:false},replay=runMarketReplay(p,{id:"fee-fixture",sourceVersion:"independent-v1",definition:"Independent flat annual market",cashDefinition:"assumedDepositInterest",periods:[
      {sourceYear:2026,equityReturn:.06,bondReturn:.03,cashInterestRate:0,inflationRate:0},
      {sourceYear:2027,equityReturn:.06,bondReturn:.03,cashInterestRate:0,inflationRate:0},
    ]});
    const record=replay.path.annualRecords![0];
    expect(record.closingRealWealth).toBeCloseTo(500000*1.048*.99,6);
    const mc=runMonteCarlo(p,1,19),rows=baselineProjectionRows(mc);
    expect(rows[0].fundCostsNominal).toBe(0);expect(rows[1].fundCostsNominal).toBeCloseTo(record.fundCostsNominal,6);
    expect(rows[1].investmentGain).toBeCloseTo(500000*(1.048*.99-1),6);
    expect(baselineProjectionCsv(mc)).toContain("fundCostsNominal_nominal_usd");
  });
  it("preserves net-return assumptions in older links and roundtrips explicit fees without changing return means",()=>{
    const old=parseScenarioQuery("?v=13&meanReturn=0.07");expect(old.issues).toEqual([]);expect(old.params.annualFundFee).toBe(0);
    const p={...DEFAULT_PARAMS,annualFundFee:.0025},query=serializeScenarioQuery(p),roundtrip=parseScenarioQuery(query);
    expect(query).toContain("v=16");expect(roundtrip.issues).toEqual([]);expect(roundtrip.params.annualFundFee).toBe(.0025);expect(roundtrip.params.meanReturn).toBe(p.meanReturn);
    for(const fee of [-.01,NaN,Infinity,.051])expect(validateScenario({...DEFAULT_PARAMS,annualFundFee:fee}).some(i=>i.field==="annualFundFee")).toBe(true);
  });
});
