import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

mkdirSync('artifacts', { recursive: true });

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text());
});
page.on('pageerror', (error) => errors.push(`PAGEERROR: ${error.message}`));

await page.goto('http://localhost:5173', { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.__rekha), null, { timeout: 15000 });
await page.waitForTimeout(1200);

const count = () => page.evaluate(() => window.__rekha.draw.drawings().length);
const active = () => page.evaluate(() => window.__rekha.draw.activeTool());
const clear = () => page.evaluate(() => window.__rekha.draw.clear());

async function clickTool(id) {
  await page.locator(`.tool-rail [data-tool="${id}"]`).click();
  await page.waitForTimeout(120);
}

async function clickPoint(x, y) {
  await page.mouse.click(x, y);
  await page.waitForTimeout(220);
}

async function stroke(x1, y1, x2, y2) {
  await page.mouse.move(x1, y1);
  await page.mouse.down();
  const steps = 14;
  for (let index = 1; index <= steps; index += 1) {
    await page.mouse.move(
      x1 + ((x2 - x1) * index) / steps,
      y1 + ((y2 - y1) * index) / steps,
    );
  }
  await page.mouse.up();
  await page.waitForTimeout(250);
}

await clear();
const results = [];

async function testTool(id, gesture, points) {
  const before = await count();
  await clickTool(id);
  if (gesture === 'one') {
    await clickPoint(points[0][0], points[0][1]);
  } else if (gesture === 'two') {
    await clickPoint(points[0][0], points[0][1]);
    await clickPoint(points[1][0], points[1][1]);
  } else if (gesture === 'stroke') {
    await stroke(points[0][0], points[0][1], points[1][0], points[1][1]);
  }
  await page.waitForTimeout(350);
  const after = await count();
  const activeTool = await active();
  results.push({ id, before, after, activeTool, ok: after > before });
  if (after === before) {
    await page.screenshot({ path: `artifacts/fail-${id}.png` });
  }
  // Return to select before the next tool.
  await page.locator('.tool-rail [data-tool="select"]').click();
  await page.waitForTimeout(100);
}

await testTool('trend-line', 'two', [[520, 300], [720, 420]]);
await testTool('horizontal-ray', 'one', [[620, 350]]);
await testTool('brush', 'stroke', [[420, 480], [650, 380]]);
await testTool('date-range', 'two', [[760, 260], [960, 460]]);
await testTool('price-range', 'two', [[820, 300], [820, 520]]);
await testTool('measure', 'two', [[470, 560], [680, 360]]);
await testTool('arrow-up', 'one', [[1020, 520]]);
await testTool('arrow-down', 'one', [[1080, 300]]);

const afterDraw = await count();

// Undo / redo should move exactly one drawing at a time.
await page.locator('.tool-rail [aria-label="Undo"]').click();
await page.waitForTimeout(250);
const afterUndo = await count();
await page.locator('.tool-rail [aria-label="Redo"]').click();
await page.waitForTimeout(250);
const afterRedo = await count();

// Select the last drawing programmatically, then use the toolbar delete.
await page.evaluate(() => {
  const drawing = window.__rekha.draw.drawings().at(-1);
  if (drawing) window.__rekha.draw.select(drawing.id);
});
await page.waitForTimeout(250);
const deleteDisabled = await page.locator('.tool-rail [aria-label="Delete selected drawing"]').isDisabled();
await page.locator('.tool-rail [aria-label="Delete selected drawing"]').click();
await page.waitForTimeout(300);
const afterDelete = await count();

await page.screenshot({ path: 'artifacts/tools.png' });

const health = await page.evaluate(() => {
  const state = window.__rekha?.dataController?.getState?.();
  const text = document.body.innerText;
  return {
    stale: text.includes('History is stale'),
    invalid: text.includes('invalid candle'),
    loadError: text.includes('Could not load'),
    dataStatus: state?.status ?? null,
    historyStatus: state?.historyStatus ?? null,
  };
});

console.log(
  JSON.stringify(
    {
      errors,
      results,
      afterDraw,
      afterUndo,
      afterRedo,
      afterDelete,
      deleteDisabled,
      active: await active(),
      health,
    },
    null,
    2,
  ),
);

await browser.close();
