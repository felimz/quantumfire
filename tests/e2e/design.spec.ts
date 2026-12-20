import {test,expect,type Page} from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test.use({reducedMotion:"reduce"});
async function ready(page:Page){await expect(page.locator("main")).toHaveAttribute("data-run-status","ready",{timeout:15000});await page.evaluate(()=>document.fonts.ready);}
async function accessible(page:Page){
  const audit=await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21aa"]).analyze();
  expect(audit.violations.map(v=>({id:v.id,impact:v.impact,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))}))).toEqual([]);
}

test("redesigned desktop preserves accessible navigation, financial detail and the annual-income shortcut",async({page},testInfo)=>{
  test.setTimeout(60000);
  await page.setViewportSize({width:1440,height:1000});await page.goto("/");await ready(page);
  await expect(page.getByRole("heading",{name:"Retirement outlook"})).toBeVisible();
  await expect(page.getByTestId("retirement-investment-withdrawals")).toContainText("Before tax · today’s dollars");
  await expect(page.getByRole("region",{name:"Retirement income totals"})).not.toContainText(/lifetime/i);
  const graph=await page.getByTestId("results-chart").boundingBox();expect(graph!.y).toBeLessThan(310);expect(graph!.y+graph!.height).toBeLessThan(1000);
  const chart=page.getByTestId("results-chart");
  const baselineColor=await chart.locator('[data-series="baseline"]').evaluate(el=>getComputedStyle(el).borderTopColor);
  await expect(chart.locator('.recharts-line-curve[stroke-dasharray="6 4"]')).toHaveCSS("stroke",baselineColor);
  const medianColor=await chart.locator('[data-series="median"]').evaluate(el=>getComputedStyle(el).borderTopColor);
  expect(medianColor).not.toBe(baselineColor);
  await expect(chart.locator(`.recharts-line-curve:not([stroke-dasharray])`)).toHaveCSS("stroke",medianColor);
  await accessible(page);await page.screenshot({path:testInfo.outputPath("desktop-outlook.png")});
  await page.setViewportSize({width:1280,height:720});
  await expect(page.getByRole("heading",{name:"Social Security",exact:true})).toBeInViewport();
  const compactGraph=await page.getByTestId("results-chart").boundingBox();expect(compactGraph!.height).toBeGreaterThanOrEqual(390);expect(compactGraph!.y+compactGraph!.height).toBeLessThanOrEqual(720);
  await page.screenshot({path:testInfo.outputPath("compact-desktop-outlook.png")});
  await page.setViewportSize({width:1440,height:1000});
  const life=page.getByRole("tab",{name:"Life & Income",exact:true});await life.focus();await life.press("ArrowRight");
  await expect(page.getByRole("tab",{name:"Wealth & Savings",exact:true})).toBeFocused();
  await expect(page.getByRole("tab",{name:"Wealth & Savings",exact:true})).toHaveAttribute("aria-selected","true");
  await accessible(page);
  await page.getByRole("tab",{name:"Strategy",exact:true}).click();await accessible(page);
  await page.getByRole("tab",{name:"Market",exact:true}).click();await accessible(page);
  await life.click();const help=page.getByRole("button",{name:"About Retirement Age",exact:true});await help.focus();
  await expect(page.getByRole("tooltip")).toContainText("First retired age");await help.press("Escape");await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.getByRole("button",{name:"See your annual income",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Your retirement income",exact:true})).toBeInViewport();
  await expect(page.locator("header.app-header")).toBeInViewport();expect(await page.evaluate(()=>window.scrollY)).toBe(0);
  await page.screenshot({path:testInfo.outputPath("desktop-annual-income.png")});
  const assumptions=page.locator("details.plan-assumptions");await expect(assumptions).not.toHaveAttribute("open");
  await assumptions.locator(":scope > summary").click();await expect(page.getByTestId("success-sampling-interval")).toBeVisible();await accessible(page);
  await page.getByRole("button",{name:"Cash Flow & Taxes",exact:true}).click();await accessible(page);
  await page.getByRole("button",{name:"Stress Testing",exact:true}).click();await accessible(page);
});

test("phone and tablet layouts retain income, contained tables and a keyboard-safe plan drawer",async({page},testInfo)=>{
  test.setTimeout(60000);
  await page.setViewportSize({width:390,height:844});await page.goto("/");await ready(page);
  const withinViewport=async()=>expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  await withinViewport();await expect(page.getByRole("combobox",{name:"Number of Monte Carlo simulations"})).toBeVisible();
  await expect(page.getByTestId("retirement-investment-withdrawals")).toBeVisible();await accessible(page);
  await page.screenshot({path:testInfo.outputPath("phone-outlook.png")});
  const edit=page.getByRole("button",{name:"Edit plan",exact:true});await edit.click();
  const drawer=page.getByRole("dialog",{name:"Your plan."});await expect(drawer).toBeVisible();
  await expect(page.getByRole("button",{name:"Close plan",exact:true})).toBeFocused();
  expect(await page.locator(".outlook-workspace").evaluate((el:HTMLElement)=>el.inert)).toBe(true);
  await page.keyboard.press("Shift+Tab");await expect(page.getByRole("button",{name:"View my outlook",exact:true})).toBeFocused();
  await page.keyboard.press("Tab");await expect(page.getByRole("button",{name:"Close plan",exact:true})).toBeFocused();
  await accessible(page);await page.screenshot({path:testInfo.outputPath("phone-plan-editor.png")});
  await page.getByLabel("Retirement Age",{exact:true}).fill("56");await page.getByLabel("Retirement Age",{exact:true}).press("Enter");await ready(page);
  await page.keyboard.press("Escape");await expect(drawer).toHaveCount(0);await expect(edit).toBeFocused();
  expect(await page.locator(".outlook-workspace").evaluate((el:HTMLElement)=>el.inert)).toBe(false);
  await page.getByRole("button",{name:"See your annual income",exact:true}).click();await withinViewport();
  const scroll=page.getByRole("region",{name:"Annual retirement income table, scroll horizontally for all columns"});
  expect(await scroll.evaluate(el=>el.scrollWidth>el.clientWidth)).toBe(true);await scroll.focus();await page.keyboard.press("ArrowRight");
  await expect.poll(()=>scroll.evaluate(el=>el.scrollLeft)).toBeGreaterThan(0);
  await page.screenshot({path:testInfo.outputPath("phone-annual-income.png")});
  for(const width of [360,768]){
    await page.setViewportSize({width,height:1024});await withinViewport();await expect(edit).toBeVisible();
    await page.getByRole("button",{name:"Overview",exact:true}).click();await accessible(page);
    if(width===768)await page.screenshot({path:testInfo.outputPath("tablet-outlook.png")});
  }
});
