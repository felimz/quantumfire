import type { SimulationParams } from "../types";
import type { AccountAccessState } from "./accountAccess";
import type { PlanTaxEstimates } from "./annualCashFlow";
import type { AnnualTaxableHoldings } from "./annualHoldings";
import type { TwoAssetTaxableAccount } from "./assetAllocation";
import { calculateAnnualTax, type AnnualIncome, type AnnualTaxContext } from "./annualTax";
import {
  planAnnualFunding,
  commitAnnualFunding,
  tryAnnualCashFunding,
  type AnnualFundingPlan,
  type FundingPolicy,
} from "./cashFlow";
import type { AnnualLedger } from "./ledger";
import type { PreparedTradeDate } from "./tradeDate";

/** One pair of decisions per period. Capture the taxable components before
 * reserve transfers and reinvestment can change the opening income object. */
export function prepareAnnualFunding(
  params: SimulationParams,
  taxableLots: AnnualTaxableHoldings | TwoAssetTaxableAccount,
  fundingPolicy: FundingPolicy,
  accountState: AccountAccessState | undefined,
  planTaxEstimates: PlanTaxEstimates | undefined,
  detailed: boolean,
) {
  const funding = {
    open,
    close,
    openingPlan: undefined as AnnualFundingPlan | undefined,
    closingPlan: undefined as AnnualFundingPlan | undefined,
  };
  let openingShortTermGains = 0,
    openingLongTermGains = 0;
  let openingQualifiedDividends = 0,
    openingInterest = 0;

  function open(
    ledger: AnnualLedger,
    income: AnnualIncome,
    taxContext: AnnualTaxContext,
    required: number,
    conversionBudget: number,
    ordinaryCap: number | null,
    date: Readonly<PreparedTradeDate>,
  ) {
    const fundingAccess = accountState?.atBoundary(ledger.balances(), taxContext.year, "opening");
    // Benefits and RMDs can cover both spending and tax without an investment
    // withdrawal. Verify the full return before bypassing trial-plan creation.
    // Commit the zero sale to preserve basis rounding and the dated boundary.
    let initialSettlement =
      !detailed &&
      params.advancedTaxEnabled &&
      !taxableLots.hasRecognizedLoss() &&
      (conversionBudget === 0 || (fundingAccess?.conversionAvailable ?? ledger.balance("deferred")) === 0)
        ? tryAnnualCashFunding(ledger, taxableLots, income, taxContext, required, fundingPolicy, date)
        : undefined;
    let decision: ReturnType<typeof planAnnualFunding> | undefined;
    if (!initialSettlement) {
      decision = planAnnualFunding(
        ledger,
        taxableLots,
        income,
        taxContext,
        0,
        required,
        fundingPolicy,
        conversionBudget,
        ordinaryCap,
        fundingAccess,
        date,
        params.taxCalculation,
        planTaxEstimates,
      );
      initialSettlement = commitAnnualFunding(ledger, decision, 0);
    }
    funding.openingPlan = decision;
    openingShortTermGains = initialSettlement.income.shortTermGains;
    openingLongTermGains = initialSettlement.income.longTermGains;
    openingQualifiedDividends = initialSettlement.income.qualifiedDividends;
    openingInterest = initialSettlement.income.interest;
    return initialSettlement;
  }

  function close(
    ledger: AnnualLedger,
    income: AnnualIncome,
    taxContext: AnnualTaxContext,
    opening: ReturnType<typeof commitAnnualFunding>,
    date: Readonly<PreparedTradeDate>,
  ) {
    const paid = opening.paid;
    // End-of-period interest and funding sales settle against the original
    // annual income/carry context, including taxes already paid at the opening.
    if (taxableLots.hasRecognizedLoss()) {
      const loss = taxableLots.sellForCash(0, "HIFO", date);
      income.shortTermGains += loss.shortTermGains;
      income.longTermGains += loss.longTermGains;
    }
    const closingTax =
      income.shortTermGains === openingShortTermGains &&
      income.longTermGains === openingLongTermGains &&
      income.qualifiedDividends === openingQualifiedDividends &&
      income.interest === openingInterest
        ? opening.tax
        : calculateAnnualTax(income, taxContext);
    const closingTaxDue = closingTax.portfolioSettlement - paid;
    let finalSettlement: ReturnType<typeof commitAnnualFunding>;
    let closingPlan: ReturnType<typeof planAnnualFunding> | undefined;
    if (closingTaxDue <= ledger.balance("cash")) {
      // Cash payment/refund creates no additional taxable income. This is the
      // exact annual liability, so no investment sale curve or root is needed.
      if (closingTaxDue !== 0) ledger.external("cash", -closingTaxDue, "tax");
      finalSettlement = {
        income,
        tax: closingTax,
        paid: paid + closingTaxDue,
        grossWithdrawal: Math.max(0, closingTaxDue),
      };
    } else {
      fundingPolicy.priorityCash = ledger.balance("cash");
      const finalDecision = planAnnualFunding(
        ledger,
        taxableLots,
        income,
        taxContext,
        paid,
        0,
        fundingPolicy,
        0,
        null,
        accountState?.atBoundary(ledger.balances(), taxContext.year, "closing"),
        date,
        params.taxCalculation,
        planTaxEstimates,
      );
      closingPlan = finalDecision;
      finalSettlement = commitAnnualFunding(ledger, finalDecision, paid);
    }
    funding.closingPlan = closingPlan;
    return finalSettlement;
  }
  return funding;
}
