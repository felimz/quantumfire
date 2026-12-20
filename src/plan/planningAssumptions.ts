import type { SimulationParams } from "../types";
import {estimateSocialSecurityPIA} from "../engine/socialSecurity";

export const OPENING_BROKERAGE_BASIS_RATIO = 0.5;
export const PLANNING_DERIVED_FIELDS = new Set<string>([
  "baseTaxYear", "taxableBasisRatio", "taxableBasisSource",
  "taxablePurchaseYear", "taxablePurchaseDate", "taxDragBrokerage",
  "advancedTaxEnabled", "federalTaxVariant", "baseTaxBracketIndex",
  "taxRateIncome", "taxRateCapGains", "cashBufferEnabled", "cashBufferTargetYield", "cashBufferEquityDropTrigger",
  "deferredRmdRule", "rmd1959Rule", "brokeragePurchaseCostRate", "brokerageSaleCostRate",
  "socialSecurityMonthly", "socialSecurityBenefitBasis",
  "contributionLimitPolicy", "capitalLossPolicy",
]);

export function currentPlanningYear(now = new Date()): number {
  return now.getFullYear();
}

/** Interactive planning assumptions, also applied to imported links and new jobs. */
export function applyPlanningAssumptions(params: SimulationParams): SimulationParams {
  const year = currentPlanningYear();
  return {
    ...params,
    baseTaxYear: year,
    taxableBasisRatio: OPENING_BROKERAGE_BASIS_RATIO,
    taxableBasisSource: "assumedAggregate",
    taxDragBrokerage: 0, // Realized gains already enter annual tax; no additional blanket drag.
    advancedTaxEnabled: true,
    federalTaxVariant: "singleAge2026",
    baseTaxBracketIndex: 1,
    taxRateIncome: 0.22, // Retained only for explicit headless flat-tax fixtures.
    taxRateCapGains: 0.15,
    cashBufferEnabled: false,
    cashBufferTargetYield: 0,
    cashBufferEquityDropTrigger: -0.1,
    deferredRmdRule: "ageBased",
    rmd1959Rule: "age73Proposed",
    brokeragePurchaseCostRate: 0,
    brokerageSaleCostRate: 0,
    contributionLimitPolicy: "annualLimits",
    capitalLossPolicy: "modeledOffsets",
    socialSecurityMonthly: estimateSocialSecurityPIA(params),
    socialSecurityBenefitBasis: "pia",
    // Internal chronology only. No historical purchase date is requested/inferred.
    taxablePurchaseYear: year - 2,
    taxablePurchaseDate: "",
    accountHistory: params.accountHistory && typeof params.accountHistory === "object" && !Array.isArray(params.accountHistory)
      ? (params.accountHistory.birthMonthDay === null ? params.accountHistory : { ...params.accountHistory, birthMonthDay: null })
      : params.accountHistory,
  };
}
