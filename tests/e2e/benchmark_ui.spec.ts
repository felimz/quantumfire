import { test, expect } from "@playwright/test";
import {writeFile} from "node:fs/promises";

test("UI Benchmark for Simulation Runs", async ({ page },testInfo) => {
  test.setTimeout(120000);
  await page.addInitScript(()=>{
    const NativeWorker=window.Worker;
    window.Worker=class extends NativeWorker {
      constructor(url:string|URL,options?:WorkerOptions){super(url,options);this.addEventListener("message",event=>{
        if(event.data.type==="result")Object.defineProperty(window,"__qfDetailedResult",{value:event.data.result,writable:true,configurable:true});
      });}
    };
  });
  await page.goto("/?v=16&withdrawalStrategy=amount&retirementAnnualSpending=60000&bondAllocation=0.4&annualFundFee=0.0025&taxableEquityYield=0.015&taxableBondYield=0.04");
  await expect(page.locator("main")).toHaveAttribute("data-run-status", "ready", { timeout: 15000 });
  const precision=page.getByRole("combobox",{name:"Number of Monte Carlo simulations"});
  await expect(precision.locator("option")).toHaveText(["5,000 · Preview","10,000","20,000","40,000 · Detailed"]);

  // Make every measured selection a real change, including the 5,000-path default.
  await page.getByRole("combobox", { name: "Number of Monte Carlo simulations" }).selectOption("10000");
  await expect(page.locator("main")).toHaveAttribute("data-result-paths", "10000", { timeout: 15000 });
  await expect(page.locator("main")).toHaveAttribute("data-run-status", "ready");

  const runs = ["5000", "10000", "20000", "40000"];
  const results: { runs: string; timeMs: number }[] = [];

  for (const count of runs) {
    console.log(`Starting UI run: ${count} paths`);
    const startTime = performance.now();
    await page
      .getByRole("combobox", { name: "Number of Monte Carlo simulations" })
      .selectOption(count);

    // Measure from the actual user action, including debounce and rendering.
    await expect(page.getByTestId("simulation-progress")).toBeVisible({
      timeout: 5000,
    });

    // Wait for the indicator to disappear, which means the simulation logic is completely done
    // and the DOM has received the new state
    await expect(page.getByTestId("simulation-progress")).toBeHidden({
      timeout: 45000,
    });
    await expect(page.locator("main")).toHaveAttribute("data-run-status", "ready");
    await expect(page.locator("main")).toHaveAttribute("data-result-paths", count);
    const endTime = performance.now();

    const timeMs = endTime - startTime;
    results.push({ runs: count, timeMs });
    expect(timeMs).toBeLessThan(45000);
    console.log(`Completed UI run: ${count} paths in ${(timeMs / 1000).toFixed(2)}s`);
  }

  console.log("\n\n=== UI SIMULATION BENCHMARK PLOT ===");
  console.log("Runs\t\tUI Time (s)\tChart");
  console.log("--------------------------------------------------");
  const maxTime = Math.max(...results.map((r) => r.timeMs));
  const MAX_BAR_WIDTH = 40;

  for (const result of results) {
    const width = Math.round((result.timeMs / maxTime) * MAX_BAR_WIDTH);
    const bar = "█".repeat(width || 1);
    const runStr = Number(result.runs).toLocaleString().padEnd(10, " ");
    const timeStr = (result.timeMs / 1000).toFixed(2).padEnd(10, " ");
    console.log(`${runStr}\t${timeStr}\t| ${bar}`);
  }
  console.log("--------------------------------------------------\n");
  const result=await page.evaluate(()=>(window as unknown as {__qfDetailedResult:import("../../src/types").MonteCarloResult}).__qfDetailedResult);
  expect(result.simulationsRun).toBe(40000);expect(result.scenario.withdrawalStrategy).toBe("amount");
  expect(result.scenario.bondAllocation).toBe(.4);expect(result.scenario.annualFundFee).toBe(.0025);
  expect(result.scenario.taxableEquityYield).toBe(.015);expect(result.scenario.taxableBondYield).toBe(.04);
  await writeFile(testInfo.outputPath("heavy-worker-result.json"),JSON.stringify(result));
  await writeFile(testInfo.outputPath("heavy-worker-timings.json"),JSON.stringify(results));
  await page.screenshot({path:testInfo.outputPath("detailed-tax-aware-plan.png"),fullPage:true});
});
