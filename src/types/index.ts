export interface SimulationParams {
  baseTaxYear: number; // Interactive planner derives the current calendar year.
  baseTaxBracketIndex: number;
  calendarConvention: "fullTaxYearsAgeAttained";
  federalTaxVariant: "singleBasic2026" | "singleAge2026";
  accountAccessMode: "historyBased" | "legacyUnqualified";
  accountHistory: import("../utils/accountHistory").AccountHistory;
  currentAge: number;
  retirementAge: number;
  deathAge: number;

  // Portfolio Starting Balances
  taxable: number; // "Brokerage"
  taxableBasisRatio: number; // Interactive planner fixes opening aggregate basis at 50%.
  taxableBasisSource: "assumedAggregate" | "providedAggregate";
  taxablePurchaseYear: number; // Internal annual chronology; not a user input.
  taxablePurchaseDate: string; // Internal fixture compatibility; planner always leaves blank.
  brokeragePurchaseCostRate: number; // Proportional cost per dollar of purchased market value.
  brokerageSaleCostRate: number; // Proportional cost per dollar of gross market value sold.
  deferred: number; // "401k"
  deferredRolloverAtRetirement: boolean; // Assume an eligible direct IRA rollover for an otherwise unconfirmed employer plan.
  deferredRmdRule: "ageBased" | "employerPlanStillWorking";
  rmd1959Rule: "age73Proposed" | "age75Alternative";
  roth: number; // "Roth IRA"
  cashBuffer: number; // Risk-free cash buffer (to mitigate SORR)
  hsa: number; // Health Savings Account (triple tax-advantaged, used for healthcare first)

  // Cash Flow & Growth
  salary: number;
  salaryGrowth: number; // Decimal (e.g., 0.045)
  inflationRate: number; // Decimal (e.g., 0.026)

  // Stationary annual log-CPI growth AR(1).
  stochasticInflationEnabled: boolean;
  inflationReversionSpeed: number; // 1 minus log-growth persistence.
  inflationVolatility: number; // (e.g. 0.015)
  stockBondCorrelation: number;
  stockInflationCorrelation: number;
  bondInflationCorrelation: number;

  // Contributions
  contribution401k: number;
  contributionRoth: number;
  contributionBrokerage: number;
  contributionHSA: number;
  contributionLimitPolicy: "annualLimits" | "unconstrainedExternal";
  companyMatchRate: number; // Decimal (e.g., 0.05), applied to salary into 401k
  companyDiscretionaryRate: number; // Decimal (e.g., 0.04), profit sharing/discretionary into 401k

  // External Income & Asymmetric Cash Flow
  socialSecurityMonthly: number; // Expected monthly benefit today
  socialSecurityAge: number; // Age to claim (e.g. 62-70)
  socialSecurityBenefitBasis: "pia" | "claimAmount";

  pensionEnabled: boolean;
  pensionMonthly: number;
  pensionStartAge: number;
  pensionInflationAdjusted: boolean;

  realEstateDownsizeEnabled: boolean;
  realEstateDownsizeAge: number;
  realEstateDownsizeNetProceeds: number; // Cash added to taxable

  // Healthcare & Shocks
  healthcareEnabled: boolean;
  healthcareAnnualBaseCost: number; // Base cost at current age
  healthcareInflationRate: number; // Usually > general inflation

  ltcShockEnabled: boolean;
  ltcShockLifetimeProbability: number; // E.g., 0.15 (15% chance of needing LTC)
  ltcShockAnnualCost: number; // Nominal today, e.g., 100000
  ltcShockDuration: number; // E.g., 3 years
  ltcShockStartAge: number; // Mean age of occurrence, e.g., 82

  // Retirement Spending
  withdrawalStrategy: "replacement" | "percentage" | "amount";
  retirementAnnualSpending: number; // After-tax living budget in opening-year dollars; healthcare is separate.
  spendingPolicy: "fixedReal" | "guytonKlinger" | "vanguardDynamic";
  essentialSpendingFloorAnnual: number; // Today's dollars, excluding separately modeled healthcare.
  retirementSpendReplacement: number; // Decimal (e.g., 0.80 of final salary)
  initialWithdrawalRate: number; // Decimal (e.g., 0.04 for 4%)

  // Tax-Aware Withdrawals (Fidelity Alternate Strategy)
  taxAwareBracketFill: boolean; // Pre-drain 401k up to bracket cap to prevent RMD torpedo
  taxAwareBracketCap: number; // e.g., 89075 = top of 22% bracket for MFJ (2024 nominal)
  proportionalWithdrawals: boolean; // Withdraw across all 3 buckets proportionally to balance tax burden

  // Guyton-Klinger Dynamic Spending Guardrails
  gkCapitalPreservationThreshold: number; // e.g., 1.2 (+20% of initial WR triggering a cut)
  gkProsperityThreshold: number; // e.g., 0.8 (-20% of initial WR triggering a raise)
  gkAdjustmentRate: number; // e.g., 0.1 (10% adjustment when thresholds are hit)

  // Vanguard Dynamic Spending
  vanguardCeilingPct: number; // e.g., 0.05 (+5% real spending increase ceiling)
  vanguardFloorPct: number; // e.g., -0.025 (-2.5% real spending decrease floor)

  // Sequence of Returns Risk (SORR) Mitigation
  cashBufferEnabled: boolean;
  cashBufferTargetYield: number; // Yield of the cash buffer (e.g. 0.04)
  cashBufferEquityDropTrigger: number; // % drop in equities that triggers using cash buffer (e.g. -0.10)

  // Roth Conversions
  rothConversionEnabled: boolean;
  rothConversionAmount: number; // Fixed annual amount to convert
  rothConversionEndAge: number; // Age to stop converting (e.g. 72 when RMDs start)

  // Market Assumptions
  meanReturn: number;
  annualFundFee: number; // Annual NAV expense fraction; zero when expected returns are already net.
  taxableEquityYield: number; // Qualified-dividend component of total return, reinvested annually.
  taxableBondYield: number; // Taxable ordinary-income component of bond total return.
  volatility: number;

  // Jump-Diffusion
  jumpDiffusionEnabled: boolean;
  jumpIntensity: number; // lambda (e.g., 0.1 for crash every 10 yrs)
  jumpMean: number; // mu_j (e.g., -0.20)
  jumpVol: number; // sigma_j (e.g., 0.05)

  // Copula Dependence (Tail dependence)
  copulaEnabled: boolean;
  copulaTheta: number; // Theta > 0, higher = more severe tail dependence

  // Bond Allocation (Glidepath)
  bondAllocation: number; // e.g. 0.40 for 40% bonds
  bondMeanReturn: number; // e.g. 0.04
  bondVolatility: number; // e.g. 0.06
  glidepathEnabled: boolean;

  // Tax Assumptions
  taxCalculation: "automatic" | "detailed"; // Automatic annual gross-up estimates; detailed numerical planning is optional.
  advancedTaxEnabled: boolean;
  capitalLossPolicy: "modeledOffsets" | "noBenefitStress"; // Headless conservative counterfactual; not wash-sale replication.
  taxRateIncome: number; // Effective income tax rate (used if advancedTaxEnabled is false)
  taxRateCapGains: number; // Long-term capital gains rate (used if advancedTaxEnabled is false)
  taxDragBrokerage: number; // Annual tax drag on taxable accounts (e.g. 0.005)

  // Estate / Legacy
  stepUpInBasisEnabled: boolean;
  heirTaxRate: number; // Tax rate applied to inherited deferred accounts (e.g. 0.24)
}

export interface YearResult {
  age: number;
  // Enhanced Fan Chart Percentiles
  p5: number;
  p10: number;
  p25: number;
  median: number;
  average: number;
  p75: number;
  p90: number;
  p95: number;
  deterministic: number;

  // Deterministic Account Breakdown
  detTaxable: number;
  detDeferred: number;
  detRoth: number;
  detHsa: number;
  detCash: number;
  detInflationMultiplier: number;

  survivalRate: number;
  positiveWealthRate: number;
  adequacyThroughRate: number;
  mortalityWeightedSuccessRate?: number;
}

export interface DistributionSummary {
  p5: number; p10: number; p25: number; median: number; mean: number; p75: number; p90: number; p95: number;
}
export interface SelectedPathDetails {
  pathId: number;
  pathSeed: number;
  rank: number;
  crashes: number; // Equity market years with total return <= -15%.
  maxDrawdown: number; // Real wealth drawdown, including cash flows.
  avgInflation: number; // Geometric annualized realized CPI change.
  depletionAge: number | null;
  firstShortfallAge: number | null;
  estateApproximation: number;
}

export interface MonteCarloResult {
  scenario: SimulationParams;
  provenance: {
    schemaVersion: number;
    modelVersion: string;
    calibrationVersion: string;
    simulationsRun: number;
    build: Readonly<import("../utils/buildIdentity").BuildIdentity>;
    executionArtifact: string | null;
    rngVersion: string;
    seed: number;
    parameterHash: string;
    qualification: "provisional" | "qualified";
    timelineVersion: string;
    baseTaxYear: number;
    birthYear: number;
    taxModel: string;
    accountAccessMode: SimulationParams["accountAccessMode"];
    marketSource: import("../engine/marketTape").MarketProvenance;
    approximations: string[];
  };
  data: YearResult[];
  successRate: number;
  successCount: number;
  successInterval: import("../engine/statistics").SuccessInterval;
  mortalityWeightedSuccessRate?: number;
  medianTerminalWealth: number;
  worstCaseTerminalWealth: number;
  deterministicTerminalWealth: number;
  terminalEstateApproximation: DistributionSummary;
  deterministicEstateApproximation: number;
  outcomeDistributions: {
    realShortfall: DistributionSummary;
    shortfallYears: DistributionSummary;
    realConsumption: DistributionSummary;
    realPortfolioTax: DistributionSummary;
    realSpendingCuts: DistributionSummary;
    spendingCutYears: DistributionSummary;
    maximumRealSpendingReduction: DistributionSummary;
    realEssentialSpendingShortfall: DistributionSummary;
    firstShortfall: { count: number; ages: DistributionSummary | null };
    firstDepletion: { count: number; ages: DistributionSummary | null };
  };
  baselineRecords: NonNullable<import("../engine/simulation").PathResult["annualRecords"]>;
  metricDefinitions: Record<string, string>;
  simulationsRun: number;
  // Longitudinal paths sorted by terminal wealth (keys 1-99 for percentiles)
  percentilePaths?: Record<number, number[]>;
  percentileDetails?: Record<number, SelectedPathDetails>;
}
