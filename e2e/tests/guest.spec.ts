import { test, expect, offline, openAt, scan, openBestSpot, PHUKET, helperAsks } from './helpers';

test.beforeEach(async ({ page }) => {
  await offline(page);
});

test('first visit shows the welcome note, then the map', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('welcome')).toBeVisible();
  await page.getByTestId('welcome').getByRole('button').click();
  await expect(page.getByTestId('welcome')).toBeHidden();
  await expect(page.getByRole('searchbox')).toBeVisible();
  await expect(page.getByTestId('signin-button')).toBeVisible();
});

test('a guest can scan an area and sees scored spots and no-fly zones', async ({ page }) => {
  await openAt(page);
  await scan(page);
  await expect(page.getByTestId('status')).toContainText(/spot/i);
  // Phuket airport is in the recorded data: its keep-out circle is drawn
  const red = await page.evaluate(() => document.body.dataset.hazards);
  expect(Number(red)).toBeGreaterThan(0);
});

test('a spot card shows score, fly status and the main actions', async ({ page }) => {
  await openAt(page);
  await scan(page);
  await openBestSpot(page);
  const card = page.getByTestId('spot-card');
  await expect(card.getByTestId('flag')).toHaveText(/OK to fly|No-fly/);
  await expect(card.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
  await expect(card.getByRole('link', { name: 'Directions' })).toHaveAttribute('href', /google\.com\/maps/);
  await expect(card.getByRole('button', { name: 'Share', exact: true })).toBeVisible();
  // the link now points at the spot
  await expect(page).toHaveURL(/spot=osm%3A|spot=osm:/);
});

test('saving as a guest asks to sign in', async ({ page }) => {
  await openAt(page);
  await scan(page);
  await openBestSpot(page);
  await page.getByTestId('spot-card').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByTestId('signin-prompt')).toBeVisible();
  await expect(page.getByTestId('google-signin')).toBeVisible();
});

test('search takes coordinates and Google Maps links', async ({ page }) => {
  await openAt(page, { lat: 43.5, lon: 13.2 }, 10);
  const box = page.getByRole('searchbox');
  await box.fill(`${PHUKET.lat}, ${PHUKET.lon}`);
  await box.press('Enter');
  await expect(page).toHaveURL(/at=7\.85/);
  await box.fill('https://www.google.com/maps/place/@43.6,13.5,15z');
  await box.press('Enter');
  await expect(page).toHaveURL(/at=43\.6/);
});

test('a busy Overpass server gives a clear message', async ({ page }) => {
  await page.unrouteAll();
  await offline(page, { overpassBusy: true });
  await openAt(page);
  await page.getByRole('button', { name: 'Scan this area' }).click();
  await expect(page.getByTestId('status')).toContainText(/busy/i, { timeout: 30_000 });
});

test('scans go through the site’s own helper, which gets only the tile, never a query', async ({ page }) => {
  const outside: string[] = [];
  page.on('request', (r) => /overpass|interpreter/.test(r.url()) && outside.push(r.url()));
  await openAt(page);
  await scan(page);
  const asks = helperAsks.get(page) || [];
  expect(asks[0]).toEqual({ kind: 'tile', tx: expect.any(Number), ty: expect.any(Number) });
  await expect.poll(() => asks.some((a) => a.kind === 'detail')).toBe(true); // the detail check after the scan
  expect(outside).toEqual([]);
});

test('without a key in the helper, scans fall back to the public servers', async ({ page }) => {
  await page.unrouteAll();
  await offline(page, { helper: 'no-key' });
  const outside: string[] = [];
  page.on('request', (r) => /overpass|interpreter/.test(r.url()) && outside.push(r.url()));
  await openAt(page);
  await scan(page);
  // the tile and then the detail check both went to the public servers...
  await expect.poll(() => outside.length).toBeGreaterThanOrEqual(2);
  // ...and the helper was asked only once: after "no key" the app stops asking it
  expect((helperAsks.get(page) || []).length).toBe(1);
});

test('the sign-in button opens the profile with Google sign-in and settings', async ({ page }) => {
  await openAt(page);
  await page.getByTestId('signin-button').click();
  await expect(page.getByTestId('profile')).toBeVisible();
  await expect(page.getByTestId('google-signin')).toBeVisible();
  await expect(page.getByRole('link', { name: /privacy/i })).toBeVisible();
});
