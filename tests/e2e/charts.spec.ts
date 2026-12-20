import {test,expect,type Page,type Locator} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
test.use({reducedMotion:'no-preference',hasTouch:true});
async function ready(page:Page){
 await expect(page.locator('main')).toHaveAttribute('data-run-status','ready',{timeout:15000});
 await page.evaluate(()=>document.fonts.ready);
}
async function settledPlot(frame:Locator){
 const svg=frame.locator('svg.recharts-surface');
 if(!await svg.count())return;
 await expect.poll(()=>svg.evaluate((el:SVGSVGElement)=>{
  const r=el.getBoundingClientRect(),v=el.viewBox.baseVal;
  return Math.abs(r.width-v.width)<1&&Math.abs(r.height-v.height)<1;
 })).toBe(true);
}
async function modalRoundTrip(page:Page,frame:Locator){
 const open=frame.getByRole('button',{name:'Maximize chart',exact:true});
 await open.focus();await open.press('Enter');
 await expect(frame).toHaveAttribute('role','dialog');await expect(frame).toHaveAttribute('aria-modal','true');
 await settledPlot(frame);
 const controls=frame.locator('button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href],[tabindex="0"]').filter({visible:true});
 await controls.first().focus();await page.keyboard.press('Shift+Tab');await expect(controls.last()).toBeFocused();
 await page.keyboard.press('Tab');await expect(controls.first()).toBeFocused();
 const audit=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();
 expect(audit.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)}))).toEqual([]);
 await page.keyboard.press('Escape');await expect(frame).not.toHaveAttribute('aria-modal','true');await expect(open).toBeFocused();
 await settledPlot(frame);
}
test('axes stay aligned and retain small opening balances and edge retirement labels',async({page},testInfo)=>{
 await page.setViewportSize({width:1440,height:1000});await page.goto('/');await ready(page);
 const chart=page.getByTestId('results-chart');await settledPlot(chart);
 const coordinates=await chart.evaluate(el=>({
  grid:[...el.querySelectorAll('.recharts-cartesian-grid-horizontal line')].map(e=>Number(e.getAttribute('y1'))),
  ticks:[...el.querySelectorAll('.recharts-yAxis .recharts-cartesian-axis-tick-value')].map(e=>Number(e.getAttribute('y'))),
 }));
 expect(coordinates.grid.length).toBe(coordinates.ticks.length);
 expect(coordinates.grid.every(y=>coordinates.ticks.some(t=>Math.abs(t-y)<.01))).toBe(true);
 expect(new Set(coordinates.grid).size).toBe(coordinates.grid.length);
 // Axis-aligned SVG strokes have a zero-width or zero-height bounding box in some browsers.
 for(const axis of ['xAxis','yAxis']){
  const tick=chart.locator(`.recharts-${axis} .recharts-cartesian-axis-tick-line`).first();
  expect(await tick.evaluate((line:SVGLineElement)=>{const style=getComputedStyle(line);return line.getTotalLength()===4&&style.stroke!=='none'&&Number.parseFloat(style.strokeWidth)>0&&style.visibility==='visible';})).toBe(true);
 }
 for(const view of ['linear projection','Accounts']){
  if(view==='linear projection')await chart.getByRole('button',{name:'Switch to Linear Scale'}).click();
  else await chart.getByRole('button',{name:view,exact:true}).click();
  await expect.poll(async()=>{
   const ys=await chart.locator('.recharts-yAxis .recharts-cartesian-axis-tick-value').evaluateAll(ticks=>ticks.map(el=>Number(el.getAttribute('y'))).sort((a,b)=>a-b));
   if(ys.length<3)return Infinity;
   const steps=ys.slice(1).map((y,i)=>y-ys[i]);return Math.max(...steps)-Math.min(...steps);
  }).toBeLessThan(1);
 }
 await page.goto('/?v=16&taxable=0&deferred=0&roth=20000&hsa=0&cashBuffer=0');await ready(page);
 await expect(chart.locator('.recharts-yAxis .recharts-cartesian-axis-tick-value').first()).toHaveText('$10k');
 await expect.poll(async()=>((await chart.locator('.recharts-line-curve[stroke-dasharray="6 4"]').getAttribute('d'))?.match(/L/g)||[]).length).toBe(55);
 await page.goto('/?v=16&currentAge=65&retirementAge=70&deathAge=70&salary=0');await ready(page);await settledPlot(chart);
 const label=chart.locator('.recharts-reference-line text');await expect(label).toContainText('Retire · 70');
 expect(await label.evaluate((el:SVGGraphicsElement)=>{const b=el.getBBox(),v=el.ownerSVGElement!.viewBox.baseVal;return b.x>=0&&b.x+b.width<=v.width+1;})).toBe(true);
 await chart.screenshot({path:testInfo.outputPath('retirement-at-edge.png')});
});
test('all chart fullscreen views contain focus, preserve selections and return to their controls',async({page})=>{
 test.setTimeout(90000);await page.setViewportSize({width:1440,height:1000});await page.goto('/');await ready(page);
 const chart=page.getByTestId('results-chart');await chart.getByRole('button',{name:'Explore a simulated path',exact:true}).click();
 await chart.getByLabel('Selected terminal percentile').focus();await chart.getByLabel('Selected terminal percentile').press('ArrowRight');await modalRoundTrip(page,chart);
 await expect(chart.getByLabel('Selected terminal percentile')).toHaveValue('51');
 await page.getByRole('button',{name:'Cash Flow & Taxes',exact:true}).click();
 await modalRoundTrip(page,page.getByTestId('tax-chart'));
 await page.getByRole('button',{name:'Stress Testing',exact:true}).click();await page.getByRole('button',{name:'Generate Map',exact:true}).click();
 await expect(page.getByTestId('heatmap-cell')).toHaveCount(49,{timeout:20000});
 const values=await page.getByTestId('heatmap-cell').allTextContents();
 await modalRoundTrip(page,page.getByTestId('heatmap-metadata'));
 expect(await page.getByTestId('heatmap-cell').allTextContents()).toEqual(values);
 await expect(page.locator('main')).toHaveAttribute('data-run-status','ready');
});
test('responsive charts keep usable plots, distinct legends and immediate tooltips without restarting the simulation',async({page},testInfo)=>{
 test.setTimeout(60000);await page.setViewportSize({width:390,height:844});await page.goto('/');await ready(page);
 let extraWorkers=0;page.on('worker',()=>extraWorkers++);
 for(const width of [320,390,768,1000]){
  await page.setViewportSize({width,height:width<640?844:1000});
  for(const view of ['Overview','Cash Flow & Taxes']){
   await page.getByRole('button',{name:view,exact:true}).click();
   const frame=page.getByTestId(view==='Overview'?'results-chart':'tax-chart');await settledPlot(frame);
   const plot=await frame.locator('clipPath rect').first().getAttribute('width');expect(Number(plot)).toBeGreaterThanOrEqual(160);
   const labels=await frame.locator('.recharts-xAxis .recharts-cartesian-axis-tick-value').evaluateAll(elements=>elements.map(el=>{const b=(el as unknown as SVGGraphicsElement).getBBox();return {x:b.x,width:b.width};}).sort((a,b)=>a.x-b.x));
   for(let i=1;i<labels.length;i++)expect(labels[i].x-labels[i-1].x-labels[i-1].width).toBeGreaterThanOrEqual(4);
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
   await expect(frame.locator('animate,animateTransform,filter')).toHaveCount(0);
   if(width===320){
    await frame.locator('svg.recharts-surface').focus();await page.keyboard.press('ArrowRight');
    const tooltip=frame.locator('.recharts-tooltip-wrapper');await expect(tooltip).toBeVisible();
    const fits=await tooltip.evaluate(el=>{const r=el.getBoundingClientRect(),frame=el.closest('[data-testid="results-chart"],[data-testid="tax-chart"]')!.getBoundingClientRect();return r.left>=frame.left-1&&r.right<=frame.right+1;});
    expect(fits).toBe(true);await page.mouse.move(0,0);
   }
   if(width===390)await frame.screenshot({path:testInfo.outputPath(view==='Overview'?'phone-projection.png':'phone-tax.png')});
  }
 }
 const tax=page.getByTestId('tax-chart');await tax.locator('svg.recharts-surface').focus();await page.keyboard.press('ArrowRight');
 await expect(tax.locator('.recharts-tooltip-wrapper')).toContainText('Annual withdrawal:');
 await expect(tax.locator('.recharts-tooltip-wrapper')).toHaveCSS('transition-duration','0s');
 await expect(tax.getByLabel('Tax chart legend')).toContainText('Marginal rate');
 await expect(tax.getByLabel('Tax chart legend')).toContainText('Effective rate');
 await page.getByRole('button',{name:'Overview',exact:true}).click();
 const chart=page.getByTestId('results-chart');await chart.getByRole('button',{name:'Explore a simulated path',exact:true}).click();
 await page.setViewportSize({width:320,height:844});await settledPlot(chart);
 expect(await chart.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
 await chart.screenshot({path:testInfo.outputPath('phone-selected-path.png')});
 expect(extraWorkers).toBe(0);await expect(page.locator('main')).toHaveAttribute('data-run-status','ready');
});
