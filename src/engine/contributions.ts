/**
 * Regular 2026 single-person saving limits, held constant in real terms after
 * 2026. Eligibility is a supplied planning assumption: MAGI, HDHP/Medicare,
 * multiple plans, Roth 401(k) catch-ups and backdoor transactions are not inferred.
 * IRS Notice 2025-67 and Revenue Procedure 2025-19.
 */
export interface ContributionPlan {
  employeeDeferred: number; employerDeferred: number; roth: number; hsa: number;
  brokerage: number; redirectedEmployeeSavings: number; excludedEmployerDeposit: number;
}
export function planContributions(age: number, index: number, wages: number,
  employeeDeferred: number, employerDeferred: number, roth: number, hsa: number, brokerage: number,
  policy: "annualLimits" | "unconstrainedExternal" = "annualLimits"): ContributionPlan {
  const values = [age,index,wages,employeeDeferred,employerDeferred,roth,hsa,brokerage];
  if (values.some(value => !Number.isFinite(value) || value < 0) || index === 0 || age > 125 ||
      !["annualLimits","unconstrainedExternal"].includes(policy)) throw new Error("Invalid contribution plan");
  if (policy === "unconstrainedExternal") return {employeeDeferred,employerDeferred,roth,hsa,brokerage,
    redirectedEmployeeSavings:0,excludedEmployerDeposit:0};
  // Regular elective deferrals only. Do not silently treat high-earner Roth
  // catch-ups as pretax dollars in an account model without a Roth 401(k).
  const deferred = Math.min(employeeDeferred,24500*index,wages);
  const employer = Math.min(employerDeferred,Math.max(0,Math.min(72000*index,wages)-deferred));
  const ira = Math.min(roth,(7500+(age>=50 ? 1100 : 0))*index,Math.max(0,wages-deferred));
  const health = Math.min(hsa,4400*index+(age>=55 ? 1000 : 0)); // HSA catch-up is not indexed.
  const redirected = employeeDeferred-deferred+roth-ira+hsa-health;
  return {employeeDeferred:deferred,employerDeferred:employer,roth:ira,hsa:health,
    brokerage:brokerage+redirected,redirectedEmployeeSavings:redirected,
    excludedEmployerDeposit:employerDeferred-employer};
}
