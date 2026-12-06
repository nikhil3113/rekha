import { chromium } from 'playwright-core';

const base = process.env.REKHA_URL ?? 'http://127.0.0.1:8788';
const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
});
const errors = [];

async function clearSync() {
  const listed = await (await fetch(`${base}/api/sync/docs`)).json();
  for (const doc of listed.docs ?? []) {
    await fetch(
      `${base}/api/sync/doc?key=${encodeURIComponent(doc.key)}&baseVersion=${doc.version}`,
      { method: 'DELETE' },
    );
  }
}

async function openApp(viewport, label) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`${label}: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`${label}: PAGEERROR: ${error.message}`));

  await page.goto(base, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.__rekha), null, { timeout: 20000 });
  await page.waitForTimeout(1800);
  return { context, page };
}

await clearSync();

const desktop = await openApp({ width: 1280, height: 820 }, 'desktop');

await desktop.page.locator('.tool-rail [data-tool="trend-line"]').click();
await desktop.page.mouse.click(480, 280);
await desktop.page.waitForTimeout(220);
await desktop.page.mouse.click(720, 420);
await desktop.page.waitForTimeout(2600);

const desktopDrawings = await desktop.page.evaluate(
  () => window.__rekha.draw.drawings().length,
);
const drawingDocs = await (await fetch(`${base}/api/sync/docs?prefix=drawings:`)).json();

const mobile = await openApp({ width: 390, height: 844 }, 'mobile');
const mobileDrawings = await mobile.page.evaluate(
  () => window.__rekha.draw.drawings().length,
);

await mobile.page.getByRole('button', { name: 'Open wishlist' }).click();
await mobile.page.waitForSelector('.oac-watchlist', { state: 'visible' });
await mobile.page.locator('.oac-watchlist__add-current').click();
await mobile.page.waitForTimeout(2200);

const mobileRows = await mobile.page.locator('.oac-watchlist__row').count();
const mobileWishlist = await mobile.page.locator('.oac-watchlist').innerText();
const wishlistDoc = await (await fetch(`${base}/api/sync/doc?key=wishlist`)).json();

await desktop.page.evaluate(() => window.__rekha.openWatchlist());
await desktop.page.waitForSelector('.oac-watchlist', { state: 'visible' });
await desktop.page.waitForTimeout(1800);

const desktopRows = await desktop.page.locator('.oac-watchlist__row').count();
const desktopWishlist = await desktop.page.locator('.oac-watchlist').innerText();

await clearSync();

console.log(
  JSON.stringify(
    {
      errors,
      desktopDrawings,
      drawingDocs: drawingDocs.docs?.map((doc) => ({
        key: doc.key,
        version: doc.version,
        bytes: doc.value.length,
      })),
      mobileDrawings,
      mobileRows,
      mobileWishlist: mobileWishlist.slice(0, 300),
      wishlistDoc: wishlistDoc.doc
        ? { version: wishlistDoc.doc.version, bytes: wishlistDoc.doc.value.length }
        : null,
      desktopRows,
      desktopWishlist: desktopWishlist.slice(0, 300),
    },
    null,
    2,
  ),
);

await browser.close();
