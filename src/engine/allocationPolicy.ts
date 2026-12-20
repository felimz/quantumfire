import {GLIDEPATH_TRANSITION_YEARS} from "./constants";

/** Shared opening/closing glidepath target for the engine and opening-only views. */
export function getGlidepathEquityRatio(age:number,retirementAge:number,bondAllocation:number):number {
  const yearsToRetirement=Math.max(0,retirementAge-age),targetEquity=1-bondAllocation;
  if(yearsToRetirement===0) return targetEquity;
  if(yearsToRetirement<GLIDEPATH_TRANSITION_YEARS) {
    const totalShift=1-targetEquity;
    const progress=(GLIDEPATH_TRANSITION_YEARS-yearsToRetirement)/GLIDEPATH_TRANSITION_YEARS;
    return 1-totalShift*progress;
  }
  return 1;
}
