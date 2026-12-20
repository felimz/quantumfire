import { describe, expect, it } from "vitest";
import { quoteDeferredDistribution, type DeferredAccessHistory } from "../deferredAccess";

const history = (changes:Partial<DeferredAccessHistory> = {}): DeferredAccessHistory => ({
  planType:"traditionalIRA",access:"available",accessDocumented:true,separationDate:null,
  exception:"none",exceptionDocumented:false,rolloverEligible:false,afterTaxBasis:0,...changes,
});
const context = (ageAtDistribution=55, birthYear=1971, distributionDate="2026-12-31") => ({ageAtDistribution,birthYear,distributionDate});

describe("deferred access quotes before production integration", () => {
  it("keeps pretax ordinary income and additional early tax distinct", () => {
    expect(quoteDeferredDistribution(100000,20000,history(),context())).toMatchObject({
      ordinaryIncome:20000,additionalTaxBase:20000,additionalTax:2000,exceptionApplied:"none" });
  });
  it("uses the exact supplied age threshold instead of rounding attained annual age", () => {
    expect(quoteDeferredDistribution(100000,20000,history(),context(59.49,1967)).additionalTax).toBe(2000);
    expect(quoteDeferredDistribution(100000,20000,history(),context(59.5,1967))).toMatchObject({
      ordinaryIncome:20000,additionalTax:0,exceptionApplied:"age59Half" });
  });
  it("allows documented employer-plan separation in the year age 55 is attained, even before the birthday", () => {
    const plan=history({planType:"employerPlan",access:"afterSeparation",separationDate:"2026-02-01",exception:"separation55",exceptionDocumented:true});
    expect(quoteDeferredDistribution(100000,20000,plan,context(54.5,1971,"2026-03-01"))).toMatchObject({
      ordinaryIncome:20000,additionalTax:0,exceptionApplied:"separation55" });
  });
  it("does not apply separation55 to an IRA or separation in an earlier age year", () => {
    expect(() => quoteDeferredDistribution(100000,20000,history({exception:"separation55",exceptionDocumented:true,separationDate:"2026-01-01"}),context())).toThrow("IRA");
    const tooEarly=history({planType:"employerPlan",access:"afterSeparation",separationDate:"2025-12-31",exception:"separation55",exceptionDocumented:true});
    expect(() => quoteDeferredDistribution(100000,20000,tooEarly,context())).toThrow("Separation55");
    expect(quoteDeferredDistribution(100000,20000,{...tooEarly,exception:"none"},context()).additionalTax).toBe(2000);
  });
  it("a tax exception does not grant plan distribution availability", () => {
    const unavailable=history({planType:"employerPlan",access:"unavailable",exception:"disability",exceptionDocumented:true});
    expect(quoteDeferredDistribution(100000,0,unavailable,context()).available).toBe(0);
    expect(() => quoteDeferredDistribution(100000,1,unavailable,context())).toThrow("available");
    expect(() => quoteDeferredDistribution(100000,1,history({accessDocumented:false}),context())).toThrow("available");
  });
  it("requires actual separation before a restricted plan can pay a distribution", () => {
    const plan=history({planType:"employerPlan",access:"afterSeparation",separationDate:"2026-06-01"});
    expect(quoteDeferredDistribution(100000,0,plan,context(54.5,1971,"2026-05-31")).available).toBe(0);
    expect(() => quoteDeferredDistribution(100000,1000,plan,context(54.5,1971,"2026-05-31"))).toThrow("available");
    expect(quoteDeferredDistribution(100000,1000,plan,context(54.5,1971,"2026-06-01")).additionalTax).toBe(100);
    expect(quoteDeferredDistribution(100000,0,{...plan,exception:"separation55",exceptionDocumented:true},context(54.5,1971,"2026-05-31"))).toMatchObject({available:0,exceptionApplied:"none"});
  });
  it("documented disability removes additional tax but retains ordinary income", () => {
    expect(quoteDeferredDistribution(100000,20000,history({exception:"disability",exceptionDocumented:true}),context())).toMatchObject({
      ordinaryIncome:20000,additionalTax:0,exceptionApplied:"disability" });
    expect(() => quoteDeferredDistribution(100000,1,history({exception:"disability"}),context())).toThrow("documented");
  });
  it("an eligible direct conversion retains conversion income without a cash-distribution penalty", () => {
    expect(quoteDeferredDistribution(100000,20000,history({rolloverEligible:true}),context(),"directRothConversion")).toMatchObject({
      ordinaryIncome:20000,additionalTax:0,use:"directRothConversion",exceptionApplied:"eligibleRollover" });
    expect(() => quoteDeferredDistribution(100000,1,history(),context(),"directRothConversion")).toThrow("rollover");
  });
  it("rejects unsupported plans, nondeductible basis, inconsistent ages, missing dates and excessive draws", () => {
    for (const bad of [history({planType:"governmental457b" as "traditionalIRA"}),history({afterTaxBasis:1}),
      history({planType:"employerPlan",access:"afterSeparation"}),history({separationDate:"2026-02-30"})]) {
      expect(() => quoteDeferredDistribution(100000,1,bad,context())).toThrow();
    }
    expect(() => quoteDeferredDistribution(100000,100001,history(),context())).toThrow("available");
    expect(() => quoteDeferredDistribution(100000,1,history(),context(60,1971))).toThrow("context");
  });
});
