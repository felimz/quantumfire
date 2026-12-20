export interface SimulationBuffers {
  path: Float64Array;
  salary: Float64Array;
  annualContrib: Float64Array;
  totalWithdrawal: Float64Array;
  taxPaid: Float64Array;
  annualInvestmentGain: Float64Array;
  taxablePath: Float64Array;
  deferredPath: Float64Array;
  deferredEquityPath: Float64Array;
  deferredBondPath: Float64Array;
  rothPath: Float64Array;
  hsaPath: Float64Array;
  cashPath: Float64Array;
  inflationPath: Float64Array;
}

/** Monte Carlo retains wealth/CPI; detailed runs retain accounts and flows. */
export type RunBuffers = Pick<SimulationBuffers, "path" | "inflationPath"> &
  Partial<Omit<SimulationBuffers, "path" | "inflationPath">>;

/** Detailed annual balances. Sample batches only require wealth and price indices. */
export function createSimulationBuffers(duration: number): SimulationBuffers {
  return {
    path: new Float64Array(duration),
    salary: new Float64Array(duration),
    annualContrib: new Float64Array(duration),
    totalWithdrawal: new Float64Array(duration),
    taxPaid: new Float64Array(duration),
    annualInvestmentGain: new Float64Array(duration),
    taxablePath: new Float64Array(duration),
    deferredPath: new Float64Array(duration),
    deferredEquityPath: new Float64Array(duration),
    deferredBondPath: new Float64Array(duration),
    rothPath: new Float64Array(duration),
    hsaPath: new Float64Array(duration),
    cashPath: new Float64Array(duration),
    inflationPath: new Float64Array(duration),
  };
}
