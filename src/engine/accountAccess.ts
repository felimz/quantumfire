import type { SimulationParams } from "../types";
import type { AccountBalances } from "./ledger";
import type { WithdrawalAccessTax } from "./annualTax";
import { RothAccessTracker, type RothDistributionQuote } from "./rothAccess";
import { HsaAccessTracker, type HsaDistributionQuote } from "./hsaAccess";
import { quoteDeferredDistribution } from "./deferredAccess";
import { annualAccessAge, annualDistributionDate } from "./accountCalendar";
import { freezeScenario } from "../utils/accountHistory";

export interface AccountFundingQuote {
  roth?: Readonly<RothDistributionQuote>;
  hsa?: Readonly<HsaDistributionQuote>;
  annualHsa?: Readonly<{gross:number;qualified:number;revision:number}>;
}
export interface PreparedAccountFundingAccess {
  deferredAvailable: number;
  deferredAdditionalTaxRate: number;
  taxEffect: (sources: AccountBalances) => {
    hsaNonmedical: number;
    access: WithdrawalAccessTax;
  };
  quote: (sources: AccountBalances) => AccountFundingQuote;
  assertCurrent: (quote: AccountFundingQuote) => void;
  commit: (quote: AccountFundingQuote) => void;
}
export interface AccountFundingAccess {
  conversionAvailable: number;
  deferredAvailable: number;
  prepare: (
    balances: AccountBalances,
    conversion: number,
  ) => PreparedAccountFundingAccess;
}
const ZERO_EFFECT = Object.freeze({
  hsaNonmedical: 0,
  access: Object.freeze({
    rothEarnings: 0,
    hsaQualified: 0,
    deferredAdditionalTax: 0,
    rothAdditionalTax: 0,
    hsaAdditionalTax: 0,
  }),
});
interface BoundaryRules {
  date:string; age:number; disabled:boolean; deferredPermitted:boolean;
  deferredAdditionalTaxRate:number; rolloverEligible:boolean;
}

/** Per-path state. Batch restarts share immutable opening history, never spent history. */
export class AccountAccessState {
  readonly roth: RothAccessTracker;
  readonly hsa: HsaAccessTracker;
  private readonly birthYear: number;
  private readonly params: Readonly<SimulationParams>;
  private readonly boundaries:Readonly<BoundaryRules>[]=[];
  private readonly automaticRolloverYear:number|null;
  private rothQualified=false;
  private hsaEstablished:string|null=null;
  private hsaCredit=0;
  private hsaRevision=0;
  private readonly openingHsaCredit:number;
  constructor(params: Readonly<SimulationParams>,private readonly scalarSummary=false) {
    this.params=freezeScenario(params);
    this.birthYear = this.params.baseTaxYear - this.params.currentAge;
    this.roth = new RothAccessTracker(
      this.params.accountHistory.roth,
      this.params.baseTaxYear,
    );
    this.hsa = new HsaAccessTracker(
      this.params.accountHistory.hsa,
      annualDistributionDate(this.params.baseTaxYear, "opening"),
    );
    this.openingHsaCredit=this.hsa.snapshot().expenses.reduce((sum,e)=>sum+Math.max(0,e.qualifiedAmount-e.previouslyReimbursed-e.previouslyDeducted),0);
    this.hsaCredit=this.openingHsaCredit;this.hsaEstablished=this.hsa.snapshot().establishedDate;
    // Dates, cohort and documented plan facts never change between paths.
    // Validate the pure rule once per boundary; only available dollars vary.
    const history=this.params.accountHistory;
    const assumedRollover=this.params.deferredRolloverAtRetirement && history.deferred.planType==="employerPlan"
      && history.deferred.access==="unavailable" && !history.deferred.accessDocumented;
    this.automaticRolloverYear=assumedRollover ? this.params.baseTaxYear+this.params.retirementAge-this.params.currentAge : null;
    for(let index=0;index<this.params.deathAge-this.params.currentAge;index++) {
      const taxYear=this.params.baseTaxYear+index;
      for(const boundary of ["opening","closing"] as const) {
        const date=annualDistributionDate(taxYear,boundary);
        const age=annualAccessAge(this.birthYear,taxYear,history.birthMonthDay,boundary);
        const disabled=history.disabilityDate!==null && history.disabilityDate<=date;
        // Planning permission is an explicit modeled rollover assumption, not
        // evidence about a real employer plan. Supplied available-plan history
        // continues to use its own dates and exceptions.
        const rolledOver=this.automaticRolloverYear!==null && taxYear>=this.automaticRolloverYear;
        const sourceHistory=rolledOver ? {...history.deferred,planType:"traditionalIRA" as const,
          access:"available" as const,accessDocumented:true,rolloverEligible:true,separationDate:null,
          exception:"none" as const,exceptionDocumented:false} : history.deferred;
        const deferredHistory=sourceHistory.exception==="disability" && !disabled
          ? {...sourceHistory,exception:"none" as const} : sourceHistory;
        const rule=quoteDeferredDistribution(1,0,deferredHistory,{distributionDate:date,birthYear:this.birthYear,ageAtDistribution:age});
        this.boundaries.push(Object.freeze({date,age,disabled,deferredPermitted:rule.available===1,
          deferredAdditionalTaxRate:rule.exceptionApplied==="none" ? 0.1 : 0,rolloverEligible:deferredHistory.rolloverEligible}));
      }
    }
  }
  /** Informational wrapper transition; the same deferred dollars stay invested. */
  rolloverAmount(taxYear:number,remainingDeferred:number):number {
    return this.automaticRolloverYear===taxYear ? remainingDeferred : 0;
  }
  private boundary(taxYear:number,boundary:"opening"|"closing"):Readonly<BoundaryRules> {
    const rule=this.boundaries[(taxYear-this.params.baseTaxYear)*2+(boundary==="closing" ? 1 : 0)];
    if(!Number.isInteger(taxYear) || !rule) throw new Error("Account boundary is outside the supplied scenario");
    return rule;
  }
  restart() {
    this.roth.restart();
    this.hsa.restart();
    this.rothQualified=false;this.hsaEstablished=this.hsa.snapshot().establishedDate;
    this.hsaCredit=this.openingHsaCredit;this.hsaRevision++;
    if (this.params.hsa > 0)
      this.hsa.confirmExistenceBy(
        annualDistributionDate(this.params.baseTaxYear, "opening"),
      );
    if(this.params.hsa>0)this.hsaEstablished ??= annualDistributionDate(this.params.baseTaxYear,"opening");
  }
  recordContributions(roth: number, hsa: number, taxYear: number) {
    if (roth > 0 && !this.rothQualified) this.roth.recordRegularContribution(roth, taxYear);
    if (hsa > 0 && !this.scalarSummary)
      this.hsa.confirmExistenceBy(this.boundary(taxYear, "opening").date);
    if(hsa>0)this.hsaEstablished ??= this.boundary(taxYear,"opening").date;
  }
  canFundQualifiedMedical(taxYear: number): boolean {
    const established = this.scalarSummary ? this.hsaEstablished : this.hsa.snapshot().establishedDate;
    return (
      established !== null &&
      established <= this.boundary(taxYear, "opening").date
    );
  }
  recordUnreimbursedMedical(funded: number, taxYear: number) {
    if (funded <= 0) return;
    if(this.scalarSummary){this.hsaCredit+=funded;this.hsaRevision++;return;}
    const date = this.boundary(taxYear, "opening").date;
    this.hsa.recordPaidExpense(
      {
        id: `projection-qualified-${taxYear}`,
        incurredDate: date,
        paidDate: date,
        qualifiedAmount: funded,
        previouslyReimbursed: 0,
        previouslyDeducted: 0,
        qualificationConfirmed: true,
        incurredAfterEstablishmentConfirmed: true,
      },
      date,
    );
  }
  atBoundary(
    balances: AccountBalances,
    taxYear: number,
    boundary: "opening" | "closing",
  ): AccountFundingAccess {
    const {date,age,disabled,deferredPermitted,rolloverEligible,deferredAdditionalTaxRate:rate}=this.boundary(taxYear,boundary);
    const firstRothYear=this.roth.snapshot().firstVerifiedTaxYear;
    this.rothQualified=this.scalarSummary && firstRothYear!==null && taxYear>=firstRothYear+5 && (age>=59.5 || disabled);
    if(!Number.isFinite(balances.deferred) || balances.deferred<0 || balances.deferred>1e12)
      throw new Error("Deferred balance exceeds supported amount");
    const available=deferredPermitted ? balances.deferred : 0;
    return {
      deferredAvailable: available,
      conversionAvailable: rolloverEligible
        ? available
        : 0,
      prepare: (original: AccountBalances, conversion: number) => {
        if (
          !Number.isFinite(conversion) || conversion<0 || conversion > available ||
          (conversion > 0 && !rolloverEligible)
        )
          throw new Error("Conversion exceeds documented eligible funds");
        let r: ReturnType<RothAccessTracker["prepare"]> | undefined;
        let h: ReturnType<HsaAccessTracker["prepare"]> | undefined;
        const roth = () =>
          (r ??= this.roth.prepare(
            original.roth,
            { taxYear, ageAtDistribution: age, disabledException: disabled },
            { taxable: conversion, nontaxable: 0 },
          ));
        const hsa = () =>
          (h ??= this.hsa.prepare(original.hsa, {
            distributionDate: date,
            ageAtDistribution: age,
            disabledException: disabled,
          }));
        const hsaRevision=this.hsaRevision,hsaCredit=this.hsaCredit;
        let acceptedHsa:WeakSet<object>|undefined;
        const annualHsa=(gross:number)=>{
          const q=Object.freeze({gross,qualified:Math.min(gross,hsaCredit),revision:hsaRevision});(acceptedHsa ??= new WeakSet<object>()).add(q);return q;
        };
        const assertHsa=(q:NonNullable<AccountFundingQuote["annualHsa"]>)=>{
          if(q.revision!==this.hsaRevision || !acceptedHsa?.has(q))throw new Error("Stale or foreign annual HSA quote");
        };
        return {
          deferredAvailable: Math.max(0, available - conversion),
          deferredAdditionalTaxRate: rate,
          taxEffect: (sources: AccountBalances) => {
            if (
              sources.roth === 0 &&
              sources.hsa === 0 &&
              (sources.deferred === 0 || rate === 0)
            )
              return ZERO_EFFECT;
            const rEffect =
              sources.roth > 0 && !this.rothQualified
                ? roth().taxEffect(sources.roth)
                : { ordinaryIncome: 0, additionalTax: 0 };
            const hEffect =
              sources.hsa > 0
                ? this.scalarSummary
                  ? {qualified:Math.min(sources.hsa,hsaCredit),nonmedical:Math.max(0,sources.hsa-hsaCredit),additionalTax:age>=65||disabled?0:.2*Math.max(0,sources.hsa-hsaCredit)}
                  : hsa().taxEffect(sources.hsa)
                : { qualified: 0, nonmedical: 0, additionalTax: 0 };
            return {
              hsaNonmedical: hEffect.nonmedical,
              access: {
                rothEarnings: rEffect.ordinaryIncome,
                hsaQualified: hEffect.qualified,
                deferredAdditionalTax: sources.deferred * rate,
                rothAdditionalTax: rEffect.additionalTax,
                hsaAdditionalTax: hEffect.additionalTax,
              },
            };
          },
          quote: (sources: AccountBalances) => ({
            roth:
              !this.rothQualified && (sources.roth > 0 || conversion > 0)
                ? roth().quote(sources.roth)
                : undefined,
            hsa: sources.hsa > 0 && !this.scalarSummary ? hsa().quote(sources.hsa) : undefined,
            annualHsa:sources.hsa>0 && this.scalarSummary?annualHsa(sources.hsa):undefined,
          }),
          assertCurrent: (quote: AccountFundingQuote) => {
            if (quote.roth) roth().assertCurrent(quote.roth);
            if (quote.hsa) hsa().assertCurrent(quote.hsa);
            if(quote.annualHsa)assertHsa(quote.annualHsa);
          },
          commit: (quote: AccountFundingQuote) => {
            if (quote.roth) roth().assertCurrent(quote.roth);
            if (quote.hsa) hsa().assertCurrent(quote.hsa);
            if(quote.annualHsa)assertHsa(quote.annualHsa);
            if (quote.roth) roth().commit(quote.roth);
            if (quote.hsa) hsa().commit(quote.hsa);
            if(quote.annualHsa){this.hsaCredit-=quote.annualHsa.qualified;this.hsaRevision++;}
          },
        };
      },
    };
  }
}
