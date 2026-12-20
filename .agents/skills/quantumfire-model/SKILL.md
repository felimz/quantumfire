---
name: quantumfire-model
description: "Change or verify QuantumFire annual cash flow, portfolio returns, tax estimates, survival weighting, simulations or forecast qualification."
---

# Test the retirement decision

Start with the outcome that could change. Keep annual timing, purchasing power, cash available for spending and balances left at year end explicit. Use the current contract and technical manual to identify the relevant convention. Trace one deterministic year before scaling up.

- Pair candidate and baseline with identical inputs, seeds and market streams. Preserve multi-year compounding, inflation persistence and the independence of unrelated random streams. Test bond dependence on invested bond exposure. A zero-bond case is a useful control.
- For funding changes, reconcile gross draws, tax, outside income, reinvestment, spending and shortfalls against the ledger. Check an ordinary year and the applicable transition, such as retirement, benefit onset, required distributions, account access or exhaustion. Keep transfers separate from spendable income.
- Compare automatic tax estimates with detailed calculations on a materially exposed plan. Prefer the simpler method when the decision is stable. Add healthcare complexity only when relevant to the plan or explicitly requested.
- For pure refactors compare complete deterministic results, including exports where affected. For intentional approximations state the tolerance and outcomes before comparing. Report differences in spending, depletion timing, success and estate where material, including adverse cases.

Run focused tests under `src/engine/__tests__` and extend to workers, replay and UI if their contracts change. Distinguish mortality weighting from fixed-horizon success, sampling uncertainty from model uncertainty, and scenario sensitivity from external validation. For a forecast claim identify the data, held-out comparison and limitations. State what remains unqualified.
