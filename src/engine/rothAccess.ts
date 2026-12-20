/** Roth IRA component history; designated Roth employer plans require different rules. */
export interface RothConversionLot {
  taxYear: number;
  taxable: number;
  nontaxable: number;
}
export interface RothHistory {
  mode: "documented" | "unknown";
  firstVerifiedTaxYear: number | null;
  regularContributionBasis: number;
  conversions: readonly RothConversionLot[];
}
export interface RothAccessContext {
  taxYear: number;
  ageAtDistribution: number; // Dated threshold age; production uses completed half-year buckets.
  disabledException: boolean; // Explicitly documented; never inferred from spending/age.
}
export interface RothDistributionQuote {
  gross: number;
  regularBasis: number;
  taxableConversionBasis: number;
  nontaxableConversionBasis: number;
  earnings: number;
  ordinaryIncome: number;
  additionalTaxBase: number;
  additionalTax: number;
  qualified: boolean;
  historyMode: RothHistory["mode"];
  nextHistory: Readonly<RothHistory>;
}
const validYear = (year: number) => Number.isInteger(year) && year >= 1800 && year <= 2500;
const amount = (value: number) => Number.isFinite(value) && value >= 0 && value <= 1e12;
const EMPTY_CONVERSIONS=Object.freeze([]) as readonly RothConversionLot[];
function copyHistory(input: RothHistory, asOfYear: number): Readonly<RothHistory> {
  if (!input || !["documented", "unknown"].includes(input.mode) || !amount(input.regularContributionBasis) ||
    (input.firstVerifiedTaxYear !== null && (!validYear(input.firstVerifiedTaxYear) || input.firstVerifiedTaxYear > asOfYear)) ||
    !Array.isArray(input.conversions) || input.conversions.length > 250) throw new Error("Invalid Roth history");
  if (input.regularContributionBasis > 0 && input.firstVerifiedTaxYear === null) throw new Error("Known regular basis requires a verified tax year");
  if (input.conversions.length===0) return Object.freeze({mode:input.mode,firstVerifiedTaxYear:input.firstVerifiedTaxYear,
    regularContributionBasis:input.regularContributionBasis,conversions:EMPTY_CONVERSIONS});
  const byYear = new Map<number, RothConversionLot>();
  for (const lot of input.conversions) {
    if (!lot || !validYear(lot.taxYear) || lot.taxYear > asOfYear || !amount(lot.taxable) || !amount(lot.nontaxable) ||
      input.firstVerifiedTaxYear === null || lot.taxYear < input.firstVerifiedTaxYear) throw new Error("Invalid Roth conversion history");
    const prior = byYear.get(lot.taxYear) ?? { taxYear: lot.taxYear, taxable: 0, nontaxable: 0 };
    prior.taxable += lot.taxable; prior.nontaxable += lot.nontaxable;
    if (!amount(prior.taxable) || !amount(prior.nontaxable)) throw new Error("Roth conversion history exceeds supported amounts");
    byYear.set(lot.taxYear, prior);
  }
  if (input.regularContributionBasis > 0 && input.firstVerifiedTaxYear === null) throw new Error("Known regular basis requires a verified tax year");
  return Object.freeze({ mode: input.mode, firstVerifiedTaxYear: input.firstVerifiedTaxYear,
    regularContributionBasis: input.regularContributionBasis,
    conversions: Object.freeze([...byYear.values()].sort((a,b) => a.taxYear-b.taxYear).map(lot => Object.freeze(lot))) });
}

/**
 * Immutable IRA distribution quotes for production funding trials and history.
 * IRS Publication 590-B: qualification, conversion recapture and ordering rules.
 */
export class RothAccessTracker {
  private history: Readonly<RothHistory>;
  private revision = 0;
  private lastTaxYear: number;
  private readonly openingHistory: Readonly<RothHistory>;
  private readonly openingTaxYear: number;
  constructor(history: RothHistory, openingTaxYear: number) {
    if (!validYear(openingTaxYear)) throw new Error("Invalid opening Roth tax year");
    this.history = copyHistory(history, openingTaxYear); this.lastTaxYear = openingTaxYear;
    this.openingHistory=this.history;this.openingTaxYear=openingTaxYear;
  }
  restart() { this.history=this.openingHistory;this.lastTaxYear=this.openingTaxYear;this.revision++; }
  snapshot(): Readonly<RothHistory> { return this.history; }
  recordRegularContribution(contribution: number, taxYear: number) {
    if (!amount(contribution) || !validYear(taxYear) || taxYear < this.lastTaxYear) throw new Error("Invalid current Roth contribution");
    if (contribution === 0) return;
    this.history = copyHistory({ ...this.history,
      firstVerifiedTaxYear: this.history.firstVerifiedTaxYear ?? taxYear,
      regularContributionBasis: this.history.regularContributionBasis + contribution }, taxYear);
    this.lastTaxYear = taxYear; this.revision++;
  }
  /** Existing private lots are already sorted, validated and deeply frozen. */
  private withConversion(taxYear:number,taxable:number,nontaxable:number,history=this.history):Readonly<RothHistory> {
    // Preserve copyHistory's raw-input bound even when merging the same year.
    if(history.conversions.length>=250) throw new Error("Invalid Roth history");
    const prior=history.conversions.at(-1),sameYear=prior?.taxYear===taxYear;
    const next={taxYear,taxable:(sameYear ? prior.taxable : 0)+taxable,
      nontaxable:(sameYear ? prior.nontaxable : 0)+nontaxable};
    if(!amount(next.taxable) || !amount(next.nontaxable)) throw new Error("Roth conversion history exceeds supported amounts");
    const conversions=history.conversions.slice();
    if(sameYear) conversions[conversions.length-1]=Object.freeze(next);
    else conversions.push(Object.freeze(next));
    return Object.freeze({mode:history.mode,firstVerifiedTaxYear:history.firstVerifiedTaxYear ?? taxYear,
      regularContributionBasis:history.regularContributionBasis,conversions:Object.freeze(conversions)});
  }
  prepare(marketValue: number, context: RothAccessContext,
    pendingConversion: { taxable: number; nontaxable: number } = { taxable: 0, nontaxable: 0 }) {
    if (!amount(marketValue) || !validYear(context.taxYear) || context.taxYear < this.lastTaxYear ||
      !Number.isFinite(context.ageAtDistribution) || context.ageAtDistribution < 0 || context.ageAtDistribution > 125 ||
      typeof context.disabledException !== "boolean" || !amount(pendingConversion.taxable) || !amount(pendingConversion.nontaxable)) {
      throw new Error("Invalid Roth distribution context or pending conversion");
    }
    const taxYear = context.taxYear, age = context.ageAtDistribution, disabled = context.disabledException;
    const conversion = pendingConversion.taxable + pendingConversion.nontaxable;
    const maximum = marketValue + conversion;
    if (!amount(maximum)) throw new Error("Roth value exceeds supported amount");
    const snapshot=this.history;
    if(conversion>0){
      if(snapshot.conversions.length>=250)throw new Error("Invalid Roth history");
      const prior=snapshot.conversions.at(-1),sameYear=prior?.taxYear===taxYear;
      if(!amount((sameYear?prior.taxable:0)+pendingConversion.taxable)||!amount((sameYear?prior.nontaxable:0)+pendingConversion.nontaxable))
        throw new Error("Roth conversion history exceeds supported amounts");
    }
    const firstYear=snapshot.firstVerifiedTaxYear ?? (conversion>0 ? taxYear : null);
    if (snapshot.mode === "documented" && maximum > 0 && firstYear === null) throw new Error("Documented Roth account requires its first tax year");
    const revision = this.revision;
    const accepted = new WeakSet<object>();
    const qualified = firstYear !== null && taxYear >= firstYear + 5 && (age >= 59.5 || disabled);
    let componentEnd=snapshot.regularContributionBasis;
    const recentTaxableRanges:{start:number;end:number}[]=[];
    // Trial tax effects need scalar ordering ranges, not a copied/frozen
    // conversion history. Only the selected quote materializes that history.
    if(!qualified) {
      let merged=false;
      for (const lot of snapshot.conversions) {
        const sameYear=conversion>0 && lot.taxYear===taxYear;
        const taxable=lot.taxable+(sameYear?pendingConversion.taxable:0),nontaxable=lot.nontaxable+(sameYear?pendingConversion.nontaxable:0);
        if(sameYear)merged=true;
        if(taxYear<lot.taxYear+5 && taxable>0)recentTaxableRanges.push({start:componentEnd,end:componentEnd+taxable});
        componentEnd+=taxable+nontaxable;
      }
      if(conversion>0&&!merged){
        if(pendingConversion.taxable>0)recentTaxableRanges.push({start:componentEnd,end:componentEnd+pendingConversion.taxable});
        componentEnd+=pendingConversion.taxable+pendingConversion.nontaxable;
      }
    }
    const taxEffect=(gross:number) => {
      if (!amount(gross) || gross>maximum) throw new Error("Roth withdrawal exceeds available value");
      if (qualified || gross<=snapshot.regularContributionBasis) return {ordinaryIncome:0,additionalTax:0};
      const earnings=Math.max(0,gross-componentEnd);
      let recapture=0;
      if (age<59.5 && !disabled) for (const range of recentTaxableRanges) recapture+=Math.max(0,Math.min(gross,range.end)-range.start);
      return {ordinaryIncome:earnings,additionalTax:age>=59.5 || disabled ? 0 : 0.1*(recapture+earnings)};
    };
    const quote = (gross: number): Readonly<RothDistributionQuote> => {
      if (!amount(gross) || gross > maximum) throw new Error("Roth withdrawal exceeds available value");
      const selectedSnapshot=conversion===0?snapshot:this.withConversion(taxYear,pendingConversion.taxable,pendingConversion.nontaxable,snapshot);
      if(gross===0) {
        const result=Object.freeze({gross,regularBasis:Math.min(gross,selectedSnapshot.regularContributionBasis),taxableConversionBasis:0,nontaxableConversionBasis:0,
          earnings:0,ordinaryIncome:0,additionalTaxBase:0,additionalTax:0,qualified,historyMode:selectedSnapshot.mode,nextHistory:selectedSnapshot});
        accepted.add(result);return result;
      }
      let remaining = gross;
      const regularBasis = Math.min(remaining, selectedSnapshot.regularContributionBasis); remaining -= regularBasis;
      let taxableConversionBasis = 0, nontaxableConversionBasis = 0, recapture = 0;
      const conversions = selectedSnapshot.conversions.map(lot => {
        const taxable = Math.min(remaining, lot.taxable); remaining -= taxable;
        const nontaxable = Math.min(remaining, lot.nontaxable); remaining -= nontaxable;
        taxableConversionBasis += taxable; nontaxableConversionBasis += nontaxable;
        if (taxYear < lot.taxYear + 5) recapture += taxable;
        return { taxYear: lot.taxYear, taxable: lot.taxable-taxable, nontaxable: lot.nontaxable-nontaxable };
      }).filter(lot => lot.taxable > 0 || lot.nontaxable > 0);
      const earnings = remaining;
      const ordinaryIncome = qualified ? 0 : earnings;
      const additionalTaxBase = age >= 59.5 || disabled ? 0 : recapture + earnings;
      // The parent history is private, validated and sorted. Subtracting a
      // bounded distribution cannot introduce duplicate years or invalid
      // components, so preserve those facts instead of rebuilding a Map and
      // sorting/revalidating the same remaining conversion lots.
      const nextHistory = regularBasis===0 && taxableConversionBasis===0 && nontaxableConversionBasis===0 ? selectedSnapshot : Object.freeze({
        mode:selectedSnapshot.mode,firstVerifiedTaxYear:selectedSnapshot.firstVerifiedTaxYear,
        regularContributionBasis:selectedSnapshot.regularContributionBasis-regularBasis,
        conversions:Object.freeze(conversions.map(lot=>Object.freeze(lot))) });
      const result = Object.freeze({ gross, regularBasis, taxableConversionBasis, nontaxableConversionBasis,
        earnings, ordinaryIncome, additionalTaxBase, additionalTax: 0.1*additionalTaxBase,
        qualified, historyMode: snapshot.mode, nextHistory });
      accepted.add(result); return result;
    };
    const assertCurrent = (candidate: Readonly<RothDistributionQuote>) => {
      if (this.revision !== revision || !accepted.has(candidate)) throw new Error("Stale or foreign Roth access quote");
    };
    return { maximum, quote, taxEffect, assertCurrent,
      commit: (candidate: Readonly<RothDistributionQuote>) => {
        assertCurrent(candidate);
        this.history = candidate.nextHistory; this.lastTaxYear = taxYear; this.revision++;
        return this.history;
      } };
  }
}
