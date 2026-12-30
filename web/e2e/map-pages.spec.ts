import { expect, test, type Page } from '@playwright/test';
import { JOURNEY_COLOURS, TRAIN_RED } from '../src/lib/palette.ts';
import { pixelsAcross, type View, type WorldPoint } from '../src/lib/map/view.ts';
import {
  countByColumn,
  countPixels,
  map,
  openWithMap,
  picture,
  placeOf,
  pointOf,
  settledPicture,
  stationPageView,
} from './map-page.ts';
import { createGate } from './page-helpers.ts';
import oneByOne from '../test/one-by-one.ts';

const GHENT = '008892007';
const DAMPOORT = '008893120';
const OOSTENDE = '008891702';
const EUPEN = '008844628';
const LIEGE = '008841004';
const BRUSSELS_SOUTH = '008814001';
const JOURNEYS = `/journey?from=${GHENT}&to=${LIEGE}&date=2026-12-31&time=09%3A00&by=departure`;
const LAND_COLOUR = '#fbfaf6';
const TRAIN = '/train/IC508?date=2026-12-30';

/** Between a route and the left and right side of the map. */
const SIDE_PADDING = 76;

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const countRed = (page: Page) => countPixels(page, TRAIN_RED);
const [FIRST_COLOUR, SECOND_COLOUR] = JOURNEY_COLOURS as [string, string];

/** The first and last column with this colour, and how much each column has of it. */
async function extentOf(page: Page, colour: string) {
  const counts = await countByColumn(page, colour);
  return { left: counts.findIndex(Boolean), right: counts.findLastIndex(Boolean), counts };
}

/** Collects what goes wrong in the page, from now on. */
function collectProblems(page: Page) {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));

  page.on('console', (message) => {
    if (message.type() === 'warning') problems.push(message.text());
  });

  return problems;
}

/** The view that just fits a route from this westernmost to this easternmost place. */
async function viewBetweenEnds(page: Page, west: WorldPoint, east: WorldPoint): Promise<View> {
  const { width } = (await map(page).boundingBox())!;
  const worldWidth = (width - 2 * SIDE_PADDING) / (east.x - west.x);

  return {
    cx: (west.x + east.x) / 2,
    cy: (west.y + east.y) / 2,
    zoom: Math.log2(worldWidth / pixelsAcross(0)),
  };
}

/**
 * The view of the train page of IC 508, that goes from Oostende in the west to Eupen in the east.
 */
function ic508View(page: Page) {
  const oostende = placeOf(OOSTENDE);
  const southernmost = placeOf('008844008'); // Verviers-Central

  return viewBetweenEnds(page, oostende, { x: placeOf(EUPEN).x, y: southernmost.y });
}

test('clicking a station dot opens its page', async ({ page }) => {
  const documentUrls: string[] = [];

  page.on('request', (request) => {
    if (request.isNavigationRequest()) documentUrls.push(request.url());
  });

  await openWithMap(page, `/station/${GHENT}`);
  const dampoort = await pointOf(page, stationPageView(GHENT), DAMPOORT);
  await page.mouse.move(dampoort.x + 60, dampoort.y + 60);
  await expect(map(page)).toHaveCSS('cursor', 'grab');

  await page.mouse.move(dampoort.x, dampoort.y);
  await expect(map(page)).toHaveCSS('cursor', 'pointer');

  await page.mouse.click(dampoort.x, dampoort.y);
  await expect(heading(page)).toHaveText('Ghent-Dampoort');
  expect(documentUrls).toHaveLength(1);

  // And that station is now in the middle.
  await settledPicture(page);
  const ghent = await pointOf(page, stationPageView(DAMPOORT), GHENT);
  await page.mouse.click(ghent.x, ghent.y);
  await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');
});

test('clicking the station of the page itself does not add a step to go back', async ({ page }) => {
  await openWithMap(page, '/');
  await page.goto(`/station/${GHENT}?show=arrivals`);
  await expect(map(page)).toBeVisible();

  await settledPicture(page);
  const historyLength = () => page.evaluate(() => window.history.length);
  const lengthBefore = await historyLength();
  const { x, y } = await pointOf(page, stationPageView(GHENT), GHENT);
  await page.mouse.click(x, y);
  await settledPicture(page);
  await expect(page).toHaveURL(/arrivals/);
  expect(await historyLength()).toBe(lengthBefore);
  // The mouse didn't move after the click, and is still over a station.
  await expect(map(page)).toHaveCSS('cursor', 'pointer');
});

test('a drag that starts on a station does not open its page', async ({ page }) => {
  await openWithMap(page, `/station/${GHENT}`);
  const { x, y } = await pointOf(page, stationPageView(GHENT), DAMPOORT);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 50, y, { steps: 3 });
  await page.mouse.up();
  await settledPicture(page);

  await expect(page).toHaveURL(new RegExp(GHENT));
});

test('the train page zooms to fit its route', async ({ page }) => {
  await openWithMap(page, TRAIN);
  const { left, right } = await extentOf(page, TRAIN_RED);
  const { width } = (await map(page).boundingBox())!;

  expect(Math.abs(left - SIDE_PADDING)).toBeLessThan(10);
  expect(Math.abs(right - (width - SIDE_PADDING))).toBeLessThan(10);
});

test('the stops on the map are the ones in the panel', async ({ page }) => {
  await openWithMap(page, TRAIN);
  const view = await ic508View(page);

  await oneByOne([OOSTENDE, '008833001', EUPEN], async (stationId) => {
    const name = await page.locator(`main a[href="/station/${stationId}"]`).innerText();
    const { x, y } = await pointOf(page, view, stationId);
    await page.mouse.click(x, y);
    await expect(page).toHaveURL(new RegExp(`/station/${stationId}$`));
    await expect(heading(page)).toHaveText(name);

    await page.goBack();
    await expect(heading(page)).toContainText('IC 508');

    await settledPicture(page);
  });
});

/** From Brussels-South to the side of the map's data. */
function ice15View(page: Page) {
  const brusselsSouth = placeOf(BRUSSELS_SOUTH);
  const mapEndX = (6.618 + 180) / 360;

  return viewBetweenEnds(page, brusselsSouth, { x: mapEndX, y: brusselsSouth.y });
}

test('a train abroad is red up to the end of the tracks, and dashed after that', async ({ page }) => {
  const problems = collectProblems(page);
  await openWithMap(page, '/train/ICE15?date=2026-12-31');
  const { left, counts } = await extentOf(page, TRAIN_RED);
  expect(Math.abs(left - SIDE_PADDING)).toBeLessThan(10); // Brussels

  const liege = await pointOf(page, await ice15View(page), LIEGE);
  const liegeColumn = Math.round(liege.x);

  const countGaps = (firstColumn: number, endColumn?: number) => (
    counts.slice(firstColumn, endColumn).filter((count) => count === 0).length
  );

  expect(countGaps(left + 20, liegeColumn - 20)).toBe(0);
  expect(countGaps(counts.length - SIDE_PADDING)).toBeGreaterThan(5);
  expect(counts.slice(-SIDE_PADDING).some(Boolean)).toBe(true);
  expect(problems).toEqual([]);
});

test('a train with cancelled stops is drawn as far as it runs', async ({ page }) => {
  const problems = collectProblems(page);
  await openWithMap(page, '/train/IC509?date=2026-12-30');
  expect(await countRed(page)).toBeGreaterThan(500);

  // It should end in Brussels-South. Brussels-Central, where it no longer goes, is only 2 km
  // further, so zoom in on the end of the line to tell them apart.
  const view = await viewBetweenEnds(page, placeOf(OOSTENDE), placeOf(BRUSSELS_SOUTH));
  const { x, y } = await pointOf(page, view, BRUSSELS_SOUTH);
  await page.mouse.move(x, y);
  await oneByOne(Array(4).fill(-400), (distance) => page.mouse.wheel(0, distance));
  await settledPicture(page);
  expect((await extentOf(page, TRAIN_RED)).right).toBeLessThan(x + 10);

  await page.mouse.click(x, y);
  await expect(heading(page)).toHaveText('Brussels-South/Brussels-Midi');
  expect(problems).toEqual([]);
});

test('a train that is cancelled completely still shows its planned route', async ({ page }) => {
  const problems = collectProblems(page);
  await openWithMap(page, '/train/IC510?date=2026-12-30');

  await expect(page.getByText('This train is cancelled.')).toBeVisible();
  expect(await countRed(page)).toBeGreaterThan(500);
  expect(problems).toEqual([]);
});

test('a page without a train has no route', async ({ page }) => {
  const problems = collectProblems(page);
  await openWithMap(page, '/train/EUR9423?date=2026-12-31');
  expect(await countRed(page)).toBe(0);

  await page.goto(TRAIN);
  await expect.poll(() => countRed(page)).toBeGreaterThan(500);

  await page.getByRole('link', { name: 'Coupling', exact: true }).click();
  await expect.poll(() => countRed(page)).toBe(0);
  expect(problems).toEqual([]);
});

test('an error page has no route', async ({ page }) => {
  await openWithMap(page, TRAIN);
  expect(await countRed(page)).toBeGreaterThan(500);

  // A link inside the site, so that the map stays loaded.
  await page.locator(`main a[href="/station/${GHENT}"]`).evaluate((link) => link.setAttribute('href', '/station/000000000'));
  await page.locator('main a[href="/station/000000000"]').click();
  await expect(page.locator('main ol')).toHaveCount(0);
  await expect(map(page)).toBeVisible();
  await expect.poll(() => countRed(page)).toBe(0);
});

test('journeys have their own colours, and never red', async ({ page }) => {
  const problems = collectProblems(page);
  await openWithMap(page, JOURNEYS);
  const cardCount = await page.locator('main ol > li h2').count();
  expect(cardCount).toBeGreaterThanOrEqual(2);

  await oneByOne(JOURNEY_COLOURS.slice(0, cardCount), async (colour) => {
    expect(await countPixels(page, colour), colour).toBeGreaterThan(100);
  });

  expect(await countRed(page)).toBe(0);
  expect(problems).toEqual([]);
});

test.describe('emphasis', () => {
  const linkInJourney = (page: Page, journeyIndex: number) => (
    page.getByRole('link', { name: 'Book at NMBS' }).nth(journeyIndex)
  );

  /** For the first and the second journey: whether it is drawn in its own, unfaded colour. */
  const standOut = async (page: Page) => [
    (await countPixels(page, FIRST_COLOUR)) > 100,
    (await countPixels(page, SECOND_COLOUR)) > 100,
  ];

  test('focusing a journey emphasises it', async ({ page }) => {
    await openWithMap(page, JOURNEYS);
    const withoutEmphasis = await picture(page);
    await linkInJourney(page, 1).focus();
    await expect.poll(() => standOut(page)).toEqual([false, true]);

    // Within one card nothing changes.
    await page.keyboard.press('Shift+Tab');
    await settledPicture(page);
    expect(await standOut(page)).toEqual([false, true]);

    await linkInJourney(page, 0).focus();
    await expect.poll(() => standOut(page)).toEqual([true, false]);

    await page.getByRole('combobox', { name: 'Find a station' }).focus();
    await expect.poll(() => picture(page)).toBe(withoutEmphasis);
  });

  test('so does the mouse, and after it the focus counts again', async ({ page }) => {
    await openWithMap(page, JOURNEYS);
    await linkInJourney(page, 0).focus();
    await expect.poll(() => standOut(page)).toEqual([true, false]);

    await page.getByRole('heading', { level: 2, name: 'Journey 2' }).hover();
    await expect.poll(() => standOut(page)).toEqual([false, true]);

    await page.mouse.move(100, 100);
    await expect.poll(() => standOut(page)).toEqual([true, false]);
  });
});

test('going back restores the previous route', async ({ page }) => {
  await openWithMap(page, TRAIN);
  const pictureWithRoute = await settledPicture(page);
  expect(await countRed(page)).toBeGreaterThan(500);

  await page.locator(`main a[href="/station/${GHENT}"]`).click();
  await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');
  await expect.poll(() => countRed(page)).toBe(0);

  await page.goBack();
  await expect.poll(() => picture(page)).toBe(pictureWithRoute);
});

test('the map shows the last page when it was still loading during a few', async ({ page }) => {
  const mapFileGate = createGate();

  await page.route('**/map.bin', async (route) => {
    await mapFileGate.opened;
    await route.continue();
  });

  await page.goto(TRAIN);
  await page.locator(`main a[href="/station/${GHENT}"]`).click();
  await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');

  await page.goBack();
  await expect(heading(page)).toContainText('IC 508');

  mapFileGate.open();
  await expect(map(page)).toBeVisible();
  await expect.poll(() => countRed(page)).toBeGreaterThan(500);
  expect(Math.abs((await extentOf(page, TRAIN_RED)).left - SIDE_PADDING)).toBeLessThan(10);
});

test.describe('the camera', () => {
  /** Keeps every picture the map paints from now on. */
  const watchPictures = (page: Page) => map(page).evaluate((canvas: HTMLCanvasElement) => {
    const seenPictures = new Set<string>();
    Object.assign(window, { seenPictures });

    const lookEveryFrame = () => {
      seenPictures.add(canvas.toDataURL());
      requestAnimationFrame(lookEveryFrame);
    };

    lookEveryFrame();
  });

  const countSeenPictures = (page: Page) => (
    page.evaluate(() => (window as unknown as { seenPictures: Set<string> }).seenPictures.size)
  );

  const clickGhent = (page: Page) => page.locator(`main a[href="/station/${GHENT}"]`).click();
  const refreshPage = async (page: Page) => {
    await page.getByRole('button', { name: 'Refresh' }).click();

    await expect(page.getByRole('status').filter({ hasText: 'updated at' })).toBeAttached();
  };

  test('moves smoothly to the next page', async ({ page }) => {
    await openWithMap(page, TRAIN);
    await watchPictures(page);
    await clickGhent(page);
    await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');

    await settledPicture(page);
    expect(await countSeenPictures(page)).toBeGreaterThan(3);
  });

  test('jumps for visitors who want less motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openWithMap(page, TRAIN);
    await watchPictures(page);
    await clickGhent(page);
    await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');

    await settledPicture(page);
    expect(await countSeenPictures(page)).toBe(2);
  });

  test('stays where the visitor put it when the page refreshes', async ({ page }) => {
    await openWithMap(page, TRAIN);
    const startPicture = await settledPicture(page);
    await map(page).focus();
    await page.keyboard.press('ArrowLeft');
    const pictureAfterMove = await settledPicture(page);
    expect(pictureAfterMove).not.toBe(startPicture);

    await refreshPage(page);
    expect(await settledPicture(page)).toBe(pictureAfterMove);
  });

  ['key', 'wheel'].forEach((input) => {
    test(`a ${input} during a move stops it at once`, async ({ page }) => {
      await openWithMap(page, TRAIN);

      // Comes in the second frame of the move, and keeps every picture after that.
      await map(page).evaluate((canvas: HTMLCanvasElement, inputName) => {
        const startPicture = canvas.toDataURL();
        const seenPictures = new Set<string>();

        const sendInput = () => canvas.dispatchEvent(
          inputName === 'key'
            ? new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })
            // So little that it takes one frame.
            : new WheelEvent('wheel', { deltaY: -1, bubbles: true, cancelable: true }),
        );

        const lookEveryFrame = () => {
          const currentPicture = canvas.toDataURL();

          if (seenPictures.size > 0) {
            seenPictures.add(currentPicture);
          } else if (currentPicture !== startPicture) {
            sendInput();
            seenPictures.add(currentPicture);
            Object.assign(window, { seenPictures });
          }

          requestAnimationFrame(lookEveryFrame);
        };

        lookEveryFrame();
      }, input);

      await clickGhent(page);
      await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');

      await page.waitForFunction(() => 'seenPictures' in window);
      await page.waitForTimeout(500);
      // Only the step of the key or the wheel itself.
      expect(await countSeenPictures(page)).toBeLessThanOrEqual(2);
    });
  });

  test('after a press that stopped a move, another window size does not send it on', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await openWithMap(page, TRAIN);

    await map(page).evaluate((canvas: HTMLCanvasElement) => {
      const startPicture = canvas.toDataURL();

      const pressWhenMoving = () => {
        if (canvas.toDataURL() === startPicture) {
          requestAnimationFrame(pressWhenMoving);

          return;
        }

        ['pointerdown', 'pointerup'].forEach((type) => {
          canvas.dispatchEvent(new PointerEvent(type, {
            bubbles: true, pointerId: 1, pointerType: 'mouse', clientX: 5, clientY: 5,
          }));
        });

        Object.assign(window, { hasPressed: true });
      };

      pressWhenMoving();
    });

    await clickGhent(page);
    await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');

    await page.waitForFunction(() => 'hasPressed' in window);
    await settledPicture(page);
    await page.setViewportSize({ width: 1280, height: 700 });
    const canvasHeight = () => map(page).evaluate((canvas: HTMLCanvasElement) => canvas.height);
    await expect.poll(canvasHeight).toBe(700);

    const pictureAfterStop = await settledPicture(page);
    await page.goto(`/station/${GHENT}`);
    await expect(map(page)).toBeVisible();
    expect(await settledPicture(page)).not.toBe(pictureAfterStop);
  });

  test('goes home to the whole country, unless the visitor moved the map', async ({ page }) => {
    await openWithMap(page);
    const countryPicture = await settledPicture(page);
    const homeLink = page.getByRole('link', { name: 'Coupling', exact: true });
    await page.goto(TRAIN);
    await expect(map(page)).toBeVisible();

    await settledPicture(page);
    await homeLink.click();
    await expect.poll(() => picture(page)).toBe(countryPicture);

    await page.goBack();
    await expect.poll(() => countRed(page)).toBeGreaterThan(500);

    await settledPicture(page);
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await settledPicture(page);
    await homeLink.click();
    await expect.poll(() => countRed(page)).toBe(0);
    expect(await settledPicture(page)).not.toBe(countryPicture);
  });

  test('does not move for the other tab of a station', async ({ page }) => {
    await openWithMap(page, `/station/${GHENT}`);
    await page.getByRole('button', { name: 'Zoom out' }).click();
    const pictureBefore = await settledPicture(page);
    await page.getByRole('link', { name: 'Arrivals' }).click();

    await expect(page).toHaveURL(/arrivals/);
    expect(await settledPicture(page)).toBe(pictureBefore);
  });

  test('goes back to a station that is searched for again', async ({ page }) => {
    await openWithMap(page, `/station/${GHENT}`);
    const startPicture = await settledPicture(page);
    await page.getByRole('button', { name: 'Zoom out' }).click();
    expect(await settledPicture(page)).not.toBe(startPicture);

    await page.getByRole('combobox', { name: 'Find a station' }).fill('Ghent-Sint-Pieters');
    await page.getByRole('option', { name: 'Ghent-Sint-Pieters', exact: true }).click();
    await expect.poll(() => picture(page)).toBe(startPicture);
  });

  test('goes back to journeys that are searched for again', async ({ page }) => {
    await openWithMap(page, JOURNEYS);
    const startPicture = await settledPicture(page);
    await page.getByRole('button', { name: 'Zoom in' }).click();
    expect(await settledPicture(page)).not.toBe(startPicture);

    await page.getByText('Change this search').click();
    await page.getByRole('button', { name: 'Find journeys' }).click();
    await page.mouse.move(100, 100);
    await expect.poll(() => picture(page)).toBe(startPicture);
  });

  test('fits again for later journeys', async ({ page }) => {
    await openWithMap(page, JOURNEYS);
    const extentBefore = await extentOf(page, FIRST_COLOUR);
    await page.getByRole('button', { name: 'Zoom out' }).click();
    await settledPicture(page);
    await page.getByRole('link', { name: 'Later' }).click();
    await expect(page).toHaveURL(/time=11%3A42/);

    const distanceToOldLeft = async () => {
      const extentAfter = await extentOf(page, FIRST_COLOUR);
      return Math.abs(extentAfter.left - extentBefore.left);
    };

    await expect.poll(distanceToOldLeft).toBeLessThan(10);
  });
});

test('a station abroad is shown together with Belgium', async ({ page }) => {
  // Frankfurt, where the site has no departures: only the map matters here.
  await openWithMap(page, '/station/008011068');
  const landPixelCount = await countPixels(page, LAND_COLOUR);
  expect(landPixelCount).toBeGreaterThan(5000);

  await page.getByRole('link', { name: 'Coupling', exact: true }).click();
  await expect.poll(() => countPixels(page, LAND_COLOUR)).toBeGreaterThan(landPixelCount * 1.3);
});

test.describe('on a phone', () => {
  test.use({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true,
  });

  test('the route fits above the sheet and a tap opens a station', async ({ page }) => {
    await openWithMap(page, TRAIN);
    const { left, right } = await extentOf(page, TRAIN_RED);
    expect(Math.abs(left - SIDE_PADDING)).toBeLessThan(10);
    expect(Math.abs(right - (390 - SIDE_PADDING))).toBeLessThan(10);

    const { x, y } = await pointOf(page, await ic508View(page), OOSTENDE);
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
