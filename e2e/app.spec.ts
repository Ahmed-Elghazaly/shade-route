import { expect, type Page, test } from '@playwright/test';

interface Debug {
  plans: number;
  mode: string;
}

declare global {
  interface Window {
    shadeway?: { debug: Debug; chart: { complete: boolean } };
  }
}

const SUMMER = '#area=helsinki&a=-166.3,-76.2&b=441.6,-455&d=2026-07-15&t=14:00&p=4&s=1.3';

async function open(page: Page, hash = SUMMER): Promise<{ errors: string[]; outside: string[] }> {
  const errors: string[] = [];
  const outside: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('request', (r) => {
    if (
      !r.url().startsWith('http://localhost:4173') &&
      !r.url().startsWith('data:') &&
      !r.url().startsWith('blob:')
    ) {
      outside.push(r.url());
    }
  });
  await page.goto(`/${hash}`);
  await page.waitForFunction(() => (window.shadeway?.debug.plans ?? 0) > 0);
  return { errors, outside };
}

const plans = (page: Page): Promise<number> => page.evaluate(() => window.shadeway?.debug.plans ?? 0);

test('plans a shade route and the shortest route, off the main thread, with no outside requests', async ({
  page,
}) => {
  const { errors, outside } = await open(page);
  const cards = page.locator('.card');
  await expect(cards).toHaveCount(2);
  const pct = async (kind: string): Promise<number> =>
    Number((await page.locator(`[data-route="${kind}"] .metric .v`).nth(2).textContent())?.replace('%', ''));
  const shade = await pct('shade');
  const short = await pct('short');
  expect(shade).toBeGreaterThan(short);
  await expect(page.locator('.verdict')).toContainText('further');
  await expect(page.locator('#sun-line')).toContainText('Sun 50.9° above the horizon');
  expect(await page.evaluate(() => window.shadeway?.debug.mode)).toBe('worker');
  // The day chart fills in.
  await page.waitForFunction(() => window.shadeway?.chart.complete === true, null, { timeout: 45_000 });
  await page.locator('.chart-table summary').click();
  expect(await page.locator('.chart-table tbody tr').count()).toBeGreaterThan(20);
  expect(errors).toEqual([]);
  expect(outside).toEqual([]);
});

test('the slider set to shortest shows one route, and night puts the whole walk in shade', async ({
  page,
}) => {
  await open(page);
  const before = await plans(page);
  await page.locator('#penalty').fill('0');
  await page.waitForFunction((n) => (window.shadeway?.debug.plans ?? 0) > n, before);
  await expect(page.locator('.card')).toHaveCount(1);
  await expect(page.locator('.verdict')).toContainText('The shortest route is');

  await page.goto(`/${SUMMER.replace('t=14:00', 't=23:55').replace('d=2026-07-15', 'd=2026-12-15')}`);
  await page.waitForFunction(() => (window.shadeway?.debug.plans ?? 0) > 0);
  await expect(page.locator('.verdict')).toContainText('The sun is down');
  await expect(page.locator('#sun-line')).toContainText('The sun is down');
});

test('a link reproduces the same walk, and changes go back into the link', async ({ page }) => {
  await open(page);
  const first = await page.locator('[data-route="shade"] .metric .v').first().textContent();
  await page.locator('#time-slider').fill('600');
  await expect(page).toHaveURL(/t=10:00/);
  await page.goto('/');
  await page.goto(`/${SUMMER}`);
  await page.waitForFunction(() => (window.shadeway?.debug.plans ?? 0) > 0);
  expect(await page.locator('[data-route="shade"] .metric .v').first().textContent()).toBe(first);
});

test('tapping the map moves an end, and dragging a pin replans', async ({ page, isMobile }) => {
  await open(page);
  const map = page.locator('#map');
  const box = await map.boundingBox();
  if (!box) throw new Error('no map');
  let before = await plans(page);
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
  await expect(page.locator('#popup')).toBeVisible();
  await page.locator('#popup-b').click();
  await page.waitForFunction((n) => (window.shadeway?.debug.plans ?? 0) > n, before);
  await expect(page.locator('#to-select')).toHaveValue('map');
  await expect(page).toHaveURL(/b=/);

  if (!isMobile) {
    // Drag pin A: find it from the page's own projection.
    const pin = await page.evaluate(() => {
      const app = window.shadeway as unknown as {
        map: { toScreen(x: number, y: number): { x: number; y: number } };
        a: { x: number; y: number };
      };
      return app.map.toScreen(app.a.x, app.a.y);
    });
    before = await plans(page);
    await page.mouse.move(box.x + pin.x, box.y + pin.y - 16);
    await page.mouse.down();
    await page.mouse.move(box.x + pin.x + 60, box.y + pin.y + 30, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction((n) => (window.shadeway?.debug.plans ?? 0) > n, before);
    await expect(page.locator('#from-select')).toHaveValue('map');
  }
});

test('hovering explains buildings and shade', async ({ page, isMobile }) => {
  test.skip(isMobile, 'hover needs a mouse');
  await open(page);
  // Point the mouse at a building's interior, found from the data.
  const spot = await page.evaluate(() => {
    const app = window.shadeway as unknown as {
      map: {
        toScreen(x: number, y: number): { x: number; y: number };
        buildingAt(p: { x: number; y: number }): number;
      };
      area: { buildings: { rings: number[][] }[] };
    };
    for (let i = 0; i < app.area.buildings.length; i++) {
      const r = app.area.buildings[i]?.rings[0] ?? [];
      let cx = 0;
      let cy = 0;
      for (let k = 0; k < r.length; k += 2) {
        cx += r[k] ?? 0;
        cy += r[k + 1] ?? 0;
      }
      cx /= r.length / 2;
      cy /= r.length / 2;
      const s = app.map.toScreen(cx, cy);
      if (app.map.buildingAt({ x: cx, y: cy }) === i && s.x > 300 && s.x < 900 && s.y > 200 && s.y < 700)
        return s;
    }
    return undefined;
  });
  if (!spot) throw new Error('no building on screen');
  const box = await page.locator('#map').boundingBox();
  if (!box) throw new Error('no map');
  await page.mouse.move(box.x + spot.x, box.y + spot.y);
  await expect(page.locator('#tooltip')).toBeVisible();
  await expect(page.locator('#tooltip')).toContainText(/m tall/);
});

test('loads your own area from an Overpass JSON file', async ({ page }) => {
  await open(page);
  await page.locator('#import-open').click();
  await expect(page.locator('#import')).toBeVisible();
  await page.locator('#import-name').fill('Test square');
  await page.locator('#import-tz').fill('Europe/Helsinki');
  const before = await plans(page);
  await page.locator('#import-file').setInputFiles('e2e/fixtures/mini-overpass.json');
  await page.waitForFunction((n) => (window.shadeway?.debug.plans ?? 0) > n, before, { timeout: 30_000 });
  await expect(page.locator('#import')).toBeHidden();
  await expect(page.locator('#area-select')).toHaveValue('custom');
  await expect(page.locator('#data-summary')).toContainText('Test square');
  await expect(page.locator('.card').first()).toBeVisible();
});

test('works without Web Workers, on the page itself', async ({ page }) => {
  await page.addInitScript(() => {
    // Some sandboxed frames refuse workers.
    (window as unknown as { Worker: unknown }).Worker = function NoWorker() {
      throw new Error('Workers are disabled here');
    };
  });
  const { errors } = await open(page);
  expect(await page.evaluate(() => window.shadeway?.debug.mode)).toBe('page');
  await expect(page.locator('.card')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('fits a phone: map above the planner, nothing wider than the screen', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone layout only');
  await open(page);
  const map = await page.locator('#map-wrap').boundingBox();
  const panel = await page.locator('#panel').boundingBox();
  if (!map || !panel) throw new Error('missing layout');
  expect(map.y).toBeLessThan(panel.y);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
