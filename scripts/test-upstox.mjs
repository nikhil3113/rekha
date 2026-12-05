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

await page.goto('http://127.0.0.1:8787/?poll=1', { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.__rekha), null, { timeout: 15000 });
await page.waitForTimeout(2500);

const before = await page.evaluate(() => {
  const widget = window.__rekha;
  const bars = widget.chart.primaryBars();
  return {
    symbol: widget.symbol(),
    interval: widget.interval(),
    bars: bars.length,
    last: bars.at(-1),
    status: widget.dataController?.getState?.()?.status ?? null,
    badge: document.body.innerText.includes('LIVE') ? 'LIVE' : 'DEMO',
  };
});

await page.waitForTimeout(4000);

const after = await page.evaluate(() => {
  const widget = window.__rekha;
  const bars = widget.chart.primaryBars();
  return {
    bars: bars.length,
    last: bars.at(-1),
    status: widget.dataController?.getState?.()?.status ?? null,
    stale: document.body.innerText.includes('History is stale'),
    error: document.body.innerText.includes('Could not load'),
  };
});

// Confirm symbol resolution through Upstox instrument search.
await page.evaluate(() => window.__rekha.setSymbol('RELIANCE', 'NSE'));
await page.waitForTimeout(1800);

const reliance = await page.evaluate(() => {
  const widget = window.__rekha;
  return {
    symbol: widget.symbol(),
    bars: widget.chart.primaryBars().length,
    status: widget.dataController?.getState?.()?.status ?? null,
    error: document.body.innerText.includes('Could not load'),
  };
});

await page.screenshot({ path: 'artifacts/upstox-live.png' });
console.log(JSON.stringify({ errors, before, after, reliance }, null, 2));
await browser.close();
