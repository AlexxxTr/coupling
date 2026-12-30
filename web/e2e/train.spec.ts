import { expect, test, type Page } from '@playwright/test';
import {
  countDataRequests, createGate, openWhenReady, setVisibility,
} from './page-helpers.ts';
import oneByOne from '../test/one-by-one.ts';

const IC508_PATH = '/train/IC508?date=2026-12-31';
const LATE_PATH = '/train/EC9246?date=2026-12-30';
const PARTLY_CANCELLED_PATH = '/train/IC509?date=2026-12-31';
const UNKNOWN_PATH = '/train/EUR9423?date=2026-12-31';
const IRAIL_IS_DOWN_PATH = '/train/IC1?date=2026-12-31';

/** 00:25 in Belgium on 31 December 2026, when IC 522 leaves Brussels-South. */
const DEPARTURE_UNIX = Date.parse('2026-12-31T00:25+01:00') / 1000;

/** For the page's clock: trains that ended long ago are not refreshed. */
const MORNING_DATE = new Date('2026-12-31T08:00+01:00');

/** When EC 9246 reaches Brussels-South: planned at 17:17, and 16 minutes late. */
const LATE_END_MS = Date.parse('2026-12-30T17:33+01:00');

const main = (page: Page) => page.getByRole('main');
const stopItems = (page: Page) => main(page).locator('ol > li');

const stopAt = (page: Page, stationName: string) => (
  stopItems(page).filter({ hasText: stationName })
);

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('IC508 lists its stops in order as an <ol>', async ({ page }) => {
    const response = await page.goto(IC508_PATH);

    expect(response!.status()).toBe(200);
    expect(response!.headers()['cache-control']).toContain('no-store');
    await expect(page).toHaveTitle('IC 508 — Oostende to Eupen – Coupling');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('IC 508 — Oostende to Eupen');
    await expect(main(page)).toContainText('Thursday 31 December 2026');

    await expect(stopItems(page).getByRole('link')).toHaveText([
      'Oostende', 'Brugge', 'Ghent-Sint-Pieters', 'Brussels-South/Brussels-Midi', 'Brussels-Central',
      'Brussels-North', 'Leuven', 'Liège-Guillemins', 'Verviers-Central', 'Welkenraedt', 'Eupen',
    ]);

    await expect(stopItems(page).first()).toContainText('Departure 08:42');
    await expect(stopItems(page).first()).not.toContainText('Arrival');
    await expect(stopAt(page, 'Brugge')).toContainText(/Arrival 08:55\s+Departure 08:58/);
    await expect(stopItems(page).last()).toContainText('Arrival 11:42');
    await expect(stopItems(page).last()).not.toContainText('Departure');
  });

  test('each stop links to its station', async ({ page }) => {
    await page.goto(IC508_PATH);
    await stopItems(page).getByRole('link', { name: 'Ghent-Sint-Pieters' }).click();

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

    await expect(stopAt(page, 'Denderleeuw')).toContainText('Platform 6');
  });

  test('the refresh button stays on the same train and date', async ({ page }) => {
    await page.goto(IC508_PATH);
    await page.getByRole('button', { name: 'Refresh' }).click();

    await expect(page).toHaveURL(IC508_PATH);
    await expect(stopItems(page)).toHaveCount(11);
  });

  test('a train boarded after midnight is the one that started the evening before', async ({ page }) => {
    await oneByOne([['', '00:25'], ['?show=arrivals', '00:21']] as const, async ([query, time]) => {
      await page.goto(`/station/008814001${query}`);
      await expect(page.getByRole('row').filter({ hasText: 'IC 522' })).toContainText(time);

      await page.getByRole('link', { name: 'IC 522', exact: true }).click();
      await expect(page).toHaveURL('/train/IC522?date=2026-12-30');
      await expect(main(page)).toContainText('Starts on Wednesday 30 December 2026');
      await expect(stopAt(page, 'Brussels-South')).toContainText(/Arrival 00:21 next day\s+Departure 00:25 next day/);
    });
  });

  test('a train that starts after midnight keeps its date', async ({ page }) => {
    await oneByOne([['IC 560', '00:10'], ['IC 561', '04:20']] as const, async ([name, departureTime]) => {
      await page.goto('/station/008814001');
      await page.getByRole('link', { name, exact: true }).click();

      await expect(main(page)).toContainText('Starts on Thursday 31 December 2026');
      await expect(stopItems(page).first()).toContainText(`Departure ${departureTime}`);
    });
  });

  test('keeps the date when the train of the day before is not found', async ({ page }) => {
    const response = await page.goto(`/train/IC523?date=2026-12-31&at=${DEPARTURE_UNIX}`);

    expect(response!.status()).toBe(200);
    await expect(main(page)).toContainText('Starts on Thursday 31 December 2026');
  });

  test('does not show the wrong train when iRail fails during the check', async ({ page }) => {
    const url = `/train/IC524?date=2026-12-31&at=${DEPARTURE_UNIX}`;
    const response = await page.goto(url);
    expect(response!.status()).toBe(503);
    await expect(main(page)).toContainText('Train information is unavailable right now');
    await expect(stopItems(page)).toHaveCount(0);

    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page).toHaveURL(url);
  });

  [320, 390].forEach((width) => {
    test(`nothing sticks out at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });

      const paths = [
        IC508_PATH, LATE_PATH, PARTLY_CANCELLED_PATH, UNKNOWN_PATH, IRAIL_IS_DOWN_PATH,
      ];

      await oneByOne(paths, async (url) => {
        await page.goto(url);

        expect(await page.evaluate(() => document.documentElement.scrollWidth), url).toBe(width);
      });
    });
  });
});

test('a delayed stop shows "+5 min"', async ({ page }) => {
  await page.goto(LATE_PATH);

  await expect(stopAt(page, 'Rotterdam CS')).toContainText('Departure 15:10 +5 min');
  // Arrival and departure each have their own delay.
  await expect(stopAt(page, 'Antwerp-Central')).toContainText(/Arrival 16:16\s+\+6 min\s+Departure 16:19\s+\+16 min/);
});

test('a cancelled stop is struck through and says "Cancelled"', async ({ page }) => {
  await page.goto(PARTLY_CANCELLED_PATH);
  const ghent = stopAt(page, 'Ghent-Sint-Pieters');

  await expect(ghent).toContainText('Cancelled');
  await expect(ghent.locator('s')).toHaveText(['Ghent-Sint-Pieters', '09:20', '09:26']);
  await expect(stopAt(page, 'Brugge')).not.toContainText('Cancelled');
  await expect(main(page)).not.toContainText('This train is cancelled');
});

test('the title names the stops where the train really starts and ends', async ({ page }) => {
  await page.goto(PARTLY_CANCELLED_PATH);

  await expect(page).toHaveTitle('IC 508 — Oostende to Brussels-South/Brussels-Midi – Coupling');
});

test('a stop with only its departure cancelled keeps its arrival', async ({ page }) => {
  await page.goto(PARTLY_CANCELLED_PATH);
  const brussels = stopAt(page, 'Brussels-South');

  await expect(brussels).toContainText(/Arrival 09:53\s+Departure cancelled/);
  await expect(brussels.locator('s')).toHaveCount(0);
});

test('a train to Germany shows its foreign stops', async ({ page }) => {
  await page.goto('/train/ICE15?date=2026-12-31');

  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'ICE 15 — Brussels-South/Brussels-Midi to Frankfurt am Main Hbf',
  );

  await expect(stopItems(page).getByRole('link')).toHaveText([
    'Brussels-South/Brussels-Midi', 'Brussels-North', 'Liège-Guillemins', 'Aachen Hbf', 'Köln Hbf',
    'Frankfurt am Main Hbf',
  ]);
});

test('a train without details is a friendly 404', async ({ page }) => {
  const response = await page.goto(UNKNOWN_PATH);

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
  await openWhenReady(page, UNKNOWN_PATH);
  await main(page).getByRole('link', { name: 'Wednesday 30 December 2026' }).click();

  await expect(page).toHaveURL('/train/EUR9423?date=2026-12-30');
  await expect(main(page)).toContainText('No information for this train on this date');
  await expect(main(page)).toContainText('Tuesday 29 December 2026');
});

test('iRail down shows a message, not an error', async ({ page }) => {
  const response = await page.goto(IRAIL_IS_DOWN_PATH);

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

  await expect(page).toHaveURL(IC508_PATH);
  await expect(stopItems(page)).toHaveCount(11);
});

test('refreshes by hand and every 60 s, and keeps the list without a connection', async ({ page }) => {
  const readRequestCount = countDataRequests(page);
  await page.clock.install({ time: MORNING_DATE });
  await openWhenReady(page, IC508_PATH);

  const button = page.getByRole('button', { name: 'Refresh' });
  await button.focus();
  await page.keyboard.press('Enter');

  await expect(
    page.getByRole('status').filter({ hasText: /^Train information updated at \d\d:\d\d$/ }),
  ).toBeAttached();

  await expect(button).toBeFocused();
  expect(readRequestCount()).toBe(1);

  await page.waitForLoadState('networkidle');
  await page.clock.runFor(61_000);
  await expect.poll(readRequestCount).toBe(2);

  await page.waitForLoadState('networkidle');
  await page.context().setOffline(true);
  await page.clock.runFor(61_000);
  await expect(page.getByText('Could not refresh')).toBeVisible();
  await expect(stopItems(page)).toHaveCount(11);
});

test('refreshes after arriving through a link too', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-30T16:37+01:00') });
  await openWhenReady(page, '/station/008892007');
  await page.getByRole('link', { name: 'P 8972', exact: true }).click();

  await expect(stopItems(page)).toHaveCount(11);

  await page.waitForLoadState('networkidle');
  const dataRequest = page.waitForRequest(/\/train\/P8972\/__data\.json/);
  await page.clock.runFor(61_000);
  await dataRequest;
});

test('after a click a night train is the right one too', async ({ page }) => {
  await openWhenReady(page, '/station/008814001');
  await page.getByRole('link', { name: 'IC 522', exact: true }).click();

  await expect(page).toHaveURL('/train/IC522?date=2026-12-30');
  await expect(main(page)).toContainText('Starts on Wednesday 30 December 2026');
});

test.describe('a refresh that is still busy when going to another train', () => {
  (['fails', 'succeeds'] as const).forEach((outcome) => {
    test(`has no effect there when it ${outcome}`, async ({ page }) => {
      const answerGate = createGate();
      let checkCount = 0;

      await page.route('**/search?q=', async (route) => {
        checkCount += 1;

        if (checkCount === 1) {
          await answerGate.opened;
          await (outcome === 'fails' ? route.abort() : route.continue());
        } else {
          await route.continue();
        }
      });

      const requestedDates: string[] = [];

      page.on('request', (request) => {
        const url = new URL(request.url());
        if (url.pathname.endsWith('__data.json')) requestedDates.push(url.searchParams.get('date')!);
      });

      await openWhenReady(page, '/train/IC522?date=2026-12-31');

      const button = page.getByRole('button', { name: 'Refresh' });
      await button.click();
      await expect.poll(() => checkCount).toBe(1);
      await expect(button).toHaveAttribute('aria-disabled', 'true');

      await main(page).getByRole('link', { name: 'Wednesday 30 December 2026' }).click();
      await expect(page).toHaveURL('/train/IC522?date=2026-12-30');
      await expect(button).toHaveAttribute('aria-disabled', 'false');

      answerGate.open();
      await page.waitForTimeout(300);
      expect(requestedDates).toEqual(['2026-12-30']);
      await expect(page.getByText('Could not refresh')).toHaveCount(0);
      await expect(page.getByRole('status').filter({ hasText: /updated|connection/ })).toHaveCount(0);

      await button.click();
      await expect(page.getByRole('status').filter({ hasText: 'Train information updated' })).toBeAttached();
    });
  });
});

test('a refresh whose data comes in after going to another train has no effect there', async ({ page }) => {
  const answerGate = createGate();
  let loadCount = 0;

  await page.route('**/__data.json?*', async (route) => {
    loadCount += 1;
    if (loadCount === 1) await answerGate.opened;
    await route.continue().catch(() => {}); // the page may have dropped it
  });

  await openWhenReady(page, '/train/IC522?date=2026-12-31');
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect.poll(() => loadCount).toBe(1);

  await main(page).getByRole('link', { name: 'Wednesday 30 December 2026' }).click();
  await expect(main(page)).toContainText('Starts on Wednesday 30 December 2026');

  answerGate.open();
  await page.waitForTimeout(300);
  await expect(main(page)).toContainText('Starts on Wednesday 30 December 2026');
  await expect(page.getByRole('status').filter({ hasText: 'updated' })).toHaveCount(0);
  expect(loadCount).toBe(2);
});

test.describe('a refresh after which there is no information', () => {
  const PAGES = [
    {
      url: IC508_PATH,
      unknownPath: '/train/EUR9423',
      heading: 'No information for this train on this date',
    },
    {
      url: '/station/008892007',
      unknownPath: '/station/8814217',
      heading: 'There is no train information for this station.',
    },
  ];

  PAGES.forEach(({ url, unknownPath, heading }) => {
    /** From now on the page gets the data of one that iRail doesn't know. */
    const answerWithUnknown = (page: Page) => page.route('**/__data.json?*', async (route) => {
      const requestUrl = new URL(route.request().url());
      requestUrl.pathname = `${unknownPath}/__data.json`;
      await route.fulfill({ response: await route.fetch({ url: requestUrl.href }) });
    });

    test(`${url} moves the focus from the button to the new heading`, async ({ page }) => {
      await openWhenReady(page, url);
      await answerWithUnknown(page);
      await page.getByRole('button', { name: 'Refresh' }).focus();
      await page.keyboard.press('Enter');

      await expect(page.getByRole('heading', { name: heading })).toBeFocused();
      await expect(page.getByRole('button', { name: 'Refresh' })).toHaveCount(0);
    });

    test(`${url} leaves the focus elsewhere alone, and announces it`, async ({ page }) => {
      const readRequestCount = countDataRequests(page);
      await page.clock.install({ time: MORNING_DATE });
      await openWhenReady(page, url);
      await answerWithUnknown(page);

      const searchField = page.getByRole('combobox', { name: 'Find a station' });
      await searchField.focus();

      await page.clock.runFor(61_000);
      await expect(page.getByRole('status').filter({ hasText: heading })).toBeAttached();
      await expect(searchField).toBeFocused();

      await page.waitForLoadState('networkidle');
      await page.clock.runFor(130_000);
      expect(readRequestCount()).toBe(1);
    });
  });
});

test.describe('a train that has ended', () => {
  [
    { minutes: 50, refreshCount: 1 },
    { minutes: 90, refreshCount: 0 },
  ].forEach(({ minutes, refreshCount }) => {
    test(`${minutes} minutes ago is refreshed by itself: ${refreshCount}`, async ({ page }) => {
      const readRequestCount = countDataRequests(page);
      await page.clock.install({ time: LATE_END_MS + minutes * 60_000 });
      await openWhenReady(page, LATE_PATH);

      await page.clock.runFor(61_000);
      await page.waitForTimeout(300);
      expect(readRequestCount()).toBe(refreshCount);

      await page.waitForLoadState('networkidle');
      await page.getByRole('button', { name: 'Refresh' }).click();
      await expect.poll(readRequestCount).toBe(refreshCount + 1);
    });
  });

  test('while the page was hidden is refreshed one last time', async ({ page }) => {
    const readRequestCount = countDataRequests(page);
    await page.clock.install({ time: LATE_END_MS - 3_600_000 });
    await openWhenReady(page, LATE_PATH);

    await setVisibility(page, 'hidden');
    await page.clock.runFor(4 * 3_600_000);
    expect(readRequestCount()).toBe(0);

    await setVisibility(page, 'visible');
    await expect.poll(readRequestCount).toBe(1);

    await page.waitForLoadState('networkidle');
    await page.clock.runFor(130_000);
    await page.waitForTimeout(300);
    expect(readRequestCount()).toBe(1);
  });
});
