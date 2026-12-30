import { expect, test, type Page } from '@playwright/test';
import describeOverrunningElements from './overrunning.ts';
import {
  countDataRequests, createGate, openWhenReady, setVisibility,
} from './page-helpers.ts';
import oneByOne from '../test/one-by-one.ts';

const GHENT_PATH = '/station/008892007';
const GHENT_DAMPOORT_PATH = '/station/008893120';
const IRAIL_IS_DOWN_PATH = '/station/008821006';

const searchField = (page: Page) => page.getByRole('combobox', { name: 'Find a station' });
const rows = (page: Page) => page.getByRole('table').getByRole('row');
const statusWith = (page: Page, text: string | RegExp) => page.getByRole('status').filter({ hasText: text });

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the station page lists departures with JavaScript off', async ({ page }) => {
    const response = await page.goto(GHENT_PATH);

    expect(response!.status()).toBe(200);
    expect(response!.headers()['cache-control']).toContain('no-store');

    await expect(page).toHaveTitle('Departures from Ghent-Sint-Pieters – Coupling');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ghent-Sint-Pieters');

    await expect(rows(page)).toHaveCount(11);
    await expect(rows(page).nth(1)).toContainText('16:37');
    await expect(rows(page).nth(1)).toContainText('Geraardsbergen');

    await expect(page.getByRole('columnheader')).toHaveText([
      'Time', 'Destination', 'Train', 'Platform', 'Delay',
    ]);

    await expect(page.getByRole('link', { name: 'IC 537', exact: true })).toHaveAttribute(
      'href',
      '/train/IC537?date=2026-12-30',
    );

    await expect(page.getByRole('link', { name: 'Departures' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText(/^Updated \d\d:\d\d$/)).toBeVisible();
  });

  test('the arrivals tab is a link that works with JavaScript off', async ({ page }) => {
    await page.goto(GHENT_PATH);
    await page.getByRole('link', { name: 'Arrivals' }).click();

    await expect(page).toHaveURL(`${GHENT_PATH}?show=arrivals`);
    await expect(page).toHaveTitle('Arrivals at Ghent-Sint-Pieters – Coupling');

    await expect(page.getByRole('link', { name: 'Arrivals' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('link', { name: 'Departures' })).not.toHaveAttribute('aria-current');

    await expect(page.getByRole('columnheader', { name: 'Origin' })).toBeVisible();
    await expect(rows(page).filter({ hasText: 'Schaarbeek' })).toContainText('+3 min');
  });

  test('the refresh button works, and stays on the same tab', async ({ page }) => {
    await page.goto(`${GHENT_PATH}?show=arrivals`);
    await page.getByRole('button', { name: 'Refresh' }).click();

    await expect(page).toHaveURL(`${GHENT_PATH}?show=arrivals`);
    await expect(rows(page)).toHaveCount(11);
  });

  test('search lists the stations as links', async ({ page }) => {
    await page.goto('/');
    await searchField(page).fill('luik');
    await searchField(page).press('Enter');
    await expect(page).toHaveURL('/?q=luik');
    await expect(searchField(page)).toHaveValue('luik');

    await page.getByRole('main').getByRole('link', { name: 'Liège-Guillemins' }).click();
    await expect(page).toHaveURL('/station/008841004');
  });

  test('search says so when nothing is found', async ({ page }) => {
    await page.goto('/?q=%3Cb%3Exyz');

    await expect(page.getByText('No stations found for “<b>xyz”')).toBeVisible();
  });

  test('the journey form sends what was typed', async ({ page }) => {
    await page.goto('/');

    await page.getByLabel('From').fill('gent sint');
    await page.getByLabel('To', { exact: true }).fill('luik');
    await page.getByLabel('Date').fill('2027-01-04');
    await page.getByLabel('Time').fill('09:05');

    const formRequest = page.waitForRequest(/\/journey\?/);
    await page.getByRole('button', { name: 'Find journeys' }).click();

    expect(new URL((await formRequest).url()).search).toBe(
      '?from=gent+sint&to=luik&by=departure&date=2027-01-04&time=09%3A05',
    );
  });

  test('the journey form still has what was filled in after Back', async ({ page }) => {
    await page.goto('/');

    await page.getByLabel('From').fill('gent sint');
    await page.getByLabel('To', { exact: true }).fill('luik');
    await page.getByLabel('Date').fill('2026-12-31');
    await page.getByLabel('Time').fill('09:00');
    await page.getByLabel('Arrive by').check();

    await page.getByRole('button', { name: 'Find journeys' }).click();
    await expect(page).toHaveURL(/journey/);

    await page.goBack();
    await expect(page.getByLabel('Date')).toHaveValue('2026-12-31');
    await expect(page.getByLabel('Time')).toHaveValue('09:00');
    await expect(page.getByLabel('Arrive by')).toBeChecked();
  });

  test('on a phone the whole list can be scrolled into view', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(GHENT_PATH);
    await rows(page).last().scrollIntoViewIfNeeded();

    await expect(rows(page).last()).toBeInViewport();
  });

  [320, 390].forEach((width) => {
    test(`nothing sticks out at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });

      await oneByOne(['/', GHENT_PATH, `${GHENT_PATH}?show=arrivals`, GHENT_DAMPOORT_PATH], async (url) => {
        await page.goto(url);

        expect(await page.evaluate(() => document.documentElement.scrollWidth), url).toBe(width);
        expect(await describeOverrunningElements(page), url).toEqual([]);
      });
    });
  });
});

test.describe('search', () => {
  test('search works with only the keyboard', async ({ page }) => {
    await openWhenReady(page, '/');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();

    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(searchField(page)).toBeFocused();

    await page.keyboard.type('liege');
    const options = page.getByRole('option');
    await expect(options.first()).toHaveText('Liège-Guillemins');
    await expect(statusWith(page, '3 stations found')).toBeAttached();
    await expect(searchField(page)).toHaveAttribute('aria-expanded', 'true');

    await page.keyboard.press('ArrowDown');
    await expect(options.first()).toHaveAttribute('aria-selected', 'true');

    await expect(searchField(page)).toHaveAttribute(
      'aria-activedescendant',
      (await options.first().getAttribute('id'))!,
    );

    await page.keyboard.press('ArrowUp');
    await expect(options.last()).toHaveAttribute('aria-selected', 'true');

    await page.keyboard.press('Escape');
    await expect(options).toHaveCount(0);
    await expect(searchField(page)).toHaveValue('liege');
    await expect(searchField(page)).toHaveAttribute('aria-expanded', 'false');

    await page.keyboard.press('ArrowDown');
    await expect(options).toHaveCount(3);

    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL('/station/008841004');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Liège-Guillemins');
    await expect(searchField(page)).toHaveValue('');
  });

  ([[1280, 600], [844, 390], [320, 256]] as const).forEach(([width, height]) => {
    test(`the option chosen with the arrow keys is on screen at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openWhenReady(page, '/');
      await page.getByLabel('To', { exact: true }).pressSequentially('b');
      const options = page.getByRole('option');
      await expect(options).toHaveCount(8);

      await oneByOne(['ArrowUp', 'ArrowDown', ...Array(7).fill('ArrowDown')], async (key) => {
        await page.keyboard.press(key);

        await expect(page.getByRole('option', { selected: true })).toBeInViewport({ ratio: 0.95 });
      });

      await expect(options.last()).toHaveAttribute('aria-selected', 'true');
    });
  });

  test('waits for a pause in typing, and ignores an answer that comes too late', async ({ page }) => {
    const queries: string[] = [];

    await page.route('**/search?*', async (route) => {
      const query = new URL(route.request().url()).searchParams.get('q')!;
      queries.push(query);

      if (query === 'gent') {
        await new Promise((resolve) => {
          setTimeout(resolve, 800);
        });
      }

      await route.continue().catch(() => {}); // the page may have dropped it
    });

    await openWhenReady(page, '/');
    await searchField(page).pressSequentially('gent', { delay: 10 });
    await expect.poll(() => queries).toEqual(['gent']);

    await searchField(page).fill('luik');
    await expect(page.getByRole('option').first()).toHaveText('Liège-Guillemins');

    await page.waitForTimeout(1000);
    await expect(page.getByRole('option').first()).toHaveText('Liège-Guillemins');
    expect(queries).toEqual(['gent', 'luik']);
  });

  test('says when nothing is found, and when search fails', async ({ page }) => {
    await openWhenReady(page, '/');
    await searchField(page).fill('xyz');
    await expect(statusWith(page, 'No stations found')).toBeAttached();

    await page.route('**/search?*', (route) => route.abort());
    await searchField(page).fill('gent');
    await expect(statusWith(page, 'Search is not available right now')).toBeAttached();
  });

  test('a station can be picked by touch or mouse', async ({ page }) => {
    await openWhenReady(page, '/');
    await searchField(page).fill('bruxelles midi');
    await page.getByRole('option', { name: 'Brussels-South/Brussels-Midi' }).click();

    await expect(page).toHaveURL('/station/008814001');
  });
});

test.describe('journey form', () => {
  test('sends the id of a chosen station, and the text of one that was not chosen', async ({ page }) => {
    await openWhenReady(page, '/');
    await page.getByLabel('From').fill('gent sint');
    await page.getByRole('option', { name: 'Ghent-Sint-Pieters' }).click();
    await expect(page.getByLabel('From')).toHaveValue('Ghent-Sint-Pieters');

    await page.getByLabel('To', { exact: true }).fill('luik');
    await page.getByLabel('Date').fill('2027-01-04');
    await page.getByLabel('Time').fill('09:05');
    await page.getByLabel('Arrive by').check();

    const formRequest = page.waitForRequest(/\/journey\b.*\?/);
    await page.getByRole('button', { name: 'Find journeys' }).click();

    expect(Object.fromEntries(new URL((await formRequest).url()).searchParams)).toMatchObject({
      from: '008892007', to: 'luik', date: '2027-01-04', time: '09:05', by: 'arrival',
    });
  });

  test('changing the text of a chosen station forgets its id', async ({ page }) => {
    await openWhenReady(page, '/');
    const fromField = page.getByLabel('From');
    await fromField.fill('gent sint');
    await page.getByRole('option', { name: 'Ghent-Sint-Pieters' }).click();
    await expect(page.locator('input[name=from]')).toHaveValue('008892007');

    await fromField.fill('luik');
    await expect(page.locator('input[name=from]')).toHaveCount(1);
    await expect(page.locator('input[name=from]')).toHaveValue('luik');
  });

  /** Fills in everything, with a chosen station in From and typed text in To. */
  async function fillInForm(page: Page) {
    await page.getByLabel('From').fill('gent sint');
    await page.getByRole('option', { name: 'Ghent-Sint-Pieters' }).click();

    await page.getByLabel('To', { exact: true }).fill('luik');
    await page.getByLabel('Date').fill('2027-01-04');
    await page.getByLabel('Time').fill('09:05');
    await page.getByLabel('Arrive by').check();
  }

  async function expectFormFilledIn(page: Page) {
    await expect(page.getByLabel('From')).toHaveValue('Ghent-Sint-Pieters');
    await expect(page.locator('input[name=from]')).toHaveValue('008892007');
    await expect(page.locator('input[name=to]')).toHaveValue('luik');

    await expect(page.getByLabel('Date')).toHaveValue('2027-01-04');
    await expect(page.getByLabel('Time')).toHaveValue('09:05');
    await expect(page.getByLabel('Arrive by')).toBeChecked();
  }

  test('keeps what was filled in when the station search above it is used', async ({ page }) => {
    await openWhenReady(page, '/');
    await fillInForm(page);
    await searchField(page).fill('namur');
    await page.getByRole('button', { name: 'Search', exact: true }).click();

    await expect(page).toHaveURL('/?q=namur');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('namur');

    await expectFormFilledIn(page);
  });

  test('keeps what was filled in when coming back from a station page', async ({ page }) => {
    await openWhenReady(page, '/');
    await fillInForm(page);
    await searchField(page).fill('gent sint');
    await page.getByRole('option', { name: 'Ghent-Sint-Pieters' }).click();
    await expect(page).toHaveURL(GHENT_PATH);

    await page.goBack();
    await expect(page).toHaveURL('/');

    await expectFormFilledIn(page);

    // Also when the station page was loaded again in between, so nothing is left in memory.
    await page.goForward();
    await expect(page).toHaveURL(GHENT_PATH);

    await page.reload();
    await page.waitForLoadState('networkidle');
    await page.goBack();
    await expect(page).toHaveURL('/');

    await expectFormFilledIn(page);
  });

  test.describe('the time after coming back', () => {
    /** From now on, the site says that it is 03:07 on 5 January 2027. */
    async function setServerClock(page: Page) {
      await page.route(/\/(__data\.json.*)?$/, async (route) => {
        const response = await route.fetch();
        const realBody = await response.text();

        const body = realBody
          .replace(/\b20\d\d-\d\d-\d\d\b/g, '2027-01-05')
          .replace(/\b\d\d:\d\d\b/g, '03:07');

        await route.fulfill({ response, body });
      });
    }

    (['Back', 'a reload'] as const).forEach((wayBack) => {
      const comeBack = async (page: Page) => {
        if (wayBack === 'a reload') {
          await page.reload();

          return;
        }

        await searchField(page).fill('gent sint');
        await page.getByRole('option', { name: 'Ghent-Sint-Pieters' }).click();
        await expect(page).toHaveURL(GHENT_PATH);

        await page.goBack();
        await expect(page).toHaveURL('/');
      };

      test(`is the current one if it was not changed (${wayBack})`, async ({ page }) => {
        await openWhenReady(page, '/');
        await setServerClock(page);

        await page.getByLabel('From').fill('luik');
        await comeBack(page);

        await expect(page.getByLabel('From')).toHaveValue('luik');
        await expect(page.getByLabel('Time')).toHaveValue('03:07');
        await expect(page.getByLabel('Date')).toHaveValue('2027-01-05');
      });

      test(`is what the visitor chose otherwise (${wayBack})`, async ({ page }) => {
        await openWhenReady(page, '/');
        await setServerClock(page);

        await page.getByLabel('Date').fill('2027-02-01');
        await page.getByLabel('Time').fill('09:05');

        await comeBack(page);
        await page.waitForLoadState('networkidle');

        await expect(page.getByLabel('Time')).toHaveValue('09:05');
        await expect(page.getByLabel('Date')).toHaveValue('2027-02-01');
      });
    });
  });

  test('starts empty again when the home page is opened anew', async ({ page }) => {
    await openWhenReady(page, '/');
    await fillInForm(page);
    await searchField(page).fill('gent sint');
    await page.getByRole('option', { name: 'Ghent-Sint-Pieters' }).click();
    await expect(page).toHaveURL(GHENT_PATH);

    await page.getByRole('link', { name: 'Coupling' }).click();
    await expect(page).toHaveURL('/');
    await expect(page.getByLabel('From')).toHaveValue('');
    await expect(page.getByLabel('Depart at')).toBeChecked();
    await expect(page.getByLabel('Date')).not.toHaveValue('2027-01-04');
  });

  test('starts at the current time in Belgium', async ({ page }) => {
    /** As '2026-12-31 09:05'. */
    const readTimeInBelgium = () => (
      new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Brussels' }).slice(0, 16)
    );

    const timeBefore = readTimeInBelgium();
    await openWhenReady(page, '/');
    const shownDate = await page.getByLabel('Date').inputValue();
    const shownTime = await page.getByLabel('Time').inputValue();

    // The minute may have passed in between.
    expect([timeBefore, readTimeInBelgium()]).toContain(`${shownDate} ${shownTime}`);
  });
});

test.describe('station page', () => {
  test('changing tab keeps the focus and the scroll position on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWhenReady(page, GHENT_PATH);
    const readScrollY = () => page.evaluate(() => Math.round(window.scrollY));

    await oneByOne(['Arrivals', 'Departures'], async (name) => {
      const tab = page.getByRole('link', { name, exact: true });
      await tab.focus();
      await page.evaluate(() => window.scrollTo(0, 150));
      await expect.poll(readScrollY).toBe(150);

      await page.keyboard.press('Enter');
      await expect(tab).toHaveAttribute('aria-current', 'page');

      await page.waitForLoadState('networkidle');
      await expect(tab).toBeFocused();
      expect(await readScrollY()).toBe(150);
    });
  });

  test('a cancelled train says "Cancelled"', async ({ page }) => {
    await page.goto(GHENT_DAMPOORT_PATH);
    const cancelledRow = rows(page).filter({ hasText: 'Oostende' });

    await expect(cancelledRow).toContainText('Cancelled');
    await expect(cancelledRow.locator('s').first()).toHaveText('16:39');
    await expect(cancelledRow).not.toContainText('?');
    await expect(rows(page).filter({ hasText: 'Lokeren' })).toContainText('+5 min');
    await expect(rows(page).filter({ hasText: 'Geraardsbergen' })).toContainText('On time');
  });

  test('a station without trains says so', async ({ page }) => {
    await page.goto('/station/008778127');

    await expect(page.getByText('No departures listed right now.')).toBeVisible();
  });

  test('/station/000000000 gives a 404 page', async ({ page }) => {
    const response = await page.goto('/station/000000000');

    expect(response!.status()).toBe(404);
    await expect(page).toHaveTitle('Station not found – Coupling');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Station not found');
    await expect(page.getByRole('main').getByRole('link', { name: 'home page' })).toHaveAttribute('href', '/');
    await expect(searchField(page)).toBeVisible();
  });

  test('a station that iRail does not know is a normal page', async ({ page }) => {
    const response = await page.goto('/station/8814217');

    expect(response!.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Braine-Alliance');
    await expect(page.getByText('There is no train information for this station.')).toBeVisible();
  });

  test('iRail down shows "Train information is unavailable right now"', async ({ page }) => {
    const response = await page.goto(IRAIL_IS_DOWN_PATH);

    expect(response!.status()).toBe(503);
    await expect(page.getByText('Train information is unavailable right now')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Antwerp-Central');
    await expect(searchField(page)).toBeVisible();
    await expect(page.locator('body')).not.toContainText(/\bat .+:\d+:\d+|127\.0\.0\.1|Error/);
  });

  test('iRail down also shows its message after a click on a link', async ({ page }) => {
    await openWhenReady(page, '/?q=antwerp-central');
    await page.getByRole('main').getByRole('link', { name: 'Antwerp-Central' }).click();

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Antwerp-Central');
    await expect(page.getByText('Train information is unavailable right now')).toBeVisible();
  });
});

test.describe('refreshing', () => {
  /** Opens a page with a clock that the test moves. Returns how to read the number of refreshes. */
  async function openWithClock(page: Page, url: string) {
    const readRequestCount = countDataRequests(page);
    await page.clock.install();
    await openWhenReady(page, url);

    return readRequestCount;
  }

  test('the refresh button keeps focus and announces the result', async ({ page }) => {
    const readRequestCount = await openWithClock(page, GHENT_PATH);
    const button = page.getByRole('button', { name: 'Refresh' });
    await button.focus();
    await page.keyboard.press('Enter');

    await expect(statusWith(page, /^Departures updated at \d\d:\d\d$/)).toBeAttached();
    await expect(button).toBeFocused();
    expect(readRequestCount()).toBe(1);
    await expect(page).toHaveURL(GHENT_PATH);
  });

  test('refreshes every 60 s', async ({ page }) => {
    const readRequestCount = await openWithClock(page, GHENT_PATH);
    await page.clock.runFor(58_000);
    expect(readRequestCount()).toBe(0);

    await page.clock.runFor(3_000);
    await expect.poll(readRequestCount).toBe(1);

    await page.waitForLoadState('networkidle');
    await page.clock.runFor(61_000);
    await expect.poll(readRequestCount).toBe(2);
  });

  test('does not refresh while hidden, and catches up when visible again', async ({ page }) => {
    const readRequestCount = await openWithClock(page, GHENT_PATH);

    await setVisibility(page, 'hidden');
    await page.clock.runFor(30_000);
    await setVisibility(page, 'visible');
    await page.clock.runFor(1_000);
    expect(readRequestCount()).toBe(0);

    await setVisibility(page, 'hidden');
    await page.clock.runFor(300_000);
    expect(readRequestCount()).toBe(0);

    await setVisibility(page, 'visible');
    await expect.poll(readRequestCount).toBe(1);
  });

  test('keeps the list when the site cannot be reached, and does not hammer it', async ({ page }) => {
    await openWithClock(page, GHENT_PATH);
    let failedRequestCount = 0;

    page.on('requestfailed', () => {
      failedRequestCount += 1;
    });

    await page.context().setOffline(true);
    await page.clock.runFor(61_000);
    await expect(page.getByText('Could not refresh')).toBeVisible();
    await expect(rows(page)).toHaveCount(11);

    await page.clock.runFor(30_000);
    expect(failedRequestCount).toBe(1);

    await page.context().setOffline(false);
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByText('Could not refresh')).toBeHidden();
  });

  test('names the day of old information when the page stays open past midnight', async ({ page }) => {
    await openWithClock(page, GHENT_PATH);
    await page.context().setOffline(true);
    await page.clock.runFor(61_000);
    await expect(page.getByText('Could not refresh')).toBeVisible();

    await page.clock.fastForward('24:00:00');
    await expect(page.getByText(/This is the information from \d\d:\d\d on \w+day \d+ \w+ \d{4}\./)).toBeVisible();
  });

  test('stops after leaving the page', async ({ page }) => {
    const readRequestCount = await openWithClock(page, GHENT_PATH);
    await page.getByRole('link', { name: 'Coupling' }).click();
    await expect(page).toHaveURL('/');

    const requestCountBefore = readRequestCount();
    await page.clock.runFor(120_000);
    expect(readRequestCount()).toBe(requestCountBefore);
  });
});

test('a refresh that is still busy when leaving the page is the last one', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  let checkCount = 0;
  const answerGate = createGate();

  await page.route('**/search?q=', async (route) => {
    checkCount += 1;
    await answerGate.opened;
    await route.continue();
  });

  await page.clock.install();
  await openWhenReady(page, GHENT_PATH);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect.poll(() => checkCount).toBe(1);

  await page.getByRole('link', { name: 'Coupling' }).click();
  await expect(page).toHaveURL('/');

  const checkResponse = page.waitForResponse('**/search?q=');
  answerGate.open();
  await (await checkResponse).finished();

  await page.waitForTimeout(100);
  await page.clock.runFor(130_000);
  expect(checkCount).toBe(1);
  expect(errors).toEqual([]);
});

test('an unknown page has a way back', async ({ page }) => {
  const response = await page.goto('/nothing-here');

  expect(response!.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
  await expect(page.getByRole('main').getByRole('link', { name: 'home page' })).toBeVisible();
});

test('every page credits the sources and leaves room for the map', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('contentinfo').getByRole('link', { name: 'iRail' })).toBeVisible();
  await expect(page.getByRole('contentinfo').getByRole('link', { name: 'OpenStreetMap' })).toBeVisible();

  const mapBox = await page.locator('#map-slot').boundingBox();
  expect(mapBox!.width).toBeGreaterThan(800);
  expect(mapBox!.height).toBe(720);
});
