import { render } from 'svelte/server';
import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';
import type { Fetched, Journey, Leg } from '#lib/types.ts';
import oneByOne from '../../../test/one-by-one.ts';
import unixAt from '../../../test/unix-at.ts';
import visibleText from '../../../test/visible-text.ts';

const getJourneys = vi.hoisted(() => vi.fn());

vi.mock('#lib/server/irail/index.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getJourneys,
}));

const { NotFoundError, UnavailableError } = await import('#lib/server/irail/index.ts');
const { load } = await import('./+page.server.ts');
const { default: Page } = await import('./+page.svelte');

const GHENT = { id: '008892007', name: 'Ghent-Sint-Pieters' };
const BRUSSELS = { id: '008813003', name: 'Brussels-Central' };
const LIEGE = { id: '008841004', name: 'Liège-Guillemins' };
const SEARCH_PATH = '/journey?from=008892007&to=008841004&date=2026-12-31&time=09%3A00&by=departure';

const leg = (overrides: Partial<Leg> = {}): Leg => ({
  trainId: 'IC508',
  trainName: 'IC 508',
  type: 'IC',
  direction: 'Eupen',
  from: GHENT,
  to: LIEGE,
  departure: unixAt(31, 9, 26),
  arrival: unixAt(31, 10, 59),
  departureDelayMin: 0,
  arrivalDelayMin: 0,
  departurePlatform: '10',
  arrivalPlatform: '1',
  cancelled: false,
  stops: [GHENT, LIEGE],
  ...overrides,
});

const journey = (legs: Leg[]): Journey => {
  const { departure } = legs[0]!;
  const { arrival } = legs.at(-1)!;

  return {
    departure,
    arrival,
    durationMin: (arrival - departure) / 60,
    changes: Math.max(0, legs.filter(({ type }) => type !== 'WALK').length - 1),
    legs,
  };
};

const journeyWithTwoTrains = (
  firstLeg: Partial<Leg> = {},
  secondLeg: Partial<Leg> = {},
) => journey([
  leg({ to: BRUSSELS, arrival: unixAt(31, 10, 0), ...firstLeg }),
  leg({
    trainId: 'IC2', trainName: 'IC 2', from: BRUSSELS, departure: unixAt(31, 10, 12), arrival: unixAt(31, 11, 31), ...secondLeg,
  }),
]);

const fetched = (data: Journey[], isStale = false): Fetched<Journey[]> => ({
  data, fetchedAt: unixAt(30, 16, 37), stale: isStale,
});

async function openPage(path: string) {
  const url = new URL(path, 'http://localhost');
  const locals: App.Locals = {};

  const event = {
    params: {}, url, locals, depends() {}, setHeaders() {},
  };

  const data = await load(event as unknown as Parameters<typeof load>[0]);
  const { body } = render(Page, { props: { data, params: {} } as never });

  return {
    body, text: visibleText(body), locals, data: data as { journeys: Fetched<Journey[]> | null },
  };
}

beforeEach(() => {
  getJourneys.mockReset();
  getJourneys.mockResolvedValue(fetched([journey([leg()])]));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => vi.useRealTimers());

describe('the address', () => {
  test('asks iRail for exactly this search', async () => {
    await openPage(SEARCH_PATH);

    expect(getJourneys.mock.calls).toEqual([
      [{
        from: '008892007', to: '008841004', date: '2026-12-31', time: '09:00', by: 'departure',
      }],
    ]);
  });

  test.each([
    ['typed text', SEARCH_PATH.replace('008892007', 'gent+sint').replace('008841004', '%20Luik%20'), SEARCH_PATH],
    ['a full name', SEARCH_PATH.replace('008892007', 'Ghent-Sint-Pieters'), SEARCH_PATH],
    ['no by', SEARCH_PATH.replace('&by=departure', ''), SEARCH_PATH],
    ['an unknown by', SEARCH_PATH.replace('by=departure', 'by=banana'), SEARCH_PATH],
    ['a second value', `${SEARCH_PATH}&from=008813003`, SEARCH_PATH],
    ['an unknown parameter', `${SEARCH_PATH}&utm_source=x`, SEARCH_PATH],
    ['an unknown parameter instead of by', SEARCH_PATH.replace('by=departure', 'x=1'), SEARCH_PATH],
  ])('%s goes to the clean address, without asking iRail', async (_, path, location) => {
    await expect(openPage(path)).rejects.toMatchObject({ status: 307, location });
    expect(getJourneys).not.toHaveBeenCalled();
  });

  test('the order in which the form sends its fields is clean too', async () => {
    await openPage('/journey?from=008892007&to=008841004&by=departure&date=2026-12-31&time=09%3A00');

    expect(getJourneys).toHaveBeenCalledOnce();
  });

  test('without date and time it is now in Belgium', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 30, 23, 30) }); // 00:30 the next day in Belgium

    await expect(openPage('/journey?from=008892007&to=008841004')).rejects.toMatchObject({
      location: SEARCH_PATH.replace('09%3A00', '00%3A30'),
    });
  });

  test.each(['date=banana', 'date=', 'date=2026-02-30', 'time=25%3A00', 'time=', 'time=9%3A00'])(
    '%s is a 400, without asking iRail',
    async (invalidParameter) => {
      const [name] = invalidParameter.split('=');
      const path = SEARCH_PATH.replace(new RegExp(`${name}=[^&]*`), invalidParameter);

      await expect(openPage(path)).rejects.toMatchObject({ status: 400 });
      expect(getJourneys).not.toHaveBeenCalled();
    },
  );

  test('without stations it asks for them, and that is not an error', async () => {
    await oneByOne(['/journey', '/journey?from=008892007', '/journey?to=+&from='], async (path) => {
      const { text, body, locals } = await openPage(path);

      expect(text).toContain('Choose a station to leave from and one to go to.');
      expect(body).toContain('action="/journey"');
      expect(locals.status).toBeUndefined();
    });

    expect(getJourneys).not.toHaveBeenCalled();
  });

  test('text that is no station names the field, and keeps the rest of the form', async () => {
    const { text, body } = await openPage(
      '/journey?from=gent+sint&to=%3Cb%3Exyz&date=2026-12-31&time=09%3A05&by=arrival',
    );

    expect(text).toContain('To: no station found for “&lt;b>xyz”');
    expect(text).not.toContain('From: no station');

    expect(body).toMatch(/<input[^>]* name="from"[^>]* value="Ghent-Sint-Pieters"/);
    expect(body).toMatch(/<input[^>]* name="to"[^>]* value="&lt;b>xyz"/);
    expect(body).toMatch(/<input[^>]* name="date"[^>]* value="2026-12-31"/);
    expect(body).toMatch(/<input[^>]* name="time"[^>]* value="09:05"/);
    expect(body).toMatch(/<input[^>]* value="arrival"[^>]* checked/);

    expect(getJourneys).not.toHaveBeenCalled();
  });

  test('both fields can be wrong', async () => {
    const { text } = await openPage('/journey?from=abcxyz&to=xyzabc');

    expect(text).toContain('From: no station found for “abcxyz”');
    expect(text).toContain('To: no station found for “xyzabc”');
  });

  test('the same station twice does not ask iRail', async () => {
    const { text } = await openPage(SEARCH_PATH.replace('008841004', '008892007'));

    expect(text).toContain('Choose two different stations');
    expect(getJourneys).not.toHaveBeenCalled();
  });
});

describe('the journeys', () => {
  test('the page data has at most 6, in the order of the cards, for the map', async () => {
    const journeys = Array.from({ length: 8 }, (_, i) => (
      journey([leg({ departure: unixAt(31, 9 + i, 26), arrival: unixAt(31, 10 + i, 59) })])
    ));

    getJourneys.mockResolvedValue(fetched(journeys));
    const { data, text } = await openPage(SEARCH_PATH);
    expect(data.journeys!.data).toEqual(journeys.slice(0, 6));

    const textIndexes = data.journeys!.data.map((_, i) => text.indexOf(`Journey ${i + 1}`));

    const isInOrder = textIndexes
      .every((textIndex, i) => textIndex > (textIndexes[i - 1] ?? 0));

    expect(isInOrder).toBe(true);
    expect(text).not.toContain('Journey 7');
  });

  test('shows times, delays, duration and changes', async () => {
    const delayedJourney = journeyWithTwoTrains({ departureDelayMin: 3 }, { arrivalDelayMin: 7 });
    getJourneys.mockResolvedValue(fetched([delayedJourney]));
    const { text } = await openPage(SEARCH_PATH);

    expect(text).toMatch(/Journey 1 09:26 \+3 min.* 11:31 \+7 min/);
    expect(text).toContain('2 h 05');
    expect(text).toContain('1 change');
    expect(text).toContain('towards Eupen');
    expect(text).toContain('Platform 10');
  });

  test('a change shows its station and waiting time', async () => {
    getJourneys.mockResolvedValue(fetched([journeyWithTwoTrains()]));
    expect((await openPage(SEARCH_PATH)).text).toMatch(/Change at Brussels-Central\s*, 12 min/);

    getJourneys.mockResolvedValue(fetched([journeyWithTwoTrains({ arrivalDelayMin: 8 })]));
    expect((await openPage(SEARCH_PATH)).text).toMatch(/Change at Brussels-Central\s*, 4 min \(planned 12 min\)/);
  });

  test('a change that is lost through delay is marked', async () => {
    getJourneys.mockResolvedValue(fetched([journeyWithTwoTrains({ arrivalDelayMin: 12 })]));
    expect((await openPage(SEARCH_PATH)).text).toMatch(/Connection at risk : no time left/);

    getJourneys.mockResolvedValue(fetched([journeyWithTwoTrains({ arrivalDelayMin: 15 })]));
    expect((await openPage(SEARCH_PATH)).text).toMatch(/Connection at risk : 3 min too late/);
  });

  test('a cancelled train is marked at the top and in its part', async () => {
    const cancelledJourney = journeyWithTwoTrains({ cancelled: true, departureDelayMin: 5 });
    getJourneys.mockResolvedValue(fetched([cancelledJourney]));
    const { text, body } = await openPage(SEARCH_PATH);

    expect(text).toContain('A train in this journey is cancelled');
    expect(text).toMatch(/Cancelled/);
    expect(text).not.toContain('+5 min');
    expect(body).toMatch(/<s[ >].*?09:26/);
    expect((await openPage(SEARCH_PATH)).text).not.toMatch(/Change at Brussels-Central\s*, \d/);
  });

  test('a walk has no train link and is not a change', async () => {
    const walk = leg({
      trainId: '', trainName: 'Walk', type: 'WALK', from: BRUSSELS, direction: '', departurePlatform: null, arrivalPlatform: null,
    });

    getJourneys.mockResolvedValue(fetched([journey([leg({ to: BRUSSELS }), walk])]));
    const { text, body } = await openPage(SEARCH_PATH);

    expect(text).toContain('No changes, with a walk');
    expect(text).toMatch(/Walk to\s+Liège-Guillemins/);
    expect(body.match(/href="\/train\//g)).toHaveLength(1);
    expect(body).not.toContain('/train/?');
  });

  test('times on another day than the one asked for say so', async () => {
    getJourneys.mockResolvedValue(
      fetched([journey([leg({ departure: unixAt(31, 23, 41), arrival: unixAt(32, 0, 8) })])]),
    );

    expect((await openPage(SEARCH_PATH)).text).toMatch(/23:41 –.* 00:08 next day/);
    expect((await openPage(SEARCH_PATH.replace('2026-12-31', '2027-01-01'))).text).toMatch(/23:41 day before –.* 00:08/);
  });

  test('a night train gets its moment in the link', async () => {
    const departure = unixAt(31, 0, 25);
    const nightJourney = journey([leg({ departure, arrival: unixAt(31, 1, 0) })]);
    getJourneys.mockResolvedValue(fetched([nightJourney]));

    expect((await openPage(SEARCH_PATH)).body).toContain(`/train/IC508?date=2026-12-31&amp;at=${departure}`);
  });
});

describe('when iRail has nothing', () => {
  test.each([
    ['an empty list', () => getJourneys.mockResolvedValue(fetched([]))],
    ['not found', () => getJourneys.mockRejectedValue(new NotFoundError('secret detail'))],
  ])('%s says "No journeys found"', async (_, prepareAnswer) => {
    prepareAnswer();
    const { text, body, locals } = await openPage(SEARCH_PATH);

    expect(text).toContain('No journeys found');
    expect(text).not.toContain('secret detail');
    expect(text).not.toContain('Earlier');
    expect(body).toMatch(/<details[^>]* open/);
    expect(locals.status).toBeUndefined();
  });

  test('iRail down', async () => {
    getJourneys.mockRejectedValue(new UnavailableError('secret detail'));
    const { text, body, locals } = await openPage(SEARCH_PATH);

    expect(text).toContain('Train information is unavailable right now');
    expect(text).not.toContain('No journeys found');
    expect(text).not.toContain('secret detail');
    expect(locals.status).toBe(503);

    // Without JavaScript the button must send the whole search again.
    ['from', 'to', 'date', 'time', 'by'].forEach((name) => {
      expect(body).toMatch(new RegExp(`<input type="hidden" name="${name}"`));
    });
  });

  test('old data says how old it is', async () => {
    getJourneys.mockResolvedValue(fetched([journey([leg()])], true));
    const { text } = await openPage(SEARCH_PATH);

    expect(text).toContain('This is the information from 16:37');
    expect(text).toContain('IC 508');
  });

  test('a bug is not mistaken for an outage', async () => {
    getJourneys.mockRejectedValue(new TypeError('bug'));

    await expect(openPage(SEARCH_PATH)).rejects.toThrow('bug');
  });
});
