import { test, expect, type Page } from '@playwright/test';
import { offline, openAt, scan, openBestSpot, signedInAs, switchTo, expandCard } from './helpers';

test.beforeEach(async ({ page }) => {
  await offline(page);
});

const tomorrow = () => {
  const d = new Date(Date.now() + 86400e3);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

async function planMeetup(page: Page, max?: number) {
  await openAt(page);
  await scan(page);
  const key = await openBestSpot(page);
  await expandCard(page);
  await page.getByTestId('spot-card').getByRole('button', { name: 'Plan a meetup here' }).click();
  const form = page.getByTestId('meetup-form');
  await form.getByLabel('Date').fill(tomorrow());
  await form.getByLabel('Start time').fill('17:30');
  await form.getByLabel('Note').fill('Freestyle session, bring spare props');
  if (max) await form.getByLabel('Most pilots (optional)').fill(String(max));
  await form.getByRole('button', { name: 'Create meetup' }).click();
  await expect(page.getByTestId('meetup-view')).toBeVisible();
  return key;
}

test('plan a meetup at a spot; it shows on the map and in the list', async ({ page }) => {
  await signedInAs(page, 'pilot-a', 'Ann');
  await planMeetup(page);
  const view = page.getByTestId('meetup-view');
  await expect(view.getByTestId('going-count')).toHaveText('1 going');
  await expect(view.getByText('You’re going')).toBeVisible();
  await expect(view.getByTestId('attendees')).toContainText('Ann');
  await expect(page.locator('.mk.meetup')).toHaveCount(1);

  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Upcoming near you' }).first().click();
  await expect(page.getByTestId('meetup-list').getByRole('listitem')).toHaveCount(1);
});

test('join, comment, leave; guests see the count but not who', async ({ page }) => {
  await signedInAs(page, 'pilot-a', 'Ann');
  await planMeetup(page, 2);
  const url = page.url();

  await switchTo(page, 'pilot-b', 'Bo');
  await page.goto(url);
  const view = page.getByTestId('meetup-view');
  await view.getByRole('button', { name: 'I’m going' }).click();
  await expect(view.getByTestId('going-count')).toHaveText('2 going / 2');
  await expect(view.getByTestId('attendees')).toContainText('Bo');
  await view.getByPlaceholder('Write a comment').fill('I can bring a spare battery');
  await view.getByRole('button', { name: 'Send' }).click();
  await expect(view.getByText('I can bring a spare battery')).toBeVisible();

  // full: a third pilot cannot join
  await switchTo(page, 'pilot-c', 'Cy');
  await page.reload();
  await expect(view.getByRole('button', { name: 'Full' })).toBeDisabled();

  // a guest sees the count and comments, not the names
  await page.evaluate(() => localStorage.removeItem('sf.mock.user'));
  await page.reload();
  await expect(view.getByTestId('going-count')).toHaveText('2 going / 2');
  await expect(view.getByText('Sign in to see who is going.')).toBeVisible();
  await expect(view.getByTestId('attendees')).toHaveCount(0);

  // Bo changes their mind
  await switchTo(page, 'pilot-b', 'Bo');
  await page.reload();
  await view.getByRole('button', { name: 'Not going' }).click();
  await expect(view.getByTestId('going-count')).toHaveText('1 going / 2');
});

test('the organiser cancels; the meetup shows as cancelled', async ({ page }) => {
  await signedInAs(page, 'pilot-a', 'Ann');
  await planMeetup(page);
  const view = page.getByTestId('meetup-view');
  await view.getByRole('button', { name: 'Cancel meetup' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel meetup' }).click();
  await expect(view.getByText('Cancelled')).toBeVisible();
  await expect(view.getByRole('button', { name: 'I’m going' })).toHaveCount(0);
});

test('a guest who taps I’m going signs in and is then going', async ({ page }) => {
  await signedInAs(page, 'pilot-a', 'Ann');
  await planMeetup(page);
  const url = page.url();
  await page.evaluate(() => {
    localStorage.removeItem('sf.mock.user');
    localStorage.setItem('sf.mock.nextUser', 'pilot-b');
  });
  await page.goto(url);
  const view = page.getByTestId('meetup-view');
  await view.getByRole('button', { name: 'I’m going' }).click();
  await page.getByTestId('google-signin').click();
  await expect(page.getByTestId('meetup-view').getByText('You’re going')).toBeVisible();
  await expect(page.getByTestId('meetup-view').getByTestId('going-count')).toHaveText('2 going');
});
