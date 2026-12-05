import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

mkdirSync('artifacts', { recursive: true });

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
const errors = [];
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text());
});
page.on('pageerror', (error) => errors.push(`PAGEERROR: ${error.message}`));

await page.goto('http://localhost:4173', { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.__rekha), null, { timeout: 15000 });
await page.waitForTimeout(1000);

await page.getByText('Draw', { exact: true }).click();
await page.waitForTimeout(500);
await page.screenshot({ path: 'artifacts/mobile-draw.png' });

const sheet = await page.evaluate(() => {
  const text = document.body.innerText;
  const buttons = Array.from(document.querySelectorAll('button')).map((button) => ({
    text: (button.innerText || '').trim().slice(0, 60),
    aria: button.getAttribute('aria-label') || '',
    title: button.getAttribute('title') || '',
    cls: button.className,
  }));
  return {
    tail: text.slice(-2500),
    buttons: buttons.filter((button) => button.text || button.aria).slice(-60),
  };
});

// Switch interval and symbol through the public widget API.
await page.evaluate(() => window.__rekha.setInterval('1d'));
await page.waitForTimeout(900);
const daily = await page.evaluate(() => ({
  interval: window.__rekha.interval(),
  symbol: window.__rekha.symbol(),
  bars: window.__rekha.chart.primaryBars().length,
  last: window.__rekha.chart.primaryBars().at(-1),
}));

await page.evaluate(() => window.__rekha.setSymbol('RELIANCE', 'NSE'));
await page.waitForTimeout(900);
const reliance = await page.evaluate(() => ({
  interval: window.__rekha.interval(),
  symbol: window.__rekha.symbol(),
  bars: window.__rekha.chart.primaryBars().length,
  last: window.__rekha.chart.primaryBars().at(-1),
  status: window.__rekha.dataController?.getState?.()?.status ?? null,
}));

await page.screenshot({ path: 'artifacts/mobile-reliance.png' });

console.log(JSON.stringify({ errors, sheet, daily, reliance }, null, 2));
await browser.close();
