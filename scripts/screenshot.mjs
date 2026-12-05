import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

mkdirSync('artifacts', { recursive: true });

const executablePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const browser = await chromium.launch({ executablePath, headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });

const errors = [];
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text());
});
page.on('pageerror', (error) => errors.push(`PAGEERROR: ${error.message}`));

await page.goto('http://localhost:5173', { waitUntil: 'networkidle' });
await page.waitForTimeout(2500);

const info = await page.evaluate(() => {
  const widget = document.querySelector('.oac-widget');
  const terminal = document.getElementById('terminal');
  return {
    title: document.title,
    widget: widget
      ? {
          width: widget.clientWidth,
          height: widget.clientHeight,
          text: widget.innerText.slice(0, 800),
        }
      : null,
    terminal: terminal ? { width: terminal.clientWidth, height: terminal.clientHeight } : null,
    bodyText: document.body.innerText.slice(0, 1200),
  };
});

await page.screenshot({ path: 'artifacts/desktop.png', fullPage: false });

await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(1200);
await page.screenshot({ path: 'artifacts/mobile.png', fullPage: false });

console.log(JSON.stringify({ errors, info }, null, 2));
await browser.close();
