/** Retired-worker factors only: no spousal, survivor or disability benefits.
 * Sources: https://www.ssa.gov/oact/progdata/nra.html
 * https://www.ssa.gov/OACT/quickcalc/early_late.html
 * Birth year means the SSA cohort year (January 1 birthdays use the prior year).
 */
import type {SimulationParams} from "../types";

const BEND_1=1286,BEND_2=7749,COVERED_WAGE_CAP=184500,CREDIT_EARNINGS=1890;
/** 2026 formula in opening-year purchasing power; not a personal SSA record.
 * Assume covered employment from age 26. Backtrack nominal pay at 6.9%,
 * project future pay using salaryGrowth, and include only earnings completed by throughAge.
 * CPI proxies wage indexing and future caps/bend points; no AWI forecast is claimed.
 */
export function estimateSocialSecurityPIA(params:Pick<SimulationParams,"salary"|"salaryGrowth"|"inflationRate"|"currentAge"|"retirementAge"|"socialSecurityAge">,
  throughAge=params.socialSecurityAge):number {
  if(![params.salary,params.salaryGrowth,params.inflationRate,params.currentAge,params.retirementAge,throughAge].every(Number.isFinite)
    || params.salary<0 || params.salaryGrowth<=-1 || params.inflationRate<=-1) return 0;
  const futureGrowth=(1+params.salaryGrowth)/(1+params.inflationRate);
  const historicGrowth=1.069/(1+params.inflationRate),earnings:number[]=[];
  let credits=0;
  for(let age=26;age<Math.min(params.retirementAge,throughAge,125);age++) {
    const growth=age<params.currentAge ? historicGrowth : futureGrowth;
    const covered=Math.min(COVERED_WAGE_CAP,params.salary*Math.pow(growth,age-params.currentAge));
    earnings.push(covered);credits+=Math.min(4,Math.floor(covered/CREDIT_EARNINGS));
  }
  if(credits<40) return 0;
  earnings.sort((a,b)=>b-a);
  const aime=Math.floor(earnings.slice(0,35).reduce((sum,value)=>sum+value,0)/420);
  const pia=0.9*Math.min(aime,BEND_1)+0.32*Math.max(0,Math.min(aime,BEND_2)-BEND_1)+0.15*Math.max(0,aime-BEND_2);
  return Math.floor(pia*10)/10;
}

/** Annual timing approximation with uniform earnings in the fractional FRA year.
 * Future earnings limits follow CPI. Whole withheld months are credited at FRA;
 * partial-month settlement, first-year special tests and historical credits are
 * outside this annual model. Investment income never enters the earnings test.
 */
export class AnnualSocialSecurity {
  private withheldMonths=0;
  constructor(private readonly claimAge:number,private readonly birthYear:number,private readonly adjustedAward=false) {}
  payment(age:number,pia:number,wages:number,priceIndex:number):number {
    if(age<this.claimAge || pia<=0) return 0;
    const fra=fullRetirementAgeMonths(this.birthYear);
    const factor=retiredWorkerFactor(this.claimAge*12,this.birthYear);
    const basePIA=this.adjustedAward ? pia/factor : pia;
    const monthly=basePIA*factor*priceIndex;
    const before=Math.max(0,Math.min(12,fra-age*12));
    const creditFactor=()=>retiredWorkerFactor(Math.min(fra,this.claimAge*12+Math.floor(this.withheldMonths+1e-9)),this.birthYear);
    if(before===0) return basePIA*priceIndex*(this.claimAge*12>=fra ? factor : creditFactor())*12;
    const withheld=Math.min(monthly*before,Math.max(0,wages*(before/12)-(before===12 ? 24480 : 65160)*priceIndex)/(before===12 ? 2 : 3));
    this.withheldMonths+=monthly>0 ? withheld/monthly : 0;
    return monthly*before-withheld+basePIA*priceIndex*creditFactor()*(12-before);
  }
}

export function fullRetirementAgeMonths(birthYear: number): number {
  if (!Number.isInteger(birthYear)) throw new Error("SSA birth year must be an integer");
  if (birthYear <= 1937) return 65 * 12;
  if (birthYear <= 1942) return 65 * 12 + (birthYear - 1937) * 2;
  if (birthYear <= 1954) return 66 * 12;
  if (birthYear <= 1959) return 66 * 12 + (birthYear - 1954) * 2;
  return 67 * 12;
}

function delayedCredit(birthYear: number): number {
  if (birthYear <= 1924) return 0.03;
  if (birthYear >= 1943) return 0.08;
  return 0.035 + Math.floor((birthYear - 1925) / 2) * 0.005;
}

/** Ultimate factor with all delayed credits applied, before SSA rounding.
 * Integer claiming ages in the annual engine are exact age-year illustrations;
 * a fractional FRA still uses its statutory number of months.
 */
export function retiredWorkerFactor(claimAgeMonths: number, birthYear: number): number {
  if (!Number.isInteger(claimAgeMonths) || claimAgeMonths < 62 * 12 || claimAgeMonths > 70 * 12) throw new Error("SSA claim age must be 62 through 70 in whole months");
  const delta = fullRetirementAgeMonths(birthYear) - claimAgeMonths;
  if (delta > 0) return 1 - Math.min(36, delta) / 180 - Math.max(0, delta - 36) / 240;
  return 1 + (-delta) * delayedCredit(birthYear) / 12;
}
