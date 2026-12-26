/**
 * Render the README screenshots from the production build.
 *
 *   npm run build && npx vite preview --port 4173 &
 *   CHROMIUM_PATH=/path/to/chromium npm run screenshots
 */
import { chromium, devices, type Page } from '@playwright/test';

const base = process.env.BASE_URL ?? 'http://localhost:4173/';
const executablePath = process.env.CHROMIUM_PATH;
const browser = await chromium.launch({
  ...(executablePath ? { executablePath } : {}),
  args: ['--no-sandbox', '--headless=new'],
});
const hash = (t: string, d = '2026-07-15', p = 4): string =>
  `#area=helsinki&a=-166.3,-76.2&b=441.6,-455&d=${d}&t=${t}&p=${p}&s=1.3`;

async function ready(page: Page, url: string, chart = true): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(
    () => ((window as unknown as { shadeway?: { debug: { plans: number } } }).shadeway?.debug.plans ?? 0) > 0,
  );
  if (chart) {
    await page.waitForFunction(
      () =>
        (window as unknown as { shadeway?: { chart: { complete: boolean } } }).shadeway?.chart.complete ===
        true,
      null,
      { timeout: 90_000 },
    );
  }
  await page.waitForTimeout(400);
}

const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
await ready(desktop, base + hash('14:00'));
await desktop.screenshot({ path: 'docs/images/hero.jpg', type: 'jpeg', quality: 85 });

await ready(desktop, base + hash('19:30'));
await desktop.screenshot({ path: 'docs/images/evening.jpg', type: 'jpeg', quality: 85 });

await ready(desktop, base + hash('14:00'));
await desktop.evaluate(() => document.getElementById('panel')?.scrollTo(0, 840));
await desktop.screenshot({
  path: 'docs/images/results.jpg',
  type: 'jpeg',
  quality: 88,
  clip: { x: 0, y: 0, width: 400, height: 900 },
});

await desktop.locator('#about-open').click();
await desktop.waitForTimeout(300);
await desktop.screenshot({ path: 'docs/images/about.jpg', type: 'jpeg', quality: 85 });

const phone = await browser.newPage({ ...devices['Pixel 7'] });
await ready(phone, base + hash('11:00'), false);
await phone.screenshot({ path: 'docs/images/phone.jpg', type: 'jpeg', quality: 85 });

await browser.close();
console.info('Screenshots written to docs/images/');
