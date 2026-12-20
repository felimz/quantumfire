import { describe, expect, it } from "vitest";
import { RothAccessTracker, type RothHistory } from "../rothAccess";

const history = (changes: Partial<RothHistory> = {}): RothHistory => ({ mode: "documented", firstVerifiedTaxYear: 2020,
  regularContributionBasis: 10000, conversions: [
    { taxYear: 2023, taxable: 6000, nontaxable: 4000 },
    { taxYear: 2025, taxable: 2000, nontaxable: 1000 },
  ], ...changes });
const context = (taxYear = 2026, ageAtDistribution = 50, disabledException = false) => ({taxYear,ageAtDistribution,disabledException});

describe("Roth IRA access quotes", () => {
  it("commits zero-withdrawal conversions with frozen merged/ordered history and preserves restart guards",()=>{
    const tracker=new RothAccessTracker(history({firstVerifiedTaxYear:2010,conversions:[{taxYear:2026,taxable:100,nontaxable:20}]}),2026);
    const opening=tracker.snapshot(),prepared=tracker.prepare(10000,context(2026,60),{taxable:50,nontaxable:5});
    const quote=prepared.quote(0);
    expect(quote).toMatchObject({gross:0,regularBasis:0,earnings:0,qualified:true,ordinaryIncome:0,additionalTax:0});
    expect(quote.nextHistory.conversions).toEqual([{taxYear:2026,taxable:150,nontaxable:25}]);
    expect(tracker.snapshot()).toBe(opening);
    expect(Object.isFrozen(quote.nextHistory.conversions[0])).toBe(true);
    prepared.commit(quote);
    expect(()=>prepared.commit(quote)).toThrow("Stale");
    const next=tracker.prepare(10000,context(2027,61),{taxable:70,nontaxable:2});
    expect(next.quote(0).nextHistory.conversions).toEqual([{taxYear:2026,taxable:150,nontaxable:25},{taxYear:2027,taxable:70,nontaxable:2}]);
    tracker.restart();expect(tracker.snapshot()).toEqual(opening);
    expect(()=>next.commit(next.quote(0))).toThrow("Stale");
  });
  it("retains conversion history length and merged-amount limits",()=>{
    const conversions=Array.from({length:250},(_,i)=>({taxYear:2051+i,taxable:1,nontaxable:0}));
    const full=new RothAccessTracker(history({firstVerifiedTaxYear:2050,conversions}),2300);
    expect(()=>full.prepare(1000,context(2300,60),{taxable:1,nontaxable:0})).toThrow("Invalid Roth history");
    const large=new RothAccessTracker(history({conversions:[{taxYear:2026,taxable:1e12,nontaxable:0}]}),2026);
    expect(()=>large.prepare(1000,context(),{taxable:1,nontaxable:0})).toThrow("history exceeds");
  });
  it("orders regular contributions, conversion years and taxable/nontaxable parts before earnings", () => {
    const tracker = new RothAccessTracker(history(),2026);
    const quote = tracker.prepare(30000,context()).quote(22500);
    expect(quote).toMatchObject({gross:22500,regularBasis:10000,taxableConversionBasis:8000,
      nontaxableConversionBasis:4500,earnings:0,ordinaryIncome:0,additionalTaxBase:8000,additionalTax:800,qualified:false});
    expect(quote.nextHistory.conversions).toEqual([{taxYear:2025,taxable:0,nontaxable:500}]);
    expect(tracker.snapshot()).toEqual(history());
  });
  it("keeps conversion recapture separate from taxable earnings and never retaxes conversion basis", () => {
    const tracker = new RothAccessTracker(history(),2026);
    expect(tracker.prepare(30000,context()).quote(27000)).toMatchObject({
      regularBasis:10000,taxableConversionBasis:8000,nontaxableConversionBasis:5000,earnings:4000,
      ordinaryIncome:4000,additionalTaxBase:12000,additionalTax:1200 });
    expect(tracker.prepare(30000,context(2028)).quote(27000)).toMatchObject({
      ordinaryIncome:4000,additionalTaxBase:6000,additionalTax:600 });
  });
  it("uses a distinct first-year qualification clock and the exact supplied 59.5 age boundary", () => {
    const tracker = new RothAccessTracker(history({firstVerifiedTaxYear:2022,regularContributionBasis:10000,conversions:[]}),2026);
    expect(tracker.prepare(15000,context(2026,60)).quote(15000)).toMatchObject({qualified:false,ordinaryIncome:5000,additionalTax:0});
    expect(tracker.prepare(15000,context(2027,59.49)).quote(15000)).toMatchObject({qualified:false,ordinaryIncome:5000,additionalTax:500});
    expect(tracker.prepare(15000,context(2027,59.5)).quote(15000)).toMatchObject({qualified:true,ordinaryIncome:0,additionalTax:0});
  });
  it("expires conversion recapture on Jan 1 of its sixth tax year even for a young owner", () => {
    const tracker = new RothAccessTracker(history({firstVerifiedTaxYear:2022,regularContributionBasis:0,
      conversions:[{taxYear:2022,taxable:10000,nontaxable:5000}]}),2026);
    expect(tracker.prepare(15000,context(2026)).quote(15000).additionalTax).toBe(1000);
    expect(tracker.prepare(15000,context(2027)).quote(15000)).toMatchObject({qualified:false,ordinaryIncome:0,additionalTax:0});
  });
  it("applies the separately documented disability exception without waiving the five-year income rule", () => {
    const tracker = new RothAccessTracker(history({firstVerifiedTaxYear:2024,conversions:[]}),2026);
    expect(tracker.prepare(15000,context(2026,40,true)).quote(15000)).toMatchObject({qualified:false,ordinaryIncome:5000,additionalTax:0});
    expect(tracker.prepare(15000,context(2029,40,true)).quote(15000)).toMatchObject({qualified:true,ordinaryIncome:0,additionalTax:0});
  });
  it("unknown history cannot authorize tax-free undocumented components or invent an opening year", () => {
    const tracker = new RothAccessTracker(history({mode:"unknown",firstVerifiedTaxYear:null,regularContributionBasis:0,conversions:[]}),2026);
    expect(tracker.prepare(10000,context(2026,65)).quote(1000)).toMatchObject({qualified:false,ordinaryIncome:1000,additionalTax:0,historyMode:"unknown"});
    tracker.recordRegularContribution(1000,2026);
    expect(tracker.prepare(11000,context(2026,65)).quote(2000)).toMatchObject({regularBasis:1000,ordinaryIncome:1000});
    expect(tracker.prepare(11000,context(2031,70)).quote(11000)).toMatchObject({qualified:true,ordinaryIncome:0});
    expect(tracker.snapshot().firstVerifiedTaxYear).toBe(2026);
  });
  it("quotes a current conversion in the same decision, and commits it even when no withdrawal occurs", () => {
    const tracker = new RothAccessTracker(history({firstVerifiedTaxYear:null,regularContributionBasis:0,conversions:[]}),2026);
    const prepared = tracker.prepare(0,context(),{taxable:10000,nontaxable:5000});
    expect(prepared.quote(12000)).toMatchObject({taxableConversionBasis:10000,nontaxableConversionBasis:2000,
      ordinaryIncome:0,additionalTax:1000,qualified:false});
    expect(tracker.snapshot().conversions).toEqual([]);
    prepared.commit(prepared.quote(0));
    expect(tracker.snapshot()).toMatchObject({firstVerifiedTaxYear:2026,conversions:[{taxYear:2026,taxable:10000,nontaxable:5000}]});
  });
  it("merges same-year conversion components for taxable-first ordering", () => {
    const tracker = new RothAccessTracker(history({regularContributionBasis:0,conversions:[
      {taxYear:2025,taxable:100,nontaxable:1000},{taxYear:2025,taxable:200,nontaxable:500},
    ]}),2026);
    expect(tracker.prepare(1800,context()).quote(500)).toMatchObject({taxableConversionBasis:300,nontaxableConversionBasis:200,additionalTax:30});
  });
  it("allows basis above market value after loss without authorizing a withdrawal above that value", () => {
    const tracker = new RothAccessTracker(history({conversions:[]}),2026);
    const prepared = tracker.prepare(5000,context());
    expect(prepared.quote(5000)).toMatchObject({regularBasis:5000,earnings:0,ordinaryIncome:0,additionalTax:0});
    expect(() => prepared.quote(5001)).toThrow("available");
    prepared.commit(prepared.quote(5000));
    expect(tracker.snapshot().regularContributionBasis).toBe(5000);
  });
  it("trial quotes do not mutate state; stale, foreign or repeated commitment fails", () => {
    const tracker = new RothAccessTracker(history(),2026);
    const prepared = tracker.prepare(30000,context()), other = tracker.prepare(30000,context());
    const small = prepared.quote(100), large = prepared.quote(27000);
    expect(tracker.snapshot()).toEqual(history());
    expect(() => prepared.commit(other.quote(100))).toThrow("foreign");
    prepared.commit(small);
    expect(tracker.snapshot().regularContributionBasis).toBe(9900);
    expect(() => prepared.commit(small)).toThrow("Stale");
    expect(() => prepared.commit(large)).toThrow("Stale");
    expect(() => other.commit(other.quote(100))).toThrow("Stale");
  });
  it("contributions invalidate earlier quotes and caller mutations cannot change frozen history", () => {
    const input = history(), tracker = new RothAccessTracker(input,2026);
    input.conversions[0].taxable = 99999;
    const prepared = tracker.prepare(30000,context());
    tracker.recordRegularContribution(1000,2026);
    expect(() => prepared.commit(prepared.quote(100))).toThrow("Stale");
    expect(tracker.snapshot().conversions[0].taxable).toBe(6000);
    expect(Object.isFrozen(tracker.snapshot().conversions[0])).toBe(true);
  });
  it("rejects missing documented dates, future/past history, malformed amounts and unsupported modes", () => {
    for (const bad of [history({mode:"invented" as "unknown"}),history({firstVerifiedTaxYear:2027}),
      history({regularContributionBasis:-1}),history({firstVerifiedTaxYear:null})]) {
      expect(() => new RothAccessTracker(bad,2026)).toThrow();
    }
    const tracker = new RothAccessTracker(history(),2026);
    expect(() => tracker.prepare(100,context(2025))).toThrow("context");
    expect(() => tracker.prepare(NaN,context())).toThrow("context");
    expect(() => tracker.prepare(100,context(2026,-1))).toThrow("context");
    expect(() => tracker.prepare(100,context(),{taxable:-1,nontaxable:0})).toThrow("context");
    expect(() => tracker.recordRegularContribution(1,2025)).toThrow("contribution");
  });
  it("fast trial effects match independently checked full quotes and restarts invalidate spent-state quotes",()=>{
    const tracker=new RothAccessTracker(history(),2026);
    for (const age of [50,59.5,65]) for (const year of [2026,2030]) {
      const prepared=tracker.prepare(30000,context(year,age));
      for (const gross of [0,10000,12000,22500,27000,30000]) {
        const quote=prepared.quote(gross);
        expect(prepared.taxEffect(gross)).toEqual({ordinaryIncome:quote.ordinaryIncome,additionalTax:quote.additionalTax});
      }
    }
    const prepared=tracker.prepare(30000,context()),quote=prepared.quote(1000);
    prepared.commit(quote);tracker.restart();
    expect(tracker.snapshot()).toEqual(history());
    expect(()=>prepared.commit(quote)).toThrow("Stale");
  });
});
