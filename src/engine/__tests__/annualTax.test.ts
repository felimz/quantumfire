import { describe, it, expect } from "vitest";
import { calculateAnnualTax, calculateWageWithholding, createWithdrawalTaxEvaluator, prepareAnnualTaxContext, freezeOwnedAnnualTaxContext, emptyIncome, type AnnualTaxContext } from "../annualTax";
import { solveFunding,solveCashFunding } from "../settlement";
const context: AnnualTaxContext = { year: 2026, age: 60, bracketIndex: 1, mode: "singleBasic2026", incomeRate: 0, capitalGainsRate: 0, withholding: 0, carryforward: { shortTerm: 0, longTerm: 0 } };
describe("independent annual tax and funding examples", () => {
  it("reuses the fixed annual tax basis across scalar conversions without changing retained results",()=>{
    const evaluate=createWithdrawalTaxEvaluator({...emptyIncome(),wages:80000,conversions:1000,longTermGains:-500},context);
    const full=evaluate(10000,500,-100,2000,undefined,5000),saved=structuredClone(full);
    for(const conversion of [50000,0,5000,25000,0]){
      const sibling=evaluate.withConversion(conversion);
      expect(evaluate(10000,500,-100,2000,undefined,conversion)).toEqual(sibling(10000,500,-100,2000));
      expect(evaluate.summary(10000,500,-100,2000,undefined,conversion)).toEqual(sibling.summary(10000,500,-100,2000));
      expect(evaluate.total(10000,500,-100,2000,undefined,conversion)).toBe(sibling.total(10000,500,-100,2000));
    }
    expect(full).toEqual(saved);
    for(const conversion of [-1,NaN,Infinity]){
      expect(()=>evaluate(0,0,0,0,undefined,conversion)).toThrow("trial conversion");
      expect(()=>evaluate.summary(0,0,0,0,undefined,conversion)).toThrow("trial conversion");
      expect(()=>evaluate.total(0,0,0,0,undefined,conversion)).toThrow("trial conversion");
    }
  });
  it("wage withholding matches full wage-only returns across deductions, ages and law boundaries",()=>{
    for(const mode of ["flat","singleBasic2026","singleAge2026"] as const)for(const age of [40,65])for(const year of [2026,2029])
      for(const bracketIndex of [.8,1,2])for(const wages of [0,16100,75000,183652.123,400000])for(const deductions of [0,30000,500000]){
        const ctx={...context,mode,age,year,bracketIndex,incomeRate:.22,carryforward:{shortTerm:1000,longTerm:10000}};
        const expected=calculateAnnualTax({...emptyIncome(),wages,deductions},{...ctx,carryforward:{shortTerm:0,longTerm:0}}).totalTax;
        expect(calculateWageWithholding(wages,deductions,ctx)).toBe(expected);
      }
    expect(()=>calculateWageWithholding(NaN,0,context)).toThrow("wage withholding input");
    expect(()=>calculateWageWithholding(1,-1,context)).toThrow("wage withholding input");
  });
  it("denies aggregate loss tax benefits only in the explicit conservative counterfactual",()=>{
    const income={...emptyIncome(),wages:100000,longTermGains:-10000};
    const stress={...context,capitalLossPolicy:"noBenefitStress" as const,carryforward:{shortTerm:2000,longTerm:10000}};
    const tax=calculateAnnualTax(income,stress);
    expect(tax).toMatchObject({totalTax:13170,capitalLossDeduction:0,carryforward:{shortTerm:0,longTerm:0}});
    const normal=calculateAnnualTax(income,context);
    expect(normal.totalTax).toBe(12510);expect(normal.carryforward.longTerm).toBe(7000);
    const evaluate=createWithdrawalTaxEvaluator(income,stress);
    expect(evaluate(0,0,0,0).tax).toEqual(tax);
    expect(evaluate.summary(0,0,0,0).totalTax).toBe(13170);
    expect(evaluate.total(0,0,0,0)).toBe(13170);
    expect(()=>prepareAnnualTaxContext({...context,capitalLossPolicy:"invalid" as never})).toThrow("capital-loss policy");
  });
  it("isolates conversion trials while retaining the validated income and context snapshot", () => {
    const base = { ...emptyIncome(), wages: 200000, conversions: 1000 };
    const ctx = { ...context, carryforward: { shortTerm: 0, longTerm: 2000 } };
    const evaluate = createWithdrawalTaxEvaluator(base, ctx);
    const smaller = evaluate.withConversion(5000), larger = evaluate.withConversion(50000);
    const expected = calculateAnnualTax({ ...base, conversions: 51000, longTermGains: 10000 }, ctx);
    base.wages = 0; base.conversions = 0; ctx.bracketIndex = 10; ctx.carryforward.longTerm = 100000;
    expect(larger(0, 0, 0, 10000).tax).toEqual(expected);
    expect(larger.total(0, 0, 0, 10000)).toBe(expected.totalTax);
    const retained=larger.summary(0,0,0,10000);
    smaller.summary(100,0,-2000,0);
    evaluate.summary(0,0,0,0);
    expect(larger.summary(0,0,0,10000)).toEqual(retained);
    expect(retained).toEqual({totalTax:expected.totalTax,taxableOrdinary:expected.taxableOrdinary});
    expect(smaller(0, 0, 0, 0).income.conversions).toBe(6000);
    expect(evaluate(0, 0, 0, 0).income.conversions).toBe(1000);
    expect(smaller.withConversion(5000)(0, 0, 0, 0).income.conversions).toBe(11000);
    expect(() => evaluate.withConversion(-1)).toThrow("trial conversion");
    expect(() => evaluate.withConversion(NaN)).toThrow("trial conversion");
    expect(() => evaluate.withConversion(Infinity)).toThrow("trial conversion");
    const huge = createWithdrawalTaxEvaluator({ ...emptyIncome(), conversions: 1e308 }, context);
    expect(() => huge.withConversion(1e308)).toThrow("trial conversion");
    expect(() => larger.total(NaN, 0, 0, 0)).toThrow("trial income");
  });
  it("keeps summary trials private and leaves earlier tax results unchanged", () => {
    const evaluate = createWithdrawalTaxEvaluator({ ...emptyIncome(), wages: 80000, deferred: 1234.56 }, context);
    const full = evaluate(10000, 0, -5000, 2000), retained = structuredClone(full);
    const first = evaluate.summary(10000, 0, -5000, 2000), saved = { ...first };
    expect(first).toEqual({ totalTax: full.tax.totalTax, taxableOrdinary: full.tax.taxableOrdinary });
    evaluate.summary(300000, 1000, 5000, 400000);
    expect(first).toEqual(saved);
    expect(full).toEqual(retained);
    expect(evaluate.summary(0, 0, 0, 0)).toEqual({
      totalTax: evaluate(0, 0, 0, 0).tax.totalTax,
      taxableOrdinary: evaluate(0, 0, 0, 0).tax.taxableOrdinary,
    });
    expect(() => evaluate.summary(0, -1, 0, 0)).toThrow("trial income");
    expect(() => evaluate.summary(0, 0, 0, 0, { rothEarnings: -1, hsaQualified: 0, deferredAdditionalTax: 0, rothAdditionalTax: 0 })).toThrow("account-access");
  });
  it("scalar funding preserves evaluated amounts, funded side, exhaustion and validation",()=>{
    const curves=[(gross:number)=>gross*.8,(gross:number)=>gross-.22*Math.max(0,gross-50)-.15*Math.max(0,gross-200),(gross:number)=>gross+25];
    for(const curve of curves) for(const required of [0,1,75,250,2000]) {
      const withPlan:number[]=[],withoutPlan:number[]=[];
      const detailed=solveFunding(required,1000,gross=>{withPlan.push(gross);return {netCash:curve(gross),plan:{gross}};});
      const scalar=solveCashFunding(required,1000,gross=>{withoutPlan.push(gross);return curve(gross);});
      const {plan,...amounts}=detailed;
      expect(scalar).toEqual(amounts);expect(withoutPlan).toEqual(withPlan);
      expect(plan.gross).toBe(scalar.gross);expect(scalar).not.toHaveProperty("plan");
    }
    expect(()=>solveCashFunding(1,10,()=>NaN)).toThrow("Nonfinite funding evaluation");
    expect(()=>solveCashFunding(1,10,gross=>-gross)).toThrow("not monotone");
    expect(()=>solveCashFunding(-1,10,gross=>gross)).toThrow("Invalid funding bounds");
  });
  it("preserves validated annual context and carry history against later caller mutation",()=>{
    const raw={...context,withholding:5000,carryforward:{shortTerm:0,longTerm:2000}};
    const prepared=prepareAnnualTaxContext(raw),income={...emptyIncome(),wages:100000,longTermGains:10000};
    // Ordinary: 1240+4560+33500*.22=13170; taxable LTCG8000*.15=1200.
    expect(calculateAnnualTax(income,prepared)).toMatchObject({ordinaryTax:13170,capitalGainsTax:1200,totalTax:14370,portfolioSettlement:9370});
    raw.bracketIndex=10;raw.withholding=0;raw.carryforward.longTerm=100000;
    expect(Reflect.set(prepared,"withholding",0)).toBe(false);
    expect(Reflect.set(prepared.carryforward,"longTerm",100000)).toBe(false);
    const evaluate=createWithdrawalTaxEvaluator(income,prepared);
    expect(evaluate(0,0,0,0).tax).toEqual(calculateAnnualTax(income,prepared));
    expect(evaluate.total(0,0,0,0)).toBe(14370);
  });
  it("freezes an internally owned context and retains the copying entry's ownership boundary",()=>{
    const owned={...context,carryforward:{shortTerm:0,longTerm:1000}};
    const frozen=freezeOwnedAnnualTaxContext(owned);
    expect(frozen).toBe(owned);expect(Object.isFrozen(owned.carryforward)).toBe(true);
    expect(Reflect.set(owned,"bracketIndex",2)).toBe(false);
    expect(prepareAnnualTaxContext(owned)).toBe(owned);
    expect(()=>freezeOwnedAnnualTaxContext({...context,bracketIndex:NaN})).toThrow("annual tax context");
  });
  it("does not trust a frozen but unvalidated context or exempt changing trial inputs",()=>{
    const forged=Object.freeze({...context,capitalGainsRate:NaN});
    expect(()=>prepareAnnualTaxContext(forged)).toThrow("annual tax context");
    expect(()=>calculateAnnualTax(emptyIncome(),forged)).toThrow("annual tax context");
    const evaluate=createWithdrawalTaxEvaluator(emptyIncome(),prepareAnnualTaxContext(context));
    expect(()=>evaluate.total(0,0,0,0,{rothEarnings:Infinity,hsaQualified:0,deferredAdditionalTax:0,rothAdditionalTax:0})).toThrow("account-access");
    expect(()=>evaluate.total(NaN,0,0,0)).toThrow("trial income");
  });
  it("freezes the annual context and rejects malformed or nonfinite trial inputs", () => {
    const base = { ...emptyIncome(), wages: 200000 }, ctx = { ...context, carryforward: { shortTerm: 0, longTerm: 0 } };
    const evaluate = createWithdrawalTaxEvaluator(base, ctx);
    const before = evaluate(50000, 0, 0, 0);
    base.wages = 0; ctx.bracketIndex = 10; ctx.carryforward.longTerm = 100000;
    expect(evaluate(50000, 0, 0, 0)).toEqual(before);
    expect(() => evaluate(NaN, 0, 0, 0)).toThrow();
    expect(() => evaluate(0, -1, 0, 0)).toThrow();
    expect(() => calculateAnnualTax({ ...emptyIncome(), wages: Infinity }, context)).toThrow();
    expect(() => calculateAnnualTax({ ...emptyIncome(), wages: 1e308, pension: 1e308 }, context)).toThrow("overflow");
  });
  it("optimized trial totals reproduce full liability across loss, SS, HSA and deduction regimes", () => {
    for (const mode of ["singleBasic2026", "singleAge2026", "flat"] as const) {
      for (const age of [50, 70]) {
        const ctx = { ...context, mode, age, incomeRate: 0.22, capitalGainsRate: 0.15, carryforward: { shortTerm: 1000, longTerm: 2000 } };
        const base = { ...emptyIncome(), wages: 80000, pension: 10000, socialSecurity: 20000, interest: 5000, qualifiedDividends: 3000 };
        const evaluate = createWithdrawalTaxEvaluator(base, ctx);
        for (const withdrawal of [0, 5000, 200000]) {
          for (const gains of [-10000, 0, 300000]) {
            const full = evaluate(withdrawal, 1000, gains, gains / 2);
            expect(evaluate.summary(withdrawal, 1000, gains, gains / 2)).toEqual({ totalTax: full.tax.totalTax, taxableOrdinary: full.tax.taxableOrdinary });
            expect(evaluate.total(withdrawal, 1000, gains, gains / 2)).toBeCloseTo(full.tax.totalTax, 8);
            expect(full.tax).toEqual(calculateAnnualTax(full.income, ctx));
          }
        }
      }
    }
  });
  it("R04: charges all $54,166.50 of ordinary/CG/NIIT interaction", () => {
    const before = calculateAnnualTax({ ...emptyIncome(), longTermGains: 300000 }, context);
    const after = calculateAnnualTax({ ...emptyIncome(), longTermGains: 300000, deferred: 200000 }, context);
    expect(after.totalTax - before.totalTax).toBeCloseTo(54166.5, 2);
    // NIIT rises from $3,800 (100k excess MAGI) to $11,400 (300k investment income).
    expect(after.niit - before.niit).toBeCloseTo(7600, 2);
  });
  it("taxable Roth earnings affect AGI but the IRA distribution is not net investment income", () => {
    const noInvestment = calculateAnnualTax({ ...emptyIncome(), rothEarnings:300000 },context);
    expect(noInvestment.adjustedGrossIncome).toBe(300000);
    expect(noInvestment.niit).toBe(0);
    const mixed = calculateAnnualTax({ ...emptyIncome(), wages:180000, interest:10000, rothEarnings:20000 },context);
    // $210k MAGI - $200k threshold; NII only $10k interest, not $20k Roth earnings.
    expect(mixed.adjustedGrossIncome).toBe(210000);
    expect(mixed.niit).toBe(380);
  });
  it("qualified HSA reimbursement and additional taxes do not become ordinary income or MAGI", () => {
    const result = calculateAnnualTax({ ...emptyIncome(), wages:180000, interest:10000,
      hsaQualified:50000, deferredAdditionalTax:1000, rothAdditionalTax:2000, hsaAdditionalTax:3000 },context);
    const baseline=calculateAnnualTax({ ...emptyIncome(), wages:180000, interest:10000 },context);
    expect(result.adjustedGrossIncome).toBe(190000);
    expect(result.niit).toBe(0);
    expect(result.penalties).toBe(6000);
    expect(result.totalTax-baseline.totalTax).toBe(6000);
  });
  it("ordinary nonmedical HSA distributions raise MAGI without becoming investment income", () => {
    const distribution = calculateAnnualTax({ ...emptyIncome(), hsaNonmedical:300000 },context);
    expect(distribution.adjustedGrossIncome).toBe(300000);
    expect(distribution.niit).toBe(0);
    const mixed = calculateAnnualTax({ ...emptyIncome(), wages:180000, interest:10000, hsaNonmedical:20000 },context);
    // MAGI is $210k; only $10k interest is NII, so 3.8% × min($10k, $10k).
    expect(mixed.adjustedGrossIncome).toBe(210000);
    expect(mixed.niit).toBe(380);
  });
  it("dated access additions override only incremental HSA tax and are charged once in the full annual return", () => {
    const base={...emptyIncome(),hsaNonmedical:1000,hsaAdditionalTax:200,rothAdditionalTax:100};
    const evaluate=createWithdrawalTaxEvaluator(base,{...context,mode:"flat",age:64,incomeRate:0.2});
    const additions={rothEarnings:5000,hsaQualified:3000,deferredAdditionalTax:1000,rothAdditionalTax:500,hsaAdditionalTax:0};
    const result=evaluate(10000,2000,0,0,additions);
    expect(result.income).toMatchObject({deferred:10000,rothEarnings:5000,hsaNonmedical:3000,hsaQualified:3000,
      deferredAdditionalTax:1000,rothAdditionalTax:600,hsaAdditionalTax:200});
    expect(result.tax.adjustedGrossIncome).toBe(18000);
    expect(result.tax.penalties).toBe(1800);
    expect(result.tax.totalTax).toBe(5400);
    expect(evaluate.total(10000,2000,0,0,additions)).toBe(5400);
    expect(calculateAnnualTax(result.income,{...context,mode:"flat",age:64,incomeRate:0.2}).totalTax).toBe(5400);
  });
  it("optimized access totals match full tax across source, SS, loss and deduction regimes", () => {
    for (const mode of ["singleBasic2026","singleAge2026","flat"] as const) for (const age of [55,65]) {
      const ctx={...context,mode,age,incomeRate:0.22,capitalGainsRate:0.15};
      const evaluate=createWithdrawalTaxEvaluator({...emptyIncome(),wages:80000,socialSecurity:20000,interest:5000},ctx);
      for (const value of [0,10000,200000]) {
        const additions={rothEarnings:value,hsaQualified:3000,deferredAdditionalTax:value*0.1,rothAdditionalTax:1000,hsaAdditionalTax:200};
        const full=evaluate(value,1000,-1000,5000,additions);
        expect(evaluate.summary(value,1000,-1000,5000,additions)).toEqual({ totalTax: full.tax.totalTax, taxableOrdinary: full.tax.taxableOrdinary });
        expect(evaluate.total(value,1000,-1000,5000,additions)).toBeCloseTo(full.tax.totalTax,8);
        expect(full.tax).toEqual(calculateAnnualTax(full.income,ctx));
      }
    }
    const evaluate=createWithdrawalTaxEvaluator(emptyIncome(),context);
    expect(() => evaluate(0,0,0,0,{rothEarnings:-1,hsaQualified:0,deferredAdditionalTax:0,rothAdditionalTax:0})).toThrow("access");
  });
  it("R06: $50k conversion above $200k wages adds $14,570", () => {
    const before = calculateAnnualTax({ ...emptyIncome(), wages: 200000 }, context);
    const after = calculateAnnualTax({ ...emptyIncome(), wages: 200000, conversions: 50000 }, { ...context, withholding: before.totalTax });
    expect(after.portfolioSettlement).toBeCloseTo(14570, 2);
  });
  it("R05: SS taxable amount uses final interest, gain and conversion income", () => {
    const result = calculateAnnualTax({ ...emptyIncome(), socialSecurity: 20000, pension: 10000, interest: 5000, longTermGains: 10000, conversions: 20000 }, context);
    expect(result.taxableSocialSecurity).toBe(17000);
    expect(result.adjustedGrossIncome).toBe(62000);
  });
  it("nets losses by character and preserves unused losses at low income", () => {
    const result = calculateAnnualTax({ ...emptyIncome(), wages: 50000, shortTermGains: -10000, longTermGains: 2000 }, context);
    expect(result.capitalLossDeduction).toBe(3000);
    expect(result.carryforward).toEqual({ shortTerm: 5000, longTerm: 0 });
    const low = calculateAnnualTax({ ...emptyIncome(), shortTermGains: -10000 }, context);
    expect(low.carryforward.shortTerm).toBe(10000);
    const dividends = calculateAnnualTax({ ...emptyIncome(), qualifiedDividends: 20000, shortTermGains: -10000 }, context);
    expect(dividends.carryforward.shortTerm).toBe(7000);
  });
  it("applies aged standard and temporary senior deductions with expiration", () => {
    const current = calculateAnnualTax({ ...emptyIncome(), pension: 50000 }, { ...context, age: 65, mode: "singleAge2026" });
    expect(current.deduction).toBe(24150);
    expect(current.seniorDeduction).toBe(6000);
    const expired = calculateAnnualTax({ ...emptyIncome(), pension: 50000 }, { ...context, age: 65, year: 2029, mode: "singleAge2026" });
    expect(expired.deduction).toBe(18150);
    expect(expired.seniorDeduction).toBe(0);
  });
  it("R01: solves a real $200k net deferred withdrawal without mutating trials", () => {
    const opening = { deferred: 2000000 };
    const solution = solveFunding(200000, opening.deferred, gross => ({ netCash: gross - calculateAnnualTax({ ...emptyIncome(), deferred: gross }, context).totalTax, plan: { gross } }));
    expect(solution.shortfall).toBe(0);
    expect(solution.netCash).toBeCloseTo(200000, 2);
    // Tax = 41024 + .32 * (gross - 16100 - 201775); net = .68*gross + 28696.
    expect(solution.gross).toBeCloseTo((200000 - 28696) / 0.68, 2);
    expect(solution.iterations).toBeLessThanOrEqual(80);
    expect(opening.deferred).toBe(2000000);
  });
  it("reports genuine exhaustion and rejects nonfinite or nonmonotone trial functions", () => {
    expect(solveFunding(60, 40, gross => ({ netCash: gross, plan: gross }))).toMatchObject({ shortfall: 20, exhausted: true });
    expect(() => solveFunding(60, 100, () => ({ netCash: NaN, plan: 0 }))).toThrow("Nonfinite");
    expect(() => solveFunding(60, 100, gross => ({ netCash: -gross, plan: gross }))).toThrow("monotone");
    expect(solveFunding(0, 10, gross => ({ netCash: gross - 20, plan: gross }))).toMatchObject({ shortfall: 10, exhausted: true });
  });
  it("safeguards local slope steps across kinks, plateaus and smooth monotone schedules", () => {
    for (const fixture of [
      { need: 150, gross: 200, net: (gross: number) => gross <= 100 ? 0.9 * gross : 90 + 0.6 * (gross - 100) },
      { need: 20, gross: 70, net: (gross: number) => Math.max(0, gross - 50) },
      { need: 36, gross: 60, net: (gross: number) => gross * gross / 100 },
    ]) {
      const result = solveFunding(fixture.need, 1000, gross => ({ netCash: fixture.net(gross), plan: gross }));
      expect(result.netCash).toBeGreaterThanOrEqual(fixture.need);
      expect(result.gross).toBeCloseTo(fixture.gross, 2);
      expect(result.shortfall).toBe(0);
      expect(result.iterations).toBeLessThanOrEqual(80);
    }
  });
});
