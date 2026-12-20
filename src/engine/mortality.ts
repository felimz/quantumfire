import reference from "./survivalReference.json";

export const SURVIVAL_REFERENCE_ID = reference.id;
export function supportsSurvivalReference(currentAge: number, targetAge: number): boolean {
  return Number.isFinite(currentAge)&&Number.isFinite(targetAge)&&currentAge>=0&&currentAge<120&&targetAge<=120;
}
/** Conditional 50/50 sex mixture of published SSA period survival, not a
 * personal birth-cohort lifespan or a joint household/care model. Fractional
 * ages use constant force within the published single-year interval.
 */
export function getSurvivalProbability(currentAge: number, targetAge: number): number {
  if (!Number.isFinite(currentAge)||!Number.isFinite(targetAge)||currentAge<0||targetAge<0) throw new Error("Invalid survival reference ages");
  if(targetAge<=currentAge) return 1;
  if(!supportsSurvivalReference(currentAge,targetAge)) throw new Error("Age exceeds the published survival reference");
  let male=1,female=1,age=currentAge;
  while(age<targetAge) {
    const interval=Math.floor(age),span=Math.min(targetAge,interval+1)-age;
    male*=Math.pow(1-reference.qxMale[interval],span);
    female*=Math.pow(1-reference.qxFemale[interval],span);
    age+=span;
  }
  return .5*male+.5*female;
}
