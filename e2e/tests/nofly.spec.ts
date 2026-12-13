// A spot inside a no-fly zone is never shown as OK to fly: not on the map, not on its card.
import { test, expect } from '@playwright/test';
import { offline, openAt, scan } from './helpers';

test.beforeEach(async ({ page }) => {
  await offline(page);
});

test('a no-fly spot shows as No-fly on the map and on its card, never OK', async ({ page }) => {
  // the recorded Phuket data has an abandoned mall inside a no-fly zone, here
  await openAt(page, { lat: 7.86845, lon: 98.39507 }, 14);
  await scan(page);
  const bad = page.locator('.mk.dot.bad[data-key="osm:way475818968"]');
  await expect(bad, 'a no-fly spot on the map').toBeVisible();
  await expect(bad).toHaveAttribute('aria-label', /No-fly$/);
  await expect(bad, 'no score number on a no-fly marker').not.toHaveText(/\d/);
  await bad.click();
  const card = page.getByTestId('spot-card');
  await expect(card).toBeVisible();
  await expect(card.getByTestId('flag')).toHaveText(/No-fly/);
  await expect(card).not.toContainText('OK to fly');
  // the badge says No-fly instead of a score
  await expect(card.locator('.badge')).toHaveText('No-fly');
});
