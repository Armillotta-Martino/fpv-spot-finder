// Shared test set-up: no outside network. Overpass answers come from the recorded tiles in
// packages/scoring/fixtures, so the scan gives the same spots every run.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { expect, type Page } from '@playwright/test';

const fixtures = resolve(import.meta.dirname, '../../packages/scoring/fixtures');
const phuket = gunzipSync(readFileSync(resolve(fixtures, 'phuket-chalong.overpass.json.gz'))).toString('utf8');

/** Centre of the recorded Phuket tile (lat 7.8–7.9, lon 98.3–98.4). */
export const PHUKET = { lat: 7.85, lon: 98.35 };

export async function offline(page: Page, opts: { overpassBusy?: boolean } = {}) {
  await page.route(/overpass|interpreter/, async (route) => {
    if (opts.overpassBusy) return route.fulfill({ status: 504, body: 'busy' });
    const body = decodeURIComponent((route.request().postData() || '').replace(/^data=/, '').replace(/\+/g, ' '));
    // the detail check (buildings, fences, roads) gets an empty answer; the tile query gets the fixture
    const detail = body.includes('"building"') && !body.includes('aeroway');
    await route.fulfill({ contentType: 'application/json', body: detail ? '{"elements":[]}' : phuket });
  });
  await page.route(/open-meteo\.com/, (route) => {
    const n = (new URL(route.request().url()).searchParams.get('latitude') || '').split(',').length;
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ elevation: Array(n).fill(10) }) });
  });
  await page.route(/photon\.komoot\.io/, (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ features: [{ geometry: { coordinates: [PHUKET.lon, PHUKET.lat] }, properties: { name: 'Chalong', extent: null } }] }),
    }),
  );
  await page.route(/arcgisonline|openfreemap|openaip|sentry/, (route) => route.abort());
}

/** Opens the app at a place, already past the welcome note. */
export async function openAt(page: Page, at = PHUKET, zoom = 14, extra = '') {
  await page.addInitScript(() => {
    if (!localStorage.getItem('fpv2.welcomed')) localStorage.setItem('fpv2.welcomed', 'true');
  });
  await page.goto(`/?at=${at.lat},${at.lon},${zoom}${extra}`);
  await expect(page.locator('body')).toHaveAttribute('data-map', 'ready');
}

export async function scan(page: Page) {
  await page.getByRole('button', { name: 'Scan this area' }).click();
  await expect(page.locator('.mk.score, .mk.cluster').first()).toBeVisible({ timeout: 20_000 });
}

/** Clicks a scored spot in the open middle of the map (not under the header or buttons). */
export async function openBestSpot(page: Page, filter: 'ok' | 'any' = 'ok') {
  const key = await page.evaluate((f) => {
    const h = window.innerHeight,
      w = window.innerWidth;
    const top = (document.querySelector('header.top') as HTMLElement).getBoundingClientRect().bottom + 30;
    const list = [...document.querySelectorAll<HTMLElement>(f === 'ok' ? '.mk.score' : '.mk.score, .mk.dot')]
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.top > top && r.bottom < h - 140 && r.left > 30 && r.right < w - 80)
      .sort((a, b) => Number(b.el.textContent || 0) - Number(a.el.textContent || 0));
    return list[0]?.el.dataset.key || null;
  }, filter);
  expect(key, 'a scored spot in the middle of the map').toBeTruthy();
  await page.locator(`.mk[data-key="${key}"]`).click();
  await expect(page.getByTestId('spot-card')).toBeVisible();
  return key!;
}
