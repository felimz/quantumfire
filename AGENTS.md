# QuantumFire

QuantumFire is an annual retirement planner. Keep the meaningful choices visible and give the projection and retirement cash flow priority. Preserve the distinction between draft inputs, an active run and its completed results.

## Where to start

- For presentation, start in `src/app`, `src/components` and `src/index.css`. Follow theme variables where defined. Theme and chart controls should leave the completed run intact. Use [the interface workflow](.agents/skills/quantumfire-ui/SKILL.md) for visual and interaction changes.
- For the model, read the relevant section of [the technical manual](technical_model.md) and trace the affected annual ledger entries through `src/engine`. Use [the simulation workflow](.agents/skills/quantumfire-model/SKILL.md) for outcomes, taxes, market behavior or forecast claims.
- For performance, use [the profiling workflow](.agents/skills/quantumfire-profile/SKILL.md). Check the active simulation count selector and its source. Use 40,000 paths for heavy tax-aware plans. Time browser completion separately from engine throughput.
- For stale results, cancellation or replay, trace `src/store`, the worker protocol, and the identities in the result and export. A completed run must match the inputs represented to the user.

## Local workflow

Match Node and pnpm to `.node-version` and the `packageManager` field of `package.json`. If the checkout includes `scripts/Use-Tools.ps1`, run `. ./scripts/Use-Tools.ps1` from the repository root in PowerShell. Its `-Install` option provisions the pinned tools locally. Use `pnpm install --frozen-lockfile` for a clean dependency setup when needed. Avoid changing the user's global tools.

Run the smallest relevant regression first. The project checks are `pnpm run typecheck`, `pnpm run lint`, `pnpm run test`, `pnpm exec playwright test` and `pnpm run build`. Use the applicable set for the change. The default Playwright config starts its own dev server on port 3000. A browser pass against that server establishes development behavior. Check the built output separately when delivering a preview.

## Workspace housekeeping

Check `git check-ignore .workspace/probe` before using `.workspace/`. If it is tracked or unignored, use a private directory outside the checkout. Keep public documentation, test inputs and runtime dependencies in the project. Keep personal plan data out of fixtures and shareable links.

- Keep the active toolchain in `.workspace/tools/`, verified recovery copies in `.workspace/backups/` and final evidence in `.workspace/evidence/{model,performance,verification}/`. Retain the inputs, assumptions and identifiers needed to interpret or reproduce a result.
- Use a unique `.workspace/tmp/<task>/` for experiments. Reuse the project install when possible. Keep temporary dependencies, builds, browser profiles, traces, screenshots and logs there.
- Before finishing, verify retained files and remove only scratch files and worktrees created by the task. Check resolved paths and avoid following junctions or symlinks. Preserve concurrent work, unique data and evidence needed for unresolved failures. Report any leftovers and why they remain.
