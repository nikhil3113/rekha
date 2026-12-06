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

async function draw(page) {
  const count = await page.evaluate(() => window.__rekha.draw.drawings().length);
  await page.locator('.tool-rail [data-tool="trend-line"]').click();
  await page.mouse.click(420 + count * 70, 260 + count * 60);
  await page.waitForTimeout(220);
  await page.mouse.click(660 + count * 70, 400 + count * 60);
  await page.waitForTimeout(400);
}

async function count(page) {
  return page.evaluate(() => window.__rekha.draw.drawings().length);
}

await clearSync();

const desktop = await openApp({ width: 1280, height: 820 }, 'desktop');
await draw(desktop.page);
await desktop.page.waitForTimeout(2200);
const desktopAfterFirst = await count(desktop.page);

const mobile = await openApp({ width: 1000, height: 820 }, 'mobile');
const mobileAfterPull = await count(mobile.page);

await mobile.context.setOffline(true);
await draw(mobile.page);
await mobile.page.waitForTimeout(1200);
const mobileOffline = await count(mobile.page);

await draw(desktop.page);
await desktop.page.waitForTimeout(2200);
const desktopAfterThird = await count(desktop.page);

await mobile.context.setOffline(false);
await mobile.page.evaluate(() => window.dispatchEvent(new Event('focus')));
await mobile.page.waitForTimeout(3500);
const mobileAfterMerge = await count(mobile.page);

await desktop.page.reload({ waitUntil: 'networkidle' });
await desktop.page.waitForFunction(() => Boolean(window.__rekha), null, { timeout: 20000 });
await desktop.page.waitForTimeout(2500);
const desktopAfterReload = await count(desktop.page);

const listed = await (await fetch(`${base}/api/sync/docs?prefix=drawings:`)).json();

await clearSync();

console.log(
  JSON.stringify(
    {
      errors,
      desktopAfterFirst,
      mobileAfterPull,
      mobileOffline,
      desktopAfterThird,
      mobileAfterMerge,
      desktopAfterReload,
      drawingDocs: (listed.docs ?? []).map((doc) => ({
        key: doc.key,
        version: doc.version,
        drawings: JSON.parse(doc.value).drawings?.length ?? 0,
      })),
    },
    null,
    2,
  ),
);

await browser.close();
