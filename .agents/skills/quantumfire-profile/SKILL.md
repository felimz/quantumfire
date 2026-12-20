---
name: quantumfire-profile
description: "Profile and optimize QuantumFire simulation or worker performance, compare browser latency across supported path counts, and verify outcome equivalence."
---

# Measure speed and outcomes together

Identify the plan, selected model, path count, seed, runtime, build identity and hardware. Keep a baseline from the current working tree. Reuse a retained profile only when those conditions match. Separate startup, simulation, worker transfer and rendering before choosing the change.

For an all-count request read the simulation selector in `src/app/App.tsx` and its source constants. Include the untouched default for a default-plan request. Inspect `tests/e2e/benchmark_ui.spec.ts` for input overrides and timing assumptions. Label any custom spending, bond, fee or yield scenario separately. Distinguish an estimated debounce allowance from measured elapsed time. Run `pnpm exec playwright test tests/e2e/benchmark_ui.spec.ts --workers=1` for its browser gate. Time through matching ready state and result count. Keep cold and warm runs distinct and repeat noisy comparisons without competing workloads.

For engine isolation use the engine test harness. Where package.json provides build:headless, run `pnpm run build:headless <fresh-private-directory>` for a separate build. Compare matched paths before and after with the [model workflow](../quantumfire-model/SKILL.md). Keep browser evidence separate from headless timings. Preserve cancellation, stale-result rejection and exact output for behavior-preserving refactors.

Show elapsed time and change by count, browser and scenario. Keep failed or timed-out runs visible. Respect existing thresholds. Stop when the measured bottleneck is resolved or remaining changes would trade material retirement accuracy for negligible benefit.
