import {describe,it,expect} from "vitest";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import {runMonteCarlo} from "../monteCarlo";
import {runHeatmap,heatmapScenario,heatmapSpendingValues,HEATMAP_BONDS,paretoFrontierFlags,assertHeatmapResult} from "../heatmap";
import {sampleSuccesses,sampleMortalityWeightedSuccess} from "../outcomeSampling";
import {pairedSuccessDifference} from "../statistics";
import {AccountAccessState} from "../accountAccess";
import {AnnualLedger} from "../ledger";
import {createTimeline} from "../timeline";
import {TaxableLotTracker} from "../portfolio";
import {planAnnualFunding} from "../cashFlow";
import {emptyIncome} from "../annualTax";

const base={...DEFAULT_PARAMS,currentAge:55,retirementAge:55,deathAge:75,
  salary:20000,taxable:10000,deferred:200000,roth:50000,hsa:10000,
  meanReturn:0.04,volatility:0.3,initialWithdrawalRate:0.06,retirementSpendReplacement:1};

describe("production heatmap comparisons",()=>{
  it.each(["percentage","replacement","amount"] as const)("preserves %s spending and the selected glidepath/policy in every direct-engine cell",withdrawalStrategy=>{
    const params={...base,withdrawalStrategy,spendingPolicy:"guytonKlinger" as const,glidepathEnabled:true};
    const cells=[{x:0,y:withdrawalStrategy==="amount" ? 40000 : withdrawalStrategy==="percentage" ? .04 : .7},{x:.7,y:withdrawalStrategy==="amount" ? 80000 : withdrawalStrategy==="percentage" ? .08 : 1.1}];
    const result=runHeatmap(params,cells,37,42);
    expect(result.metadata).toMatchObject({spendingAxis:withdrawalStrategy,spendingPolicy:"guytonKlinger",allocation:"glidepath",seed:42,simulationsRun:37});
    for(const [index,cell] of cells.entries()) {
      const scenario=heatmapScenario(params,cell),direct=runMonteCarlo(scenario,37,42);
      expect(result.metadata.build).toEqual(direct.provenance.build);
      expect(result.metadata.calibrationVersion).toBe(direct.provenance.calibrationVersion);
      expect(scenario.withdrawalStrategy).toBe(withdrawalStrategy);
      expect(scenario.glidepathEnabled).toBe(true);
      expect(result.data[index].value).toBeCloseTo(direct.mortalityWeightedSuccessRate!,12);
      expect(result.data[index].mortalityWeightedSuccessRate).toBe(result.data[index].value);
      expect(result.data[index]).not.toHaveProperty("successInterval");
      expect(result.data[index]).not.toHaveProperty("pairedDifference");
      assertHeatmapResult(params,cells,37,42,result);
    }
  });

  it.each(["fixedReal","guytonKlinger","vanguardDynamic"] as const)("reproduces ordinary Monte Carlo outcomes for %s without retaining charts",spendingPolicy=>{
    for(const glidepathEnabled of [false,true]) for(const seed of [0,42]) {
      const params={...base,spendingPolicy,glidepathEnabled};
      const sample=sampleSuccesses(params,37,seed);
      expect(sample.reduce((sum,value)=>sum+value,0)).toBe(runMonteCarlo(params,37,seed).successCount);
      expect([...sample]).toEqual([...sampleSuccesses(params,37,seed)]);
      expect(sampleMortalityWeightedSuccess(params,37,seed)).toBeCloseTo(runMonteCarlo(params,37,seed).mortalityWeightedSuccessRate!,12);
    }
  });

  it("uses the requested allocation and withdrawal grid and bounds salary replacement at scenario limits",()=>{
    expect(HEATMAP_BONDS).toEqual([0,.1,.2,.3,.4,.6,.8]);
    for(const initialWithdrawalRate of [0,.041,1])
      expect(heatmapSpendingValues({...base,withdrawalStrategy:"percentage",initialWithdrawalRate})).toEqual([.025,.03,.035,.04,.045,.05,.055]);
    expect(heatmapSpendingValues({...base,withdrawalStrategy:"replacement",retirementSpendReplacement:2})).toEqual([1.85,1.9,1.95,2]);
  });

  it("matches the headline metric for every cell of the requested seven-rate array",()=>{
    const params={...base,withdrawalStrategy:"percentage" as const};
    const cells=heatmapSpendingValues(params).flatMap(y=>HEATMAP_BONDS.map(x=>({x,y})));
    const result=runHeatmap(params,cells,17,42);expect(result.data).toHaveLength(49);
    for(const cell of result.data)expect(cell.value).toBeCloseTo(runMonteCarlo(heatmapScenario(params,cell),17,42).mortalityWeightedSuccessRate!,12);
  });
  it("marks only income/success trade-offs, including ties and equal-success higher-income dominance",()=>{
    expect(paretoFrontierFlags([{y:.025,value:99},{y:.025,value:98},{y:.03,value:98.5},{y:.04,value:97},{y:.055,value:97},{y:.055,value:96},{y:.055,value:97}])).toEqual([true,false,true,false,true,false,true]);
  });
  it("rejects unsupported lifespan horizons instead of substituting a different metric",()=>{
    expect(()=>runHeatmap({...base,deathAge:125},[{x:0,y:.04}],2,42)).toThrow(/Mortality-weighted/);
  });
  it("weights an opening-year failure at the same closing-age boundary as the headline",()=>{
    const params={...base,currentAge:90,retirementAge:90,deathAge:91,salary:0,taxable:0,deferred:0,roth:0,hsa:0,cashBuffer:0,socialSecurityMonthly:0,pensionEnabled:false,withdrawalStrategy:"amount" as const,retirementAnnualSpending:60000};
    const headline=runMonteCarlo(params,5,42);
    expect(headline.successRate).toBe(0);expect(headline.mortalityWeightedSuccessRate).toBeGreaterThan(0);
    expect(sampleMortalityWeightedSuccess(params,5,42)).toBeCloseTo(headline.mortalityWeightedSuccessRate!,12);
  });
  it("rejects unsupported cells and counts before starting financial paths",()=>{
    for(const cells of [[],[{x:2,y:.04}],[{x:0,y:NaN}],[{x:0,y:1.1}],Array.from({length:101},()=>({x:0,y:.04}))])
      expect(()=>runHeatmap(base,cells,1,42)).toThrow();
    expect(()=>runHeatmap(base,[{x:0,y:.04},{x:.1,y:.04},{x:.2,y:.04}],100000,42)).toThrow("oversized");
  });
  it("keeps dollar rows distinct and valid at zero, ordinary and maximum budgets",()=>{
    expect(heatmapSpendingValues({...base,withdrawalStrategy:"amount",retirementAnnualSpending:60000})).toEqual([42000,48000,54000,60000,66000,72000,78000]);
    for(const retirementAnnualSpending of [0,1e10]) {
      const values=heatmapSpendingValues({...base,withdrawalStrategy:"amount",retirementAnnualSpending});
      expect(new Set(values).size).toBe(7);
      expect(values.every(value=>value>=0&&value<=1e10)).toBe(true);
    }
  });
});

describe("paired conditional sampling bounds",()=>{
  it("has conservative nonzero width even with no observed discordance",()=>{
    const bound=pairedSuccessDifference(0,0,500);
    expect(bound.lower).toBeCloseTo(-12.147,2);
    expect(bound.upper).toBeCloseTo(12.147,2);
    expect(pairedSuccessDifference(0,0,2000).upper).toBeCloseTo(bound.upper/2,10);
  });
  it("reverses signs when swapping paired strategies and stays within possible differences",()=>{
    const first=pairedSuccessDifference(30,10,500),second=pairedSuccessDifference(10,30,500);
    expect(first.difference).toBe(4);expect(second.difference).toBe(-4);
    expect(first.lower).toBe(-second.upper);expect(first.upper).toBe(-second.lower);
    expect(pairedSuccessDifference(1,0,1).upper).toBe(100);
    expect(pairedSuccessDifference(0,1,1).lower).toBe(-100);
  });
  it("covers the zero true difference in an independently enumerated ten-path Bernoulli experiment",()=>{
    let covered=0;
    for(let bits=0;bits<1024;bits++) {
      let improves=0;for(let bit=0;bit<10;bit++) improves+=(bits>>bit)&1;
      const interval=pairedSuccessDifference(improves,10-improves,10);
      if(interval.lower<=0 && interval.upper>=0) covered++;
    }
    expect(covered).toBe(1022);expect(covered/1024).toBeGreaterThan(.95);
  });
  it.each([[1,0,0],[1,1,1],[-1,0,10],[.5,0,10],[0,Infinity,10]])("rejects invalid counts %s/%s/%s",(a,b,n)=>{
    expect(()=>pairedSuccessDifference(a,b,n)).toThrow();
  });
});

it("copies next Roth/HSA history only for the selected conversion, without changing trial tax semantics",()=>{
  const balances={taxable:100000,deferred:100000,roth:0,hsa:0,cash:0};
  const params={...DEFAULT_PARAMS,currentAge:55,retirementAge:55,deathAge:56};
  const state=new AccountAccessState(params),access=state.atBoundary(balances,2026,"opening");
  let prepares=0,quotes=0;
  const wrapped={...access,prepare:(...args:Parameters<typeof access.prepare>)=>{
    prepares++;const prepared=access.prepare(...args);
    return {...prepared,quote:(...values:Parameters<typeof prepared.quote>)=>{quotes++;return prepared.quote(...values);}};
  }};
  const plan=planAnnualFunding(new AnnualLedger(createTimeline(55,56,2026)[0],balances),new TaxableLotTracker(100000,.5),emptyIncome(),
    {year:2026,age:55,bracketIndex:1,mode:"singleAge2026",incomeRate:0,capitalGainsRate:0,withholding:0,carryforward:{shortTerm:0,longTerm:0}},
    0,0,{priorityCash:0,proportional:false},50000,10000,wrapped);
  expect(prepares).toBeGreaterThan(1);expect(quotes).toBe(1);
  expect(plan.solution.plan.accountQuote?.roth).toBeDefined();
  expect(plan.solution.plan.tax.taxableOrdinary).toBeCloseTo(10000,2);
  expect(state.roth.snapshot().conversions).toEqual([]);
});
