import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFile,writeFile } from "node:fs/promises";
import {createHash} from "node:crypto";
import {DEFAULT_ACCOUNT_HISTORY} from "../../src/plan/accountHistory";

import {baselineProjectionRows,BASELINE_COLUMNS} from "../../src/utils/projectionExport";

// Financial integration checks inspect the actual worker output; the retiree
// table intentionally omits internal account/tax bookkeeping fields.
test.beforeEach(async({page})=>{
  await page.addInitScript(()=>{
    const NativeWorker=window.Worker;
    window.Worker=class extends NativeWorker {
      constructor(url:string|URL,options?:WorkerOptions){super(url,options);this.addEventListener("message",event=>{
        if(event.data.type==="result")Object.defineProperty(window,"__qfSummaryResult",{value:event.data.result,writable:true,configurable:true});
      });}
    };
  });
});
async function expectBaselineCell(page:Page,index:number|"last",key:keyof ReturnType<typeof baselineProjectionRows>[number],expected:string) {
  await expect.poll(async()=>{
    const result=await page.evaluate(()=>(window as unknown as {__qfSummaryResult?:import("../../src/types").MonteCarloResult}).__qfSummaryResult);
    if(!result)return null;
    const rows=baselineProjectionRows(result),row=index==="last"?rows.at(-1)!:rows[index],column=BASELINE_COLUMNS.find(c=>c.key===key)!;
    const value=row?.[key];
    return column.money?new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",minimumFractionDigits:2,maximumFractionDigits:2}).format(value as number):column.percent?typeof value==="number"?`${value.toFixed(2)}%`:"—":String(value);
  },{message:`Worker baseline ${index} ${key}`}).toBe(expected);
}


test("automatic tax planning is the default and a detailed check persists across reload",async({page},testInfo)=>{
  await page.addInitScript(()=>{
    const NativeWorker=window.Worker;
    window.Worker=class extends NativeWorker {
      constructor(url:string|URL,options?:WorkerOptions){super(url,options);this.addEventListener("message",event=>{
        if(event.data.type==="result")Object.defineProperty(window,"__qfTaxModeResult",{value:event.data.result,writable:true,configurable:true});
      });}
    };
  });
  await page.goto("/");
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await expect(page.getByTestId("tax-planning-mode")).toContainText("Automatic annual");
  await page.getByRole("tab",{name:"Strategy",exact:true}).click();
  const choice=page.getByLabel("Annual Tax Planning",{exact:true});await expect(choice).toHaveValue("automatic");
  const automatic=await page.evaluate(()=>(window as unknown as {__qfTaxModeResult:import("../../src/types").MonteCarloResult}).__qfTaxModeResult);
  await choice.selectOption("detailed");
  await expect(page.getByTestId("tax-planning-mode")).toContainText("Detailed annual");
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  expect(new URL(page.url()).searchParams.get("taxCalculation")).toBe("detailed");
  const detailed=await page.evaluate(()=>(window as unknown as {__qfTaxModeResult:import("../../src/types").MonteCarloResult}).__qfTaxModeResult);
  expect(detailed.scenario.taxCalculation).toBe("detailed");expect(detailed.provenance.taxModel).toContain("/detailed");
  expect(detailed.provenance.seed).toBe(automatic.provenance.seed);
  expect(Math.abs(detailed.successRate-automatic.successRate)).toBeLessThanOrEqual(1);
  expect(detailed.baselineRecords.map(r=>[r.equityMarketReturn,r.bondMarketReturn,r.inflationRate])).toEqual(
    automatic.baselineRecords.map(r=>[r.equityMarketReturn,r.bondMarketReturn,r.inflationRate]));
  await page.screenshot({path:testInfo.outputPath("tax-planning-setting.png"),fullPage:true});
  await page.reload();await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await expect(page.getByTestId("tax-planning-mode")).toContainText("Detailed annual");
});

const taxPlanUrl = "/?v=16&withdrawalStrategy=amount&retirementAnnualSpending=60000&bondAllocation=0.4&glidepathEnabled=false&currentAge=65&retirementAge=65&deathAge=95&salary=0&contribution401k=0&contributionRoth=0&contributionBrokerage=0&contributionHSA=0&companyMatchRate=0&companyDiscretionaryRate=0&meanReturn=0.07&volatility=0.18&annualFundFee=0.0025&taxableEquityYield=0.015&taxableBondYield=0.04&healthcareEnabled=false&ltcShockEnabled=false";

test("annual tax policies, fund costs and explicit application survive native worker cancellation, export and reload",async({page},testInfo)=>{
  await page.addInitScript(()=>{
    const NativeWorker=window.Worker;
    window.Worker=class extends NativeWorker {
      constructor(url:string|URL,options?:WorkerOptions){super(url,options);this.addEventListener("message",event=>{
        if(event.data.type==="tax_strategy")Object.defineProperty(window,"__qfTaxCheck",{value:event.data.comparison,writable:true,configurable:true});
      });}
    };
  });
  await page.setViewportSize({width:1600,height:1300});
  await page.goto(taxPlanUrl);
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await page.getByRole("tab",{name:"Market",exact:true}).click();
  await expect(page.getByLabel("Annual Fund Costs",{exact:true})).toHaveValue("0.25");
  await page.getByRole("button",{name:"Stress Testing",exact:true}).click();
  await page.getByRole("tab",{name:"Taxes & costs",exact:true}).click();
  await page.getByRole("button",{name:"Compare tax strategies",exact:true}).click();
  await page.getByRole("button",{name:"Cancel tax check",exact:true}).click();
  await expect(page.getByTestId("tax-strategy-results")).toHaveCount(0);
  await page.getByRole("button",{name:"Compare tax strategies",exact:true}).click();
  const table=page.getByTestId("tax-strategy-results");
  await expect(table).toBeVisible({timeout:30000});
  await expect(table.locator("tbody tr")).toHaveCount(7);
  const result=await page.evaluate(()=>(window as unknown as {__qfTaxCheck:import("../../src/engine/taxStrategyContract").TaxStrategyComparison}).__qfTaxCheck);
  expect(result.pathsPerCase).toBe(2000);expect(result.rows).toHaveLength(7);expect(result.sourceScenario.bondAllocation).toBe(.4);
  expect(result.sourceScenario.withdrawalStrategy).toBe("amount");expect(result.sourceScenario.retirementAnnualSpending).toBe(60000);
  expect(result.sourceScenario.taxableEquityYield).toBe(.015);expect(result.sourceScenario.taxableBondYield).toBe(.04);expect(result.sourceScenario.annualFundFee).toBe(.0025);expect(result.rows[1].meanRealPortfolioTax).not.toBe(result.rows[2].meanRealPortfolioTax);
  await writeFile(testInfo.outputPath("tax-strategy-result.json"),JSON.stringify(result));
  await writeFile(testInfo.outputPath("tax-strategy-url.txt"),page.url());
  const downloadPromise=page.waitForEvent("download");
  await page.getByRole("button",{name:"Export tax check",exact:true}).click();
  const download=await downloadPromise;expect(download.suggestedFilename()).toBe("quantumfire-tax-check.json");
  expect(JSON.parse(await readFile((await download.path())!,"utf8"))).toEqual(result);
  await page.screenshot({path:testInfo.outputPath("annual-tax-check.png"),fullPage:true});
  await page.getByRole("button",{name:"Apply Fill the 12% bracket",exact:true}).click();
  await expect(table).toHaveCount(0);
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  let search=new URL(page.url()).searchParams;
  expect(search.get("taxAwareBracketCap")).toBe("50400");expect(search.get("rothConversionEnabled")).toBe("false");expect(search.get("annualFundFee")).toBe("0.0025");
  await page.reload();
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  search=new URL(page.url()).searchParams;expect(search.get("taxAwareBracketCap")).toBe("50400");expect(search.get("rothConversionEnabled")).toBe("false");
  await page.getByRole("tab",{name:"Market",exact:true}).click();
  await expect(page.getByLabel("Annual Fund Costs",{exact:true})).toHaveValue("0.25");
});

test("fund edits and tab switches invalidate a running tax comparison", async ({ page }) => {
  await page.setViewportSize({width:1600,height:1300});
  await page.goto(taxPlanUrl + "&taxAwareBracketFill=true&taxAwareBracketCap=50400&rothConversionEnabled=false");
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await page.getByRole("tab",{name:"Market",exact:true}).click();
  const table=page.getByTestId("tax-strategy-results");
  const costs=page.getByLabel("Annual Fund Costs",{exact:true});await expect(costs).toHaveValue("0.25");
  await page.getByRole("button",{name:"Stress Testing",exact:true}).click();
  await page.getByRole("tab",{name:"Taxes & costs",exact:true}).click();
  await page.getByRole("button",{name:"Compare tax strategies",exact:true}).click();
  await expect(page.getByRole("button",{name:"Cancel tax check",exact:true})).toBeVisible();
  await costs.fill("0.5");await costs.press("Enter");
  await expect(table).toHaveCount(0);
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  expect(new URL(page.url()).searchParams.get("annualFundFee")).toBe("0.005");
  await page.getByRole("button",{name:"Compare tax strategies",exact:true}).click();
  await expect(page.getByRole("button",{name:"Cancel tax check",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Market conditions",exact:true}).click();
  await expect(page.getByRole("button",{name:"Run market check",exact:true})).toBeVisible();
  await page.getByRole("tab",{name:"Taxes & costs",exact:true}).click();await expect(table).toHaveCount(0);
});

test("joint market robustness keeps nonzero bonds and survives cancellation and edits",async({page},testInfo)=>{
  await page.addInitScript(()=>{
    const NativeWorker=window.Worker;
    window.Worker=class extends NativeWorker {
      constructor(url:string|URL,options?:WorkerOptions){super(url,options);this.addEventListener("message",event=>{
        if(event.data.type==="market_robustness")Object.defineProperty(window,"__qfMarketCheck",{value:event.data.comparison,writable:true,configurable:true});
      });}
    };
  });
  await page.goto("/?v=13&bondAllocation=0.4&glidepathEnabled=false&currentAge=65&retirementAge=65&deathAge=95&salary=0&contribution401k=0&contributionRoth=0&contributionBrokerage=0&contributionHSA=0&companyMatchRate=0&companyDiscretionaryRate=0&meanReturn=0.07&volatility=0.18");
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await expect(page.getByTestId("planning-market-model")).toContainText("Joint market + persistent inflation");
  await page.getByRole("button",{name:"Stress Testing",exact:true}).click();
  await page.getByRole("tab",{name:"Market conditions",exact:true}).click();
  await page.getByRole("button",{name:"Run market check",exact:true}).click();
  await page.getByRole("button",{name:"Cancel market check",exact:true}).click();
  await expect(page.getByTestId("market-robustness-results")).toHaveCount(0);
  await page.getByRole("button",{name:"Run market check",exact:true}).click();
  const table=page.getByTestId("market-robustness-results");
  await expect(table).toBeVisible({timeout:20000});
  await expect(table.locator("tbody tr")).toHaveCount(7);
  const result=await page.evaluate(()=>(window as unknown as {__qfMarketCheck:import("../../src/engine/marketRobustnessContract").MarketRobustnessComparison}).__qfMarketCheck);
  expect(result.pathsPerCase).toBe(2000);expect(result.rows).toHaveLength(7);expect(result.modelId).toBe("joint-gaussian-log-cpi-ar1-v1");
  expect(result.rows[4].parameterHash).not.toBe(result.rows[5].parameterHash);
  expect(Math.abs(result.rows[4].p10TerminalWealth-result.rows[5].p10TerminalWealth)+Math.abs(result.rows[4].meanRealShortfall-result.rows[5].meanRealShortfall)).toBeGreaterThan(1);
  await writeFile(testInfo.outputPath("market-robustness-result.json"),JSON.stringify(result));
  await writeFile(testInfo.outputPath("market-robustness-url.txt"),page.url());
  expect(result.sourceScenario.bondAllocation).toBe(.4);
  const downloadPromise=page.waitForEvent("download");
  await page.getByRole("button",{name:"Export market check",exact:true}).click();
  const download=await downloadPromise;
  expect(download.suggestedFilename()).toBe("quantumfire-market-check.json");
  const exported=JSON.parse(await readFile((await download.path())!,"utf8"));
  expect(exported).toEqual(result);
  await page.getByRole("tab",{name:"Market",exact:true}).click();
  await page.getByLabel("Bond Allocation",{exact:true}).fill("60");
  await page.getByLabel("Bond Allocation",{exact:true}).press("Enter");
  await expect(table).toHaveCount(0);
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await page.getByRole("tab",{name:"Allocation & spending",exact:true}).click();
  await expect(page.getByRole("button",{name:"Generate Map",exact:true})).toBeVisible();
});

test("compound-return input converts to canonical arithmetic scenario values",async({page})=>{
  await page.goto("/?v=13&volatility=0.2&meanReturn=0.1");
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await page.getByRole("tab",{name:"Market",exact:true}).click();
  await page.getByLabel("Equity return basis",{exact:true}).selectOption("compound");
  await page.getByLabel("Compound Return",{exact:true}).fill("6");
  await page.getByLabel("Compound Return",{exact:true}).press("Enter");
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  const mean=Number(new URL(page.url()).searchParams.get("meanReturn"));
  expect(mean).toBeCloseTo(1.06*Math.exp(.02)-1,10);
  await expect(page.getByTestId("equity-return-conversion")).toContainText("6.0%");
  await page.reload();
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  expect(Number(new URL(page.url()).searchParams.get("meanReturn"))).toBe(mean);
});

test("Monte Carlo simulation updates when retirement age changes", async ({
  page,
}) => {
  // 1. Navigate to the app (the webServer config ensures 127.0.0.1:3000 is running)
  await page.goto("/");

  // 2. Wait for the initial simulation to render
  const successRateText = page
    .getByText("Mortality-Weighted Success", { exact: true })
    .locator("..")
    .locator("h4");
  await expect(successRateText).toBeVisible({ timeout: 10000 });
  await expect(page.getByTestId("success-sampling-interval")).toContainText("5,000 paths");
  await expect(page.getByTestId("success-sampling-interval")).toContainText("95% Monte Carlo sampling interval");

  // Capture the initial success rate
  const initialRate = await successRateText.textContent();
  expect(initialRate).toContain("%");

  // 3. Find the 'Retirement Age' slider input
  // Since we use a custom slider, we'll locate the number input directly associated with the label
  const retirementAgeInput = page.getByLabel("Retirement Age",{exact:true});

  // 4. Change the retirement age from default (e.g. 55) to 65
  await retirementAgeInput.fill("65");

  // 5. Blurring/pressing Enter triggers the update
  await retirementAgeInput.press("Enter");

  // 6. Verify the success rate changed (retiring 10 years later should improve or at least change the rate)
  // We use a custom expect loop to wait for the web worker to return the new result
  await expect(async () => {
    const newRate = await successRateText.textContent();
    expect(newRate).not.toEqual(initialRate);
  }).toPass({ timeout: 5000 });
});

test("Sensitivity Heatmap displays 49 current scenarios", async ({
  page,
},testInfo) => {
  await page.goto("/?v=16&withdrawalStrategy=percentage&initialWithdrawalRate=0.041");

  // Wait for initial simulation to render
  await expect(
    page.getByText("Mortality-Weighted Success", { exact: true }),
  ).toBeVisible({ timeout: 10000 });

  // Switch to Stress Testing tab
  await page.getByRole("button", { name: "Stress Testing" }).click();

  // Verify 'Generate Map' button is visible and click it
  const generateButton = page.getByRole("button", { name: "Generate Map" });
  await expect(generateButton).toBeVisible();
  await generateButton.click();

  // Wait for the bounded worker to finish and return to 'Generate Map'.
  await expect(generateButton).toHaveText(/Generate Map/i, { timeout: 20000 });

  // Assert all 49 cells (7 withdrawal rates x 7 bond allocations) rendered
  const cells = page.locator('[data-testid="heatmap-cell"]');
  await expect(cells).toHaveCount(49);
  await expect(page.getByTestId("heatmap-spending")).toHaveText(["2.5% WR","3.0% WR","3.5% WR","4.0% WR","4.5% WR","5.0% WR","5.5% WR"]);
  await expect(page.locator(".sensitivity-grid thead th")).toHaveText(["Withdrawal rate","0% bonds","10% bonds","20% bonds","30% bonds","40% bonds","60% bonds","80% bonds"]);
  await page.getByRole("heading",{name:"Strategy sensitivity",exact:true}).scrollIntoViewIfNeeded();
  await page.screenshot({path:testInfo.outputPath("withdrawal-rate-grid.png")});
  await expect(cells.first()).toHaveAttribute("data-simulations", "500");
  await expect(cells.first()).toHaveAttribute("title", /mortality-weighted success/);
  await expect(page.locator('[data-testid="heatmap-cell"][data-pareto="true"]').first()).toBeVisible();
  for(const cell of await cells.all()){
    await expect(cell.locator('[data-field="success"]')).toHaveCount(1);
    expect(await cell.innerText()).not.toMatch(/Δ|–/);
    expect(await cell.getAttribute("title")).not.toMatch(/interval|bounds|change|paired/i);
  }
  const audit=await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21aa"]).analyze();expect(audit.violations).toEqual([]);
  const grid=await cells.evaluateAll(nodes=>nodes.map(node=>({y:parseFloat(node.closest("tr")!.querySelector("th")!.textContent!),value:Number(node.getAttribute("data-value")),pareto:node.getAttribute("data-pareto")==="true"})));
  for(const cell of grid)expect(cell.pareto).toBe(!grid.some(other=>other.y>=cell.y&&other.value>=cell.value&&(other.y>cell.y||other.value>cell.value)));
  // Precision changes invalidate previous estimates before another calculation.
  await page.getByLabel("Map precision").selectOption("2000");
  await expect(cells).toHaveCount(0);
  await page.getByLabel("Map precision").selectOption("500");
  await expect(cells).toHaveCount(0);
  await page.getByLabel("Retirement Age", { exact: true }).fill("65");
  await page.getByLabel("Retirement Age", { exact: true }).press("Enter");
  await expect(cells).toHaveCount(0);
});

test("invalid URL and worker failure exit loading and recover explicitly", async ({ page }) => {
  await page.goto("/?taxable=Infinity");
  await expect(page.locator("main")).toHaveAttribute("data-run-status", "error");
  await expect(page.getByRole("alert").filter({ hasText: "taxable" })).toBeVisible();
  await expect(page.getByText("● Calculating...")).toBeHidden();
  await page.getByRole("button", { name: "Reset defaults", exact: true }).click();
  await expect(page.locator("main")).toHaveAttribute("data-run-status", "ready", { timeout: 15000 });

  const workerScript = (url: URL) =>
    (url.pathname.endsWith("/simulation.worker.ts") && url.searchParams.has("worker_file")) ||
    /\/assets\/simulation\.worker-[\w-]+\.js$/.test(url.pathname);
  await page.route(workerScript, route => route.abort());
  await page.goto("/");
  await expect(page.locator("main")).toHaveAttribute("data-run-status", "error", { timeout: 15000 });
  await expect(page.getByText("No completed simulation.", { exact: false })).toBeVisible();
  await page.unroute(workerScript);
  await page.getByRole("button", { name: "Retry simulation" }).click();
  await expect(page.locator("main")).toHaveAttribute("data-run-status", "ready", { timeout: 15000 });
});

test("draft input does not dispatch and demo/reset each schedule one job", async ({ page }) => {
  let workers = 0;
  // Count submitted simulation jobs, independently of the bounded child pool.
  page.on("worker", worker => { if(worker.url().includes("/simulation.worker"))workers++; });
  await page.goto("/");
  await expect(page.locator("main")).toHaveAttribute("data-run-status", "ready", { timeout: 15000 });
  expect(workers).toBe(1);
  await page.getByLabel("Salary", { exact: true }).focus();
  await page.getByLabel("Salary", { exact: true }).blur();
  await expect(page.getByRole("alert")).toHaveCount(0);
  const retirement = page.getByLabel("Retirement Age", { exact: true });
  await retirement.fill("");
  await retirement.blur();
  await expect(page.getByRole("alert").filter({ hasText: "Enter a finite value" })).toBeVisible();
  expect(workers).toBe(1);
  await retirement.fill("999");
  await retirement.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "Enter a finite value" })).toBeVisible();
  expect(workers).toBe(1);
  await retirement.press("Escape");
  await expect(retirement).toHaveValue("55");
  await page.getByRole("button", { name: "Demo", exact: true }).click();
  await expect(page.locator("main")).toHaveAttribute("data-run-status", "ready", { timeout: 15000 });
  expect(workers).toBe(2);
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(page.locator("main")).toHaveAttribute("data-run-status", "ready", { timeout: 15000 });
  expect(workers).toBe(3);
  await page.getByLabel("Age on December 31", { exact: true }).fill("70");
  await page.getByLabel("Age on December 31", { exact: true }).press("Enter");
  await expect(page.locator("main")).toHaveAttribute("data-run-status", "ready", { timeout: 15000 });
  await expect(retirement).toHaveValue("55");
  expect(workers).toBe(4);
});

test("planning uses the current year and age on December 31 without date or basis questions", async ({ page }) => {
  const year = new Date().getFullYear();
  await page.goto("/?v=8&baseTaxYear=2050&currentAge=65&deathAge=66&taxableBasisRatio=0.9&taxableBasisSource=providedAggregate&taxablePurchaseYear=2049");
  await expect(page.locator("main")).toHaveAttribute("data-run-status", "ready", { timeout: 15000 });
  await expect(page.getByLabel("Opening Tax Year", { exact: true })).toHaveCount(0);
  const age = page.getByLabel("Age on December 31", { exact: true });
  await expect(age).toHaveValue("65");
  await expect(page.getByRole("heading",{name:`Timeline ${year}`,exact:true})).toBeVisible();
  await page.getByText("Plan assumptions & calculation details", {exact:false}).click();
  await page.getByText(`Model assumptions · Opening year ${year} · Birth cohort ${year-65}`, { exact: true }).click();
  await expect(page.getByText(/Assumed aggregate taxable basis: 50.00%/)).toBeVisible();
  await age.fill("66"); await age.press("Enter");
  await expect(page.locator("main")).toHaveAttribute("data-run-status", "ready", { timeout: 15000 });
  await expect(page).toHaveURL(/v=16/);
  await expect(page).not.toHaveURL(/baseTaxYear=|taxableBasisRatio=|taxablePurchaseYear=/);
  await page.getByRole("tab", { name:"Wealth & Savings", exact:true }).click();
  for(const label of ["Opening Brokerage Basis Source","Opening Brokerage Basis","Opening Brokerage Purchase Year","Opening Brokerage Purchase Date"])
    await expect(page.getByLabel(label,{exact:true})).toHaveCount(0);
  await page.getByText("Account Access History",{exact:true}).click();
  await expect(page.getByLabel("Birth month and day are known",{exact:true})).toHaveCount(0);
});

test("cancelling a dispatched large run terminates its worker and permits a fresh run", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("main")).toHaveAttribute("data-run-status", "ready", { timeout: 15000 });
  // Match the coordinator, not a sample worker from a pool. Firefox can
  // announce a worker before its module has installed its message handler.
  const nextWorker = page.waitForEvent("worker", worker => worker.url().includes("/simulation.worker"));
  await page.getByRole("combobox", { name: "Number of Monte Carlo simulations" }).selectOption("40000");
  const worker = await nextWorker;
  const closed = new Promise<void>(resolve => worker.once("close", () => resolve()));
  await expect.poll(() => worker.evaluate(() => typeof self.onmessage)).toBe("function");
  await page.getByRole("button", { name: "Cancel run", exact: true }).click();
  await test.step("Confirm the dispatched simulation worker closed", () => closed);
  await expect(page.locator("main")).toHaveAttribute("data-run-status", "cancelled");
  await expect(page.getByText("Previous result shown. Current inputs are pending.", { exact: true })).toBeVisible();
  await expect(page.getByText("● Calculating...")).toBeHidden();
  await page.getByRole("combobox", { name: "Number of Monte Carlo simulations" }).selectOption("5000");
  await expect(page.locator("main")).toHaveAttribute("data-run-status", "ready", { timeout: 15000 });
  await expect(page.locator("main")).toHaveAttribute("data-result-paths", "5000");
});

const resultFixture = {
  v: "8", accountAccessMode:"historyBased", deferredRolloverAtRetirement:"false", currentAge: "65", retirementAge: "65", deathAge: "68",
  taxable: "0", deferred: "0", roth: "0", hsa: "0", cashBuffer: "100", salary: "60",
  salaryGrowth: "0", socialSecurityMonthly: "0", healthcareEnabled: "false", ltcShockEnabled: "false",
  withdrawalStrategy: "replacement", retirementSpendReplacement: "1",
  meanReturn: "0", volatility: "0", bondMeanReturn: "0", bondVolatility: "0", inflationRate: "0",
  stochasticInflationEnabled: "false", advancedTaxEnabled: "false", taxRateIncome: "0", taxRateCapGains: "0",
  taxDragBrokerage: "0", cashBufferTargetYield: "0", taxAwareBracketFill: "false", rothConversionEnabled: "false",
  cashBufferEnabled: "false", jumpDiffusionEnabled: "false", copulaEnabled: "false",
};

test("retirement summary shows cash income and savings with inflation-adjusted retirement totals",async({page},testInfo)=>{
  const history={...structuredClone(DEFAULT_ACCOUNT_HISTORY),roth:{mode:"documented",firstVerifiedTaxYear:2010,regularContributionBasis:0,conversions:[]}};
  await page.setViewportSize({width:1600,height:1300});
  await page.goto(`/?${new URLSearchParams({...resultFixture,currentAge:"64",deathAge:"67",salary:"0",cashBuffer:"0",roth:"1000000",accountHistory:JSON.stringify(history),
    contribution401k:"0",contributionRoth:"0",contributionHSA:"0",contributionBrokerage:"0",withdrawalStrategy:"amount",retirementAnnualSpending:"60000"})}`);
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  const table=page.getByTestId("retirement-income"),rows=table.locator("tbody tr[data-tax-year]");
  await expect(table.locator("thead th")).toHaveText(["Year / age","From investments","Social Security / pension","Taxes","Spendable income","Savings left"]);
  await expect(rows).toHaveCount(2);await expect(rows.first().locator("th")).toContainText("Age 65");
  await expect(rows.first().locator('[data-field="investmentCash"]')).toHaveText("$60,000");
  await expect(rows.first().locator('[data-field="spendableIncome"]')).toHaveText("$60,000");
  await expect(rows.last().locator('[data-field="savingsLeft"]')).toHaveText("$880,000");
  await expect(page.getByTestId("retirement-investment-withdrawals").locator("h4")).toHaveText("$120k");
  await expect(page.getByTestId("retirement-spendable-income").locator("h4")).toHaveText("$120k");
  await expect(page.getByText("Conservation residual",{exact:true})).toHaveCount(0);
  const pending=page.waitForEvent("download");await page.getByRole("button",{name:"CSV",exact:true}).click();
  const download=await pending;expect(download.suggestedFilename()).toBe("quantumfire_retirement_income.csv");
  const csv=await readFile((await download.path())!,"utf8");expect(csv.split("\r\n")).toHaveLength(3);
  expect(csv).toContain("today's USD");expect(csv).toContain('"60000.00"');expect(csv).not.toContain("conservationResidual");
  await table.scrollIntoViewIfNeeded();await page.screenshot({path:testInfo.outputPath("retirement-summary.png")});
});

test("annual dollar living and healthcare budgets reconcile, map in dollars and survive reload",async({page},testInfo)=>{
  await page.addInitScript(()=>{
    const NativeWorker=window.Worker;
    window.Worker=class extends NativeWorker {
      constructor(url:string|URL,options?:WorkerOptions){super(url,options);this.addEventListener("message",event=>{
        if(event.data.type==="result")Object.defineProperty(window,"__qfBudgetResult",{value:event.data.result,writable:true,configurable:true});
        if(event.data.type==="heatmap")Object.defineProperty(window,"__qfBudgetMap",{value:event.data,writable:true,configurable:true});
      });}
    };
  });
  const history={...structuredClone(DEFAULT_ACCOUNT_HISTORY),roth:{mode:"documented",firstVerifiedTaxYear:2010,regularContributionBasis:0,conversions:[]}};
  await page.setViewportSize({width:1600,height:1300});
  await page.goto(`/?${new URLSearchParams({...resultFixture,v:"15",deathAge:"67",cashBuffer:"0",roth:"1000000",
    accountHistory:JSON.stringify(history),bondAllocation:"0.4",glidepathEnabled:"false",inflationRate:"0.02",
    healthcareEnabled:"true",healthcareAnnualBaseCost:"8000",healthcareInflationRate:"0.04"})}`);
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await page.getByRole("tab",{name:"Strategy",exact:true}).click();
  await page.getByRole("tab",{name:"Annual $",exact:true}).click();
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  const living=page.getByLabel("Annual Living Budget",{exact:true}),health=page.getByLabel("Annual Healthcare Budget",{exact:true});
  await living.fill("64000");
  expect(new URL(page.url()).searchParams.get("retirementAnnualSpending")??"60000").toBe("60000");
  await living.press("Enter");
  await expect(page.getByTestId("retirement-income").locator('[data-field="spendableIncome"]').first()).toHaveText("$72,000");
  await living.fill("60000");await living.press("Enter");
  await health.fill("12000");await health.press("Enter");
  const growth=page.getByLabel("Healthcare Cost Growth",{exact:true});await growth.focus();
  for(let i=0;i<10;i++)await growth.press("ArrowRight");
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  const periods=page.getByTestId("retirement-income").locator("tbody tr[data-tax-year]");
  await expect(periods.first().locator('[data-field="spendableIncome"]')).toHaveText("$72,000");
  await expect(periods.last().locator('[data-field="spendableIncome"]')).toHaveText("$72,353");
  const result=await page.evaluate(()=>(window as unknown as {__qfBudgetResult:import("../../src/types").MonteCarloResult}).__qfBudgetResult);
  expect(result.scenario.withdrawalStrategy).toBe("amount");expect(result.scenario.retirementAnnualSpending).toBe(60000);
  expect(result.baselineRecords[0].fundedConsumption).toBe(72000);expect(result.baselineRecords[1].fundedConsumption).toBe(73800);
  expect(result.baselineRecords.every(r=>Math.abs(r.conservationResidual)<1e-7)).toBe(true);
  await writeFile(testInfo.outputPath("annual-budget-worker-result.json"),JSON.stringify(result));
  await writeFile(testInfo.outputPath("annual-budget-url.txt"),page.url());
  await page.getByRole("button",{name:"Stress Testing",exact:true}).click();
  await expect(page.locator(".sensitivity-policy")).toContainText("Annual living budget");
  await page.getByRole("button",{name:"Generate Map",exact:true}).click();
  await expect(page.getByTestId("heatmap-cell")).toHaveCount(49,{timeout:20000});
  await expect(page.getByTestId("heatmap-cell").first()).toHaveAttribute("title",/\$42\.0k \/ yr/);
  const map=await page.evaluate(()=>(window as unknown as {__qfBudgetMap:import("../../src/engine/workerProtocol").HeatmapResult}).__qfBudgetMap);
  expect(map.metadata.spendingAxis).toBe("amount");expect(map.data[0].y).toBe(42000);
  await writeFile(testInfo.outputPath("annual-budget-map.json"),JSON.stringify(map));
  await page.screenshot({path:testInfo.outputPath("annual-budget.png"),fullPage:true});
  await health.fill("0");await health.press("Enter");
  await expect(page.getByTestId("heatmap-cell")).toHaveCount(0);
  await page.getByRole("button",{name:"Overview",exact:true}).click();
  await expect(periods.first().locator('[data-field="spendableIncome"]')).toHaveText("$60,000");
  await page.reload();await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  const saved=new URL(page.url()).searchParams;
  expect(saved.get("v")).toBe("16");expect(saved.get("withdrawalStrategy")).toBe("amount");
  expect(saved.get("retirementAnnualSpending")??"60000").toBe("60000");expect(saved.get("healthcareEnabled")).toBe("false");
  expect(saved.get("healthcareAnnualBaseCost")).toBe("12000");expect(saved.get("healthcareInflationRate")??"0.05").toBe("0.05");
});

test("native stochastic worker result is retained for headless reproduction",async({page},testInfo)=>{
  // Observe the public worker message without replacing its script or results.
  await page.addInitScript(()=>{
    const NativeWorker=window.Worker;
    window.Worker=class extends NativeWorker {
      constructor(url:string|URL,options?:WorkerOptions) {
        super(url,options);
        this.addEventListener("message",event=>{
          if(event.data.type==="result") Object.defineProperty(window,"__qfCapturedResult",{value:event.data.result,writable:true,configurable:true});
        });
      }
    };
  });
  await page.goto(`/?${new URLSearchParams({...resultFixture,currentAge:"65",retirementAge:"65",deathAge:"75",
    cashBuffer:"0",roth:"500000",salary:"40000",socialSecurityAge:"70",meanReturn:"0.07",volatility:"0.2",
    bondMeanReturn:"0.03",bondVolatility:"0.05",bondAllocation:"0.4",inflationRate:"0.025",
    stochasticInflationEnabled:"true",inflationVolatility:"0.02",glidepathEnabled:"false"})}`);
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  const result=await page.evaluate(()=>(window as unknown as {__qfCapturedResult:import("../../src/types").MonteCarloResult}).__qfCapturedResult);
  expect(result.provenance.simulationsRun).toBe(5000);
  expect(result.provenance.seed).toBe(20261012);
  expect(result.data).toHaveLength(11);
  expect(result.data.at(-1)!.p90).toBeGreaterThan(result.data.at(-1)!.p10);
  await writeFile(testInfo.outputPath("stochastic-worker-result.json"),JSON.stringify(result));
  await page.getByRole("combobox",{name:"Number of Monte Carlo simulations"}).selectOption("10000");
  await expect(page.locator("main")).toHaveAttribute("data-result-paths","10000",{timeout:15000});
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready");
  const parallel=await page.evaluate(()=>(window as unknown as {__qfCapturedResult:import("../../src/types").MonteCarloResult}).__qfCapturedResult);
  expect(parallel.provenance.simulationsRun).toBe(10000);expect(parallel.provenance.seed).toBe(20261012);
  await writeFile(testInfo.outputPath("parallel-worker-result.json"),JSON.stringify(parallel));
});

test("salary-replacement heatmap preserves the selected policy and mortality-weighted frontier",async({page})=>{
  await page.goto(`/?${new URLSearchParams({...resultFixture,currentAge:"55",retirementAge:"60",deathAge:"65",salary:"40000",
    cashBuffer:"0",roth:"500000",socialSecurityAge:"70",withdrawalStrategy:"replacement",retirementSpendReplacement:"0.7",
    spendingPolicy:"guytonKlinger",bondAllocation:"0.4",glidepathEnabled:"true"})}`);
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await page.getByRole("button",{name:"Stress Testing",exact:true}).click();
  await expect(page.locator(".sensitivity-policy")).toHaveText("Salary replacement · Simple Spending Guardrails · glidepath");
  await page.getByRole("button",{name:"Generate Map",exact:true}).click();
  await expect(page.getByTestId("heatmap-cell")).toHaveCount(49,{timeout:20000});
  await expect(page.getByTestId("heatmap-metadata")).toContainText("Mortality-weighted success · 500 paths/cell");
  const manifest=await (await page.request.get("/build-manifest.json")).json();
  await expect(page.getByTestId("heatmap-metadata")).toHaveAttribute("data-build-spec",manifest.identity.buildSpecId);
  await expect(page.getByTestId("heatmap-metadata")).toHaveAttribute("data-calibration-version",manifest.assumptionSpec.id);
  await expect(page.getByTestId("heatmap-metadata")).toHaveAttribute("data-execution-artifact",/simulation\.worker/);
  await expect(page.getByTestId("heatmap-cell").first()).toHaveAttribute("title",/55% salary.*mortality-weighted success/);
  await expect(page.getByTestId("heatmap-cell").first()).toHaveAttribute("data-parameter-hash",/^[0-9a-f]{8}$/);
  await page.getByRole("tab",{name:"Strategy",exact:true}).click();
  await page.getByRole("tab",{name:"Portfolio %",exact:true}).click();
  await expect(page.getByTestId("heatmap-cell")).toHaveCount(0);
  await expect(page.getByTestId("heatmap-metadata")).not.toHaveAttribute("data-build-spec");
});

test("zero-wealth rows, actual path metrics and downloaded ledger remain coherent", async ({ page },testInfo) => {
  const workerScripts:{url:string;bytes:Buffer}[]=[];
  // Capture the bytes before delivering the short-lived worker's entry script.
  // Its target can disappear before response.body() is available after the run.
  await page.route(/\/assets\/simulation\.worker-[^/]+\.js(?:\?.*)?$/,async route=>{
    const response=await route.fetch(),bytes=await response.body();
    workerScripts.push({url:route.request().url(),bytes});await route.fulfill({response,body:bytes});
  });
  await page.goto(`/?${new URLSearchParams(resultFixture)}`);
  await expect(page.locator("main")).toHaveAttribute("data-run-status", "ready", { timeout: 15000 });
  const rows = page.getByTestId("retirement-income").locator("tbody tr[data-tax-year]");
  await expect(rows).toHaveCount(3);
  await expectBaselineCell(page,"last","closingWealth","$0.00");
  await expectBaselineCell(page,"last","shortfall","$60.00");
  await expect(page.getByTestId("success-sampling-interval")).toContainText("Fixed-horizon success 0.0%");
  const weightedHeadline=page.getByText("Mortality-Weighted Success",{exact:true}).locator("..").locator("h4");
  const weightedValue=Number.parseFloat((await weightedHeadline.textContent())!);
  expect(weightedValue).toBeGreaterThan(0);
  expect(weightedValue).toBeLessThan(10);
  await expect(page.getByTestId("results-chart")).toHaveAttribute("data-y-scale","log");
  await expect(page.getByTestId("chart-scale-badge")).toHaveAttribute("title",/Logarithmic Y-axis from \$10\.0; lower values are clipped/);
  // The positive opening and first closing balance remain; depleted years do not
  // become invented positive values or get connected across on a log axis.
  await expect.poll(async()=>((await page.getByTestId("results-chart").locator('.recharts-line-curve[stroke-dasharray="6 4"]').getAttribute("d"))?.match(/L/g) ?? []).length).toBe(1);
  await page.getByRole("button", { name: "Explore a simulated path" }).click();
  await expect(page.getByLabel("Selected terminal percentile")).toBeVisible();
  await expect(page.getByTestId("path-crashes")).toHaveText("0");
  const downloaded = page.waitForEvent("download");
  await page.getByText("More",{exact:true}).click();
  await page.getByRole("button", { name: "Detailed ledger CSV", exact: true }).click();
  const download = await downloaded;
  await download.saveAs(testInfo.outputPath("baseline-ledger.csv"));
  const path = await download.path();
  expect(path).not.toBeNull();
  const csv = await readFile(path!, "utf8");
  const parseRow = (line: string) => {
    const fields: string[] = []; let field = "", quoted = false;
    for (let index = 0; index < line.length; index++) {
      const char = line[index];
      if (char === '"') {
        if (quoted && line[index + 1] === '"') { field += '"'; index++; }
        else quoted = !quoted;
      } else if (char === "," && !quoted) { fields.push(field); field = ""; }
      else field += char;
    }
    fields.push(field); return fields;
  };
  const [headers, ...records] = csv.split("\r\n").map(parseRow);
  expect(records).toHaveLength(4);
  const field = (row: string[], name: string) => row[headers.indexOf(name)];
  expect(records.map(row => Number(field(row, "closingWealth_nominal_usd")))).toEqual([100, 40, 0, 0]);
  expect(records.map(row => Number(field(row, "fundedConsumption_nominal_usd")))).toEqual([0, 60, 40, 0]);
  for (const row of records) {
    expect(Number(field(row, "closingWealth_nominal_usd"))).toBeCloseTo(Number(field(row, "openingWealth_nominal_usd")) + Number(field(row, "investmentGain_nominal_usd")) + Number(field(row, "externalReceipts_nominal_usd")) - Number(field(row, "externalUses_nominal_usd")), 8);
    expect(JSON.parse(field(row, "provenance_json"))).toMatchObject({ schemaVersion: 16, qualification: "provisional" });
    expect(JSON.parse(field(row, "metric_definitions_json"))).toHaveProperty("baselineLedger");
  }
  expect(JSON.parse(field(records[0],"scenario_json"))).toMatchObject({accountAccessMode:"historyBased",currentAge:65,deathAge:68});
  const provenance=JSON.parse(field(records[0],"provenance_json"));
  const manifest=await (await page.request.get("/build-manifest.json")).json();
  expect(provenance.build).toEqual(manifest.identity);
  expect(provenance.simulationsRun).toBe(5000);
  expect(provenance.calibrationVersion).toBe(manifest.assumptionSpec.id);
  expect(manifest.assumptionSpec.qualification).toBe("unqualified");
  await expect(page.locator("main")).toHaveAttribute("data-build-spec",manifest.identity.buildSpecId);
  const canonical=(value:unknown)=>JSON.stringify(value,(_key,item)=>item && typeof item==="object" && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a],[b])=>a<b ? -1 : a>b ? 1 : 0)) : item);
  const sha=(value:string|Buffer)=>"sha256:"+createHash("sha256").update(value).digest("hex");
  expect(sha(canonical(manifest.recipe))).toBe(manifest.identity.buildSpecId);
  expect(sha(canonical(manifest.inputs))).toBe(manifest.identity.sourceDigest);
  expect(sha(canonical(manifest.assumptionSpec))).toBe(manifest.identity.assumptionsDigest);
  if(manifest.identity.context==="production") {
    const asset=manifest.assets.find((item:{path:string})=>item.path===provenance.executionArtifact);
    expect(asset).toBeDefined();
    const response=workerScripts.find(item=>new URL(item.url).pathname.endsWith("/"+asset.path));
    expect(response).toBeDefined();const bytes=response!.bytes;
    expect(bytes.length).toBe(asset.bytes);expect(sha(bytes)).toBe(asset.sha256);
  } else {
    expect(manifest.identity.context).toBe("development");expect(manifest.assets).toEqual([]);
    expect(provenance.executionArtifact).toBe("src/engine/simulation.worker.ts");
  }
});

test("heir assumption changes estate output while gross wealth retains its definition", async ({ page }) => {
  const params = { ...resultFixture, deathAge: "66", deferred: "1000000", cashBuffer: "0", salary: "0", heirTaxRate: "0.2" };
  await page.goto(`/?${new URLSearchParams(params)}`);
  await expect(page.locator("main")).toHaveAttribute("data-run-status", "ready", { timeout: 15000 });
  const estate = page.locator('p:has-text("Median Estimated Estate")').locator("..").locator("h4");
  const gross = page.locator('p:has-text("10th Percentile Gross Wealth")').locator("..").locator("h4");
  await expect(estate).toHaveText("$800k");
  await expect(gross).toHaveText("$1.00M");
  await page.getByRole("tab", { name: "Strategy", exact: true }).click();
  await page.getByLabel("Heir Tax Assumption", { exact: true }).fill("40");
  await page.getByLabel("Heir Tax Assumption", { exact: true }).press("Enter");
  await expect(page.locator("main")).toHaveAttribute("data-run-status", "ready", { timeout: 15000 });
  await expect(estate).toHaveText("$600k");
  await expect(gross).toHaveText("$1.00M");
});

test("history drafts apply once, funded early access includes tax, and explicit legacy mode remains labeled",async({page})=>{
  let workers=0;page.on("worker",worker=>{if(worker.url().includes("/simulation.worker"))workers++;});
  const fixture={...resultFixture,currentAge:"55",retirementAge:"55",deathAge:"56",cashBuffer:"0",deferred:"20000",salary:"10000",taxRateIncome:"0.2"};
  await page.goto(`/?${new URLSearchParams(fixture)}`);
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await expectBaselineCell(page,"last","shortfall","$10,000.00");
  await expectBaselineCell(page,"last","closingWealth","$20,000.00");
  expect(workers).toBe(1);
  await page.getByRole("tab",{name:"Wealth & Savings",exact:true}).click();
  await page.getByText("Account Access History",{exact:true}).click();
  const panel=page.getByTestId("account-access-panel");
  await panel.getByLabel("First verified Roth contribution tax year",{exact:true}).fill("2030");
  await panel.getByRole("button",{name:"Apply account history",exact:true}).click();
  await expect(panel.getByRole("alert")).toContainText("Complete valid history fields");
  expect(workers).toBe(1);
  await panel.getByLabel("First verified Roth contribution tax year",{exact:true}).fill("");
  await panel.getByRole("combobox",{name:"Pretax account type",exact:true}).selectOption("traditionalIRA");
  await panel.getByRole("combobox",{name:"Voluntary distribution availability",exact:true}).selectOption("available");
  await panel.getByLabel("Distribution availability is confirmed by account or plan terms",{exact:true}).check();
  await panel.getByRole("button",{name:"Apply account history",exact:true}).click();
  await expectBaselineCell(page,"last","shortfall","$0.00");
  await expectBaselineCell(page,"last","closingWealth","$8,888.89");
  await expectBaselineCell(page,"last","deferredAdditionalTax","$1,111.11");
  expect(workers).toBe(2);
  await panel.getByRole("combobox",{name:"Account access rules",exact:true}).selectOption("legacyUnqualified");
  await expectBaselineCell(page,"last","closingWealth","$10,000.00");
  await expectBaselineCell(page,"last","deferredAdditionalTax","$0.00");
  await expect(page.getByTestId("account-access-scope")).toContainText("Legacy illustrative access");
  await expect(panel.getByRole("button",{name:"Apply account history",exact:true})).toBeDisabled();
  await panel.getByRole("combobox",{name:"Account access rules",exact:true}).selectOption("historyBased");
  await expectBaselineCell(page,"last","closingWealth","$8,888.89");
  await page.reload();
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await expectBaselineCell(page,"last","closingWealth","$8,888.89");
  const saved=new URL(page.url()).searchParams;
  expect(saved.get("v")).toBe("16");
  expect(JSON.parse(saved.get("accountHistory")!).deferred).toMatchObject({planType:"traditionalIRA",access:"available",accessDocumented:true});
});

test("paid HSA credits survive the editor and reload without becoming nonmedical income",async({page})=>{
  const fixture={...resultFixture,currentAge:"55",retirementAge:"55",deathAge:"56",cashBuffer:"0",hsa:"20000",salary:"10000",taxRateIncome:"0.2"};
  await page.goto(`/?${new URLSearchParams(fixture)}`);
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await expectBaselineCell(page,"last","hsaQualified","$0.00");
  await page.getByRole("tab",{name:"Wealth & Savings",exact:true}).click();
  await page.getByText("Account Access History",{exact:true}).click();
  const panel=page.getByTestId("account-access-panel");
  await panel.getByRole("combobox",{name:"HSA history coverage",exact:true}).selectOption("documented");
  await panel.getByLabel("HSA establishment date",{exact:true}).fill("2010-01-01");
  await panel.getByRole("button",{name:"Add paid HSA expense credit",exact:true}).click();
  await panel.getByLabel("Expense 1 incurred date",{exact:true}).fill("2020-06-01");
  await panel.getByLabel("Expense 1 paid date",{exact:true}).fill("2020-06-15");
  await panel.getByLabel("Expense 1 qualified amount",{exact:true}).fill("5000");
  await panel.getByLabel("Expense 1 qualification is confirmed",{exact:true}).check();
  await panel.getByLabel("Expense 1 occurred after HSA establishment",{exact:true}).check();
  await panel.getByRole("button",{name:"Apply account history",exact:true}).click();
  await expectBaselineCell(page,"last","hsaQualified","$5,000.00");
  await expectBaselineCell(page,"last","hsaNonmedical","$6,250.00");
  await expectBaselineCell(page,"last","hsaAdditionalTax","$1,250.00");
  await expectBaselineCell(page,"last","closingWealth","$8,750.00");
  await page.reload();
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await expectBaselineCell(page,"last","hsaQualified","$5,000.00");
  await expectBaselineCell(page,"last","closingWealth","$8,750.00");
});

test("the bond target applies to every invested account and excludes the cash reserve",async({page})=>{
  const fixture={...resultFixture,v:"5",deathAge:"66",salary:"0",taxable:"1000",deferred:"1000",roth:"1000",hsa:"1000",cashBuffer:"1000",
    bondAllocation:"1",glidepathEnabled:"false",meanReturn:"0.2",bondMeanReturn:"-0.1"};
  await page.goto(`/?${new URLSearchParams(fixture)}`);
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  for(const account of ["deferred","roth","hsa"]) await expectBaselineCell(page,"last",account as "deferred"|"roth"|"hsa","$900.00");
  await expectBaselineCell(page,"last","taxable","$1,800.00");
  await expectBaselineCell(page,"last","cash","$0.00");
  await expectBaselineCell(page,"last","closingWealth","$4,500.00");
  await expectBaselineCell(page,"last","investedBondSharePct","100.00%");
  await expectBaselineCell(page,"last","liquidBondSharePct","100.00%");
  await expect(page.getByText("Imported scenario uses the current calendar year",{exact:false})).toBeVisible();
  await page.getByRole("tab",{name:"Market",exact:true}).click();
  await page.getByLabel("Bond Allocation",{exact:true}).fill("0");
  await page.getByLabel("Bond Allocation",{exact:true}).press("Enter");
  await expectBaselineCell(page,"last","closingWealth","$6,000.00");
  await expect(page).toHaveURL(/v=16/);
  await expect(page).toHaveURL(/accountAccessMode=historyBased/);
  for(const account of ["deferred","roth","hsa"]) await expectBaselineCell(page,"last",account as "deferred"|"roth"|"hsa","$1,200.00");
  await expectBaselineCell(page,"last","taxable","$2,400.00");
  await expectBaselineCell(page,"last","investedBondSharePct","0.00%");
});

test("old purchase dates and basis cannot change long-term planning gains on reload",async({page})=>{
  const fixture={...resultFixture,v:"8",deathAge:"67",salary:"0",taxable:"1000",cashBuffer:"0",
    taxableBasisRatio:"1",taxableBasisSource:"providedAggregate",taxablePurchaseYear:"2050",taxablePurchaseDate:"2050-01-01",
    bondAllocation:"0.5",glidepathEnabled:"false",meanReturn:"0.2",bondMeanReturn:"-0.1",
    taxRateIncome:"0.3",taxRateCapGains:"0.2"};
  await page.goto(`/?${new URLSearchParams(fixture)}`);
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  // Realized gains are sheltered by the automatic single-filer deduction.
  await expectBaselineCell(page,1,"taxLiability","$0.00");
  await expectBaselineCell(page,1,"closingWealth","$1,050.00");
  await page.reload();
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await expectBaselineCell(page,1,"taxLiability","$0.00");
  await page.getByRole("tab",{name:"Wealth & Savings",exact:true}).click();
  await expect(page.getByLabel("Opening Brokerage Purchase Date",{exact:true})).toHaveCount(0);
});

test("a zero-period horizon shows no invented retirement income",async({page})=>{
  await page.goto(`/?${new URLSearchParams({...resultFixture,deathAge:"65",taxable:"1000",cashBuffer:"100",
    salary:"0",bondAllocation:"0.4",glidepathEnabled:"false"})}`);
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  const rows=page.getByTestId("retirement-income").locator("tbody tr[data-tax-year]");
  await expect(rows).toHaveCount(0);
  await expect(page.getByText("No completed retirement years in this plan.")).toBeVisible();
  await expectBaselineCell(page,0,"closingWealth","$1,100.00");
  await expectBaselineCell(page,0,"investedBonds","$440.00");
  await expectBaselineCell(page,0,"investedBondSharePct","40.00%");
  await expectBaselineCell(page,0,"rebalanceTradeDate","");
});

test("automatic deductions, RMDs and zero commissions replace obsolete input overrides",async({page})=>{
  const fixture={...resultFixture,v:"7",deathAge:"66",salary:"89.2",taxable:"1000",cashBuffer:"0",
    taxableBasisRatio:"0",taxableBasisSource:"providedAggregate",taxablePurchaseYear:"2024",
    taxRateCapGains:"0.2",bondAllocation:"0",glidepathEnabled:"false",brokeragePurchaseCostRate:"0.01",brokerageSaleCostRate:"0.01",
    deferredRmdRule:"employerPlanStillWorking",federalTaxVariant:"singleBasic2026",baseTaxBracketIndex:"2"};
  await page.goto(`/?${new URLSearchParams(fixture)}`);
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await expectBaselineCell(page,"last","closingWealth","$910.80");
  await page.getByRole("tab",{name:"Wealth & Savings",exact:true}).click();
  for(const label of ["Brokerage Purchase Cost","Brokerage Sale Cost","Deferred RMD Rule","1959 Cohort RMD Assumption"])
    await expect(page.getByLabel(label,{exact:true})).toHaveCount(0);
  await expect(page.getByTestId("account-planning-assumptions")).toContainText("RMDs follow your birth cohort");
  await expectBaselineCell(page,"last","brokerageTradingCost","$0.00");
  await expectBaselineCell(page,"last","fundedConsumption","$89.20");
  await expectBaselineCell(page,"last","portfolioTax","$0.00");
  await expectBaselineCell(page,"last","externalUses","$89.20");
  await page.getByRole("tab",{name:"Strategy",exact:true}).click();
  await expect(page.getByTestId("federal-tax-assumptions")).toContainText("Standard deduction and eligible age deductions are automatic");
  for(const label of ["Federal Deduction Variant","Opening Bracket Index","Effective Income Tax","LT Capital Gains Rate"])
    await expect(page.getByLabel(label,{exact:true})).toHaveCount(0);
  await page.reload();await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await expectBaselineCell(page,"last","closingWealth","$910.80");
  const downloaded=page.waitForEvent("download");await page.getByText("More",{exact:true}).click();await page.getByRole("button",{name:"Detailed ledger CSV",exact:true}).click();
  const download=await downloaded,csv=await readFile((await download.path())!,"utf8");
  expect(csv).toContain('"brokerageTradingCost_nominal_usd"');
  expect(csv).toContain('""brokeragePurchaseCostRate"":0');expect(csv).toContain('""brokerageSaleCostRate"":0');
  expect(csv).toContain('""federalTaxVariant"":""singleAge2026""');
  expect(csv).toContain('""deferredRmdRule"":""ageBased""');
  await page.goto(`/?${new URLSearchParams({...fixture,v:"8",currentAge:"60",retirementAge:"65",deathAge:"61",salary:"100000",
    taxable:"0",contribution401k:"0",contributionRoth:"0",contributionHSA:"0",contributionBrokerage:"1010",
    companyMatchRate:"0",companyDiscretionaryRate:"0",brokeragePurchaseCostRate:"0.01",brokerageSaleCostRate:"0.01"})}`);
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await expectBaselineCell(page,"last","contributions","$1,010.00");
  await expectBaselineCell(page,"last","brokerageTradingCost","$0.00");
  await expectBaselineCell(page,"last","closingWealth","$1,010.00");
});

test("logarithmic scale renders confidence bands reaching zero and survives band toggles",async({page},testInfo)=>{
  await page.goto("/?v=12&accountAccessMode=historyBased");
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  const chart=page.getByTestId("results-chart");
  const baselineCurve=chart.locator('.recharts-line-curve[stroke-dasharray="6 4"]');
  await expect(chart).toHaveAttribute("data-y-scale","log");
  await expect(chart.locator(".recharts-yAxis .recharts-cartesian-axis-tick-value").first()).toHaveText("$100k");
  // Keep the bands visible: the lower tail reaches zero in this scenario.
  const linearButton=page.getByRole("button",{name:"Switch to Linear Scale"});
  await linearButton.click();
  await expect(chart).toHaveAttribute("data-y-scale","linear");
  const controlPosition=()=>page.getByTestId("chart-controls").evaluate(el=>{
    const box=el.getBoundingClientRect(),chartBox=el.closest('[data-testid="results-chart"]')!.getBoundingClientRect();
    return {x:box.x-chartBox.x,y:box.y-chartBox.y,width:box.width,height:box.height};
  });
  const controlsBefore=await controlPosition();
  const ticks=chart.locator(".recharts-yAxis .recharts-cartesian-axis-tick-value");
  const before=(await ticks.allTextContents()).join("|");
  await page.getByRole("button",{name:"Switch to Logarithmic Scale"}).click();
  await expect(chart).toHaveAttribute("data-y-scale","log");
  await expect(page.getByRole("button",{name:"Switch to Linear Scale"})).toHaveAttribute("aria-pressed","true");
  await expect(page.getByTestId("chart-scale-badge")).toHaveAttribute("title",/Logarithmic Y-axis from \$100k; lower values are clipped/);
  expect(await controlPosition()).toEqual(controlsBefore);
  await expect(chart.locator(".recharts-area-area")).toHaveCount(1);
  await expect(chart.getByText("10th–90th percentile",{exact:true})).toBeVisible();
  await expect.poll(async()=>(await ticks.allTextContents()).join("|")).not.toBe(before);
  for(const path of await chart.locator(".recharts-line-curve,.recharts-area-curve").all())
    expect(await path.getAttribute("d")).not.toMatch(/NaN|Infinity/);
  // Wait for all 56 annual boundary points, not an in-progress reveal frame.
  await expect.poll(async()=>((await baselineCurve.getAttribute("d"))?.match(/L/g) ?? []).length).toBe(55);
  await expect(baselineCurve).toHaveAttribute("stroke-dasharray","6 4");
  await page.mouse.move(0,0);
  // Capture the full plot, outside the scrolling overview's viewport clipping.
  await page.getByRole("button",{name:"Maximize chart",exact:true}).click();
  await expect.poll(async()=>(await chart.locator("svg.recharts-surface").boundingBox())?.height ?? 0).toBeGreaterThan(400);
  await page.mouse.move(0,0);
  await chart.screenshot({path:testInfo.outputPath("log-axis-with-bands.png")});
  // Use SVG plot coordinates: WebKit misreports bounding boxes for tick text.
  // ResizeObserver can also replace the plot after the full-screen transition.
  await expect.poll(async()=>{
    const point=await chart.locator("svg.recharts-surface").evaluate((svg:SVGSVGElement)=>{
      const clip=svg.querySelector("clipPath rect"),box=svg.getBoundingClientRect(),view=svg.viewBox.baseVal;
      if(!clip || !view.width || !view.height) return null;
      return {x:box.x+(Number(clip.getAttribute("x"))+Number(clip.getAttribute("width"))-2-view.x)/view.width*box.width,
        y:box.y+(Number(clip.getAttribute("y"))+Number(clip.getAttribute("height"))/2-view.y)/view.height*box.height};
    });
    if(!point) return false;
    await page.mouse.move(point.x,point.y);
    return page.getByTestId("tooltip-outer-band").isVisible();
  }).toBe(true);
  await expect(page.getByTestId("tooltip-outer-band")).toContainText("10th–90th percentile");
  await expect(page.getByTestId("tooltip-outer-band").getByText("$0",{exact:true})).toBeVisible();
  await expect(page.getByTestId("tooltip-inner-band")).toHaveCount(0);
  await page.getByRole("button",{name:"Minimize chart",exact:true}).click();
  await page.getByRole("button",{name:"Hide outcome range"}).click();
  await expect(chart).toHaveAttribute("data-y-scale","log");
  await expect(chart.locator(".recharts-area-area")).toHaveCount(0);
  await page.getByRole("button",{name:"Show outcome range"}).click();
  await expect(chart).toHaveAttribute("data-y-scale","log");
  await expect(chart.locator(".recharts-area-area")).toHaveCount(1);
  await page.getByRole("button",{name:"Switch to Linear Scale"}).click();
  await expect(chart).toHaveAttribute("data-y-scale","linear");
  await expect.poll(async()=>(await ticks.allTextContents()).join("|")).toBe(before);
  await expect(page.getByTestId("chart-scale-badge")).toBeHidden();
});

test("equal compounded gains have equal log-axis distances with confidence bands",async({page})=>{
  await page.goto(`/?${new URLSearchParams({...resultFixture,currentAge:"60",retirementAge:"65",deathAge:"64",salary:"0",
    cashBuffer:"0",roth:"1000000",socialSecurityAge:"70",meanReturn:"0.1",bondAllocation:"0",
    contribution401k:"0",contributionRoth:"0",contributionHSA:"0",contributionBrokerage:"0",
    companyMatchRate:"0",companyDiscretionaryRate:"0",glidepathEnabled:"false"})}`);
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  const chart=page.getByTestId("results-chart");
  await expect(chart).toHaveAttribute("data-y-scale","log");
  await expect(page.getByTestId("chart-scale-badge")).toHaveAttribute("title","Logarithmic Y-axis from $100k");
  await expect(chart.locator(".recharts-area-area")).toHaveCount(1);
  const coordinates=async()=>{
    const path=await chart.locator('.recharts-line-curve[stroke-dasharray="6 4"]').getAttribute("d");
    return [...(path ?? "").matchAll(/[ML]([\d.e+-]+),([\d.e+-]+)/g)].map(match=>Number(match[2]));
  };
  await expect.poll(async()=>(await coordinates()).length).toBe(5);
  await expect.poll(async()=>{
    const ys=await coordinates(),steps=ys.slice(1).map((y,i)=>ys[i]-y);
    return Math.max(...steps)-Math.min(...steps);
  }).toBeLessThan(0.005);
  expect((await coordinates())[0]-(await coordinates())[4]).toBeGreaterThan(20);
  await page.goto(`/?${new URLSearchParams({...resultFixture,currentAge:"60",retirementAge:"65",deathAge:"60",cashBuffer:"0"})}`);
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await expect(page.getByRole("button",{name:"Logarithmic scale requires wealth of at least $1",exact:true})).toBeDisabled();
  await expect(chart).toHaveAttribute("data-y-scale","linear");
});

test("personal defaults and one Social Security claiming input persist across reloads",async({page})=>{
  await page.goto("/?v=12&accountAccessMode=historyBased");
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await page.getByRole("tab",{name:"Life & Income",exact:true}).click();
  await expect(page.getByLabel("Age on December 31",{exact:true})).toHaveValue("40");
  await expect(page.getByLabel("Salary",{exact:true})).toHaveValue("183652");
  await expect(page.getByLabel("Salary Growth",{exact:true})).toHaveValue("3.75");
  await page.getByRole("tab",{name:"Wealth & Savings",exact:true}).click();
  for(const [label,value] of [["Roth IRA Balance","211500"],["401k Balance","612600"],["Brokerage Balance","403500"],["HSA Balance","15000"]])
    await expect(page.getByLabel(label,{exact:true})).toHaveValue(value);
  await expectBaselineCell(page,0,"openingWealth","$1,242,600.00");
  await page.getByRole("tab",{name:"Life & Income",exact:true}).click();
  for(const label of ["Expected SS Benefit","Social Security Benefit Basis"]) await expect(page.getByLabel(label,{exact:true})).toHaveCount(0);
  const claim=page.getByLabel("Start Social Security At Age",{exact:true});
  await expect(claim).toHaveValue("67");
  const initial=await page.getByTestId("social-security-estimate").innerText();
  await claim.fill("70");await claim.press("Enter");
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await expect(page.getByTestId("social-security-estimate")).toContainText("at 70");
  expect(await page.getByTestId("social-security-estimate").innerText()).not.toBe(initial);
  await expect(page).toHaveURL(/socialSecurityAge=70/);
  await page.reload();
  await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});
  await page.getByRole("tab",{name:"Life & Income",exact:true}).click();
  await expect(claim).toHaveValue("70");
  await expect(page.getByLabel("Salary Growth",{exact:true})).toHaveValue("3.75");
});
