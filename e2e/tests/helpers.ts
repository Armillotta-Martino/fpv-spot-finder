// Shared test set-up: no outside network. Overpass answers come from the recorded tiles in
// packages/scoring/fixtures, so the scan gives the same spots every run.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { test as base, expect, type Page } from '@playwright/test';

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/**
 * Every test uses this `test`: any request to a server outside this computer is stopped, and
 * the test fails if one was not answered by a mock in `offline()`. This keeps the tests from
 * ever reaching the live Overpass servers (which ban busy addresses) or any other outside service.
 * Routes set on the page (in `offline()`) win over this one, so only unmocked requests land here.
 */
export const test = base.extend<{ noOutsideRequests: void }>({
  noOutsideRequests: [
    async ({ context }, use) => {
      const leaks: string[] = [];
      await context.route(
        (url) => /^https?:$/.test(url.protocol) && !LOCAL.test(url.hostname),
        (route) => {
          leaks.push(route.request().method() + ' ' + route.request().url().slice(0, 120));
          return route.abort();
        },
      );
      await use();
      expect(leaks, 'requests to outside servers that no mock answered').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

const fixtures = resolve(import.meta.dirname, '../../packages/scoring/fixtures');
const phuket = gunzipSync(readFileSync(resolve(fixtures, 'phuket-chalong.overpass.json.gz'))).toString('utf8');

/** Centre of the recorded Phuket tile (lat 7.8–7.9, lon 98.3–98.4). */
export const PHUKET = { lat: 7.85, lon: 98.35 };

/** What the site's own OpenStreetMap helper (/api/osm) was asked, per page. */
export const helperAsks = new WeakMap<Page, { kind: string }[]>();

export async function offline(page: Page, opts: { overpassBusy?: boolean; helper?: 'ok' | 'no-key' } = {}) {
  const asks: { kind: string }[] = [];
  helperAsks.set(page, asks);
  await page.route(
    (url) => url.pathname === '/api/osm',
    async (route) => {
      const ask = JSON.parse(route.request().postData() || '{}');
      asks.push(ask);
      if (opts.helper === 'no-key') return route.fulfill({ status: 501, contentType: 'application/json', body: '{"error":"not configured"}' });
      if (opts.overpassBusy) return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"busy"}' });
      await route.fulfill({ contentType: 'application/json', body: ask.kind === 'detail' ? '{"elements":[]}' : phuket });
    },
  );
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
    if (!localStorage.getItem('sf.welcomed')) localStorage.setItem('sf.welcomed', 'true');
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

/** Signs in to the browser mock backend as this pilot before the page loads (once per test). */
export async function signedInAs(page: Page, id = 'pilot-1', name = 'Test') {
  await page.addInitScript(
    ([id, name]) => {
      if (sessionStorage.getItem('seeded:' + id)) return;
      sessionStorage.setItem('seeded:' + id, '1');
      const db = JSON.parse(localStorage.getItem('sf.mock.db') || '{}');
      db.users = db.users || {};
      db.users[id] = db.users[id] || { id, name, isAdmin: id.startsWith('admin'), banned: false };
      localStorage.setItem('sf.mock.db', JSON.stringify(db));
      localStorage.setItem('sf.mock.user', id);
    },
    [id, name],
  );
}

/** Switches the signed-in pilot in the same browser (the mock keeps its data in localStorage). */
export async function switchTo(page: Page, id: string, name: string) {
  await page.evaluate(
    ([id, name]) => {
      const db = JSON.parse(localStorage.getItem('sf.mock.db') || '{}');
      db.users[id] = db.users[id] || { id, name, isAdmin: id.startsWith('admin'), banned: false };
      localStorage.setItem('sf.mock.db', JSON.stringify(db));
      localStorage.setItem('sf.mock.user', id);
    },
    [id, name],
  );
}

/** Opens the full card (reasons, photos, reviews, meetups). */
export async function expandCard(page: Page) {
  const more = page.getByTestId('spot-card').getByRole('button', { name: /^(Why this score|More) ›$/ });
  if (await more.isVisible()) await more.click();
  await expect(page.getByRole('heading', { name: 'Reviews' })).toBeVisible();
}

/** A small real JPEG made in the browser, for photo uploads. */
export async function testJpeg(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 48;
    const g = c.getContext('2d')!;
    g.fillStyle = '#ff5a1f';
    g.fillRect(0, 0, 64, 48);
    return c.toDataURL('image/jpeg', 0.8).split(',')[1];
  });
  return Buffer.from(b64, 'base64');
}
