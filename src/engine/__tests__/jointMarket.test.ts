import {describe,it,expect} from "vitest";
import {jointCorrelationFactor,correlateJointNormals,stationaryLogInflationMean} from "../jointMarket";
import {Mulberry32Rng} from "../rng";
import {DEFAULT_PARAMS} from "../../plan/defaults";
import {validateScenario} from "../../plan/scenario";
import {getSurvivalProbability,supportsSurvivalReference} from "../mortality";
import {runMonteCarlo} from "../monteCarlo";

describe("signed annual joint-law acceptance",()=>{
  it("rejects inconsistent covariance before execution while supporting negative dependence",()=>{
    expect(()=>jointCorrelationFactor(.9,.9,-.9)).toThrow("positive definite");
    expect(()=>jointCorrelationFactor(1,0,0)).toThrow("strictly");
    expect(validateScenario({...DEFAULT_PARAMS,stockBondCorrelation:.9,stockInflationCorrelation:.9,bondInflationCorrelation:-.9})).not.toHaveLength(0);
    expect(validateScenario({...DEFAULT_PARAMS,stockBondCorrelation:-.5,stockInflationCorrelation:.2,bondInflationCorrelation:-.1})).toHaveLength(0);
  });
  it("preserves marginal standard normals and all three signed correlations",()=>{
    const factor=jointCorrelationFactor(-.5,.2,-.1),rng=new Mulberry32Rng(20261013),out=new Float64Array(3);
    const n=80000,sums=[0,0,0],squares=[0,0,0],cross=[0,0,0];
    for(let i=0;i<n;i++) {
      correlateJointNormals(factor,rng.nextGaussian(0,1),rng.nextGaussian(0,1),rng.nextGaussian(0,1),out);
      for(let j=0;j<3;j++){sums[j]+=out[j];squares[j]+=out[j]*out[j];}
      cross[0]+=out[0]*out[1];cross[1]+=out[0]*out[2];cross[2]+=out[1]*out[2];
    }
    for(let j=0;j<3;j++){expect(Math.abs(sums[j]/n)).toBeLessThan(.012);expect(squares[j]/n).toBeCloseTo(1,1);}
    for(const [i,target] of [-.5,.2,-.1].entries()) expect(Math.abs(cross[i]/n-target)).toBeLessThan(.012);
  });
  it("corrects stationary log-CPI mean for variance rather than adding an arithmetic OU clip",()=>{
    const phi=.7,sigma=.03,mu=stationaryLogInflationMean(.025,1-phi,sigma);
    expect(Math.expm1(mu+.5*sigma*sigma/(1-phi*phi))).toBeCloseTo(.025,14);
    expect(()=>stationaryLogInflationMean(.025,0,.03)).toThrow("stationary");
    expect(()=>stationaryLogInflationMean(-1,.3,.03)).toThrow("stationary");
  });
  it("keeps fixed-horizon results valid when survival-table ages are unsupported",()=>{
    expect(supportsSurvivalReference(115,125)).toBe(false);
    expect(()=>getSurvivalProbability(115,125)).toThrow("published");
    const result=runMonteCarlo({...DEFAULT_PARAMS,currentAge:119,retirementAge:119,deathAge:121,
      salary:0,healthcareEnabled:false,ltcShockEnabled:false,rothConversionEnabled:false,taxAwareBracketFill:false},2,42);
    expect(result.mortalityWeightedSuccessRate).toBeUndefined();
    expect(Number.isFinite(result.successRate)).toBe(true);
  });
});
