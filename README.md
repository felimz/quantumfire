# QuantumFire

**Interactive retirement planning tool with real-time Monte Carlo projections and multi-account financial modeling.**

The main planning model jointly simulates stock and bond log returns with persistent, correlated inflation. Expected returns remain explicit planning assumptions. See [the technical manual](technical_model.md) for the selected model, supported financial rules and validation boundaries.

**Production model choice:** use the joint Gaussian/log-CPI AR1 core (M0) for ordinary Monte Carlo planning. Use **Stress Testing → Market conditions** to compare lower returns, higher inflation, volatility and positive/negative stock-bond dependence on the same financial plan. The existing allocation/spending map is a separate comparison; only one comparison runs at a time. A zero bond allocation is a valid plan, but it is not used to qualify bond behavior.

The Market panel accepts arithmetic annual means or compound-growth inputs, with explicit conversion using the selected log volatility. Match published capital-market assumptions to the asset, units and horizon, and allow for fees. The historical-reference preset is descriptive; it does not replace forward-looking assumptions. Planning probabilities remain conditional estimates rather than guarantees.

## Features

- **Monte Carlo Simulation** — 5,000-path interactive preview and up to 40,000 paths for detailed tax-aware planning, with 95% sampling intervals conditional on the chosen model
- **Explicit Assumptions** — Current calendar year and age on December 31, indexed 2026-law scenario, cohort benefit/RMD rules, and a fixed 50% opening brokerage basis with long-term gain treatment; no purchase-history or basis questions
- **Reproducible Comparisons** — Separate path/year streams for market diffusion, inflation, dependence, jumps and care; unrelated feature toggles preserve the same market sequence. Results and exports carry source/build/assumption identities, with a compiled-asset manifest and a separate headless replay build
- **Strategy Sensitivity** — Heatmaps show mortality-weighted success across bond mixes and spending targets, highlight the estimated Pareto frontier, and preserve the spending policy and glidepath. Portfolio withdrawal rates run from 2.5% through 5.5% in 0.5-point steps
- **Deterministic Baseline** — Declared expected-log-growth market scenario through the same financial ledger
- **Multi-Account Modeling** — Separate brokerage, pretax retirement, Roth IRA, HSA, and accessible cash accounts
- **Whole-Portfolio Allocation** — Equity/bond targets in every invested account, surplus income invested at the selected mix, and taxable rebalancing gains included in annual tax funding; aggregate principal is tracked through contributions, sales and annual rebalancing; realized brokerage gains use long-term planning treatment
- **Simple Planning Inputs** — Single-filer taxes and eligible deductions, birth-cohort RMDs and zero brokerage commissions are automatic; no reserve is held. Explicit headless cost scenarios retain their accounting checks. Individual-security execution and wash-sale replication are outside the annual retirement-planning scope
- **Account Access History** — Supplied Roth basis/conversion clocks, paid HSA credits, pretax plan availability, and dated additional taxes; unknown history is conservative and legacy links remain explicitly illustrative
- **Rollover and RMDs** — Assumes an eligible direct 401(k)-to-IRA rollover at retirement for unconfirmed employer-plan funds, preserves Roth conversion clocks, and applies cohort-based IRS Uniform Lifetime RMDs
- **Tax and Funding** — Automatic annual net cash-flow funding with income-band tax estimates, verified annual liability and scalar retirement-account bookkeeping; detailed calculation remains available in Strategy, with the same annual market paths and compounding
- **Annual Tax Decisions** — Paired checks of conversion/bracket-filling and withdrawal policies show spending, shortfalls, taxes and legacy together; inactive conversion choices are skipped and no policy is selected automatically
- **Fund Expenses** — Explicit annual fund costs reduce invested stock/bond growth once; use zero for already-net return assumptions. Costs appear in the annual ledger export
- **Taxable Investment Income** — Declared qualified stock-dividend and ordinary bond-income yields enter annual tax and reinvestment basis without adding extra total return. Zero yields explicitly omit ongoing distributions
- **Retirement Income** — A simple annual table shows investment cash, Social Security/pension, taxes, spendable income and savings left in today’s dollars. Retirement-only totals separate investment withdrawals before tax from spendable income after tax. Detailed accounting stays in the optional ledger export
- **Coherent Results** — SSA period-table weighted illustration with separately labeled fixed-horizon success, gross wealth and estimated estate, actual selected paths and reconciled accounting; no personal cohort/household survival claim
- **Spending and Savings** — Annual after-tax living budget in today's dollars, portfolio or salary percentage targets, fixed-real or simplified dynamic spending, optional essential floor, explicit purchasing-power cuts and shortfalls, regular eligible contribution caps, externally funded saving and net housing proceeds
- **Personal Healthcare Budget** — Editable additional annual healthcare cost and cost growth; set zero when healthcare is included in living spending. Applicable premiums or surcharges remain personal budget inputs.
- **Assessed Market Reference** — Optional 1928–2025 US equity/Treasury/CPI aggregate preset, signed annual dependence and log-CPI persistence. Historical undercoverage and era changes remain explicit; jump/copula stresses are optional and unfitted
- **Interactive Charts** — Log scale by default with a $100,000 floor for large portfolios, one 10th–90th percentile band, and complete baseline account breakdown; smaller portfolios use a lower floor and tooltips retain actual wealth below it

- **Social Security** — One claiming-age input; a salary-based estimate assumes work from 26, 6.9% past nominal wage growth and the selected future wage growth. Cohort claiming factors, annual earnings withholding and federal taxation run in the background; personal SSA-record accuracy is not claimed

## Tech Stack

| Layer   | Technology                               |
| ------- | ---------------------------------------- |
| UI      | React 18 + TypeScript                    |
| Styling | Tailwind CSS v4 (PostCSS)                |
| Charts  | Recharts                                 |
| Icons   | Lucide React                             |
| Build   | Vite 6                                   |
| Testing | Vitest                                   |
| Linting | ESLint (flat config + typescript-eslint) |

## Getting Started

```powershell
. ./scripts/Use-Tools.ps1 -Install # Project-local Node and pnpm; SHA-256 verifies Node
pnpm install --frozen-lockfile
pnpm run dev                      # http://127.0.0.1:3000
```

For later PowerShell sessions run `. ./scripts/Use-Tools.ps1`. On other platforms enable pnpm with `corepack enable pnpm` under the pinned Node version. Use the exact versions in `.node-version` and the `packageManager` field of `package.json`, then run `pnpm install --frozen-lockfile`. CI uses these same pins. Development serving defaults to loopback. Run `pnpm exec playwright install` before browser tests after a Playwright update.

## Verification

| Command | What it checks |
| --- | --- |
| `pnpm run validate` | TypeScript, ESLint and serial Vitest tests |
| `node --test scripts/verify-ci-report.mjs scripts/verify-ci-report-log.mjs` | Capture and recovery of CI diagnostics |
| `pnpm exec playwright test --workers=1` | Development server in Chromium, Firefox and WebKit |
| `pnpm run build` | TypeScript and production browser bundles |
| `pnpm run build:headless .workspace/replay-01` | Headless engine and build manifest in a new directory |

Close any server using port 3000 before the browser suite. Use `pnpm run preview` to inspect the production build. For CI log recovery see [the diagnostics guide](scripts/CI-DIAGNOSTICS.md).

## How a run works

| Stage | Responsibility |
| --- | --- |
| [Plan](src/plan) | Defaults, units, supported counts, history, derived inputs, validation and identity. URL parsing and migration stay in [url.ts](src/utils/url.ts). |
| [Run controller](src/store/runController.ts) | Snapshot the requested plan, schedule work and check that the completed result belongs to the active request. |
| [Annual runner](src/engine/simulation.ts) | Prepare the timeline, trade dates and allocation targets. Reset accounts and random streams between paths. Each year funds consumption, applies returns, settles remaining tax and closes the ledger. |
| [Sampling](src/engine/monteCarloSamples.ts) | Collect seeded path outcomes and merge ordered raw samples from workers. |
| [Projection](src/engine/projection.ts) | Compute age-specific distributions and mortality weighting. Select actual histories by terminal rank. The median of each year can come from a different path. |
| [Results](src/engine/monteCarlo.ts) | Assemble validated results with scenario and build identity for browser and headless use. |
| [Presentation](src/components) | Render the active plan, wealth plot, comparison jobs and retirement income. The retirement view and detailed CSV share the deterministic ledger. |

The main run and optional comparisons share [worker scheduling](src/store/workerJobController.ts). The [comparison hook](src/store/useComparison.ts) owns the worker lifecycle. Each panel supplies its own validation and result interpretation. Chart display changes should preserve the completed run.

## Checking a change to the simulator

1. Record the current plan, build, path count and seed. Use the [replay example](technical_model.md#run-identity-and-replay) to compare runs with identical inputs. Check the annual ledger, selected paths, outcome distributions and CSV. Check build identity independently because it changes when source files move.
2. Run `pnpm exec vitest run src/engine/__tests__/profiling.test.ts` for phase timings and retained array sizes. Run `pnpm exec playwright test tests/e2e/benchmark_ui.spec.ts --workers=1` for the custom 40% bond case. This benchmark overrides spending, fees and yields. For the default, start at the root URL with no query and measure each supported count through matching ready state and result size.
3. Keep warm and cold measurements separate, compare on the same machine, alternate build order and avoid competing tests. Include a nonzero bond allocation and a tax-sensitive plan when checking changes to market or funding logic.
4. Keep profiles and local scenario data in ignored `.workspace/`. Use synthetic fixtures in tests. Check the staged diff for personal inputs before publishing.
