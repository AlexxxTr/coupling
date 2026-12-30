import { expect, test, type Page } from '@playwright/test';
import { map, open, settled } from './map-page.ts';
import oneByOne from '../test/one-by-one.ts';

const FAILED = 'The map could not be loaded';
const credit = (page: Page) => page.getByRole('link', { name: '© OpenStreetMap contributors' });

/**
 * Which part of the map has the colour of Belgian land: more of it means closer, or better centred.
 */
const landShare = (page: Page) => map(page).evaluate((canvas: HTMLCanvasElement) => {
  const colour = getComputedStyle(canvas).getPropertyValue('--map-land').trim();
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  let land = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] === r && data[i + 1] === g && data[i + 2] === b) land += 1;
  }
  return land / (data.length / 4);
});

/** Keeps the picture in the page, to compare with later. */
const remember = (page: Page) => map(page).evaluate((canvas: HTMLCanvasElement) => {
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  (window as unknown as { remembered: Uint8ClampedArray }).remembered = data;
});

/**
 * Which part of the picture is the remembered one, moved by (movedX, movedY). The sides, where new
 * map appears, don't count.
 */
const sameAfterMoving = (page: Page, movedX: number, movedY: number) => map(page).evaluate(
  (canvas: HTMLCanvasElement, [dx, dy]) => {
    const before = (window as unknown as { remembered: Uint8ClampedArray }).remembered;
    const { width, height } = canvas;
    const { data: after } = canvas.getContext('2d')!.getImageData(0, 0, width, height);
    let same = 0;
    let all = 0;
    for (let y = 150; y < height - 150; y += 1) {
      for (let x = 150; x < width - 150; x += 1) {
        const [a, b] = [(y * width + x) * 4, ((y - dy!) * width + x - dx!) * 4];
        all += 1;
        if ([0, 1, 2].every((i) => Math.abs(after[a + i]! - before[b + i]!) < 24)) same += 1;
      }
    }
    return same / all;
  },
  [movedX, movedY],
);

async function centre(page: Page) {
  const {
    x, y, width, height,
  } = (await map(page).boundingBox())!;
  return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) };
}

test('drag moves the map', async ({ page }) => {
  await open(page);
  await remember(page);
  const { x, y } = await centre(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y - 20, { steps: 4 });
  await page.mouse.move(x + 100, y - 40, { steps: 4 });
  await settled(page);
  expect(await sameAfterMoving(page, 100, -40)).toBeGreaterThan(0.99);
  expect(await sameAfterMoving(page, 0, 0)).toBeLessThan(0.97);

  await page.mouse.up();
  const dropped = await settled(page);
  await page.mouse.move(x, y);
  expect(await settled(page)).toBe(dropped);
});

test('a drag goes on outside the map', async ({ page }) => {
  await open(page);
  await remember(page);
  const box = (await map(page).boundingBox())!;
  const [x, y] = [box.x + box.width - 40, 300];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 100, y, { steps: 5 });
  await page.mouse.up();
  await settled(page);
  expect(await sameAfterMoving(page, 100, 0)).toBeGreaterThan(0.99);
});

test('wheel zooms', async ({ page }) => {
  await open(page);
  const country = await landShare(page);
  const { x, y } = await centre(page);
  await page.mouse.move(x, y);
  await oneByOne(Array(5).fill(-200), (distance) => page.mouse.wheel(0, distance));
  await settled(page);
  expect(await landShare(page)).toBeGreaterThan(country + 0.2);
  await oneByOne(Array(20).fill(200), (distance) => page.mouse.wheel(0, distance));
  await settled(page);
  expect(await landShare(page)).toBeLessThan(country);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test('+ − and arrow keys work when the map has focus', async ({ page }) => {
  await open(page);
  const first = await settled(page);
  await oneByOne(['ArrowLeft', '+', '-'], async (key) => {
    await page.keyboard.press(key);
  });
  expect(await settled(page)).toBe(first);

  await map(page).focus();
  await remember(page);
  await page.keyboard.press('ArrowLeft');
  await settled(page);
  expect(await sameAfterMoving(page, 80, 0)).toBeGreaterThan(0.99);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await settled(page);
  expect(await sameAfterMoving(page, 0, -80)).toBeGreaterThan(0.99);
  await page.keyboard.press('ArrowUp');

  const country = await landShare(page);
  await oneByOne([['+', '-'], ['=', '-']] as const, async ([closer, further]) => {
    await page.keyboard.press(closer);
    await settled(page);
    expect(await landShare(page), closer).toBeGreaterThan(country + 0.1);
    await page.keyboard.press(further);
    await settled(page);
    expect(await landShare(page), further).toBeCloseTo(country, 2);
  });
});

test('the map can be reached with Tab, shows its focus and does not trap it', async ({ page }) => {
  await open(page);
  await page.getByRole('contentinfo').getByRole('link').last().focus();
  await page.keyboard.press('Tab');
  await expect(map(page)).toBeFocused();
  await expect(map(page)).toHaveCSS('outline-style', 'solid');
  await expect(map(page)).toHaveAccessibleName(/in the panel/);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeFocused();
  const country = await landShare(page);
  await page.keyboard.press('Enter');
  await settled(page);
  expect(await landShare(page)).toBeGreaterThan(country + 0.1);
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await settled(page);
  expect(await landShare(page)).toBeCloseTo(country, 2);
});

test('nothing runs while the map stands still', async ({ page }) => {
  await page.addInitScript(() => {
    const original = window.requestAnimationFrame;
    const counter = window as unknown as { frames: number };
    counter.frames = 0;
    window.requestAnimationFrame = (callback) => {
      counter.frames += 1;
      return original(callback);
    };
  });
  const frames = () => page.evaluate(() => (window as unknown as { frames: number }).frames);
  await open(page);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await settled(page);
  const before = await frames();
  expect(before).toBeGreaterThan(1);
  await page.waitForTimeout(500);
  expect(await frames()).toBe(before);
});

test('the map is loaded once for all pages', async ({ page }) => {
  const loads: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/map/')) loads.push(request.url());
  });
  await open(page);
  await page.getByRole('combobox', { name: 'Find a station' }).fill('agde');
  await page.getByRole('option').first().click();
  await expect(page).toHaveURL(/station/);
  await expect(map(page)).toBeVisible();
  expect(loads).toHaveLength(3);
});

test('until the visitor moves the map, it fits every window size', async ({ page }) => {
  await open(page);
  const large = await settled(page);
  await page.setViewportSize({ width: 1000, height: 600 });
  await open(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  const width = () => map(page).evaluate((canvas: HTMLCanvasElement) => canvas.width);
  await expect.poll(width).toBe(880);
  expect(await settled(page)).toBe(large);
});

test('a drag ends when the browser takes the pointer away', async ({ page }) => {
  await open(page);
  const { x, y } = await centre(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 3 });
  const dropped = await settled(page);
  // Without a pointerup, as when a dialog opens in between.
  await map(page).evaluate((canvas: HTMLCanvasElement) => canvas.releasePointerCapture(1));
  await page.mouse.move(x + 120, y + 50, { steps: 3 });
  expect(await settled(page)).toBe(dropped);
});

test('another window size keeps the centre and a sharp picture', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await settled(page);
  const middle = () => map(page).evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(canvas.width / 2 - 50, canvas.height / 2 - 50, 100, 100);
    return [...data];
  });
  const before = await middle();
  await page.setViewportSize({ width: 1080, height: 620 });
  const size = () => (
    map(page).evaluate((canvas: HTMLCanvasElement) => [canvas.width, canvas.height])
  );
  await expect.poll(size).toEqual([680, 620]);
  expect(await map(page).boundingBox()).toEqual({
    x: 0, y: 0, width: 680, height: 620,
  });
  const after = await middle();
  // The edges of lines may differ a little.
  const same = after.filter((value, i) => Math.abs(value - before[i]!) < 24);
  expect(same.length / before.length).toBeGreaterThan(0.99);
});

test('the picture gets sharper when the screen does', async ({ page }) => {
  await open(page);
  const cdp = await page.context().newCDPSession(page);
  const shape = () => map(page).evaluate((canvas: HTMLCanvasElement) => [
    canvas.width,
    canvas.height,
    canvas.clientWidth,
    canvas.clientHeight,
  ]);
  // As with the browser's zoom, the size changes too. Without that, the emulation doesn't tell the
  // page.
  await oneByOne([[1282, 2], [1284, 1.5]] as const, async ([width, deviceScaleFactor]) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width, height: 720, deviceScaleFactor, mobile: false,
    });
    const mapWidth = width - 400;
    await expect.poll(shape).toEqual([
      mapWidth * deviceScaleFactor,
      720 * deviceScaleFactor,
      mapWidth,
      720,
    ]);
  });
  expect(await landShare(page)).toBeGreaterThan(0.1);
});

test.describe('on a phone', () => {
  test.use({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true,
  });

  test('the canvas is as sharp as the screen and the controls are above the sheet', async ({ page }) => {
    await open(page);
    const box = (await map(page).boundingBox())!;
    const canvas = await map(page).evaluate((element: HTMLCanvasElement) => ({
      w: element.width,
      h: element.height,
    }));
    expect(canvas.w).toBe(390 * 3);
    expect(canvas.h / 3).toBeCloseTo(box.height, 1);
    const sheet = (await page.getByRole('banner').boundingBox())!.y - 16;
    const zoomButtons = await page.getByRole('button', { name: /^Zoom/ }).all();
    await oneByOne([credit(page), ...zoomButtons], async (control) => {
      const { y, height } = (await control.boundingBox())!;
      expect(y + height).toBeLessThanOrEqual(sheet);
      await control.click({ trial: true }); // nothing lies over it
    });
    await oneByOne(zoomButtons, async (button) => {
      const { width, height } = (await button.boundingBox())!;
      expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
    });
  });

  test('two fingers zoom, and the page scrolls only outside the map', async ({ page }) => {
    await open(page);
    const country = await landShare(page);
    const { x, y } = await centre(page);
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...touchPoints: { x: number; y: number }[]) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });

    await touch('touchStart', { x: x - 30, y }, { x: x + 30, y });
    await oneByOne([40, 60, 80, 100, 120], (distance) => (
      touch('touchMove', { x: x - distance, y }, { x: x + distance, y })
    ));
    await touch('touchEnd');
    await settled(page);
    expect(await landShare(page)).toBeGreaterThan(country + 0.2);

    const swipe = async (from: number) => {
      await touch('touchStart', { x: 60, y: from });
      await oneByOne([20, 40, 60, 80, 100, 120, 140, 160, 180, 200], (distance) => (
        touch('touchMove', { x: 60, y: from - distance })
      ));
      await touch('touchEnd');
      await page.waitForTimeout(200);
      return page.evaluate(() => window.scrollY);
    };
    expect(await swipe(300)).toBe(0);
    expect(await swipe(800)).toBeGreaterThan(50);
  });

  test('the map comes back into view when it gets the keyboard focus', async ({ page }) => {
    await open(page);
    await page.getByRole('contentinfo').getByRole('link').last().focus();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.keyboard.press('Tab');
    await expect(map(page)).toBeFocused();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });
});

test.describe('the map area says so and the panel still works', () => {
  async function expectFailure(page: Page) {
    await expect(page.getByRole('status').filter({ hasText: FAILED })).toBeVisible();
    await expect(map(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Zoom/ })).toHaveCount(0);
    await expect(credit(page)).toBeVisible();
    await page.getByRole('combobox', { name: 'Find a station' }).fill('gent sint');
    await page.getByRole('option').first().click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ghent-Sint-Pieters');
    await expect(page.getByText(FAILED)).toBeVisible();
  }

  test('with engine.wasm blocked, the panel still works and the map area says "The map could not be loaded"', async ({ page }) => {
    await page.route('**/engine.wasm', (route) => route.abort());
    await page.goto('/');
    await expectFailure(page);
  });

  test('when loading takes too long', async ({ page }) => {
    await page.clock.install();
    await page.route('**/map.bin', () => {}); // no answer
    await page.goto('/');
    await expect(page.getByRole('status').filter({ hasText: 'Loading map…' })).toBeVisible();
    await page.clock.fastForward(31_000);
    await page.clock.resume();
    await expectFailure(page);
  });

  test('when map.bin does not exist', async ({ page }) => {
    await page.route('**/map.bin', (route) => route.fulfill({ status: 404, body: 'Not found' }));
    await page.goto('/');
    await expectFailure(page);
  });

  test('when the browser has no WebAssembly', async ({ page }) => {
    await page.addInitScript(() => Reflect.deleteProperty(window, 'WebAssembly'));
    await page.goto('/');
    await expectFailure(page);
  });

  test('when the browser has no 2D canvas', async ({ page }) => {
    await page.addInitScript(() => {
      HTMLCanvasElement.prototype.getContext = () => null;
    });
    await page.goto('/');
    await expectFailure(page);
  });

  test('when the engine crashes twice while it is used', async ({ page }) => {
    await page.addInitScript(() => {
      const Real = WebAssembly.Instance;
      const made: WebAssembly.Instance[] = [];
      WebAssembly.Instance = class extends Real {
        constructor(module: WebAssembly.Module, imports?: WebAssembly.Imports) {
          super(module, imports);
          made.push(this);
        }
      };
      // A list at address 0 is a real trap, after which this instance can't be used any more.
      Object.assign(window, {
        crash: () => {
          try {
            (made.at(-1)!.exports.eng_set_highlight as (...values: unknown[]) => void)(0n, 0, 5);
            return null;
          } catch {
            return made.length;
          }
        },
      });
    });
    const crash = () => page.evaluate(() => (window as unknown as { crash: () => number }).crash());
    await open(page);
    const first = await settled(page);
    expect(await crash()).toBe(1);
    await map(page).focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
    expect(await settled(page)).toBe(first);
    expect(await crash()).toBe(2);
    await page.keyboard.press('ArrowLeft');
    await expectFailure(page);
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
    await open(page);
    await expect(credit(page)).toBeInViewport({ ratio: 1 });
    await expect(credit(page)).toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');
    await credit(page).click({ trial: true }); // nothing lies over it
  });
});
