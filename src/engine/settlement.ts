import { MONEY_TOLERANCE } from "./ledger";

export class SettlementError extends Error { readonly code = "SETTLEMENT_FAILED"; }
export interface FundingEvaluation<T> { netCash: number; plan: T }
export interface FundingSolution<T> extends FundingEvaluation<T> {
  gross: number; funded: number; shortfall: number; iterations: number; exhausted: boolean;
}
export type CashFundingSolution = Omit<FundingSolution<never>,"plan">;
/**
 * Bounded safeguarded secant solve on a caller-verified continuous monotone
 * source schedule. Evaluations are pure; only the returned plan may be committed.
 * The upper endpoint funds the requirement, so convergence never invents cash.
 */
export function solveFunding<T>(required: number, maximumGross: number, evaluate: (gross: number) => FundingEvaluation<T>): FundingSolution<T> {
  let latest:FundingEvaluation<T>|undefined,selected:FundingEvaluation<T>|undefined;
  const solved=solveFundingCore(required,maximumGross,gross=>{latest=evaluate(gross);return latest.netCash;},()=>{selected=latest;});
  return {...selected!,...solved};
}
/** Same safeguarded algorithm; a pure cash curve need not allocate trial plans. */
export function solveCashFunding(required:number,maximumGross:number,evaluate:(gross:number)=>number):CashFundingSolution {
  return solveFundingCore(required,maximumGross,evaluate);
}
/** Annual planning gross-up using rates observed from this plan's tax curve.
 * Keep a funded endpoint; any small excess is reinvested, never discarded.
 * Unusual source/tax kinks fall back to the detailed solver instead of creating
 * false spending shortfalls or pretending inaccessible accounts are available.
 */
export function estimateCashFunding(required:number,maximum:number,evaluate:(gross:number)=>number,tolerance:number,zero=evaluate(0)):CashFundingSolution {
  if(!Number.isFinite(required)||required<0||!Number.isFinite(maximum)||maximum<0||!Number.isFinite(tolerance)||tolerance<=0||!Number.isFinite(zero))
    throw new SettlementError("Invalid annual funding estimate");
  if(zero>=required)return {netCash:zero,gross:0,funded:required,shortfall:0,iterations:0,exhausted:false};
  let low=0,lowCash=zero,high=maximum,highCash=NaN;
  let gross=Math.min(maximum,Math.max(1,required-zero)*1.25+tolerance);
  for(let iteration=1;iteration<=4;iteration++) {
    const cash=evaluate(gross);
    if(!Number.isFinite(cash))throw new SettlementError("Nonfinite annual funding estimate");
    if(cash>=required) {
      high=gross;highCash=cash;
      if(cash-required<=tolerance)return {netCash:cash,gross,funded:required,shortfall:0,iterations:iteration,exhausted:false};
    } else {
      low=gross;lowCash=cash;
      if(gross===maximum)return {netCash:cash,gross,funded:Math.max(0,cash),shortfall:required-Math.max(0,cash),iterations:iteration,exhausted:true};
    }
    const slope=Number.isFinite(highCash) ? (highCash-lowCash)/(high-low) : (cash-zero)/Math.max(gross,1);
    const estimate=gross+(required-cash+tolerance*.1)/Math.max(.05,slope);
    gross=Math.min(maximum,Math.max(low+1e-7,Math.min(Number.isFinite(highCash)?high:maximum,estimate)));
  }
  if(Number.isFinite(highCash) && highCash-required<=tolerance*2)
    return {netCash:highCash,gross:high,funded:required,shortfall:0,iterations:4,exhausted:false};
  return solveCashFunding(required,maximum,evaluate);
}
/** Generic callers retain only the selected endpoint, never all trial plans. */
function solveFundingCore(required:number,maximumGross:number,evaluate:(gross:number)=>number,select?:()=>void):CashFundingSolution {
  if (![required, maximumGross].every(Number.isFinite) || required < 0 || maximumGross < 0) throw new SettlementError("Invalid funding bounds");
  const checked = (gross: number) => {
    const result = evaluate(gross);
    if (!Number.isFinite(result)) throw new SettlementError("Nonfinite funding evaluation");
    return result;
  };
  let low = 0, lowCash = checked(0);
  if (lowCash >= required) {select?.();return {netCash:lowCash,gross:0,funded:required,shortfall:0,iterations:0,exhausted:false};}
  let high = maximumGross, highCash = checked(high);select?.();
  if (highCash + MONEY_TOLERANCE < lowCash) throw new SettlementError("Funding schedule is not monotone");
  if (highCash < required) return {netCash:highCash,gross:high,funded:Math.min(required,Math.max(0,highCash)),shortfall:required-highCash,iterations:0,exhausted:true};
  for (let iteration = 1; iteration <= 80; iteration++) {
    if (highCash - required <= MONEY_TOLERANCE / 10 || high - low <= 1e-7) {
      return {netCash:highCash,gross:high,funded:required,shortfall:0,iterations:iteration,exhausted:false};
    }
    const span = high - low;
    const secant = low + (required - lowCash) * span / (highCash - lowCash);
    const candidate = iteration % 5 === 0 || secant <= low + 1e-12 * span || secant >= high - 1e-12 * span ? (low + high) / 2 : secant;
    const cash = checked(candidate);
    if (cash < lowCash - MONEY_TOLERANCE || cash > highCash + MONEY_TOLERANCE) throw new SettlementError("Funding schedule violates monotonicity");
    if (cash >= required) { high = candidate;highCash=cash;select?.(); }
    else { low = candidate;lowCash=cash; }
    // The supported tax schedule is piecewise affine. A local slope often
    // reaches its root exactly, while the bracket still safeguards every step
    // across tax/lot/source kinks. The positive cash nudge selects a funded side.
    if (iteration % 5 !== 0 && highCash - required > MONEY_TOLERANCE / 10) {
      const direction = cash < required ? 1 : -1;
      const step = Math.min((high - low) / 4, Math.max(0.01, Math.abs(candidate) * 1e-5));
      const probe = candidate + direction * step;
      if (step > 1e-8 && probe > low && probe < high) {
        const probeCash = checked(probe);
        if (probeCash < lowCash - MONEY_TOLERANCE || probeCash > highCash + MONEY_TOLERANCE) throw new SettlementError("Funding schedule violates monotonicity");
        const slope = (probeCash - cash) / (probe - candidate);
        if (probeCash >= required) { high = probe;highCash=probeCash;select?.(); }
        else { low = probe;lowCash=probeCash; }
        const newton = candidate + (required - cash + MONEY_TOLERANCE / 100) / slope;
        if (slope > 0 && Number.isFinite(newton) && newton > low && newton < high) {
          const nextCash = checked(newton);
          if (nextCash < lowCash - MONEY_TOLERANCE || nextCash > highCash + MONEY_TOLERANCE) throw new SettlementError("Funding schedule violates monotonicity");
          if (nextCash >= required) { high = newton;highCash=nextCash;select?.(); }
          else { low = newton;lowCash=nextCash; }
        }
      }
    }
  }
  throw new SettlementError("Funding solver did not converge within 80 iterations");
}
