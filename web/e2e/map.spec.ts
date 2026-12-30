import { expect, test, type Page } from '@playwright/test';
import { map, openWithMap, waitForSettledPicture } from './map-page.ts';
import oneByOne from '../test/one-by-one.ts';

const FAILED_MESSAGE = 'The map could not be loaded';
const credit = (page: Page) => page.getByRole('link', { name: '© OpenStreetMap contributors' });

/**
 * Which part of the map has the colour of Belgian land: more of it means closer, or better centred.
 */
const measureLandShare = (page: Page) => map(page).evaluate((canvas: HTMLCanvasElement) => {
  const colour = getComputedStyle(canvas).getPropertyValue('--map-land').trim();

  const [red, green, blue] = [1, 3, 5].map((startIndex) => (
    parseInt(colour.slice(startIndex, startIndex + 2), 16)
  ));

  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  let landPixelCount = 0;

  // Four numbers per pixel: red, green, blue and alpha.
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] === red && data[i + 1] === green && data[i + 2] === blue) landPixelCount += 1;
  }

  return landPixelCount / (data.length / 4);
});

/** Keeps the picture in the page, to compare with later. */
const rememberPicture = (page: Page) => map(page).evaluate((canvas: HTMLCanvasElement) => {
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  (window as unknown as { remembered: Uint8ClampedArray }).remembered = data;
});

/**
 * Which part of the picture is the remembered one, moved by (movedX, movedY). The sides, where new
 * map appears, don't count.
 */
const measureShareMovedBy = (page: Page, movedX: number, movedY: number) => map(page).evaluate(
  (canvas: HTMLCanvasElement, [deltaX, deltaY]) => {
    const pixelsBefore = (window as unknown as { remembered: Uint8ClampedArray }).remembered;
    const { width, height } = canvas;
    const { data: pixelsAfter } = canvas.getContext('2d')!.getImageData(0, 0, width, height);
    let sameCount = 0;
    let comparedCount = 0;

    for (let y = 150; y < height - 150; y += 1) {
      for (let x = 150; x < width - 150; x += 1) {
        const indexAfter = (y * width + x) * 4;
        const indexBefore = ((y - deltaY!) * width + x - deltaX!) * 4;

        const isSame = [0, 1, 2].every((channel) => (
          Math.abs(pixelsAfter[indexAfter + channel]! - pixelsBefore[indexBefore + channel]!) < 24
        ));

        comparedCount += 1;
        if (isSame) sameCount += 1;
      }
    }

    return sameCount / comparedCount;
  },
  [movedX, movedY],
);

/** The point in the middle of the map. */
async function findCentreOfMap(page: Page) {
  const {
    x, y, width, height,
  } = (await map(page).boundingBox())!;

  return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) };
}

test('drag moves the map', async ({ page }) => {
  await openWithMap(page);
  await rememberPicture(page);

  const { x, y } = await findCentreOfMap(page);
  await page.mouse.move(x, y);
  await page.mouse.down();

  await page.mouse.move(x + 60, y - 20, { steps: 4 });
  await page.mouse.move(x + 100, y - 40, { steps: 4 });
  await waitForSettledPicture(page);

  expect(await measureShareMovedBy(page, 100, -40)).toBeGreaterThan(0.99);
  expect(await measureShareMovedBy(page, 0, 0)).toBeLessThan(0.97);

  await page.mouse.up();
  const pictureAfterDrop = await waitForSettledPicture(page);

  await page.mouse.move(x, y);
  expect(await waitForSettledPicture(page)).toBe(pictureAfterDrop);
});

test('a drag goes on outside the map', async ({ page }) => {
  await openWithMap(page);
  await rememberPicture(page);

  const box = (await map(page).boundingBox())!;
  const x = box.x + box.width - 40;
  const y = 300;
  await page.mouse.move(x, y);
  await page.mouse.down();

  await page.mouse.move(x + 100, y, { steps: 5 });
  await page.mouse.up();
  await waitForSettledPicture(page);

  expect(await measureShareMovedBy(page, 100, 0)).toBeGreaterThan(0.99);
});

test('wheel zooms', async ({ page }) => {
  await openWithMap(page);
  const countryLandShare = await measureLandShare(page);

  const { x, y } = await findCentreOfMap(page);
  await page.mouse.move(x, y);
  await oneByOne(Array(5).fill(-200), (distance) => page.mouse.wheel(0, distance));
  await waitForSettledPicture(page);
  expect(await measureLandShare(page)).toBeGreaterThan(countryLandShare + 0.2);

  await oneByOne(Array(20).fill(200), (distance) => page.mouse.wheel(0, distance));
  await waitForSettledPicture(page);
  expect(await measureLandShare(page)).toBeLessThan(countryLandShare);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test('+ − and arrow keys work when the map has focus', async ({ page }) => {
  await openWithMap(page);
  const pictureBefore = await waitForSettledPicture(page);

  await oneByOne(['ArrowLeft', '+', '-'], async (key) => {
    await page.keyboard.press(key);
  });

  expect(await waitForSettledPicture(page)).toBe(pictureBefore);

  await map(page).focus();
  await rememberPicture(page);
  await page.keyboard.press('ArrowLeft');
  await waitForSettledPicture(page);
  expect(await measureShareMovedBy(page, 80, 0)).toBeGreaterThan(0.99);

  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await waitForSettledPicture(page);
  expect(await measureShareMovedBy(page, 0, -80)).toBeGreaterThan(0.99);

  await page.keyboard.press('ArrowUp');

  const countryLandShare = await measureLandShare(page);

  await oneByOne([['+', '-'], ['=', '-']] as const, async ([zoomInKey, zoomOutKey]) => {
    await page.keyboard.press(zoomInKey);
    await waitForSettledPicture(page);
    expect(await measureLandShare(page), zoomInKey).toBeGreaterThan(countryLandShare + 0.1);

    await page.keyboard.press(zoomOutKey);
    await waitForSettledPicture(page);
    expect(await measureLandShare(page), zoomOutKey).toBeCloseTo(countryLandShare, 2);
  });
});

test('the map can be reached with Tab, shows its focus and does not trap it', async ({ page }) => {
  await openWithMap(page);
  await page.getByRole('contentinfo').getByRole('link').last().focus();
  await page.keyboard.press('Tab');

  await expect(map(page)).toBeFocused();
  await expect(map(page)).toHaveCSS('outline-style', 'solid');
  await expect(map(page)).toHaveAccessibleName(/in the panel/);

  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeFocused();

  const countryLandShare = await measureLandShare(page);
  await page.keyboard.press('Enter');
  await waitForSettledPicture(page);
  expect(await measureLandShare(page)).toBeGreaterThan(countryLandShare + 0.1);

  await page.getByRole('button', { name: 'Zoom out' }).click();
  await waitForSettledPicture(page);
  expect(await measureLandShare(page)).toBeCloseTo(countryLandShare, 2);
});

test('nothing runs while the map stands still', async ({ page }) => {
  await page.addInitScript(() => {
    const realRequestFrame = window.requestAnimationFrame;
    const pageWindow = window as unknown as { frameCount: number };
    pageWindow.frameCount = 0;

    window.requestAnimationFrame = (callback) => {
      pageWindow.frameCount += 1;

      return realRequestFrame(callback);
    };
  });

  const readFrameCount = () => (
    page.evaluate(() => (window as unknown as { frameCount: number }).frameCount)
  );

  await openWithMap(page);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await waitForSettledPicture(page);

  const frameCountBefore = await readFrameCount();
  expect(frameCountBefore).toBeGreaterThan(1);

  await page.waitForTimeout(500);
  expect(await readFrameCount()).toBe(frameCountBefore);
});

test('the map is loaded once for all pages', async ({ page }) => {
  const requestedMapFiles: string[] = [];

  page.on('request', (request) => {
    if (request.url().includes('/map/')) requestedMapFiles.push(request.url());
  });

  await openWithMap(page);
  await page.getByRole('combobox', { name: 'Find a station' }).fill('agde');
  await page.getByRole('option').first().click();

  await expect(page).toHaveURL(/station/);
  await expect(map(page)).toBeVisible();
  expect(requestedMapFiles).toHaveLength(3);
});

test('until the visitor moves the map, it fits every window size', async ({ page }) => {
  await openWithMap(page);
  const pictureAtFullSize = await waitForSettledPicture(page);

  await page.setViewportSize({ width: 1000, height: 600 });
  await openWithMap(page);

  await page.setViewportSize({ width: 1280, height: 720 });
  const readCanvasWidth = () => map(page).evaluate((canvas: HTMLCanvasElement) => canvas.width);

  await expect.poll(readCanvasWidth).toBe(880);
  expect(await waitForSettledPicture(page)).toBe(pictureAtFullSize);
});

test('a drag ends when the browser takes the pointer away', async ({ page }) => {
  await openWithMap(page);

  const { x, y } = await findCentreOfMap(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 3 });
  const pictureBeforeRelease = await waitForSettledPicture(page);

  // Without a pointerup, as when a dialog opens in between.
  await map(page).evaluate((canvas: HTMLCanvasElement) => canvas.releasePointerCapture(1));
  await page.mouse.move(x + 120, y + 50, { steps: 3 });

  expect(await waitForSettledPicture(page)).toBe(pictureBeforeRelease);
});

test('another window size keeps the centre and a sharp picture', async ({ page }) => {
  await openWithMap(page);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await waitForSettledPicture(page);

  /** The square of 100 pixels in the middle. */
  const readMiddleOfPicture = () => map(page).evaluate((canvas: HTMLCanvasElement) => {
    const left = canvas.width / 2 - 50;
    const top = canvas.height / 2 - 50;
    const { data } = canvas.getContext('2d')!.getImageData(left, top, 100, 100);

    return [...data];
  });

  const middleBefore = await readMiddleOfPicture();
  await page.setViewportSize({ width: 1080, height: 620 });

  const readCanvasSize = () => (
    map(page).evaluate((canvas: HTMLCanvasElement) => [canvas.width, canvas.height])
  );

  await expect.poll(readCanvasSize).toEqual([680, 620]);

  expect(await map(page).boundingBox()).toEqual({
    x: 0, y: 0, width: 680, height: 620,
  });

  const middleAfter = await readMiddleOfPicture();
  // The edges of lines may differ a little.
  const sameValues = middleAfter.filter((value, i) => Math.abs(value - middleBefore[i]!) < 24);
  expect(sameValues.length / middleBefore.length).toBeGreaterThan(0.99);
});

test('the picture gets sharper when the screen does', async ({ page }) => {
  await openWithMap(page);
  const devTools = await page.context().newCDPSession(page);

  const readCanvasSizes = () => map(page).evaluate((canvas: HTMLCanvasElement) => [
    canvas.width,
    canvas.height,
    canvas.clientWidth,
    canvas.clientHeight,
  ]);

  // As with the browser's zoom, the size changes too. Without that, the emulation doesn't tell the
  // page.
  await oneByOne([[1282, 2], [1284, 1.5]] as const, async ([width, deviceScaleFactor]) => {
    await devTools.send('Emulation.setDeviceMetricsOverride', {
      width, height: 720, deviceScaleFactor, mobile: false,
    });

    const mapWidth = width - 400;

    await expect.poll(readCanvasSizes).toEqual([
      mapWidth * deviceScaleFactor,
      720 * deviceScaleFactor,
      mapWidth,
      720,
    ]);
  });

  expect(await measureLandShare(page)).toBeGreaterThan(0.1);
});

test.describe('on a phone', () => {
  test.use({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true,
  });

  test('the canvas is as sharp as the screen and the controls are above the sheet', async ({ page }) => {
    await openWithMap(page);
    const box = (await map(page).boundingBox())!;

    const canvasSize = await map(page).evaluate((canvas: HTMLCanvasElement) => ({
      width: canvas.width,
      height: canvas.height,
    }));

    expect(canvasSize.width).toBe(390 * 3);
    expect(canvasSize.height / 3).toBeCloseTo(box.height, 1);

    const headerBox = (await page.getByRole('banner').boundingBox())!;
    const sheetTop = headerBox.y - 16;
    const zoomButtons = await page.getByRole('button', { name: /^Zoom/ }).all();

    await oneByOne([credit(page), ...zoomButtons], async (control) => {
      const { y, height } = (await control.boundingBox())!;

      expect(y + height).toBeLessThanOrEqual(sheetTop);

      await control.click({ trial: true }); // nothing lies over it
    });

    await oneByOne(zoomButtons, async (button) => {
      const { width, height } = (await button.boundingBox())!;

      expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
    });
  });

  test('two fingers zoom, and the page scrolls only outside the map', async ({ page }) => {
    await openWithMap(page);
    const countryLandShare = await measureLandShare(page);
    const { x, y } = await findCentreOfMap(page);
    const devTools = await page.context().newCDPSession(page);

    const touch = (
      type: 'touchStart' | 'touchMove' | 'touchEnd',
      ...touchPoints: { x: number; y: number }[]
    ) => devTools.send('Input.dispatchTouchEvent', { type, touchPoints });

    await touch('touchStart', { x: x - 30, y }, { x: x + 30, y });

    await oneByOne([40, 60, 80, 100, 120], (distance) => (
      touch('touchMove', { x: x - distance, y }, { x: x + distance, y })
    ));

    await touch('touchEnd');
    await waitForSettledPicture(page);
    expect(await measureLandShare(page)).toBeGreaterThan(countryLandShare + 0.2);

    /** Swipes up, and gives how far the page is scrolled after it. */
    const scrollBySwipe = async (startY: number) => {
      await touch('touchStart', { x: 60, y: startY });

      await oneByOne([20, 40, 60, 80, 100, 120, 140, 160, 180, 200], (distance) => (
        touch('touchMove', { x: 60, y: startY - distance })
      ));

      await touch('touchEnd');
      await page.waitForTimeout(200);

      return page.evaluate(() => window.scrollY);
    };

    expect(await scrollBySwipe(300)).toBe(0);
    expect(await scrollBySwipe(800)).toBeGreaterThan(50);
  });

  test('the map comes back into view when it gets the keyboard focus', async ({ page }) => {
    await openWithMap(page);
    await page.getByRole('contentinfo').getByRole('link').last().focus();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.keyboard.press('Tab');

    await expect(map(page)).toBeFocused();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });
});

test.describe('the map area says so and the panel still works', () => {
  async function expectOnlyMapFailed(page: Page) {
    await expect(page.getByRole('status').filter({ hasText: FAILED_MESSAGE })).toBeVisible();
    await expect(map(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Zoom/ })).toHaveCount(0);
    await expect(credit(page)).toBeVisible();

    await page.getByRole('combobox', { name: 'Find a station' }).fill('gent sint');
    await page.getByRole('option').first().click();

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ghent-Sint-Pieters');
    await expect(page.getByText(FAILED_MESSAGE)).toBeVisible();
  }

  test('with engine.wasm blocked, the panel still works and the map area says "The map could not be loaded"', async ({ page }) => {
    await page.route('**/engine.wasm', (route) => route.abort());
    await page.goto('/');
    await expectOnlyMapFailed(page);
  });

  test('when loading takes too long', async ({ page }) => {
    await page.clock.install();
    await page.route('**/map.bin', () => {}); // no answer
    await page.goto('/');

    await expect(page.getByRole('status').filter({ hasText: 'Loading map…' })).toBeVisible();

    await page.clock.fastForward(31_000);
    await page.clock.resume();
    await expectOnlyMapFailed(page);
  });

  test('when map.bin does not exist', async ({ page }) => {
    await page.route('**/map.bin', (route) => route.fulfill({ status: 404, body: 'Not found' }));
    await page.goto('/');
    await expectOnlyMapFailed(page);
  });

  test('when the browser has no WebAssembly', async ({ page }) => {
    await page.addInitScript(() => Reflect.deleteProperty(window, 'WebAssembly'));
    await page.goto('/');
    await expectOnlyMapFailed(page);
  });

  test('when the browser has no 2D canvas', async ({ page }) => {
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.getContext = () => null;
    });

    await page.goto('/');
    await expectOnlyMapFailed(page);
  });

  test('when the engine crashes twice while it is used', async ({ page }) => {
    await page.addInitScript(() => {
      const RealInstance = WebAssembly.Instance;
      const instances: WebAssembly.Instance[] = [];

      WebAssembly.Instance = class extends RealInstance {
        constructor(module: WebAssembly.Module, imports?: WebAssembly.Imports) {
          super(module, imports);
          instances.push(this);
        }
      };

      // A list at address 0 is a real trap, after which this instance can't be used any more.
      Object.assign(window, {
        /** Returns how many instances there are, or null when it did not crash. */
        crash: () => {
          const { eng_set_highlight: setHighlight } = instances.at(-1)!.exports;

          try {
            (setHighlight as (...values: unknown[]) => void)(0n, 0, 5);

            return null;
          } catch {
            return instances.length;
          }
        },
      });
    });

    const crashEngine = () => (
      page.evaluate(() => (window as unknown as { crash: () => number }).crash())
    );

    await openWithMap(page);
    const pictureBefore = await waitForSettledPicture(page);
    expect(await crashEngine()).toBe(1);

    await map(page).focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
    expect(await waitForSettledPicture(page)).toBe(pictureBefore);
    expect(await crashEngine()).toBe(2);

    await page.keyboard.press('ArrowLeft');
    await expectOnlyMapFailed(page);
  });
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the map area explains itself and credits OpenStreetMap', async ({ page }) => {
    await page.goto('/');

    // getByText doesn't look inside <noscript>.
    await expect(page.locator('noscript p')).toBeVisible();
    await expect(page.locator('noscript p')).toHaveText(/^The map needs JavaScript/);
    await expect(credit(page)).toBeVisible();
    await expect(page.getByRole('button', { name: /^Zoom/ })).toHaveCount(0);
    await expect(page.getByText('Loading map')).toHaveCount(0);
  });
});

test('"© OpenStreetMap contributors" is visible', async ({ page }) => {
  const sizes = [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
    { width: 320, height: 568 },
  ];

  await oneByOne(sizes, async (size) => {
    await page.setViewportSize(size);
    await openWithMap(page);

    await expect(credit(page)).toBeInViewport({ ratio: 1 });
    await expect(credit(page)).toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');

    await credit(page).click({ trial: true }); // nothing lies over it
  });
});
