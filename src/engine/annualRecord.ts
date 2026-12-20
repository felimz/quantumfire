import type { AnnualFundingPlan } from "./cashFlow";
import type { AnnualIncome } from "./annualTax";

/** Combine the two boundaries only for paths that retain the detailed ledger. */
export function accountDistributions(
  opening: AnnualFundingPlan,
  closing: AnnualFundingPlan | undefined,
  income: AnnualIncome,
  directHsaMedical: number,
  historyBased: boolean,
) {
  const first = opening.solution.plan;
  const last = closing?.solution.plan;
  const r1 = first.accountQuote?.roth;
  const r2 = last?.accountQuote?.roth;
  const rothGross = first.sources.roth + (last?.sources.roth ?? 0);
  return {
    rothGross,
    rothRegularBasis: (r1?.regularBasis ?? 0) + (r2?.regularBasis ?? 0),
    rothTaxableConversionBasis: (r1?.taxableConversionBasis ?? 0) + (r2?.taxableConversionBasis ?? 0),
    rothNontaxableConversionBasis:
      (r1?.nontaxableConversionBasis ?? 0) + (r2?.nontaxableConversionBasis ?? 0),
    rothEarnings: (r1?.earnings ?? 0) + (r2?.earnings ?? 0),
    rothQualified: (r1?.qualified ? r1.gross : 0) + (r2?.qualified ? r2.gross : 0),
    rothLegacyTaxFree: historyBased ? 0 : rothGross,
    hsaGross: directHsaMedical + first.sources.hsa + (last?.sources.hsa ?? 0),
    hsaQualified: income.hsaQualified,
    hsaNonmedical: income.hsaNonmedical,
  };
}
