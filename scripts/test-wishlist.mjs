import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

mkdirSync('artifacts', { recursive: true });

const appUrl = process.argv[2] ?? 'http://localhost:5173';

const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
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

async function openWishlist() {
  const opened = await page.evaluate(() => window.__rekha.openWatchlist());
  await page.waitForFunction(
    () => Boolean(document.querySelector('.oac-watchlist')),
    null,
    { timeout: 5000 },
  );
  await page.waitForTimeout(600);
  return opened;
}

await page.goto(appUrl, { waitUntil: 'networkidle' });
await waitForApp();

const opened = await openWishlist();
const title = await page.locator('.oac-watchlist').getAttribute('aria-label');
const emptyText = await page.locator('.oac-watchlist__empty').innerText();

// Add the chart symbol to a new default wishlist.
await page.locator('.oac-watchlist__add-current').click();
await page.waitForFunction(
  () => document.querySelectorAll('.oac-watchlist__row').length === 1,
  null,
  { timeout: 5000 },
);
await page.waitForTimeout(1200);

const firstRows = await page.locator('.oac-watchlist__row').allInnerTexts();
const firstLast = await page
  .locator('.oac-watchlist__row .oac-watchlist__last')
  .innerText();
const quoteStatus = await page.locator('.oac-watchlist__status').innerText();

// Add a second instrument through the current-chart button.
await page.evaluate(() => window.__rekha.setSymbol('RELIANCE', 'NSE'));
await page.waitForTimeout(1000);
await page.locator('.oac-watchlist__add-current').click();
await page.waitForFunction(
  () => document.querySelectorAll('.oac-watchlist__row').length === 2,
  null,
  { timeout: 5000 },
);
await page.waitForTimeout(1200);

const twoRows = await page.locator('.oac-watchlist__row').allInnerTexts();
const lasts = await page
  .locator('.oac-watchlist__row .oac-watchlist__last')
  .allInnerTexts();

// A row charts its instrument.
await page
  .locator('.oac-watchlist__row[data-symbol="NIFTY 50"] .oac-watchlist__open')
  .click();
await page.waitForTimeout(1200);
const selected = await page.evaluate(() => window.__rekha.symbol());

// The list and its quotes survive a reload.
await page.reload({ waitUntil: 'networkidle' });
await waitForApp();
const reopened = await openWishlist();
await page.waitForTimeout(1200);
const afterReload = await page.locator('.oac-watchlist__row').allInnerTexts();
const afterReloadLasts = await page
  .locator('.oac-watchlist__row .oac-watchlist__last')
  .allInnerTexts();

await page.screenshot({ path: 'artifacts/wishlist.png' });

// The phone header shortcut opens the same list as a full sheet.
await page.locator('.oac-panel-dock__close').click();
await page.setViewportSize({ width: 390, height: 844 });
await page.reload({ waitUntil: 'networkidle' });
await waitForApp();

const shortcutVisible = await page.locator('.wishlist-button').isVisible();
await page.locator('.wishlist-button').click();
await page.waitForSelector('.oac-watchlist', { timeout: 5000 });
await page.waitForTimeout(900);
const shortcutOpened = await page.evaluate(() => ({
  sheet: document.querySelector('.oac-panel-dock')?.getAttribute('data-sheet'),
  rows: document.querySelectorAll('.oac-watchlist__row').length,
  quote: document.querySelector('.oac-watchlist__row .oac-watchlist__last')?.textContent,
}));

// The More sheet keeps the library's own entry as well.
await page.locator('.oac-panel-dock__close').click();
await page.waitForTimeout(300);
await page.getByText('More', { exact: true }).click();
await page.waitForTimeout(400);
const moreHasWishlist =
  (await page.locator('.oac-mobile__action', { hasText: 'Wishlist' }).count()) > 0;
await page.locator('.oac-mobile__action', { hasText: 'Wishlist' }).click();
await page.waitForSelector('.oac-watchlist', { timeout: 5000 });
await page.waitForTimeout(1000);

const mobile = await page.evaluate(() => ({
  sheet: document.querySelector('.oac-panel-dock')?.getAttribute('data-sheet'),
  rows: document.querySelectorAll('.oac-watchlist__row').length,
  quote: document.querySelector('.oac-watchlist__row .oac-watchlist__last')?.textContent,
}));

console.log(
  JSON.stringify(
    {
      errors,
      opened,
      title,
      emptyText,
      firstRows,
      firstLast,
      quoteStatus,
      twoRows,
      lasts,
      selected,
      reopened,
      afterReload,
      afterReloadLasts,
      shortcutVisible,
      shortcutOpened,
      moreHasWishlist,
      mobile,
    },
    null,
    2,
  ),
);

await browser.close();
