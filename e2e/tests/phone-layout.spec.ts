// Phone layout: the bottom sheet's three heights, the spot card never covering its spot, iPhone
// safe areas, and nothing cut off at the smallest phone we support (iPhone SE, 375 x 667).
// Desktop shows the card as a side panel instead of a sheet, so these run on the phone projects.
import { test, expect, type Page } from '@playwright/test';
import { offline, openAt, scan, signedInAs, expandCard } from './helpers';

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name.startsWith('desktop'), 'phones only: desktop has a side card, not a bottom sheet');
  await offline(page);
});

type Rect = { top: number; bottom: number; left: number; right: number; height: number; width: number };

/** Where things are on screen right now. */
function layout(page: Page, key?: string) {
  return page.evaluate((key) => {
    const r = (el: Element | null): Rect | null => {
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, height: b.height, width: b.width };
    };
    const btns = [...document.querySelectorAll('.mapbtns:not([hidden]) > *')].map(r) as Rect[];
    return {
      vh: window.innerHeight,
      vw: window.innerWidth,
      snap: document.querySelector('.sheet')?.getAttribute('data-snap') ?? null,
      sheet: r(document.querySelector('.sheet')),
      header: r(document.querySelector('header.top')),
      spot: key ? r(document.querySelector(`.mk[data-key="${CSS.escape(key)}"]`)) : null,
      mapButtons: btns,
    };
  }, key);
}

const overlaps = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Why the spot is not fully in view (empty string when it is). */
async function spotHidden(page: Page, key: string) {
  const l = await layout(page, key);
  if (!l.spot) return 'spot marker not drawn';
  if (!l.sheet) return 'sheet not open';
  if (l.spot.bottom > l.sheet.top) return `sheet covers the spot (spot bottom ${Math.round(l.spot.bottom)}, sheet top ${Math.round(l.sheet.top)})`;
  if (l.header && l.spot.top < l.header.bottom) return `header covers the spot (spot top ${Math.round(l.spot.top)}, header bottom ${Math.round(l.header.bottom)})`;
  if (l.spot.left < 0 || l.spot.right > l.vw) return 'spot is off the side of the screen';
  if (l.mapButtons.some((b) => overlaps(b, l.spot!))) return 'a map button covers the spot';
  return '';
}

/**
 * Scans, then drags the map so a scored spot sits near the bottom of the screen, where the sheet
 * will open, and taps it. Returns its key.
 */
async function openSpotNearBottom(page: Page, load = true) {
  if (load) {
    await openAt(page);
    await scan(page);
  }
  const pick = await page.evaluate(() => {
    const h = window.innerHeight,
      w = window.innerWidth;
    const top = (document.querySelector('header.top') as HTMLElement).getBoundingClientRect().bottom + 30;
    const list = [...document.querySelectorAll<HTMLElement>('.mk.score')]
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.top > top && r.bottom < h * 0.55 && r.left > 60 && r.right < w - 140);
    const c = list[0];
    return c ? { key: c.el.dataset.key!, x: (c.r.left + c.r.right) / 2, y: (c.r.top + c.r.bottom) / 2 } : null;
  });
  expect(pick, 'a scored spot in the upper middle of the map').toBeTruthy();
  const { vh } = await layout(page);
  // pan the map with the arrow keys (100 px a press) so the spot lands near the bottom edge, under
  // where the sheet opens. Keys, not a mouse drag: a drag leaves WebKit's map in a dragging state.
  const marker = page.locator(`.mk[data-key="${pick!.key}"]`);
  const presses = Math.floor((vh - 60 - pick!.y) / 100);
  await page.locator('.maplibregl-canvas').focus();
  for (let i = 0; i < presses; i++) {
    const before = (await marker.boundingBox())!.y;
    await page.keyboard.press('ArrowUp');
    await expect.poll(async () => (await marker.boundingBox())!.y - before, { message: 'map panned' }).toBeGreaterThan(95);
  }
  const centreY = async () => {
    const b = (await marker.boundingBox())!;
    return b.y + b.height / 2;
  };
  expect(await centreY(), 'the spot is near the bottom of the screen').toBeGreaterThan(vh * 0.75);
  await marker.click();
  await expect(page.getByTestId('spot-card')).toBeVisible();
  await settled(page);
  return pick!.key;
}

/** Checks the sheet sits inside the screen and no control in it is cut off at the sides. */
async function nothingCutOff(page: Page) {
  const issues = await page.evaluate(() => {
    const out: string[] = [];
    const vw = window.innerWidth,
      vh = window.innerHeight;
    if (document.documentElement.scrollWidth > vw + 1) out.push(`page scrolls sideways (${document.documentElement.scrollWidth} > ${vw})`);
    const sheet = document.querySelector('.sheet');
    if (sheet) {
      const s = sheet.getBoundingClientRect();
      if (s.top < 0 || s.bottom > vh + 1 || s.left < -1 || s.right > vw + 1) out.push(`sheet outside the screen ${JSON.stringify(s)}`);
      const body = sheet.querySelector('.body') as HTMLElement;
      if (body.scrollWidth > body.clientWidth + 1) out.push(`sheet content wider than the sheet (${body.scrollWidth} > ${body.clientWidth})`);
      const close = sheet.querySelector('.closex')!.getBoundingClientRect();
      if (close.top < 0 || close.right > vw) out.push('close button off screen');
    }
    const controls = document.querySelectorAll<HTMLElement>('header.top button, header.top input, header.top select, .sheet button, .sheet a, .sheet input, .sheet select, .sheet textarea, .sheet h2, .sheet h3');
    for (const el of controls) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue; // hidden
      if (r.left < -1 || r.right > vw + 1) out.push(`cut off at the side: <${el.tagName.toLowerCase()}> "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}" ${Math.round(r.left)}..${Math.round(r.right)}`);
    }
    return out;
  });
  expect(issues, 'nothing cut off').toEqual([]);
}

/** Taps the sheet's handle and waits until the sheet has settled at the new height. */
async function tapHandle(page: Page, to: 'peek' | 'half' | 'full') {
  await page.locator('.sheet .grab').click();
  await expect(page.locator('.sheet')).toHaveAttribute('data-snap', to);
  await settled(page);
}

/** Waits until the sheet stops changing height (it animates, and the peek card measures itself). */
async function settled(page: Page) {
  let last = -1,
    same = 0;
  await expect
    .poll(async () => {
      const h = (await layout(page)).sheet?.height ?? 0;
      same = Math.abs(h - last) < 0.5 ? same + 1 : 0;
      last = h;
      return same >= 3; // unchanged for about half a second
    }, { intervals: [150] })
    .toBe(true);
}

test.describe('at the phone project size', () => {
  test('the spot card never covers its spot, at peek and half height', async ({ page }) => {
    const key = await openSpotNearBottom(page);
    await expect(page.locator('.sheet')).toHaveAttribute('data-snap', 'peek');
    await expect.poll(() => spotHidden(page, key), { message: 'spot in view above the peek sheet', timeout: 5_000 }).toBe('');
    await tapHandle(page, 'half');
    await expect.poll(() => spotHidden(page, key), { message: 'spot in view above the half sheet', timeout: 5_000 }).toBe('');
  });

  test('the bottom sheet has three heights: peek, half and full', async ({ page }) => {
    await openSpotNearBottom(page);
    const sheet = page.locator('.sheet');
    await expect(sheet).toHaveAttribute('data-snap', 'peek');

    const peek = await layout(page);
    expect(peek.sheet!.height, 'peek is at most 60% of the screen').toBeLessThanOrEqual(peek.vh * 0.6 + 1);
    expect(Math.abs(peek.sheet!.bottom - peek.vh), 'sheet sits on the bottom edge').toBeLessThanOrEqual(1);
    // the short card's main actions fit inside the peek sheet
    for (const name of ['Save', 'Directions', 'Share']) {
      const b = (await page.getByTestId('spot-card').getByRole(name === 'Directions' ? 'link' : 'button', { name, exact: true }).boundingBox())!;
      expect(b.y, `${name} below the sheet top`).toBeGreaterThanOrEqual(peek.sheet!.top);
      expect(b.y + b.height, `${name} not cut off at the bottom`).toBeLessThanOrEqual(peek.vh);
    }

    await tapHandle(page, 'half');
    const half = await layout(page);
    expect(half.sheet!.height, 'half is taller than or equal to peek').toBeGreaterThanOrEqual(peek.sheet!.height - 1);
    expect(half.sheet!.height, 'half is about 55% of the screen').toBeGreaterThanOrEqual(half.vh * 0.55 - 2);
    expect(half.sheet!.height, 'half leaves the top of the map').toBeLessThanOrEqual(half.vh * 0.6 + 2);

    await tapHandle(page, 'full');
    const full = await layout(page);
    expect(Math.abs(full.sheet!.height - (full.vh - 60)), 'full leaves a 60 px strip of map').toBeLessThanOrEqual(2);

    // from full, a tap goes back to peek
    await tapHandle(page, 'peek');
    expect(Math.abs((await layout(page)).sheet!.height - peek.sheet!.height)).toBeLessThanOrEqual(2);
  });

  test('dragging the handle moves between heights and down to close', async ({ page }) => {
    await openSpotNearBottom(page);
    const sheet = page.locator('.sheet');
    const grab = (await page.locator('.sheet .grab').boundingBox())!;
    const { vh } = await layout(page);
    const x = grab.x + grab.width / 2;
    const y = grab.y + grab.height / 2;
    // drag up to near the top: full
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(x, y - ((y - 70) * i) / 8);
    await page.mouse.up();
    await expect(sheet).toHaveAttribute('data-snap', 'full');
    await settled(page);
    // drag down to the bottom edge: closes
    const g2 = (await page.locator('.sheet .grab').boundingBox())!;
    await page.mouse.move(x, g2.y + g2.height / 2);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(x, g2.y + ((vh - 5 - g2.y) * i) / 8);
    await page.mouse.up();
    await expect(sheet).toHaveCount(0);
  });
});

test.describe('at 375 x 667 (iPhone SE)', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('nothing is cut off: header, and the spot card at all three heights', async ({ page }) => {
    await openSpotNearBottom(page);
    await nothingCutOff(page);
    await tapHandle(page, 'half');
    await nothingCutOff(page);
    await tapHandle(page, 'full');
    await nothingCutOff(page);
    // the end of the full card can be scrolled into view
    await page.locator('.sheet .body').evaluate((el) => (el.scrollTop = el.scrollHeight));
    const last = page.locator('.sheet .body button:visible, .sheet .body a:visible').last();
    await expect(last).toBeInViewport({ ratio: 1 });
  });

  test('nothing is cut off in the signed-in profile and its last button is reachable', async ({ page }) => {
    await signedInAs(page);
    await openAt(page);
    await page.getByTestId('avatar').click();
    await expect(page.getByTestId('profile')).toBeVisible();
    await nothingCutOff(page);
    const del = page.getByRole('button', { name: 'Delete my account' });
    await del.scrollIntoViewIfNeeded();
    await expect(del).toBeInViewport({ ratio: 1 });
  });

  test('nothing is cut off in the meetup form, and Create meetup is reachable', async ({ page }) => {
    await signedInAs(page);
    await openSpotNearBottom(page);
    await expandCard(page);
    await page.getByTestId('spot-card').getByRole('button', { name: 'Plan a meetup here' }).click();
    await expect(page.getByTestId('meetup-form')).toBeVisible();
    await nothingCutOff(page);
    const create = page.getByTestId('meetup-form').getByRole('button', { name: 'Create meetup' });
    await create.scrollIntoViewIfNeeded();
    await expect(create).toBeInViewport({ ratio: 1 });
  });

  test('iPhone safe areas: nothing sits under the notch or the home bar', async ({ page }) => {
    // without viewport-fit=cover, iPhones report 0 safe area and the page is letterboxed
    await page.goto('/');
    await expect(page.locator('meta[name=viewport]')).toHaveAttribute('content', /viewport-fit=cover/);
    // stand in for an iPhone with a notch (47 px) and a home bar (34 px)
    const notch = 47,
      homeBar = 34;
    await page.addInitScript(
      ([top, bottom]) => {
        document.addEventListener('DOMContentLoaded', () => {
          const s = document.createElement('style');
          s.textContent = `:root { --top: ${top}px !important; --bottom: ${bottom}px !important; }`;
          document.head.appendChild(s);
        });
      },
      [notch, homeBar],
    );
    await openAt(page);
    const { vh } = await layout(page);
    const search = (await page.getByRole('search').boundingBox())!;
    expect(search.y, 'search bar below the notch').toBeGreaterThanOrEqual(notch);
    const btns = (await page.locator('.mapbtns').boundingBox())!;
    expect(btns.y + btns.height, 'map buttons above the home bar').toBeLessThanOrEqual(vh - homeBar);

    await scan(page);
    await openSpotNearBottom(page, false);
    await expect.poll(async () => (await layout(page)).sheet?.height ?? 0).toBeGreaterThan(100);
    // the peek sheet grows by the home bar, so the actions stay above it
    const share = page.getByTestId('spot-card').getByRole('button', { name: 'Share', exact: true });
    await expect
      .poll(async () => {
        const b = (await share.boundingBox())!;
        return b.y + b.height;
      }, { message: 'Share button above the home bar at peek' })
      .toBeLessThanOrEqual(vh - homeBar);
    await tapHandle(page, 'half');
    await tapHandle(page, 'full');
    const close = (await page.locator('.sheet .closex').boundingBox())!;
    expect(close.y, 'full sheet close button below the notch').toBeGreaterThanOrEqual(notch);
    const pad = await page.locator('.sheet .body').evaluate((el) => parseFloat(getComputedStyle(el).paddingBottom));
    expect(pad, 'sheet content ends above the home bar').toBeGreaterThanOrEqual(homeBar);
  });
});
