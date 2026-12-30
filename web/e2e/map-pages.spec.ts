import { expect, test, type Page } from '@playwright/test';
import { JOURNEY_COLOURS, TRAIN_RED } from '../src/lib/palette.ts';
import { pixelsAcross, type View, type WorldPoint } from '../src/lib/map/view.ts';
import {
  countByColumn,
  countPixels,
  map,
  openWithMap,
  takePicture,
  placeOf,
  pointOf,
  waitForSettledPicture,
  stationPageView,
} from './map-page.ts';
import { createGate } from './page-helpers.ts';
import oneByOne from '../test/one-by-one.ts';

const GHENT_ID = '008892007';
const DAMPOORT_ID = '008893120';
const OOSTENDE_ID = '008891702';
const EUPEN_ID = '008844628';
const LIEGE_ID = '008841004';
const BRUSSELS_SOUTH_ID = '008814001';
const JOURNEYS_PATH = `/journey?from=${GHENT_ID}&to=${LIEGE_ID}&date=2026-12-31&time=09%3A00&by=departure`;
const LAND_COLOUR = '#fbfaf6';
const TRAIN_PATH = '/train/IC508?date=2026-12-30';

/** Between a route and the left and right side of the map. */
const SIDE_PADDING_PX = 76;

const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const countRed = (page: Page) => countPixels(page, TRAIN_RED);
const [FIRST_COLOUR, SECOND_COLOUR] = JOURNEY_COLOURS as [string, string];

/** The first and last column with this colour, and how much each column has of it. */
async function extentOf(page: Page, colour: string) {
  const countsByColumn = await countByColumn(page, colour);

  return {
    leftColumn: countsByColumn.findIndex(Boolean),
    rightColumn: countsByColumn.findLastIndex(Boolean),
    countsByColumn,
  };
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
async function computeViewBetweenEnds(
  page: Page,
  west: WorldPoint,
  east: WorldPoint,
): Promise<View> {
  const { width } = (await map(page).boundingBox())!;
  const worldWidth = (width - 2 * SIDE_PADDING_PX) / (east.x - west.x);

  return {
    cx: (west.x + east.x) / 2,
    cy: (west.y + east.y) / 2,
    zoom: Math.log2(worldWidth / pixelsAcross(0)),
  };
}

/**
 * The view of the train page of IC 508, that goes from Oostende in the west to Eupen in the east.
 */
function computeIc508View(page: Page) {
  const oostende = placeOf(OOSTENDE_ID);
  const southernmost = placeOf('008844008'); // Verviers-Central

  return computeViewBetweenEnds(page, oostende, { x: placeOf(EUPEN_ID).x, y: southernmost.y });
}

test('clicking a station dot opens its page', async ({ page }) => {
  const documentUrls: string[] = [];

  page.on('request', (request) => {
    if (request.isNavigationRequest()) documentUrls.push(request.url());
  });

  await openWithMap(page, `/station/${GHENT_ID}`);

  const dampoort = await pointOf(page, stationPageView(GHENT_ID), DAMPOORT_ID);
  await page.mouse.move(dampoort.x + 60, dampoort.y + 60);
  await expect(map(page)).toHaveCSS('cursor', 'grab');

  await page.mouse.move(dampoort.x, dampoort.y);
  await expect(map(page)).toHaveCSS('cursor', 'pointer');

  await page.mouse.click(dampoort.x, dampoort.y);
  await expect(heading(page)).toHaveText('Ghent-Dampoort');
  expect(documentUrls).toHaveLength(1);

  // And that station is now in the middle.
  await waitForSettledPicture(page);
  const ghent = await pointOf(page, stationPageView(DAMPOORT_ID), GHENT_ID);
  await page.mouse.click(ghent.x, ghent.y);
  await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');
});

test('clicking the station of the page itself does not add a step to go back', async ({ page }) => {
  await openWithMap(page, '/');
  await page.goto(`/station/${GHENT_ID}?show=arrivals`);
  await expect(map(page)).toBeVisible();

  await waitForSettledPicture(page);

  const readHistoryLength = () => page.evaluate(() => window.history.length);
  const historyLengthBefore = await readHistoryLength();

  const { x, y } = await pointOf(page, stationPageView(GHENT_ID), GHENT_ID);
  await page.mouse.click(x, y);
  await waitForSettledPicture(page);

  await expect(page).toHaveURL(/arrivals/);
  expect(await readHistoryLength()).toBe(historyLengthBefore);

  // The mouse didn't move after the click, and is still over a station.
  await expect(map(page)).toHaveCSS('cursor', 'pointer');
});

test('a drag that starts on a station does not open its page', async ({ page }) => {
  await openWithMap(page, `/station/${GHENT_ID}`);
  const { x, y } = await pointOf(page, stationPageView(GHENT_ID), DAMPOORT_ID);

  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 50, y, { steps: 3 });
  await page.mouse.up();
  await waitForSettledPicture(page);

  await expect(page).toHaveURL(new RegExp(GHENT_ID));
});

test('the train page zooms to fit its route', async ({ page }) => {
  await openWithMap(page, TRAIN_PATH);
  const { leftColumn, rightColumn } = await extentOf(page, TRAIN_RED);
  const { width } = (await map(page).boundingBox())!;

  expect(Math.abs(leftColumn - SIDE_PADDING_PX)).toBeLessThan(10);
  expect(Math.abs(rightColumn - (width - SIDE_PADDING_PX))).toBeLessThan(10);
});

test('the stops on the map are the ones in the panel', async ({ page }) => {
  await openWithMap(page, TRAIN_PATH);
  const view = await computeIc508View(page);

  await oneByOne([OOSTENDE_ID, '008833001', EUPEN_ID], async (stationId) => {
    const name = await page.locator(`main a[href="/station/${stationId}"]`).innerText();
    const { x, y } = await pointOf(page, view, stationId);

    await page.mouse.click(x, y);
    await expect(page).toHaveURL(new RegExp(`/station/${stationId}$`));
    await expect(heading(page)).toHaveText(name);

    await page.goBack();
    await expect(heading(page)).toContainText('IC 508');

    await waitForSettledPicture(page);
  });
});

/** From Brussels-South to the side of the map's data. */
function computeIce15View(page: Page) {
  const brusselsSouth = placeOf(BRUSSELS_SOUTH_ID);
  const mapEndX = (6.618 + 180) / 360;

  return computeViewBetweenEnds(page, brusselsSouth, { x: mapEndX, y: brusselsSouth.y });
}

test('a train abroad is red up to the end of the tracks, and dashed after that', async ({ page }) => {
  const problems = collectProblems(page);
  await openWithMap(page, '/train/ICE15?date=2026-12-31');
  const { leftColumn, countsByColumn } = await extentOf(page, TRAIN_RED);
  expect(Math.abs(leftColumn - SIDE_PADDING_PX)).toBeLessThan(10); // Brussels

  const liege = await pointOf(page, await computeIce15View(page), LIEGE_ID);
  const liegeColumn = Math.round(liege.x);

  const countGaps = (firstColumn: number, endColumn?: number) => (
    countsByColumn.slice(firstColumn, endColumn).filter((count) => count === 0).length
  );

  expect(countGaps(leftColumn + 20, liegeColumn - 20)).toBe(0);
  expect(countGaps(countsByColumn.length - SIDE_PADDING_PX)).toBeGreaterThan(5);
  expect(countsByColumn.slice(-SIDE_PADDING_PX).some(Boolean)).toBe(true);
  expect(problems).toEqual([]);
});

test('a train with cancelled stops is drawn as far as it runs', async ({ page }) => {
  const problems = collectProblems(page);
  await openWithMap(page, '/train/IC509?date=2026-12-30');
  expect(await countRed(page)).toBeGreaterThan(500);

  // It should end in Brussels-South. Brussels-Central, where it no longer goes, is only 2 km
  // further, so zoom in on the end of the line to tell them apart.
  const view = await computeViewBetweenEnds(page, placeOf(OOSTENDE_ID), placeOf(BRUSSELS_SOUTH_ID));
  const { x, y } = await pointOf(page, view, BRUSSELS_SOUTH_ID);

  await page.mouse.move(x, y);
  await oneByOne(Array(4).fill(-400), (distance) => page.mouse.wheel(0, distance));
  await waitForSettledPicture(page);
  expect((await extentOf(page, TRAIN_RED)).rightColumn).toBeLessThan(x + 10);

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

  await page.goto(TRAIN_PATH);
  await expect.poll(() => countRed(page)).toBeGreaterThan(500);

  await page.getByRole('link', { name: 'Coupling', exact: true }).click();
  await expect.poll(() => countRed(page)).toBe(0);
  expect(problems).toEqual([]);
});

test('an error page has no route', async ({ page }) => {
  await openWithMap(page, TRAIN_PATH);
  expect(await countRed(page)).toBeGreaterThan(500);

  // A link inside the site, so that the map stays loaded.
  await page.locator(`main a[href="/station/${GHENT_ID}"]`).evaluate((link) => link.setAttribute('href', '/station/000000000'));
  await page.locator('main a[href="/station/000000000"]').click();
  await expect(page.locator('main ol')).toHaveCount(0);
  await expect(map(page)).toBeVisible();
  await expect.poll(() => countRed(page)).toBe(0);
});

test('journeys have their own colours, and never red', async ({ page }) => {
  const problems = collectProblems(page);
  await openWithMap(page, JOURNEYS_PATH);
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
  const readStandingOut = async (page: Page) => [
    (await countPixels(page, FIRST_COLOUR)) > 100,
    (await countPixels(page, SECOND_COLOUR)) > 100,
  ];

  test('focusing a journey emphasises it', async ({ page }) => {
    await openWithMap(page, JOURNEYS_PATH);
    const pictureWithoutEmphasis = await takePicture(page);

    await linkInJourney(page, 1).focus();
    await expect.poll(() => readStandingOut(page)).toEqual([false, true]);

    // Within one card nothing changes.
    await page.keyboard.press('Shift+Tab');
    await waitForSettledPicture(page);
    expect(await readStandingOut(page)).toEqual([false, true]);

    await linkInJourney(page, 0).focus();
    await expect.poll(() => readStandingOut(page)).toEqual([true, false]);

    await page.getByRole('combobox', { name: 'Find a station' }).focus();
    await expect.poll(() => takePicture(page)).toBe(pictureWithoutEmphasis);
  });

  test('so does the mouse, and after it the focus counts again', async ({ page }) => {
    await openWithMap(page, JOURNEYS_PATH);
    await linkInJourney(page, 0).focus();
    await expect.poll(() => readStandingOut(page)).toEqual([true, false]);

    await page.getByRole('heading', { level: 2, name: 'Journey 2' }).hover();
    await expect.poll(() => readStandingOut(page)).toEqual([false, true]);

    await page.mouse.move(100, 100);
    await expect.poll(() => readStandingOut(page)).toEqual([true, false]);
  });
});

test('going back restores the previous route', async ({ page }) => {
  await openWithMap(page, TRAIN_PATH);
  const pictureWithRoute = await waitForSettledPicture(page);
  expect(await countRed(page)).toBeGreaterThan(500);

  await page.locator(`main a[href="/station/${GHENT_ID}"]`).click();
  await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');
  await expect.poll(() => countRed(page)).toBe(0);

  await page.goBack();
  await expect.poll(() => takePicture(page)).toBe(pictureWithRoute);
});

test('the map shows the last page when it was still loading during a few', async ({ page }) => {
  const mapFileGate = createGate();

  await page.route('**/map.bin', async (route) => {
    await mapFileGate.opened;
    await route.continue();
  });

  await page.goto(TRAIN_PATH);
  await page.locator(`main a[href="/station/${GHENT_ID}"]`).click();
  await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');

  await page.goBack();
  await expect(heading(page)).toContainText('IC 508');

  mapFileGate.open();
  await expect(map(page)).toBeVisible();
  await expect.poll(() => countRed(page)).toBeGreaterThan(500);
  expect(Math.abs((await extentOf(page, TRAIN_RED)).leftColumn - SIDE_PADDING_PX)).toBeLessThan(10);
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

  const clickGhent = (page: Page) => page.locator(`main a[href="/station/${GHENT_ID}"]`).click();

  const refreshPage = async (page: Page) => {
    await page.getByRole('button', { name: 'Refresh' }).click();

    await expect(page.getByRole('status').filter({ hasText: 'updated at' })).toBeAttached();
  };

  test('moves smoothly to the next page', async ({ page }) => {
    await openWithMap(page, TRAIN_PATH);
    await watchPictures(page);
    await clickGhent(page);
    await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');

    await waitForSettledPicture(page);
    expect(await countSeenPictures(page)).toBeGreaterThan(3);
  });

  test('jumps for visitors who want less motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openWithMap(page, TRAIN_PATH);
    await watchPictures(page);
    await clickGhent(page);
    await expect(heading(page)).toHaveText('Ghent-Sint-Pieters');

    await waitForSettledPicture(page);
    expect(await countSeenPictures(page)).toBe(2);
  });

  test('stays where the visitor put it when the page refreshes', async ({ page }) => {
    await openWithMap(page, TRAIN_PATH);
    const startPicture = await waitForSettledPicture(page);

    await map(page).focus();
    await page.keyboard.press('ArrowLeft');
    const pictureAfterMove = await waitForSettledPicture(page);
    expect(pictureAfterMove).not.toBe(startPicture);

    await refreshPage(page);
    expect(await waitForSettledPicture(page)).toBe(pictureAfterMove);
  });

  ['key', 'wheel'].forEach((input) => {
    test(`a ${input} during a move stops it at once`, async ({ page }) => {
      await openWithMap(page, TRAIN_PATH);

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
    await openWithMap(page, TRAIN_PATH);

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
    await waitForSettledPicture(page);
    await page.setViewportSize({ width: 1280, height: 700 });

    const readCanvasHeight = () => map(page).evaluate((canvas: HTMLCanvasElement) => canvas.height);
    await expect.poll(readCanvasHeight).toBe(700);

    const pictureAfterStop = await waitForSettledPicture(page);
    await page.goto(`/station/${GHENT_ID}`);
    await expect(map(page)).toBeVisible();
    expect(await waitForSettledPicture(page)).not.toBe(pictureAfterStop);
  });

  test('goes home to the whole country, unless the visitor moved the map', async ({ page }) => {
    await openWithMap(page);
    const countryPicture = await waitForSettledPicture(page);
    const homeLink = page.getByRole('link', { name: 'Coupling', exact: true });

    await page.goto(TRAIN_PATH);
    await expect(map(page)).toBeVisible();

    await waitForSettledPicture(page);
    await homeLink.click();
    await expect.poll(() => takePicture(page)).toBe(countryPicture);

    await page.goBack();
    await expect.poll(() => countRed(page)).toBeGreaterThan(500);

    await waitForSettledPicture(page);
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await waitForSettledPicture(page);

    await homeLink.click();
    await expect.poll(() => countRed(page)).toBe(0);
    expect(await waitForSettledPicture(page)).not.toBe(countryPicture);
  });

  test('does not move for the other tab of a station', async ({ page }) => {
    await openWithMap(page, `/station/${GHENT_ID}`);
    await page.getByRole('button', { name: 'Zoom out' }).click();
    const pictureBefore = await waitForSettledPicture(page);

    await page.getByRole('link', { name: 'Arrivals' }).click();

    await expect(page).toHaveURL(/arrivals/);
    expect(await waitForSettledPicture(page)).toBe(pictureBefore);
  });

  test('goes back to a station that is searched for again', async ({ page }) => {
    await openWithMap(page, `/station/${GHENT_ID}`);
    const startPicture = await waitForSettledPicture(page);
    await page.getByRole('button', { name: 'Zoom out' }).click();
    expect(await waitForSettledPicture(page)).not.toBe(startPicture);

    await page.getByRole('combobox', { name: 'Find a station' }).fill('Ghent-Sint-Pieters');
    await page.getByRole('option', { name: 'Ghent-Sint-Pieters', exact: true }).click();
    await expect.poll(() => takePicture(page)).toBe(startPicture);
  });

  test('goes back to journeys that are searched for again', async ({ page }) => {
    await openWithMap(page, JOURNEYS_PATH);
    const startPicture = await waitForSettledPicture(page);
    await page.getByRole('button', { name: 'Zoom in' }).click();
    expect(await waitForSettledPicture(page)).not.toBe(startPicture);

    await page.getByText('Change this search').click();
    await page.getByRole('button', { name: 'Find journeys' }).click();
    await page.mouse.move(100, 100);
    await expect.poll(() => takePicture(page)).toBe(startPicture);
  });

  test('fits again for later journeys', async ({ page }) => {
    await openWithMap(page, JOURNEYS_PATH);
    const extentBefore = await extentOf(page, FIRST_COLOUR);

    await page.getByRole('button', { name: 'Zoom out' }).click();
    await waitForSettledPicture(page);

    await page.getByRole('link', { name: 'Later' }).click();
    await expect(page).toHaveURL(/time=11%3A42/);

    const measureDistanceToOldLeft = async () => {
      const extentAfter = await extentOf(page, FIRST_COLOUR);
      return Math.abs(extentAfter.leftColumn - extentBefore.leftColumn);
    };

    await expect.poll(measureDistanceToOldLeft).toBeLessThan(10);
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
    await openWithMap(page, TRAIN_PATH);
    const { leftColumn, rightColumn } = await extentOf(page, TRAIN_RED);
    expect(Math.abs(leftColumn - SIDE_PADDING_PX)).toBeLessThan(10);
    expect(Math.abs(rightColumn - (390 - SIDE_PADDING_PX))).toBeLessThan(10);

    const { x, y } = await pointOf(page, await computeIc508View(page), OOSTENDE_ID);
    await page.touchscreen.tap(x, y);
    await expect(heading(page)).toHaveText('Oostende');
  });
});

test('without the map, the pages still work', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/engine.wasm', (route) => route.abort());

  await page.goto(JOURNEYS_PATH);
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
    await page.goto(TRAIN_PATH);
    await expect(page.locator(`main a[href="/station/${EUPEN_ID}"]`)).toBeVisible();

    await page.goto(JOURNEYS_PATH);
    await expect(page.getByRole('link', { name: 'Book at NMBS' }).first()).toBeVisible();
  });
});
