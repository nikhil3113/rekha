import { chromium } from 'playwright-core';

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
});
const context = await browser.newContext({ viewport: { width: 1280, height: 820 } });
const page = await context.newPage();
const errors = [];
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text());
});
page.on('pageerror', (error) => errors.push(`PAGEERROR: ${error.message}`));

async function waitForApp() {
  await page.waitForFunction(() => Boolean(window.__rekha), null, { timeout: 15000 });
  await page.waitForTimeout(900);
}

await page.goto('http://localhost:4173', { waitUntil: 'networkidle' });
await waitForApp();

const manifest = await page.evaluate(async () => {
  const link = document.querySelector('link[rel="manifest"]');
  const href = link?.getAttribute('href');
  const response = href ? await fetch(href) : null;
  const json = response ? await response.json() : null;
  return { href, json };
});

const swReady = await page.evaluate(async () => {
  if (!('serviceWorker' in navigator)) return { supported: false };
  const registration = await navigator.serviceWorker.ready;
  return {
    supported: true,
    scope: registration.scope,
    active: registration.active?.state ?? null,
    controller: Boolean(navigator.serviceWorker.controller),
  };
});

const cachesBefore = await page.evaluate(() => caches.keys());

// Draw a trendline and make sure it survives a reload.
await page.locator('.tool-rail [data-tool="trend-line"]').click();
await page.mouse.click(480, 280);
await page.waitForTimeout(220);
await page.mouse.click(720, 420);
await page.waitForTimeout(500);
const countBeforeReload = await page.evaluate(() => window.__rekha.draw.drawings().length);

await page.reload({ waitUntil: 'networkidle' });
await waitForApp();
const countAfterReload = await page.evaluate(() => window.__rekha.draw.drawings().length);

// The service worker should make the shell and chart available offline.
await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 10000 });
await context.setOffline(true);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2000);
const offline = await page.evaluate(() => ({
  title: document.title,
  body: document.body.innerText.slice(0, 400),
  widget: Boolean(document.querySelector('.oac-widget')),
  drawings: window.__rekha ? window.__rekha.draw.drawings().length : null,
}));

await context.setOffline(false);

console.log(
  JSON.stringify(
    {
      errors,
      manifest,
      swReady,
      cachesBefore,
      countBeforeReload,
      countAfterReload,
      offline,
    },
    null,
    2,
  ),
);

await browser.close();
