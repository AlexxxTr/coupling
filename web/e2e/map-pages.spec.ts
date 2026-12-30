import { expect, test, type Page } from '@playwright/test';
import { JOURNEY_COLOURS, TRAIN_RED } from '../src/lib/palette.ts';
import {
  amountOf, closeTo, columnsWith, map, open, picture, placeOf, pointOf, settled,
} from './map-page.ts';
import oneByOne from '../test/one-by-one.ts';

const GHENT = '008892007';
const DAMPOORT = '008893120';
const OOSTENDE = '008891702';
const EUPEN = '008844628';
const LIEGE = '008841004';
const JOURNEYS = `/journey?from=${GHENT}&to=${LIEGE}&date=2026-12-31&time=09%3A00&by=departure`;
const TRAIN = '/train/IC508?date=2026-12-30';
/** Between a route and the left and right side of the map. */
const SIDES = 76;

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const red = (page: Page) => amountOf(page, TRAIN_RED);
const [FIRST, SECOND] = JOURNEY_COLOURS as [string, string];

/** The first and last column with this colour. */
async function reach(page: Page, colour: string) {
  const columns = await columnsWith(page, colour);
  return { left: columns.findIndex(Boolean), right: columns.findLastIndex(Boolean), columns };
}

/** Collects what goes wrong in the page. */
function problemsOf(page: Page) {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'warning') problems.push(message.text());
  });
  return problems;
}

/**
 * The view of the train page of IC 508, that goes from Oostende in the west to Eupen in the east.
 */
async function trainView(page: Page) {
  const [west, east] = [placeOf(OOSTENDE), placeOf(EUPEN)];
  const { width } = (await map(page).boundingBox())!;
  const across = (width - 2 * SIDES) / (east.x - west.x);
  const south = placeOf('008844008').y; // Verviers-Central
  return { cx: (west.x + east.x) / 2, cy: (west.y + south) / 2, zoom: Math.log2(across / 256) };
}

test('clicking a station dot opens its page', async ({ page }) => {
  const documents: string[] = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest()) documents.push(request.url());
  });
  await open(page, `/station/${GHENT}`);
  const dot = await pointOf(page, closeTo(GHENT), DAMPOORT);
  await page.mouse.move(dot.x + 60, dot.y + 60);
  await expect(map(page)).toHaveCSS('cursor', 'grab');
  await page.mouse.move(dot.x, dot.y);
  await expect(map(page)).toHaveCSS('cursor', 'pointer');
  await page.mouse.click(dot.x, dot.y);
  await expect(heading(page)).toHaveText('Ghent-Dampoort');
  expect(documents).toHaveLength(1);

  // And that station is now in the middle.
  await settled(page);
  const back = await pointOf(page, closeTo(DAMPOORT), GHENT);
  await page.mouse.click(back.x, back.y);
  await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');
});

test('clicking the station of the page itself does not add a step to go back', async ({ page }) => {
  await open(page, '/');
  await page.goto(`/station/${GHENT}?show=arrivals`);
  await expect(map(page)).toBeVisible();
  await settled(page);
  const steps = () => page.evaluate(() => window.history.length);
  const before = await steps();
  const { x, y } = await pointOf(page, closeTo(GHENT), GHENT);
  await page.mouse.click(x, y);
  await settled(page);
  await expect(page).toHaveURL(/arrivals/);
  expect(await steps()).toBe(before);
  // The mouse didn't move after the click, and is still over a station.
  await expect(map(page)).toHaveCSS('cursor', 'pointer');
});

test('a drag that starts on a station does not open its page', async ({ page }) => {
  await open(page, `/station/${GHENT}`);
  const { x, y } = await pointOf(page, closeTo(GHENT), DAMPOORT);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 50, y, { steps: 3 });
  await page.mouse.up();
  await settled(page);
  await expect(page).toHaveURL(new RegExp(GHENT));
});

test('the train page zooms to fit its route', async ({ page }) => {
  await open(page, TRAIN);
  const { left, right } = await reach(page, TRAIN_RED);
  const { width } = (await map(page).boundingBox())!;
  expect(Math.abs(left - SIDES)).toBeLessThan(10);
  expect(Math.abs(right - (width - SIDES))).toBeLessThan(10);
});

test('the stops on the map are the ones in the panel', async ({ page }) => {
  await open(page, TRAIN);
  const view = await trainView(page);
  await oneByOne([OOSTENDE, '008833001', EUPEN], async (id) => {
    const name = await page.locator(`main a[href="/station/${id}"]`).innerText();
    const { x, y } = await pointOf(page, view, id);
    await page.mouse.click(x, y);
    await expect(page).toHaveURL(new RegExp(`/station/${id}$`));
    await expect(heading(page)).toHaveText(name);
    await page.goBack();
    await expect(heading(page)).toContainText('IC 508');
    await settled(page);
  });
});

/** From Brussels-South to the side of the map's data. */
async function iceView(page: Page) {
  const west = placeOf('008814001');
  const east = (6.618 + 180) / 360;
  const { width } = (await map(page).boundingBox())!;
  const across = (width - 2 * SIDES) / (east - west.x);
  return { cx: (west.x + east) / 2, cy: west.y, zoom: Math.log2(across / 256) };
}

test('a train abroad is red up to the end of the tracks, and dashed after that', async ({ page }) => {
  const problems = problemsOf(page);
  await open(page, '/train/ICE15?date=2026-12-31');
  const { left, columns } = await reach(page, TRAIN_RED);
  expect(Math.abs(left - SIDES)).toBeLessThan(10); // Brussels
  const liege = Math.round((await pointOf(page, await iceView(page), LIEGE)).x);
  const gaps = (from: number, to?: number) => (
    columns.slice(from, to).filter((count) => count === 0).length
  );
  expect(gaps(left + 20, liege - 20)).toBe(0);
  expect(gaps(columns.length - SIDES)).toBeGreaterThan(5);
  expect(columns.slice(-SIDES).some(Boolean)).toBe(true);
  expect(problems).toEqual([]);
});

test('a train with cancelled stops is drawn as far as it runs', async ({ page }) => {
  const problems = problemsOf(page);
  await open(page, '/train/IC509?date=2026-12-30');
  expect(await red(page)).toBeGreaterThan(500);
  // It should end in Brussels-South. Brussels-Central, where it no longer goes, is only 2 km
  // further, so zoom in on the end of the line to tell them apart.
  const [west, end] = [placeOf(OOSTENDE), placeOf('008814001')];
  const { width } = (await map(page).boundingBox())!;
  const across = (width - 2 * SIDES) / (end.x - west.x);
  const { x, y } = await pointOf(page, { cx: (west.x + end.x) / 2, cy: (west.y + end.y) / 2, zoom: Math.log2(across / 256) }, '008814001');
  await page.mouse.move(x, y);
  await oneByOne(Array(4).fill(-400), (distance) => page.mouse.wheel(0, distance));
  await settled(page);
  expect((await reach(page, TRAIN_RED)).right).toBeLessThan(x + 10);
  await page.mouse.click(x, y);
  await expect(heading(page)).toHaveText('Brussels-South/Brussels-Midi');
  expect(problems).toEqual([]);
});

test('a train that is cancelled completely still shows its planned route', async ({ page }) => {
  const problems = problemsOf(page);
  await open(page, '/train/IC510?date=2026-12-30');
  await expect(page.getByText('This train is cancelled.')).toBeVisible();
  expect(await red(page)).toBeGreaterThan(500);
  expect(problems).toEqual([]);
});

test('a page without a train has no route', async ({ page }) => {
  const problems = problemsOf(page);
  await open(page, '/train/EUR9423?date=2026-12-31');
  expect(await red(page)).toBe(0);
  await page.goto(TRAIN);
  await expect.poll(() => red(page)).toBeGreaterThan(500);
  await page.getByRole('link', { name: 'Coupling', exact: true }).click();
  await expect.poll(() => red(page)).toBe(0);
  expect(problems).toEqual([]);
});

test('an error page has no route', async ({ page }) => {
  await open(page, TRAIN);
  expect(await red(page)).toBeGreaterThan(500);
  // A link inside the site, so that the map stays loaded.
  await page.locator(`main a[href="/station/${GHENT}"]`).evaluate((link) => link.setAttribute('href', '/station/000000000'));
  await page.locator('main a[href="/station/000000000"]').click();
  await expect(page.locator('main ol')).toHaveCount(0);
  await expect(map(page)).toBeVisible();
  await expect.poll(() => red(page)).toBe(0);
});

test('journeys have their own colours, and never red', async ({ page }) => {
  const problems = problemsOf(page);
  await open(page, JOURNEYS);
  const cards = await page.locator('main ol > li h2').count();
  expect(cards).toBeGreaterThanOrEqual(2);
  await oneByOne(JOURNEY_COLOURS.slice(0, cards), async (colour) => {
    expect(await amountOf(page, colour), colour).toBeGreaterThan(100);
  });
  expect(await red(page)).toBe(0);
  expect(problems).toEqual([]);
});

test.describe('emphasis', () => {
  const link = (page: Page, i: number) => page.getByRole('link', { name: 'Book at NMBS' }).nth(i);
  const strong = async (page: Page) => [
    (await amountOf(page, FIRST)) > 100,
    (await amountOf(page, SECOND)) > 100,
  ];

  test('focusing a journey emphasises it', async ({ page }) => {
    await open(page, JOURNEYS);
    const none = await picture(page);
    await link(page, 1).focus();
    await expect.poll(() => strong(page)).toEqual([false, true]);
    // Within one card nothing changes.
    await page.keyboard.press('Shift+Tab');
    await settled(page);
    expect(await strong(page)).toEqual([false, true]);
    await link(page, 0).focus();
    await expect.poll(() => strong(page)).toEqual([true, false]);
    await page.getByRole('combobox', { name: 'Find a station' }).focus();
    await expect.poll(() => picture(page)).toBe(none);
  });

  test('so does the mouse, and after it the focus counts again', async ({ page }) => {
    await open(page, JOURNEYS);
    await link(page, 0).focus();
    await expect.poll(() => strong(page)).toEqual([true, false]);
    await page.getByRole('heading', { level: 2, name: 'Journey 2' }).hover();
    await expect.poll(() => strong(page)).toEqual([false, true]);
    await page.mouse.move(100, 100);
    await expect.poll(() => strong(page)).toEqual([true, false]);
  });
});

test('going back restores the previous route', async ({ page }) => {
  await open(page, TRAIN);
  const route = await settled(page);
  expect(await red(page)).toBeGreaterThan(500);
  await page.locator(`main a[href="/station/${GHENT}"]`).click();
  await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');
  await expect.poll(() => red(page)).toBe(0);
  await page.goBack();
  await expect.poll(() => picture(page)).toBe(route);
});

test('the map shows the last page when it was still loading during a few', async ({ page }) => {
  let answer = () => {};
  const wait = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route('**/map.bin', async (route) => {
    await wait;
    await route.continue();
  });
  await page.goto(TRAIN);
  await page.locator(`main a[href="/station/${GHENT}"]`).click();
  await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');
  await page.goBack();
  await expect(heading(page)).toContainText('IC 508');
  answer();
  await expect(map(page)).toBeVisible();
  await expect.poll(() => red(page)).toBeGreaterThan(500);
  expect(Math.abs((await reach(page, TRAIN_RED)).left - SIDES)).toBeLessThan(10);
});

test.describe('the camera', () => {
  /** Keeps every picture the map paints from now on. */
  const watch = (page: Page) => map(page).evaluate((canvas: HTMLCanvasElement) => {
    const seen = new Set<string>();
    Object.assign(window, { seen });
    const look = () => {
      seen.add(canvas.toDataURL());
      requestAnimationFrame(look);
    };
    look();
  });
  const seenCount = (page: Page) => (
    page.evaluate(() => (window as unknown as { seen: Set<string> }).seen.size)
  );
  const toGhent = (page: Page) => page.locator(`main a[href="/station/${GHENT}"]`).click();
  const refresh = async (page: Page) => {
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'updated at' })).toBeAttached();
  };

  test('moves smoothly to the next page', async ({ page }) => {
    await open(page, TRAIN);
    await watch(page);
    await toGhent(page);
    await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');
    await settled(page);
    expect(await seenCount(page)).toBeGreaterThan(3);
  });

  test('jumps for visitors who want less motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, TRAIN);
    await watch(page);
    await toGhent(page);
    await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');
    await settled(page);
    expect(await seenCount(page)).toBe(2);
  });

  test('stays where the visitor put it when the page refreshes', async ({ page }) => {
    await open(page, TRAIN);
    const start = await settled(page);
    await map(page).focus();
    await page.keyboard.press('ArrowLeft');
    const moved = await settled(page);
    expect(moved).not.toBe(start);
    await refresh(page);
    expect(await settled(page)).toBe(moved);
  });

  ['key', 'wheel'].forEach((input) => {
    test(`a ${input} during a move stops it at once`, async ({ page }) => {
      await open(page, TRAIN);
      // Comes in the second frame of the move, and keeps every picture after that.
      await map(page).evaluate((canvas: HTMLCanvasElement, wanted) => {
        const start = canvas.toDataURL();
        const seen = new Set<string>();
        const look = () => {
          const now = canvas.toDataURL();
          if (seen.size > 0) seen.add(now);
          else if (now !== start) {
            canvas.dispatchEvent(
              wanted === 'key'
                ? new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })
                : new WheelEvent('wheel', { deltaY: -1, bubbles: true, cancelable: true }), // so little that it takes one frame
            );
            seen.add(now);
            Object.assign(window, { seen });
          }
          requestAnimationFrame(look);
        };
        look();
      }, input);
      await toGhent(page);
      await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');
      await page.waitForFunction(() => 'seen' in window);
      await page.waitForTimeout(500);
      // Only the step of the key or the wheel itself.
      expect(await seenCount(page)).toBeLessThanOrEqual(2);
    });
  });

  test('after a press that stopped a move, another window size does not send it on', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await open(page, TRAIN);
    await map(page).evaluate((canvas: HTMLCanvasElement) => {
      const start = canvas.toDataURL();
      const look = () => {
        if (canvas.toDataURL() === start) {
          requestAnimationFrame(look);
          return;
        }
        ['pointerdown', 'pointerup'].forEach((type) => {
          canvas.dispatchEvent(new PointerEvent(type, {
            bubbles: true, pointerId: 1, pointerType: 'mouse', clientX: 5, clientY: 5,
          }));
        });
        Object.assign(window, { pressed: true });
      };
      look();
    });
    await toGhent(page);
    await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');
    await page.waitForFunction(() => 'pressed' in window);
    await settled(page);
    await page.setViewportSize({ width: 1280, height: 700 });
    const height = () => map(page).evaluate((canvas: HTMLCanvasElement) => canvas.height);
    await expect.poll(height).toBe(700);
    const stopped = await settled(page);
    await page.goto(`/station/${GHENT}`);
    await expect(map(page)).toBeVisible();
    expect(await settled(page)).not.toBe(stopped);
  });

  test('goes home to the whole country, unless the visitor moved the map', async ({ page }) => {
    await open(page);
    const country = await settled(page);
    const home = page.getByRole('link', { name: 'Coupling', exact: true });
    await page.goto(TRAIN);
    await expect(map(page)).toBeVisible();
    await settled(page);
    await home.click();
    await expect.poll(() => picture(page)).toBe(country);

    await page.goBack();
    await expect.poll(() => red(page)).toBeGreaterThan(500);
    await settled(page);
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await settled(page);
    await home.click();
    await expect.poll(() => red(page)).toBe(0);
    expect(await settled(page)).not.toBe(country);
  });

  test('does not move for the other tab of a station', async ({ page }) => {
    await open(page, `/station/${GHENT}`);
    await page.getByRole('button', { name: 'Zoom out' }).click();
    const before = await settled(page);
    await page.getByRole('link', { name: 'Arrivals' }).click();
    await expect(page).toHaveURL(/arrivals/);
    expect(await settled(page)).toBe(before);
  });

  test('goes back to a station that is searched for again', async ({ page }) => {
    await open(page, `/station/${GHENT}`);
    const start = await settled(page);
    await page.getByRole('button', { name: 'Zoom out' }).click();
    expect(await settled(page)).not.toBe(start);
    await page.getByRole('combobox', { name: 'Find a station' }).fill('Ghent-Sint-Pieters');
    await page.getByRole('option', { name: 'Ghent-Sint-Pieters', exact: true }).click();
    await expect.poll(() => picture(page)).toBe(start);
  });

  test('goes back to journeys that are searched for again', async ({ page }) => {
    await open(page, JOURNEYS);
    const start = await settled(page);
    await page.getByRole('button', { name: 'Zoom in' }).click();
    expect(await settled(page)).not.toBe(start);
    await page.getByText('Change this search').click();
    await page.getByRole('button', { name: 'Find journeys' }).click();
    await page.mouse.move(100, 100);
    await expect.poll(() => picture(page)).toBe(start);
  });

  test('fits again for later journeys', async ({ page }) => {
    await open(page, JOURNEYS);
    const start = await reach(page, FIRST);
    await page.getByRole('button', { name: 'Zoom out' }).click();
    await settled(page);
    await page.getByRole('link', { name: 'Later' }).click();
    await expect(page).toHaveURL(/time=11%3A42/);
    const shifted = async () => Math.abs((await reach(page, FIRST)).left - start.left);
    await expect.poll(shifted).toBeLessThan(10);
  });
});

test('a station abroad is shown together with Belgium', async ({ page }) => {
  // Frankfurt, where the site has no departures: only the map matters here.
  await open(page, '/station/008011068');
  const land = await amountOf(page, '#fbfaf6');
  expect(land).toBeGreaterThan(5000);
  await page.getByRole('link', { name: 'Coupling', exact: true }).click();
  await expect.poll(() => amountOf(page, '#fbfaf6')).toBeGreaterThan(land * 1.3);
});

test.describe('on a phone', () => {
  test.use({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true,
  });

  test('the route fits above the sheet and a tap opens a station', async ({ page }) => {
    await open(page, TRAIN);
    const { left, right } = await reach(page, TRAIN_RED);
    expect(Math.abs(left - SIDES)).toBeLessThan(10);
    expect(Math.abs(right - (390 - SIDES))).toBeLessThan(10);
    const { x, y } = await pointOf(page, await trainView(page), OOSTENDE);
    await page.touchscreen.tap(x, y);
    await expect(heading(page)).toHaveText('Oostende');
  });
});

test('without the map, the pages still work', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/engine.wasm', (route) => route.abort());
  await page.goto(JOURNEYS);
  await page.getByRole('link', { name: 'Book at NMBS' }).first().focus();
  await page.locator('main ol a[href^="/train/"]').first().click();
  await expect(page).toHaveURL(/\/train\//);
  await page.goBack();
  await expect(page.getByRole('link', { name: 'Book at NMBS' }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the pages have everything but the map', async ({ page }) => {
    await page.goto(TRAIN);
    await expect(page.locator(`main a[href="/station/${EUPEN}"]`)).toBeVisible();
    await page.goto(JOURNEYS);
    await expect(page.getByRole('link', { name: 'Book at NMBS' }).first()).toBeVisible();
  });
});
