import { expect, test, type Page } from '@playwright/test';
import overrunning from './overrunning.ts';
import oneByOne from '../test/one-by-one.ts';

const GHENT = '008892007';
const LIEGE = '008841004';

const address = (more: Record<string, string> = {}) => `/journey?${new URLSearchParams({
  from: GHENT, to: LIEGE, date: '2026-12-31', time: '09:00', by: 'departure', ...more,
})}`;
const MORNING = address();
const LATER = address({ time: '11:42' });
const EARLIER = address({ time: '10:58', by: 'arrival' });
const NIGHT = address({ time: '23:30' });
const MISSED_CHANGE = address({ from: '008891009' });
const CANCELLED = address({ from: '008893120' });
const WALK = address({ from: '008891702' });
const NOTHING_FOUND = address({ to: '008778127' });
const NOT_KNOWN_TO_IRAIL = address({ to: '8814217' });
const IRAIL_IS_DOWN = address({ to: '008821006' });

const main = (page: Page) => page.getByRole('main');
const cards = (page: Page) => main(page).getByRole('listitem').filter({ has: page.getByRole('heading', { name: /^Journey \d/ }) });
const departures = (page: Page) => cards(page).getByRole('heading').locator('.departure .time');
const status = (page: Page, text: string | RegExp) => page.getByRole('status').filter({ hasText: text });
const field = (page: Page, name: string) => page.locator(`form[action="/journey"] input[name=${name}]`);

/** Event handlers only work once Svelte has taken over the server's HTML. */
async function open(page: Page, url: string) {
  const response = await page.goto(url);
  await page.waitForLoadState('networkidle');
  return response!;
}

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('Ghent to Liège shows at most 6 journeys, each with a colour swatch and number', async ({ page }) => {
    const response = await page.goto(MORNING);
    expect(response!.status()).toBe(200);
    expect(response!.headers()['cache-control']).toContain('no-store');
    await expect(page).toHaveTitle('Ghent-Sint-Pieters to Liège-Guillemins – Coupling');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ghent-Sint-Pieters to Liège-Guillemins');
    await expect(main(page)).toContainText('Thursday 31 December 2026');
    await expect(cards(page)).toHaveCount(6);
    await expect(departures(page)).toHaveText(['09:26', '09:41', '10:26', '10:41', '11:26', '11:41']);

    const colours = new Set<string>();
    await oneByOne([0, 1, 2, 3, 4, 5], async (i) => {
      await expect(cards(page).nth(i).getByRole('heading')).toContainText(`Journey ${i + 1}`);
      const swatch = cards(page).nth(i).locator('.swatch');
      await expect(swatch).toBeVisible();
      colours.add(await swatch.evaluate((element) => getComputedStyle(element).backgroundColor));
    });
    expect([...colours]).toEqual([
      'rgb(0, 114, 178)', 'rgb(230, 159, 0)', 'rgb(0, 158, 115)',
      'rgb(204, 121, 167)', 'rgb(86, 180, 233)', 'rgb(240, 228, 66)',
    ]);
  });

  test('a change shows its station and waiting time', async ({ page }) => {
    await page.goto(MORNING);
    await expect(cards(page).nth(0)).toContainText('No changes');
    await expect(cards(page).nth(1)).toContainText('1 change');
    await expect(cards(page).nth(1)).toContainText('Change at Brussels-South/Brussels-Midi, 17 min');
    await expect(cards(page).nth(1).getByRole('link', { name: 'IC 2808' })).toHaveAttribute(
      'href',
      '/train/IC2808?date=2026-12-31',
    );
  });

  test('Later and Earlier replace the list', async ({ page }) => {
    await page.goto(MORNING);
    await page.getByRole('link', { name: 'Later' }).click();
    await expect(page).toHaveURL(LATER);
    await expect(departures(page)).toHaveText(['12:26', '12:41', '13:26', '13:41', '14:26', '14:41']);
    await page.goto(MORNING);
    await page.getByRole('link', { name: 'Earlier' }).click();
    await expect(page).toHaveURL(EARLIER);
    await expect(departures(page)).toHaveText(['06:26', '06:41', '07:26', '07:41', '08:26', '08:41']);
  });

  test('typed names lead to the stations that were found', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('From').fill('gent sint');
    await page.getByLabel('To', { exact: true }).fill('luik');
    await page.getByLabel('Date').fill('2026-12-31');
    await page.getByLabel('Time').fill('09:00');
    await page.getByRole('button', { name: 'Find journeys' }).click();
    await expect(page).toHaveURL(MORNING);
    await expect(cards(page)).toHaveCount(6);
  });

  test('the form is filled in, and what is changed in it counts', async ({ page }) => {
    await page.goto(MORNING);
    await page.getByText('Change this search').click();
    await expect(page.getByLabel('From')).toHaveValue('Ghent-Sint-Pieters');
    await expect(page.getByLabel('To', { exact: true })).toHaveValue('Liège-Guillemins');
    await expect(page.getByLabel('Date')).toHaveValue('2026-12-31');
    await expect(page.getByLabel('Time')).toHaveValue('09:00');
    await page.getByLabel('From').fill('brugge');
    await page.getByRole('button', { name: 'Find journeys' }).click();
    await expect(page).toHaveURL(MISSED_CHANGE);
  });

  test('the refresh button stays on the same search', async ({ page }) => {
    await oneByOne([EARLIER, IRAIL_IS_DOWN], async (url) => {
      await page.goto(url);
      await page.getByRole('button', { name: 'Refresh' }).click();
      await expect(page).toHaveURL(url);
    });
  });

  test('a journey over midnight says "next day", and its night train opens on the right page', async ({ page }) => {
    await page.goto(NIGHT);
    await expect(cards(page).getByRole('heading')).toContainText(/23:41.*01:11 next day/);
    await expect(cards(page).getByRole('link', { name: 'ICE 15' })).toHaveAttribute(
      'href',
      `/train/ICE15?date=2027-01-01&at=${Date.parse('2027-01-01T00:25+01:00') / 1000}`,
    );
  });

  [320, 390].forEach((width) => {
    test(`nothing sticks out at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      const urls = [
        MORNING, NIGHT, MISSED_CHANGE, CANCELLED, WALK, NOTHING_FOUND, IRAIL_IS_DOWN, '/journey',
        `/journey?from=${'x'.repeat(100)}&to=gent`,
      ];
      await oneByOne(urls, async (url) => {
        await page.goto(url);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), url).toBe(width);
        expect(await overrunning(page), url).toEqual([]);
      });
    });
  });
});

test('a lost connection is marked', async ({ page }) => {
  await page.goto(MISSED_CHANGE);
  await expect(cards(page).nth(0)).not.toContainText('at risk');
  await expect(cards(page).nth(1)).toContainText('Connection at risk: 3 min too late');
  await expect(cards(page).nth(1)).toContainText('+20 min');
});

test('a cancelled leg says "Cancelled", and the journey is marked at the top', async ({ page }) => {
  await page.goto(CANCELLED);
  await expect(cards(page)).toContainText('A train in this journey is cancelled');
  const legs = cards(page).getByRole('listitem');
  await expect(legs.nth(0)).toContainText('Cancelled');
  await expect(legs.nth(1)).not.toContainText('Cancelled');
});

test('a walk is no train', async ({ page }) => {
  await page.goto(WALK);
  await expect(cards(page)).toContainText('No changes, with a walk');
  await expect(cards(page).getByRole('link', { name: /Walk/ })).toHaveCount(0);
});

test('from equal to to shows "Choose two different stations"', async ({ page }) => {
  await page.goto(address({ from: 'gent sint', to: 'Ghent-Sint-Pieters' }));
  await expect(page).toHaveURL(address({ to: GHENT }));
  await expect(main(page)).toContainText('Choose two different stations');
  await expect(page.getByLabel('From')).toHaveValue('Ghent-Sint-Pieters');
});

test('no results shows "No journeys found"', async ({ page }) => {
  await oneByOne([NOTHING_FOUND, NOT_KNOWN_TO_IRAIL], async (url) => {
    const response = await page.goto(url);
    expect(response!.status()).toBe(200);
    await expect(page.getByRole('heading', { name: 'No journeys found' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Find journeys' })).toBeVisible();
  });
});

test('iRail down shows a message, not an error', async ({ page }) => {
  const response = await page.goto(IRAIL_IS_DOWN);
  expect(response!.status()).toBe(503);
  await expect(main(page)).toContainText('Train information is unavailable right now');
  await expect(page.getByRole('button', { name: 'Find journeys' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/\bat .+:\d+:\d+|127\.0\.0\.1|Error/);
});

test('a date or time that does not exist gives a 400 page', async ({ page }) => {
  await oneByOne([address({ date: '2026-02-30' }), address({ time: '25:00' })], async (url) => {
    const response = await page.goto(url);
    expect(response!.status()).toBe(400);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Not a valid date or time');
    await expect(main(page).getByRole('link', { name: 'home page' })).toBeVisible();
  });
});

test('Book at NMBS opens a new tab', async ({ page, context }) => {
  // The tests stay away from the real site.
  await context.route('https://www.belgiantrain.be/**', (route) => route.fulfill({ body: 'NMBS' }));
  await page.goto(MORNING);
  const link = cards(page).first().getByRole('link', { name: 'Book at NMBS (opens in a new tab)' });
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  const opened = context.waitForEvent('page');
  await link.click();
  await expect(await opened).toHaveURL('https://www.belgiantrain.be/en');
  await expect(page).toHaveURL(MORNING);
});

test.describe('Later', () => {
  test('replaces the list, keeps the focus, says so, and the form follows', async ({ page }) => {
    await open(page, MORNING);
    const later = page.getByRole('link', { name: 'Later' });
    await later.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(LATER);
    await expect(departures(page)).toHaveText(['12:26', '12:41', '13:26', '13:41', '14:26', '14:41']);
    await expect(status(page, '6 journeys, leaving between 12:26 and 14:41')).toBeAttached();
    await expect(later).toBeFocused();
    await expect(field(page, 'time')).toHaveValue('11:42');

    await page.goBack();
    await expect(page).toHaveURL(MORNING);
    await expect(departures(page).first()).toHaveText('09:26');
    await expect(field(page, 'time')).toHaveValue('09:00');

    await page.getByRole('link', { name: 'Earlier' }).click();
    await expect(page).toHaveURL(EARLIER);
    await expect(departures(page)).toHaveCount(6);
    await expect(page.getByLabel('Arrive by')).toBeChecked();
    await expect(field(page, 'time')).toHaveValue('10:58');
  });

  test('without anything later the focus goes to the heading', async ({ page }) => {
    await open(page, NIGHT);
    await page.getByRole('link', { name: 'Later' }).focus();
    await page.keyboard.press('Enter');
    await expect(main(page)).toContainText('No journeys found');
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    await expect(status(page, 'No journeys found')).toBeAttached();
  });

  test('does not leave the stops of an earlier journey open', async ({ page }) => {
    await open(page, MORNING);
    await cards(page).first().getByText('4 stops in between').click();
    await expect(cards(page).first().getByText('Leuven')).toBeVisible();
    await page.getByRole('link', { name: 'Later' }).click();
    await expect(departures(page).first()).toHaveText('12:26');
    await expect(cards(page).first().getByText('Leuven')).toBeHidden();
  });
});

test.describe('the form on the journey page', () => {
  test('works with only the keyboard', async ({ page }) => {
    await open(page, MORNING);
    await page.getByText('Change this search').focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('From')).toBeFocused();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('brugge');
    await expect(page.getByRole('option').first()).toHaveText('Brugge');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(field(page, 'from')).toHaveValue('008891009');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Brugge to Liège-Guillemins');
    expect(new URL(page.url()).searchParams.get('from')).toBe('008891009');
    await expect(page.getByRole('button', { name: 'Find journeys' })).toBeHidden();
  });

  test('shows the station that was found for what was typed', async ({ page }) => {
    await open(page, MORNING);
    await page.getByText('Change this search').click();
    await page.getByLabel('From').fill('gent sint');
    await page.getByRole('button', { name: 'Find journeys' }).click();
    // The same search again, so the address does not change.
    await expect(page.getByLabel('From')).toHaveValue('Ghent-Sint-Pieters');
    await expect(page).toHaveURL(MORNING);
  });

  test('sends what was typed before our script had started', async ({ page }) => {
    let start = () => {};
    const mayStart = new Promise<void>((resolve) => {
      start = resolve;
    });
    await page.route('**/_app/**/*.js', async (route) => {
      await mayStart;
      await route.continue();
    });
    await page.goto(NOTHING_FOUND, { waitUntil: 'commit' });
    await page.getByLabel('To', { exact: true }).fill('luik');
    start();
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'Find journeys' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ghent-Sint-Pieters to Liège-Guillemins');
  });

  test('names the field when a station is not found, and keeps what was typed', async ({ page }) => {
    await open(page, MORNING);
    await page.getByText('Change this search').click();
    await page.getByLabel('To', { exact: true }).fill('xyz');
    await page.getByRole('button', { name: 'Find journeys' }).click();
    await expect(main(page)).toContainText('To: no station found for “xyz”');
    await expect(status(page, 'To: no station found for “xyz”')).toBeAttached();
    await expect(page.getByLabel('To', { exact: true })).toHaveValue('xyz');
    await expect(page.getByLabel('From')).toHaveValue('Ghent-Sint-Pieters');
  });

  /**
   * The form has two searches to choose from in these tests, and must show the one in the address.
   */
  async function expectAllToSay(page: Page, url: string) {
    const isEarlier = url === EARLIER;
    // The form sends its fields in another order than our links do.
    const sorted = (search: string) => [...new URLSearchParams(search)].map(String).sort().join();
    await expect(page).toHaveURL(({ search }) => sorted(search) === sorted(url.split('?')[1]!));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      `${isEarlier ? 'Ghent-Sint-Pieters' : 'Brugge'} to Liège-Guillemins`,
    );
    await expect(main(page)).toContainText(isEarlier ? 'arriving by 10:58' : 'leaving from 09:00');
    await expect(page.locator('form[action="/journey"] [role=combobox]').first()).toHaveValue(
      isEarlier ? 'Ghent-Sint-Pieters' : 'Brugge',
    );
    await expect(field(page, 'from')).toHaveValue(isEarlier ? GHENT : '008891009');
    await expect(field(page, 'time')).toHaveValue(isEarlier ? '10:58' : '09:00');
    await expect(field(page, 'by').and(page.locator(':checked'))).toHaveValue(isEarlier ? 'arrival' : 'departure');
  }

  (['typed', 'picked'] as const).forEach((how) => {
    test(`says what the address says after Back, Forward and a reload (station ${how})`, async ({ page }) => {
      const reload = async () => {
        await page.reload();
        await page.waitForLoadState('networkidle');
      };
      await open(page, EARLIER);
      await page.getByText('Change this search').click();
      await page.getByLabel('From').fill('brugge');
      if (how === 'picked') await page.getByRole('option', { name: 'Brugge', exact: true }).click();
      await page.getByLabel('Time').fill('09:00');
      await page.getByLabel('Depart at').check();
      await page.getByRole('button', { name: 'Find journeys' }).click();
      await expectAllToSay(page, MISSED_CHANGE);
      await page.goBack();
      await expectAllToSay(page, EARLIER);
      await page.goForward();
      await expectAllToSay(page, MISSED_CHANGE);
      await reload();
      await expectAllToSay(page, MISSED_CHANGE);
      await page.goBack();
      await expectAllToSay(page, EARLIER);
      await reload();
      await expectAllToSay(page, EARLIER);
    });
  });

  ([
    ['Later', (page: Page) => page.getByRole('link', { name: 'Later' }).click()],
    ['a train', (page: Page) => cards(page).first().getByRole('link', { name: /^IC / }).first()
      .click()],
  ] as const).forEach(([where, leave]) => {
    test(`forgets a change that was not sent after ${where} and Back`, async ({ page }) => {
      await open(page, EARLIER);
      await page.getByText('Change this search').click();
      await page.getByLabel('From').fill('brugge');
      await page.getByLabel('Time').fill('15:30');
      await page.getByLabel('Depart at').check();
      await leave(page);
      await expect(page).not.toHaveURL(EARLIER);
      await page.goBack();
      await expectAllToSay(page, EARLIER);
    });
  });

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('says what the address says after Back', async ({ page }) => {
      await page.goto(EARLIER);
      await page.getByText('Change this search').click();
      await page.getByLabel('From').fill('brugge');
      await page.getByLabel('Time').fill('09:00');
      await page.getByLabel('Depart at').check();
      await page.getByRole('button', { name: 'Find journeys' }).click();
      await expect(page).toHaveURL(MISSED_CHANGE);
      await page.goBack();
      await expect(page).toHaveURL(EARLIER);
      await expect(page.getByLabel('From')).toHaveValue('Ghent-Sint-Pieters');
      await expect(field(page, 'time')).toHaveValue('10:58');
      await expect(page.getByLabel('Arrive by')).toBeChecked();
    });
  });
});

test('refreshes by hand only', async ({ page }) => {
  let requests = 0;
  page.on('request', (request) => {
    if (request.url().includes('__data.json')) requests += 1;
  });
  await page.clock.install({ time: new Date('2026-12-31T08:00+01:00') });
  await open(page, MORNING);
  await page.clock.runFor(200_000);
  await page.waitForTimeout(300);
  expect(requests).toBe(0);
  const button = page.getByRole('button', { name: 'Refresh' });
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(status(page, /^Journeys updated at \d\d:\d\d$/)).toBeAttached();
  await expect(button).toBeFocused();
  expect(requests).toBe(1);
  await expect(cards(page)).toHaveCount(6);
});
