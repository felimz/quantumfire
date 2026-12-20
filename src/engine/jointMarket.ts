/** Signed Gaussian innovations for two log total returns and log CPI growth.
 * This is a transparent annual reference, not a tail/regime or forecast model.
 */
export interface JointCorrelationFactor {
  stockInflation: number; stockIndependent: number;
  bondInflation: number; bondStock: number; bondIndependent: number;
}
export function jointCorrelationFactor(stockBond: number, stockInflation: number, bondInflation: number): JointCorrelationFactor {
  if (![stockBond,stockInflation,bondInflation].every(value=>Number.isFinite(value)&&Math.abs(value)<1))
    throw new Error("Joint correlations must be finite and strictly between -1 and 1");
  // Put the independent CPI innovation first in the factorization. Changing
  // an asset stress law cannot perturb the independently seeded CPI sequence.
  const stockIndependent=Math.sqrt(1-stockInflation*stockInflation);
  const bondStock=(stockBond-stockInflation*bondInflation)/stockIndependent;
  const residual=1-bondInflation*bondInflation-bondStock*bondStock;
  if(residual<=1e-10) throw new Error("Joint correlation matrix must be positive definite");
  return {stockInflation,stockIndependent,bondInflation,bondStock,bondIndependent:Math.sqrt(residual)};
}
export function correlateJointNormals(factor: JointCorrelationFactor, equity: number, bond: number, inflation: number, out: Float64Array): void {
  out[0]=factor.stockInflation*inflation+factor.stockIndependent*equity;
  out[1]=factor.bondInflation*inflation+factor.bondStock*equity+factor.bondIndependent*bond;
  out[2]=inflation;
}
/** Long-run arithmetic CPI target under a stationary log-growth AR(1). */
export function stationaryLogInflationMean(meanRate: number, reversion: number, innovationStd: number): number {
  if(!Number.isFinite(meanRate)||meanRate<=-1||!Number.isFinite(reversion)||reversion<=0||reversion>=2||
      !Number.isFinite(innovationStd)||innovationStd<0) throw new Error("Invalid stationary inflation parameters");
  const persistence=1-reversion;
  return Math.log1p(meanRate)-0.5*innovationStd*innovationStd/(1-persistence*persistence);
}
