import {describe,it,expect} from "vitest";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import type {SimulationParams} from "../../types";
import {createPathRunner,runPath} from "../simulation";
import {runMonteCarlo,regenerateSelectedPath} from "../monteCarlo";
import {assertValidResult} from "../resultContract";
import {createRng,Mulberry32Rng,PathRandomStreams,componentSeedAt,pathSeedAt,RNG_VERSION,type RandomComponent} from "../rng";

const base:SimulationParams={...DEFAULT_PARAMS,currentAge:65,retirementAge:65,deathAge:75,
  taxable:0,deferred:0,roth:100000,hsa:0,cashBuffer:0,salary:0,salaryGrowth:0,
  contribution401k:0,contributionRoth:0,contributionBrokerage:0,contributionHSA:0,
  companyMatchRate:0,companyDiscretionaryRate:0,socialSecurityMonthly:0,
  pensionEnabled:false,realEstateDownsizeEnabled:false,healthcareEnabled:false,
  ltcShockEnabled:false,ltcShockAnnualCost:0,ltcShockLifetimeProbability:1,
  cashBufferEnabled:false,rothConversionEnabled:false,taxAwareBracketFill:false,
  initialWithdrawalRate:0,withdrawalStrategy:"percentage" as const,glidepathEnabled:false,
  advancedTaxEnabled:false,taxRateIncome:0,taxRateCapGains:0,taxDragBrokerage:0,
  meanReturn:0.06,volatility:0.2,bondAllocation:0,bondMeanReturn:0.03,bondVolatility:0.08,
  jumpDiffusionEnabled:false,copulaEnabled:false,stochasticInflationEnabled:false,
  inflationRate:0.025,inflationVolatility:0};
const path=(params=base,seed=42)=>runPath(params,false,undefined,0,1,createRng(seed));
const market=(result:ReturnType<typeof path>)=>result.annualRecords!.map(record=>record.equityMarketReturn);

describe("production component and year isolation",()=>{
  it.each([0,0.4,1])("care probability %s cannot change markets, even when care draws a start age",ltcShockLifetimeProbability=>{
    const reference=path();
    const withCare=path({...base,ltcShockEnabled:true,ltcShockLifetimeProbability});
    expect(market(withCare)).toEqual(market(reference));
    expect([...withCare.path]).toEqual([...reference.path]);
    expect([...withCare.inflationPath]).toEqual([...reference.inflationPath]);
  });
  it.each([false,true])("zero-volatility inflation toggles leave markets unchanged with copula=%s",copulaEnabled=>{
    const params={...base,copulaEnabled};
    expect(market(path({...params,stochasticInflationEnabled:true}))).toEqual(market(path(params)));
  });
  it("variable jump counts and severities cannot change bond or inflation paths",()=>{
    const params={...base,bondAllocation:1,stochasticInflationEnabled:true,inflationVolatility:0.02};
    const reference=path(params);
    for(const jumpIntensity of [0,0.1,2]) {
      const changed=path({...params,jumpDiffusionEnabled:true,jumpIntensity,jumpVol:0.3});
      expect([...changed.path]).toEqual([...reference.path]);
      expect([...changed.inflationPath]).toEqual([...reference.inflationPath]);
    }
  });
  it("copula draws cannot change the inflation sequence",()=>{
    const params={...base,stochasticInflationEnabled:true,inflationVolatility:0.03};
    expect([...path({...params,copulaEnabled:true}).inflationPath]).toEqual([...path(params).inflationPath]);
  });
  it("spending, source selection, allocation and longer horizons preserve the shared equity sequence",()=>{
    const reference=market(path());
    for(const params of [{...base,initialWithdrawalRate:0.3},{...base,bondAllocation:0.6},
      {...base,withdrawalStrategy:"replacement" as const,salary:20000,retirementSpendReplacement:1},
      {...base,deathAge:85}]) expect(market(path(params)).slice(0,reference.length)).toEqual(reference);
  });
  it("reusing the runner and buffers in reversed batches regenerates each original path",()=>{
    const ids=[17,0,99,3],count=ids.length,duration=11,root=0;
    const runner=createPathRunner({...base,stochasticInflationEnabled:true,inflationVolatility:0.03,ltcShockEnabled:true});
    const buffers={path:new Float64Array(count*duration),inflationPath:new Float64Array(count*duration)};
    for(let slot=count-1;slot>=0;slot--) runner(false,buffers,slot,count,new Mulberry32Rng(pathSeedAt(root,ids[slot]),true));
    for(let slot=0;slot<count;slot++) {
      const expected=regenerateSelectedPath({...base,stochasticInflationEnabled:true,inflationVolatility:0.03,ltcShockEnabled:true},root,100,ids[slot]);
      for(let year=0;year<duration;year++) {
        expect(buffers.path[year*count+slot]).toBe(expected.path[year]);
        expect(buffers.inflationPath[year*count+slot]).toBe(expected.inflationPath[year]);
      }
    }
  });
  it("changing path count preserves each common path and exportable identity",()=>{
    const smaller=runMonteCarlo(base,7,42),larger=runMonteCarlo(base,31,42);
    expect(smaller.provenance.rngVersion).toBe(RNG_VERSION);
    for(const id of [0,3,6]) {
      const first=regenerateSelectedPath(base,42,smaller.simulationsRun,id);
      const second=regenerateSelectedPath(base,42,larger.simulationsRun,id);
      expect([...first.path]).toEqual([...second.path]);
    }
    const corrupted=structuredClone(smaller);corrupted.provenance.rngVersion="mulberry32-fork-v1";
    expect(()=>assertValidResult(corrupted)).toThrow("provenance");
    const altered=structuredClone(smaller);altered.percentileDetails![50].pathSeed^=1;
    expect(()=>assertValidResult(altered)).toThrow("path identity");
  });
});

describe("stream addressing and distribution checks",()=>{
  it.each([0,42,0xffffffff])("uses unique path IDs at supported capacity for root %s",root=>{
    const seeds=new Set(Array.from({length:100000},(_,id)=>pathSeedAt(root,id)));
    expect(seeds.size).toBe(100000);
  });
  it("zero is a valid v2 path seed and does not alias the legacy fallback",()=>{
    const root=(0x70617468^0x9e3779b9)>>>0;
    expect(pathSeedAt(root,0)).toBe(0);
    expect(new Mulberry32Rng(0,true).next()).not.toBe(new Mulberry32Rng(0x12345678,true).next());
    const result=runMonteCarlo(base,3,root);
    expect(()=>assertValidResult(result)).not.toThrow();
  });
  it("addresses each component/year independently and clears cached Gaussian draws",()=>{
    const components:RandomComponent[]=["care","diffusion","inflation","copula","jumpCount","jumpSize"];
    const seeds=new Set<number>();
    for(let year=0;year<=125;year++) for(const name of components) seeds.add(componentSeedAt(42,year,name));
    expect(seeds.size).toBe(126*6);
    const random=new PathRandomStreams();random.resetPath(createRng(42));random.prepareYear(9);
    const normal=random.diffusion.nextGaussian();random.diffusion.nextGaussian();
    for(let draw=0;draw<100;draw++) random.jumpSize.nextGaussian();
    random.prepareYear(9);expect(random.diffusion.nextGaussian()).toBe(normal);
    random.prepareYear(3);const earlier=random.diffusion.nextGaussian();
    random.prepareYear(9);random.diffusion.nextGaussian();random.prepareYear(3);
    expect(random.diffusion.nextGaussian()).toBe(earlier);
  });
  it("independent components retain standard-normal moments and low cross-correlation",()=>{
    const random=new PathRandomStreams(),root=new Mulberry32Rng(42);
    let x=0,y=0,xx=0,yy=0,xy=0;const count=50000;
    for(let i=0;i<count;i++) {
      root.reset(pathSeedAt(42,i),true);random.resetPath(root);random.prepareYear(7);
      const a=random.diffusion.nextGaussian(),b=random.inflation.nextGaussian();
      x+=a;y+=b;xx+=a*a;yy+=b*b;xy+=a*b;
    }
    expect(Math.abs(x/count)).toBeLessThan(0.03);expect(Math.abs(y/count)).toBeLessThan(0.03);
    expect(xx/count).toBeCloseTo(1,1);expect(yy/count).toBeCloseTo(1,1);
    const correlation=(xy-x*y/count)/Math.sqrt((xx-x*x/count)*(yy-y*y/count));
    expect(Math.abs(correlation)).toBeLessThan(0.03);
  });
  it.each([-1,0.5,NaN,Infinity,0x100000000])("rejects invalid root seed %s",root=>{
    expect(()=>pathSeedAt(root,0)).toThrow("identity");
    expect(()=>componentSeedAt(root,0,"diffusion")).toThrow("identity");
  });
  it.each([-1,0.5,NaN,Infinity,100000])("rejects invalid path ID %s",id=>expect(()=>pathSeedAt(42,id)).toThrow("identity"));
  it("rejects unsupported years and components",()=>{
    for(const year of [-1,0.5,126,NaN]) expect(()=>componentSeedAt(42,year,"diffusion")).toThrow("identity");
    expect(()=>componentSeedAt(42,0,"unknown" as RandomComponent)).toThrow("identity");
  });
});
