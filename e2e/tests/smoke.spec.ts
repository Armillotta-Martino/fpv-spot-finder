import { test, expect } from '@playwright/test';

test('map loads', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute('data-map', 'ready');
});
