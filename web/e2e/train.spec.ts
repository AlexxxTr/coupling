import { expect, test, type Page } from '@playwright/test';
import oneByOne from '../test/one-by-one.ts';

const IC508 = '/train/IC508?date=2026-12-31';
const LATE = '/train/EC9246?date=2026-12-30';
const PARTLY_CANCELLED = '/train/IC509?date=2026-12-31';
const UNKNOWN = '/train/EUR9423?date=2026-12-31';
const IRAIL_IS_DOWN = '/train/IC1?date=2026-12-31';

/** 00:25 in Belgium on 31 December 2026, when IC 522 leaves Brussels-South. */
const AT_0025 = Date.parse('2026-12-31T00:25+01:00') / 1000;
/** For the page's clock: trains that ended long ago are not refreshed. */
const MORNING = new Date('2026-12-31T08:00+01:00');

/** When EC 9246 reaches Brussels-South: planned at 17:17, and 16 minutes late. */
const LATE_END = Date.parse('2026-12-30T17:33+01:00');

const main = (page: Page) => page.getByRole('main');
const stops = (page: Page) => main(page).locator('ol > li');
const stop = (page: Page, name: string) => stops(page).filter({ hasText: name });

/** Event handlers only work once Svelte has taken over the server's HTML. */
async function open(page: Page, url: string) {
  const response = await page.goto(url);
  await page.waitForLoadState('networkidle');
  return response!;
}

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('IC508 lists its stops in order as an <ol>', async ({ page }) => {
    const response = await page.goto(IC508);
    expect(response!.status()).toBe(200);
    expect(response!.headers()['cache-control']).toContain('no-store');
    await expect(page).toHaveTitle('IC 508 — Oostende to Eupen – Coupling');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('IC 508 — Oostende to Eupen');
    await expect(main(page)).toContainText('Thursday 31 December 2026');
    await expect(stops(page).getByRole('link')).toHaveText([
      'Oostende', 'Brugge', 'Ghent-Sint-Pieters', 'Brussels-South/Brussels-Midi', 'Brussels-Central',
      'Brussels-North', 'Leuven', 'Liège-Guillemins', 'Verviers-Central', 'Welkenraedt', 'Eupen',
    ]);
    await expect(stops(page).first()).toContainText('Departure 08:42');
    await expect(stops(page).first()).not.toContainText('Arrival');
    await expect(stop(page, 'Brugge')).toContainText(/Arrival 08:55\s+Departure 08:58/);
    await expect(stops(page).last()).toContainText('Arrival 11:42');
    await expect(stops(page).last()).not.toContainText('Departure');
  });

  test('each stop links to its station', async ({ page }) => {
    await page.goto(IC508);
    await stops(page).getByRole('link', { name: 'Ghent-Sint-Pieters' }).click();
    await expect(page).toHaveURL('/station/008892007');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ghent-Sint-Pieters');
  });

  test('a departure on the station page links to its train', async ({ page }) => {
    await page.goto('/station/008892007');
    await page.getByRole('link', { name: 'P 8972', exact: true }).click();
    await expect(page).toHaveURL('/train/P8972?date=2026-12-30');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'P 8972 — Ghent-Sint-Pieters to Geraardsbergen',
    );
    await expect(stop(page, 'Denderleeuw')).toContainText('Platform 6');
  });

  test('the refresh button stays on the same train and date', async ({ page }) => {
    await page.goto(IC508);
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page).toHaveURL(IC508);
    await expect(stops(page)).toHaveCount(11);
  });

  test('a train boarded after midnight is the one that started the evening before', async ({ page }) => {
    await oneByOne([['', '00:25'], ['?show=arrivals', '00:21']] as const, async ([board, name]) => {
      await page.goto(`/station/008814001${board}`);
      await expect(page.getByRole('row').filter({ hasText: 'IC 522' })).toContainText(name);
      await page.getByRole('link', { name: 'IC 522', exact: true }).click();
      await expect(page).toHaveURL('/train/IC522?date=2026-12-30');
      await expect(main(page)).toContainText('Starts on Wednesday 30 December 2026');
      await expect(stop(page, 'Brussels-South')).toContainText(/Arrival 00:21 next day\s+Departure 00:25 next day/);
    });
  });

  test('a train that starts after midnight keeps its date', async ({ page }) => {
    await oneByOne([['IC 560', '00:10'], ['IC 561', '04:20']] as const, async ([name, start]) => {
      await page.goto('/station/008814001');
      await page.getByRole('link', { name, exact: true }).click();
      await expect(main(page)).toContainText('Starts on Thursday 31 December 2026');
      await expect(stops(page).first()).toContainText(`Departure ${start}`);
    });
  });

  test('keeps the date when the train of the day before is not found', async ({ page }) => {
    const response = await page.goto(`/train/IC523?date=2026-12-31&at=${AT_0025}`);
    expect(response!.status()).toBe(200);
    await expect(main(page)).toContainText('Starts on Thursday 31 December 2026');
  });

  test('does not show the wrong train when iRail fails during the check', async ({ page }) => {
    const url = `/train/IC524?date=2026-12-31&at=${AT_0025}`;
    const response = await page.goto(url);
    expect(response!.status()).toBe(503);
    await expect(main(page)).toContainText('Train information is unavailable right now');
    await expect(stops(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page).toHaveURL(url);
  });

  [320, 390].forEach((width) => {
    test(`nothing sticks out at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await oneByOne([IC508, LATE, PARTLY_CANCELLED, UNKNOWN, IRAIL_IS_DOWN], async (url) => {
        await page.goto(url);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), url).toBe(width);
      });
    });
  });
});

test('a delayed stop shows "+5 min"', async ({ page }) => {
  await page.goto(LATE);
  await expect(stop(page, 'Rotterdam CS')).toContainText('Departure 15:10 +5 min');
  // Arrival and departure each have their own delay.
  await expect(stop(page, 'Antwerp-Central')).toContainText(/Arrival 16:16\s+\+6 min\s+Departure 16:19\s+\+16 min/);
});

test('a cancelled stop is struck through and says "Cancelled"', async ({ page }) => {
  await page.goto(PARTLY_CANCELLED);
  const ghent = stop(page, 'Ghent-Sint-Pieters');
  await expect(ghent).toContainText('Cancelled');
  await expect(ghent.locator('s')).toHaveText(['Ghent-Sint-Pieters', '09:20', '09:26']);
  await expect(stop(page, 'Brugge')).not.toContainText('Cancelled');
  await expect(main(page)).not.toContainText('This train is cancelled');
});

test('the title names the stops where the train really starts and ends', async ({ page }) => {
  await page.goto(PARTLY_CANCELLED);
  await expect(page).toHaveTitle('IC 508 — Oostende to Brussels-South/Brussels-Midi – Coupling');
});

test('a stop with only its departure cancelled keeps its arrival', async ({ page }) => {
  await page.goto(PARTLY_CANCELLED);
  const brussels = stop(page, 'Brussels-South');
  await expect(brussels).toContainText(/Arrival 09:53\s+Departure cancelled/);
  await expect(brussels.locator('s')).toHaveCount(0);
});

test('a train to Germany shows its foreign stops', async ({ page }) => {
  await page.goto('/train/ICE15?date=2026-12-31');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'ICE 15 — Brussels-South/Brussels-Midi to Frankfurt am Main Hbf',
  );
  await expect(stops(page).getByRole('link')).toHaveText([
    'Brussels-South/Brussels-Midi', 'Brussels-North', 'Liège-Guillemins', 'Aachen Hbf', 'Köln Hbf',
    'Frankfurt am Main Hbf',
  ]);
});

test('a train without details is a friendly 404', async ({ page }) => {
  const response = await page.goto(UNKNOWN);
  expect(response!.status()).toBe(404);
  await expect(page).toHaveTitle('Train EUR9423 – Coupling');
  await expect(main(page)).toContainText('No information for this train on this date');
  await expect(main(page)).toContainText('Thursday 31 December 2026');
  await expect(main(page)).toContainText('international');
  await expect(main(page).getByRole('link', { name: 'home page' })).toHaveAttribute('href', '/');
  await expect(main(page).getByRole('link', { name: 'Wednesday 30 December 2026' })).toHaveAttribute(
    'href',
    '/train/EUR9423?date=2026-12-30',
  );
  await expect(page.getByRole('button', { name: 'Refresh' })).toHaveCount(0);
});

test('a train without details is also friendly after a click on a link', async ({ page }) => {
  await open(page, UNKNOWN);
  await main(page).getByRole('link', { name: 'Wednesday 30 December 2026' }).click();
  await expect(page).toHaveURL('/train/EUR9423?date=2026-12-30');
  await expect(main(page)).toContainText('No information for this train on this date');
  await expect(main(page)).toContainText('Tuesday 29 December 2026');
});

test('iRail down shows a message, not an error', async ({ page }) => {
  const response = await page.goto(IRAIL_IS_DOWN);
  expect(response!.status()).toBe(503);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Train IC1');
  await expect(main(page)).toContainText('Train information is unavailable right now');
  await expect(page.locator('body')).not.toContainText(/\bat .+:\d+:\d+|127\.0\.0\.1|Error/);
});

test('date=banana gives a 400 page', async ({ page }) => {
  await oneByOne(['banana', '2026-02-30'], async (date) => {
    const response = await page.goto(`/train/IC508?date=${date}`);
    expect(response!.status()).toBe(400);
    await expect(page).toHaveTitle('Not a valid date – Coupling');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Not a valid date');
    await expect(main(page).getByRole('link', { name: 'home page' })).toBeVisible();
  });
});

test('an impossible train number gives a 404 page', async ({ page }) => {
  const response = await page.goto('/train/IC-508');
  expect(response!.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Train not found');
});

test('a train number in small letters goes to the real address', async ({ page }) => {
  await page.goto('/train/ic508?date=2026-12-31');
  await expect(page).toHaveURL(IC508);
  await expect(stops(page)).toHaveCount(11);
});

test('refreshes by hand and every 60 s, and keeps the list without a connection', async ({ page }) => {
  let requests = 0;
  page.on('request', (request) => {
    if (request.url().includes('__data.json')) requests += 1;
  });
  await page.clock.install({ time: MORNING });
  await open(page, IC508);
  const button = page.getByRole('button', { name: 'Refresh' });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('status').filter({ hasText: /^Train information updated at \d\d:\d\d$/ }),
  ).toBeAttached();
  await expect(button).toBeFocused();
  expect(requests).toBe(1);
  await page.waitForLoadState('networkidle');
  await page.clock.runFor(61_000);
  await expect.poll(() => requests).toBe(2);
  await page.waitForLoadState('networkidle');
  await page.context().setOffline(true);
  await page.clock.runFor(61_000);
  await expect(page.getByText('Could not refresh')).toBeVisible();
  await expect(stops(page)).toHaveCount(11);
});

test('refreshes after arriving through a link too', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-30T16:37+01:00') });
  await open(page, '/station/008892007');
  await page.getByRole('link', { name: 'P 8972', exact: true }).click();
  await expect(stops(page)).toHaveCount(11);
  await page.waitForLoadState('networkidle');
  const refreshed = page.waitForRequest(/\/train\/P8972\/__data\.json/);
  await page.clock.runFor(61_000);
  await refreshed;
});

test('after a click a night train is the right one too', async ({ page }) => {
  await open(page, '/station/008814001');
  await page.getByRole('link', { name: 'IC 522', exact: true }).click();
  await expect(page).toHaveURL('/train/IC522?date=2026-12-30');
  await expect(main(page)).toContainText('Starts on Wednesday 30 December 2026');
});

test.describe('a refresh that is still busy when going to another train', () => {
  (['fails', 'succeeds'] as const).forEach((outcome) => {
    test(`has no effect there when it ${outcome}`, async ({ page }) => {
      let answer = () => {};
      const mayAnswer = new Promise<void>((resolve) => {
        answer = resolve;
      });
      let checks = 0;
      await page.route('**/search?q=', async (route) => {
        checks += 1;
        if (checks === 1) {
          await mayAnswer;
          await (outcome === 'fails' ? route.abort() : route.continue());
        } else {
          await route.continue();
        }
      });
      const loaded: string[] = [];
      page.on('request', (request) => {
        if (request.url().includes('__data.json')) loaded.push(new URL(request.url()).searchParams.get('date')!);
      });
      await open(page, '/train/IC522?date=2026-12-31');
      const button = page.getByRole('button', { name: 'Refresh' });
      await button.click();
      await expect.poll(() => checks).toBe(1);
      await expect(button).toHaveAttribute('aria-disabled', 'true');
      await main(page).getByRole('link', { name: 'Wednesday 30 December 2026' }).click();
      await expect(page).toHaveURL('/train/IC522?date=2026-12-30');
      await expect(button).toHaveAttribute('aria-disabled', 'false');

      answer();
      await page.waitForTimeout(300);
      expect(loaded).toEqual(['2026-12-30']);
      await expect(page.getByText('Could not refresh')).toHaveCount(0);
      await expect(page.getByRole('status').filter({ hasText: /updated|connection/ })).toHaveCount(0);

      await button.click();
      await expect(page.getByRole('status').filter({ hasText: 'Train information updated' })).toBeAttached();
    });
  });
});

test('a refresh whose data comes in after going to another train has no effect there', async ({ page }) => {
  let answer = () => {};
  const mayAnswer = new Promise<void>((resolve) => {
    answer = resolve;
  });
  let loads = 0;
  await page.route('**/__data.json?*', async (route) => {
    loads += 1;
    if (loads === 1) await mayAnswer;
    await route.continue().catch(() => {}); // the page may have dropped it
  });
  await open(page, '/train/IC522?date=2026-12-31');
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect.poll(() => loads).toBe(1);
  await main(page).getByRole('link', { name: 'Wednesday 30 December 2026' }).click();
  await expect(main(page)).toContainText('Starts on Wednesday 30 December 2026');
  answer();
  await page.waitForTimeout(300);
  await expect(main(page)).toContainText('Starts on Wednesday 30 December 2026');
  await expect(page.getByRole('status').filter({ hasText: 'updated' })).toHaveCount(0);
  expect(loads).toBe(2);
});

test.describe('a refresh after which there is no information', () => {
  const PAGES = [
    { url: IC508, then: '/train/EUR9423', heading: 'No information for this train on this date' },
    { url: '/station/008892007', then: '/station/8814217', heading: 'There is no train information for this station.' },
  ];
  PAGES.forEach(({ url, then, heading }) => {
    /** From now on the page gets the data of one that iRail doesn't know. */
    const forget = (page: Page) => page.route('**/__data.json?*', async (route) => {
      const asked = new URL(route.request().url());
      asked.pathname = `${then}/__data.json`;
      await route.fulfill({ response: await route.fetch({ url: asked.href }) });
    });

    test(`${url} moves the focus from the button to the new heading`, async ({ page }) => {
      await open(page, url);
      await forget(page);
      await page.getByRole('button', { name: 'Refresh' }).focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { name: heading })).toBeFocused();
      await expect(page.getByRole('button', { name: 'Refresh' })).toHaveCount(0);
    });

    test(`${url} leaves the focus elsewhere alone, and announces it`, async ({ page }) => {
      let requests = 0;
      page.on('request', (request) => {
        if (request.url().includes('__data.json')) requests += 1;
      });
      await page.clock.install({ time: MORNING });
      await open(page, url);
      await forget(page);
      const search = page.getByRole('combobox', { name: 'Find a station' });
      await search.focus();
      await page.clock.runFor(61_000);
      await expect(page.getByRole('status').filter({ hasText: heading })).toBeAttached();
      await expect(search).toBeFocused();
      await page.waitForLoadState('networkidle');
      await page.clock.runFor(130_000);
      expect(requests).toBe(1);
    });
  });
});

test.describe('a train that has ended', () => {
  [
    { minutes: 50, refreshes: 1 },
    { minutes: 90, refreshes: 0 },
  ].forEach(({ minutes, refreshes }) => {
    test(`${minutes} minutes ago is refreshed by itself: ${refreshes}`, async ({ page }) => {
      let requests = 0;
      page.on('request', (request) => {
        if (request.url().includes('__data.json')) requests += 1;
      });
      await page.clock.install({ time: LATE_END + minutes * 60_000 });
      await open(page, LATE);
      await page.clock.runFor(61_000);
      await page.waitForTimeout(300);
      expect(requests).toBe(refreshes);
      await page.waitForLoadState('networkidle');
      await page.getByRole('button', { name: 'Refresh' }).click();
      await expect.poll(() => requests).toBe(refreshes + 1);
    });
  });

  test('while the page was hidden is refreshed one last time', async ({ page }) => {
    let requests = 0;
    page.on('request', (request) => {
      if (request.url().includes('__data.json')) requests += 1;
    });
    const setVisibility = (value: 'visible' | 'hidden') => page.evaluate((state) => {
      Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, value);
    await page.clock.install({ time: LATE_END - 3_600_000 });
    await open(page, LATE);
    await setVisibility('hidden');
    await page.clock.runFor(4 * 3_600_000);
    expect(requests).toBe(0);
    await setVisibility('visible');
    await expect.poll(() => requests).toBe(1);
    await page.waitForLoadState('networkidle');
    await page.clock.runFor(130_000);
    await page.waitForTimeout(300);
    expect(requests).toBe(1);
  });
});
