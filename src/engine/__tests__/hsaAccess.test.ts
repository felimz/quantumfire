import { describe, expect, it } from "vitest";
import { HsaAccessTracker, type HsaExpenseCredit, type HsaHistory } from "../hsaAccess";

const receipt = (changes:Partial<HsaExpenseCredit> = {}): HsaExpenseCredit => ({
  id:"medical-2024",incurredDate:"2024-06-01",paidDate:"2024-06-15",qualifiedAmount:5000,
  previouslyReimbursed:1000,previouslyDeducted:500,
  qualificationConfirmed:true,incurredAfterEstablishmentConfirmed:true,...changes,
});
const history = (expenses:readonly HsaExpenseCredit[] = [receipt()]): HsaHistory => ({
  mode:"documented",establishedDate:"2020-01-01",expenses,
});
const context = (ageAtDistribution = 64, distributionDate = "2026-01-01", disabledException = false) => ({ageAtDistribution,distributionDate,disabledException});

describe("HSA paid-expense quotes before production integration", () => {
  it("reimburses only the nominal paid, unreimbursed, undeducted credit", () => {
    const tracker=new HsaAccessTracker(history(),"2026-01-01"), prepared=tracker.prepare(10000,context());
    expect(prepared.availableQualifiedCredit).toBe(3500);
    expect(prepared.quote(4000)).toMatchObject({gross:4000,qualified:3500,nonmedical:500,
      ordinaryIncome:500,additionalTaxBase:500,additionalTax:100,
      reimbursements:[{expenseId:"medical-2024",amount:3500}]});
    expect(tracker.snapshot()).toEqual(history());
  });
  it("an old qualified receipt can reimburse a later distribution but cannot be reused", () => {
    const tracker=new HsaAccessTracker(history(),"2026-01-01");
    const first=tracker.prepare(10000,context());first.commit(first.quote(2000));
    expect(tracker.prepare(8000,context(64,"2026-12-31")).availableQualifiedCredit).toBe(1500);
    const second=tracker.prepare(8000,context(65,"2027-01-01"));
    expect(second.quote(2000)).toMatchObject({qualified:1500,ordinaryIncome:500,additionalTax:0});
    second.commit(second.quote(2000));
    expect(tracker.prepare(6000,context(66,"2028-01-01")).availableQualifiedCredit).toBe(0);
  });
  it("distinguishes ordinary income from the age/disability additional-tax exception", () => {
    const tracker=new HsaAccessTracker(history([]),"2026-01-01");
    expect(tracker.prepare(10000,context(64.99)).quote(1000)).toMatchObject({ordinaryIncome:1000,additionalTax:200});
    expect(tracker.prepare(10000,context(65)).quote(1000)).toMatchObject({ordinaryIncome:1000,additionalTax:0});
    expect(tracker.prepare(10000,context(40,"2026-01-01",true)).quote(1000)).toMatchObject({ordinaryIncome:1000,additionalTax:0});
  });
  it("unknown history supplies no invented qualified credit", () => {
    const tracker=new HsaAccessTracker({mode:"unknown",establishedDate:null,expenses:[]},"2026-01-01");
    expect(tracker.prepare(10000,context()).quote(1000)).toMatchObject({qualified:0,nonmedical:1000,ordinaryIncome:1000,additionalTax:200});
    expect(() => new HsaAccessTracker({mode:"unknown",establishedDate:null,expenses:[receipt()]},"2026-01-01")).toThrow("establishment");
  });
  it("receipt credit can exceed account value, stays nominal across years and uses a declared FIFO schedule", () => {
    const tracker=new HsaAccessTracker(history([receipt(),receipt({id:"medical-2025",incurredDate:"2025-01-01",paidDate:"2025-01-02",qualifiedAmount:1000,previouslyReimbursed:0,previouslyDeducted:0})]),"2026-01-01");
    const prepared=tracker.prepare(500,context(70,"2032-01-01"));
    expect(prepared.availableQualifiedCredit).toBe(4500);
    expect(prepared.quote(500).reimbursements).toEqual([{expenseId:"medical-2024",amount:500}]);
    expect(() => prepared.quote(501)).toThrow("available");
  });
  it("does not grant credit to unpaid/future, pre-establishment, unconfirmed or deducted amounts", () => {
    for (const bad of [receipt({paidDate:"2027-01-01"}),receipt({incurredDate:"2019-01-01"}),
      receipt({qualificationConfirmed:false}),receipt({incurredAfterEstablishmentConfirmed:false}),
      receipt({previouslyReimbursed:4501}),receipt({paidDate:"2023-12-31"})]) {
      expect(() => new HsaAccessTracker(history([bad]),"2026-01-01")).toThrow();
    }
    const fullyDeducted=receipt({previouslyReimbursed:0,previouslyDeducted:5000});
    expect(new HsaAccessTracker(history([fullyDeducted]),"2026-01-01").prepare(10000,context()).quote(1000).qualified).toBe(0);
  });
  it("requires real civil dates and rejects duplicates and retroactive distribution contexts", () => {
    expect(() => new HsaAccessTracker(history(),"2025-02-29")).toThrow("date");
    expect(() => new HsaAccessTracker(history(),"2026-02-30")).toThrow("date");
    expect(() => new HsaAccessTracker(history([receipt(),receipt()]),"2026-01-01")).toThrow("duplicate");
    const tracker=new HsaAccessTracker(history(),"2026-01-01");
    expect(() => tracker.prepare(10000,context(64,"2025-12-31"))).toThrow("context");
    const leap=new HsaAccessTracker(history([]),"2024-02-29");
    expect(leap.prepare(1000,context(65,"2024-02-29")).quote(1000).additionalTax).toBe(0);
  });
  it("commits one accepted quote, rejects stale/foreign quotes and copies caller data", () => {
    const item=receipt(), tracker=new HsaAccessTracker(history([item]),"2026-01-01");
    item.qualifiedAmount=99999;
    const prepared=tracker.prepare(10000,context()), other=tracker.prepare(10000,context());
    const quote=prepared.quote(1000);
    expect(() => prepared.commit(other.quote(1000))).toThrow("foreign");
    expect(tracker.snapshot().expenses[0].previouslyReimbursed).toBe(1000);
    prepared.commit(quote);
    expect(tracker.snapshot().expenses[0].previouslyReimbursed).toBe(2000);
    expect(() => prepared.commit(quote)).toThrow("Stale");
    expect(Object.isFrozen(tracker.snapshot().expenses[0])).toBe(true);
  });
  it("records actual paid new expenses only and invalidates earlier funding quotes", () => {
    const tracker=new HsaAccessTracker(history([]),"2026-01-01"), prepared=tracker.prepare(10000,context());
    const newReceipt=receipt({id:"new",incurredDate:"2026-02-01",paidDate:"2026-02-02",qualifiedAmount:2000,previouslyDeducted:0,previouslyReimbursed:0});
    expect(() => tracker.recordPaidExpense(newReceipt,"2026-01-01")).toThrow("paid");
    tracker.recordPaidExpense(newReceipt,"2026-02-02");
    expect(() => prepared.commit(prepared.quote(1000))).toThrow("Stale");
    expect(tracker.prepare(10000,context(64,"2026-02-02")).availableQualifiedCredit).toBe(2000);
    expect(() => tracker.recordPaidExpense(newReceipt,"2026-02-02")).toThrow("duplicate");
  });
  it("decimal currency dust cannot produce negative or new reimbursement credit", () => {
    const tracker=new HsaAccessTracker(history([receipt({qualifiedAmount:0.3,previouslyReimbursed:0.1,previouslyDeducted:0.2})]),"2026-01-01");
    const prepared=tracker.prepare(1,context());
    expect(prepared.availableQualifiedCredit).toBe(0);
    expect(prepared.quote(0.1)).toMatchObject({qualified:0,nonmedical:0.1,ordinaryIncome:0.1});
    prepared.commit(prepared.quote(0));
    expect(tracker.prepare(1,context()).availableQualifiedCredit).toBe(0);
  });
  it("fast effects match full quotes and projected existence never backdates old receipts",()=>{
    const tracker=new HsaAccessTracker(history(),"2026-01-01");
    for (const age of [50,65]) {
      const prepared=tracker.prepare(10000,context(age));
      for (const gross of [0,1000,3500,5000,10000]) {
        const quote=prepared.quote(gross);
        expect(prepared.taxEffect(gross)).toEqual({qualified:quote.qualified,nonmedical:quote.nonmedical,ordinaryIncome:quote.ordinaryIncome,additionalTax:quote.additionalTax});
      }
    }
    const unknown=new HsaAccessTracker({mode:"unknown",establishedDate:null,expenses:[]},"2026-01-01");
    unknown.confirmExistenceBy("2027-01-01");
    expect(()=>unknown.recordPaidExpense(receipt(),"2027-01-01")).toThrow("establishment");
    unknown.restart();expect(unknown.snapshot().establishedDate).toBeNull();
  });
});
