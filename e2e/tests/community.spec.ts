import { test, expect } from '@playwright/test';
import { offline, openAt, scan, openBestSpot, signedInAs, switchTo, expandCard, testJpeg } from './helpers';

test.beforeEach(async ({ page }) => {
  await offline(page);
});

test('save as a guest: sign in, come back, and the spot is saved', async ({ page }) => {
  await openAt(page);
  await scan(page);
  const key = await openBestSpot(page);
  await page.getByTestId('spot-card').getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByTestId('google-signin').click();
  // back from "Google": same spot open, now saved
  await expect(page.getByTestId('spot-card')).toHaveAttribute('data-key', key);
  await expect(page.getByTestId('spot-card').getByRole('button', { name: 'Saved' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('avatar')).toBeVisible();
  // and it is in My spots
  await page.getByTestId('avatar').click();
  await page.getByRole('button', { name: 'My spots' }).click();
  await expect(page.getByTestId('my-spots').locator('li')).toHaveCount(1);
});

test('rate a spot, edit the review, then delete it', async ({ page }) => {
  await signedInAs(page);
  await openAt(page);
  await scan(page);
  await openBestSpot(page);
  await expandCard(page);
  const card = page.getByTestId('spot-card');
  await card.getByRole('button', { name: 'Rate this spot' }).click();
  await card.getByRole('radio', { name: '4 stars' }).click();
  await card.getByLabel('Short comment (optional)').fill('Big open field, no wires');
  await card.getByRole('button', { name: 'Save review' }).click();
  await expect(card.getByTestId('review-form')).toBeHidden();
  await expect(card.getByText('Big open field, no wires')).toBeVisible();
  await expect(card.getByText('4.0 (1)')).toBeVisible();

  await card.getByRole('button', { name: 'Edit your review' }).click();
  await card.getByRole('radio', { name: '5 stars' }).click();
  await card.getByRole('button', { name: 'Save review' }).click();
  await expect(card.getByTestId('review-form')).toBeHidden();
  await expect(card.getByText('5.0 (1)')).toBeVisible();

  await card.getByRole('button', { name: 'Edit your review' }).click();
  await card.getByTestId('review-form').getByRole('button', { name: 'Delete' }).click();
  await expect(card.getByText('No reviews yet.')).toBeVisible();
});

test('share a new spot with a photo; it shows on the map', async ({ page }) => {
  await signedInAs(page);
  await openAt(page);
  const map = page.getByTestId('map');
  const box = (await map.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  const card = page.getByTestId('spot-card');
  await expect(card).toHaveAttribute('data-key', /^pin:/);
  await expandCard(page);
  await card.getByRole('button', { name: 'Share a spot here' }).click();
  const form = page.getByTestId('share-form');
  await form.getByLabel('Name').fill('Old rubber factory');
  await form.getByLabel('Type').selectOption('works');
  await form.getByLabel('Short note').fill('Gate open on weekends');
  await form.getByRole('radio', { name: '4 stars' }).click();
  await form.locator('input[type=file]').setInputFiles({ name: 'spot.jpg', mimeType: 'image/jpeg', buffer: await testJpeg(page) });
  await form.getByRole('button', { name: 'Share spot' }).click();
  await expect(page.getByTestId('toast')).toHaveText('Thanks! Your spot is on the map.');
  await expect(page.locator('.mk.community')).toHaveCount(1);
  // its card shows the pilot's note and photo
  await expect(page.getByTestId('spot-card')).toHaveAttribute('data-key', /^place:/);
  await expandCard(page);
  await expect(page.getByText('Gate open on weekends')).toBeVisible();
  await expect(page.getByTestId('spot-card').locator('.photos img')).toHaveCount(1);
});

test('report a review; the moderator sees it and puts it back', async ({ page }) => {
  await signedInAs(page, 'pilot-a', 'Ann');
  await openAt(page);
  await scan(page);
  const key = await openBestSpot(page);
  await expandCard(page);
  const card = page.getByTestId('spot-card');
  await card.getByRole('button', { name: 'Rate this spot' }).click();
  await card.getByRole('radio', { name: '1 star' }).click();
  await card.getByLabel('Short comment (optional)').fill('Buy cheap props at my shop!!!');
  await card.getByRole('button', { name: 'Save review' }).click();
  await expect(card.getByText('Buy cheap props')).toBeVisible();

  await switchTo(page, 'pilot-b', 'Bo');
  await page.reload();
  await expect(page.getByTestId('spot-card')).toHaveAttribute('data-key', key);
  await expandCard(page);
  await card.getByRole('listitem').filter({ hasText: 'Buy cheap props' }).getByRole('button', { name: 'Report' }).click();
  const report = page.getByTestId('report-form');
  await report.getByRole('combobox').selectOption('spam');
  await report.getByRole('button', { name: 'Send report' }).click();
  await expect(page.getByTestId('toast')).toHaveText('Thanks. A moderator will look at it.');

  await switchTo(page, 'admin-1', 'Mod');
  await page.goto('/?at=7.85,98.35,14');
  await page.getByTestId('avatar').click();
  await page.getByRole('button', { name: 'Moderation' }).click();
  const mod = page.getByTestId('moderation');
  await expect(mod.getByText('Buy cheap props')).toBeVisible();
  await expect(mod.getByText('1 report')).toBeVisible();
  await mod.getByRole('button', { name: 'Put back' }).click();
  await expect(mod.getByText('Nothing to look at. All clear.')).toBeVisible();
});

test('mark a flight; it shows under Flown with the date', async ({ page }) => {
  await signedInAs(page);
  await openAt(page);
  await scan(page);
  await openBestSpot(page);
  await expandCard(page);
  await page.getByRole('button', { name: 'I flew here' }).click();
  await expect(page.getByTestId('spot-card').getByText(/You flew here on/)).toBeVisible();
  await page.getByTestId('avatar').click();
  await page.getByRole('button', { name: 'My spots' }).click();
  await page.getByRole('tab', { name: 'Flown' }).click();
  await expect(page.getByTestId('my-spots').locator('li')).toHaveCount(1);
});

test('delete my account signs out and removes the data', async ({ page }) => {
  await signedInAs(page);
  await openAt(page);
  await page.getByTestId('avatar').click();
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await page.getByRole('button', { name: 'Delete everything' }).click();
  await expect(page.getByTestId('toast')).toHaveText('Your account is deleted.');
  await expect(page.getByTestId('signin-button')).toBeVisible();
  const users = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('sf.mock.db') || '{}').users || {}));
  expect(users).not.toContain('pilot-1');
});
