import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const base = process.env.REKHA_URL ?? 'http://127.0.0.1:8788';
const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
});

async function clearSync() {
  const listed = await (await fetch(`${base}/api/sync/docs`)).json();
  for (const doc of listed.docs ?? []) {
    await fetch(
      `${base}/api/sync/doc?key=${encodeURIComponent(doc.key)}&baseVersion=${doc.version}`,
      { method: 'DELETE' },
    );
  }
}

async function openApp() {
  const context = await browser.newContext({ viewport: { width: 1000, height: 820 } });
  const page = await context.newPage();
  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__rekha), null, { timeout: 20000 });
  await page.waitForTimeout(1500);
  return { context, page };
}

async function openWishlist(page) {
  await page.evaluate(() => window.__rekha.openWatchlist());
  await page.waitForSelector('.oac-watchlist', { state: 'visible' });
  await page.waitForTimeout(400);
}

async function addCurrent(page) {
  await page.locator('.oac-watchlist__add-current').click();
  await page.waitForTimeout(300);
}

async function setSymbol(page, symbol) {
  await page.evaluate((value) => window.__rekha.setSymbol(value, 'NSE'), symbol);
  await page.waitForFunction(
    (value) => window.__rekha.symbol() === value,
    symbol,
    { timeout: 5000 },
  );
  await page.waitForTimeout(300);
}

async function serverEntries() {
  const body = await (await fetch(`${base}/api/sync/doc?key=wishlist`)).json();
  if (!body.doc) return [];
  const catalog = JSON.parse(body.doc.value);
  return catalog.lists.flatMap((list) => list.entries.map((entry) => entry.symbol));
}

async function scenarioOfflineReconnect() {
  await clearSync();
  const { context, page } = await openApp();
  await openWishlist(page);

  await addCurrent(page);
  await page.waitForTimeout(1400);
  assert.deepEqual(await serverEntries(), ['NIFTY 50']);

  await context.setOffline(true);
  await setSymbol(page, 'RELIANCE');
  await addCurrent(page);
  await page.waitForTimeout(1000);
  assert.deepEqual(await serverEntries(), ['NIFTY 50']);

  await context.setOffline(false);
  await page.waitForTimeout(3500);
  assert.deepEqual(await serverEntries(), ['NIFTY 50', 'RELIANCE']);

  await context.close();
}

async function scenarioInFlightPush() {
  await clearSync();
  const { context, page } = await openApp();
  await page.route('**/api/sync/doc*', async (route) => {
    if (route.request().method() === 'PUT') {
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
    await route.continue();
  });

  await openWishlist(page);
  await addCurrent(page);
  await page.waitForTimeout(700);

  await setSymbol(page, 'RELIANCE');
  await addCurrent(page);
  await page.waitForFunction(
    () => document.querySelectorAll('.oac-watchlist__row').length === 2,
    null,
    { timeout: 1500 },
  );
  await page.waitForTimeout(4500);

  assert.deepEqual(await serverEntries(), ['NIFTY 50', 'RELIANCE']);
  await context.close();
}

try {
  await scenarioOfflineReconnect();
  await scenarioInFlightPush();
  await clearSync();
  console.log('Wishlist sync retry and queue passed');
} finally {
  await browser.close();
}
