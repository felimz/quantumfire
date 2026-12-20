---
name: quantumfire-ui
description: "Implement or evaluate QuantumFire dashboard, chart, plan editor, sensitivity map, income table and theme changes. Use for user-facing behavior and visual checks."
---

# Make the planner easier to read

Locate the affected control or output and capture its current behavior with a representative plan. Follow existing type, spacing and theme variables. Compare alternatives on the same data and viewport when the user asks for design judgment. Choose the version that makes the intended comparison easiest.

- Keep annual retirement withdrawals before tax distinct from spendable income after tax. Keep both totals retirement-only and label the dollar basis. Preserve the detailed ledger export.
- Keep baseline, median, percentile band and a selected path visually distinct. A terminal rank is different from a yearly percentile. Match legend and tooltip colors to series. Keep zero and clipped log values honest and available for inspection.
- For the allocation map verify the success definition behind each cell before labeling it mortality-weighted. Preserve the spending policy, tested axes and any existing Pareto markers. Check more than color alone.
- Use real visible state to synchronize checks. If available, wait for `main[data-run-status="ready"]` and the intended `data-result-paths`. Otherwise verify the selected inputs and resulting output together, as in `tests/e2e/simulation.spec.ts`. Check pending and cancelled states if inputs or navigation change.

For broad presentation work inspect a desktop, a narrow phone and the affected themes. Exercise keyboard focus, Escape, full view, touch and overflow where relevant. For a display-only action verify that results and selected paths survive without a new simulation. Start with `pnpm exec playwright test tests/e2e/simulation.spec.ts`. Include design.spec.ts and charts.spec.ts for shared layout or chart changes when those suites exist. Check print or CSV when changing the income view. Report the tested build and show a representative render.
