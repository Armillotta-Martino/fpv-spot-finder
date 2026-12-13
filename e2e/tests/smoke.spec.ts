import { test, expect, offline } from './helpers';

test('map loads', async ({ page }) => {
  await offline(page);
  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute('data-map', 'ready');
});
