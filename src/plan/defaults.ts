import { SimulationParams } from "../types";
import { DEFAULT_ACCOUNT_HISTORY } from "./accountHistory";
import { currentPlanningYear, OPENING_BROKERAGE_BASIS_RATIO } from "./planningAssumptions";

export const DEFAULT_PARAMS: SimulationParams = {
  baseTaxYear: currentPlanningYear(),
  baseTaxBracketIndex: 1,
  calendarConvention: "fullTaxYearsAgeAttained",
  federalTaxVariant: "singleAge2026",
  accountAccessMode: "historyBased",
  accountHistory: DEFAULT_ACCOUNT_HISTORY,
  currentAge: currentPlanningYear() - 1986,
  retirementAge: 55,
  deathAge: 95,

  // Assets
  taxable: 403500,
  taxableBasisRatio: OPENING_BROKERAGE_BASIS_RATIO,
  taxableBasisSource: "assumedAggregate",
  taxablePurchaseYear: currentPlanningYear() - 2,
  taxablePurchaseDate: "",
  brokeragePurchaseCostRate: 0,
  brokerageSaleCostRate: 0,
  deferred: 612600,
  deferredRolloverAtRetirement: true,
  deferredRmdRule: "ageBased",
  rmd1959Rule: "age73Proposed",
  roth: 211500,
  cashBuffer: 0,
  hsa: 15000,

  // Income & Growth
  salary: 183652,
  salaryGrowth: 0.0375,
  inflationRate: 0.026,

  // Stochastic Inflation
  stochasticInflationEnabled: true,
  inflationReversionSpeed: 0.3,
  inflationVolatility: 0.015,
  stockBondCorrelation: 0.029900665197951228,
  stockInflationCorrelation: 0.016372287998643664,
  bondInflationCorrelation: -0.20663444880314857,

  // Contributions
  contribution401k: 24500,
  contributionRoth: 7500,
  contributionBrokerage: 18000,
  contributionHSA: 4400,
  contributionLimitPolicy: "annualLimits",
  companyMatchRate: 0.05,
  companyDiscretionaryRate: 0.04,

  // Social Security & Pensions
  socialSecurityMonthly: 2800,
  socialSecurityAge: 67,
  socialSecurityBenefitBasis: "pia",
  pensionEnabled: false,
  pensionMonthly: 0,
  pensionStartAge: 65,
  pensionInflationAdjusted: false,

  // Real Estate / Illiquid Assets
  realEstateDownsizeEnabled: false,
  realEstateDownsizeAge: 75,
  realEstateDownsizeNetProceeds: 250000,

  // Healthcare & Shocks
  healthcareEnabled: true,
  healthcareAnnualBaseCost: 8000,
  healthcareInflationRate: 0.05,
  ltcShockEnabled: true,
  ltcShockLifetimeProbability: 0.15,
  ltcShockAnnualCost: 100000,
  ltcShockDuration: 3,
  ltcShockStartAge: 82,

  // Spending
  withdrawalStrategy: "percentage",
  retirementAnnualSpending: 60000,
  spendingPolicy: "fixedReal",
  essentialSpendingFloorAnnual: 0,
  retirementSpendReplacement: 0.7,
  initialWithdrawalRate: 0.033,

  // Tax-Aware Bracket Filling (Fidelity Alternate Strategy)
  taxAwareBracketFill: true,
  taxAwareBracketCap: 105700, // Top of 22% Single bracket (2026)
  proportionalWithdrawals: false,

  // Guyton-Klinger Defaults
  gkCapitalPreservationThreshold: 1.2, // 20% over initial WR
  gkProsperityThreshold: 0.8, // 20% under initial WR
  gkAdjustmentRate: 0.1, // 10% adjustments

  // Vanguard Dynamic Defaults
  vanguardCeilingPct: 0.05,
  vanguardFloorPct: -0.025,

  // Cash Buffer Rules
  cashBufferEnabled: false,
  cashBufferTargetYield: 0.04,
  cashBufferEquityDropTrigger: -0.1,

  // Roth Conversion Defaults
  rothConversionEnabled: true,
  rothConversionAmount: 50000,
  rothConversionEndAge: 72,

  // Market
  meanReturn: 0.1,
  annualFundFee: 0,
  taxableEquityYield: 0,
  taxableBondYield: 0,
  volatility: 0.17,

  // Jump-Diffusion
  jumpDiffusionEnabled: false,
  jumpIntensity: 0.1, // 1 crash every 10 years
  jumpMean: -0.2, // 20% average crash magnitude
  jumpVol: 0.05,

  // Copula Dependence
  copulaEnabled: false,
  copulaTheta: 2.0, // Moderate tail dependence

  // Bond Allocation (Glidepath)
  bondAllocation: 0.0, // Start with 0% bonds (100% equity) for backwards compatibility
  bondMeanReturn: 0.04,
  bondVolatility: 0.06,
  glidepathEnabled: true,

  // Tax — configurable defaults
  taxCalculation: "automatic",
  advancedTaxEnabled: true,
  capitalLossPolicy: "modeledOffsets",
  taxRateIncome: 0.22,
  taxRateCapGains: 0.15,
  taxDragBrokerage: 0,

  // Estate
  stepUpInBasisEnabled: true,
  heirTaxRate: 0.24,
};

export const INTERACTIVE_SIMULATION_COUNTS = [5_000, 10_000, 20_000, 40_000] as const;
export const MAX_INTERACTIVE_SIMULATIONS = INTERACTIVE_SIMULATION_COUNTS[INTERACTIVE_SIMULATION_COUNTS.length - 1];

export const COLORS = {
  primary: "#176fa0",
  secondary: "#467585",
  danger: "#963f34",
  warning: "#a46623",
  neutral: "#52636f",
  grid: "#c5cfd6",
  background: "#ffffff",
  deterministic: "#a46623",
} as const;
