import { render } from 'svelte/server';
import {
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';
import type { Fetched, Train, TrainStop } from '#lib/types.ts';
import oneByOne from '../../../../test/one-by-one.ts';
import visibleText from '../../../../test/visible-text.ts';

const getTrain = vi.hoisted(() => vi.fn());

vi.mock('#lib/server/irail/index.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getTrain,
}));

const { NotFoundError, UnavailableError } = await import('#lib/server/irail/index.ts');
const { load } = await import('./+page.server.ts');
const { default: Page } = await import('./+page.svelte');

/** Belgian winter time on a day of December 2026. */
const unixAt = (day: number, hour: number, minute: number) => (
  Date.UTC(2026, 11, day, hour - 1, minute) / 1000
);

const stop = (
  name: string,
  arrival: number | null,
  departure: number | null,
  more: Partial<TrainStop> = {},
): TrainStop => ({
  station: { id: '008892007', name },
  arrival,
  departure,
  arrivalDelayMin: 0,
  departureDelayMin: 0,
  platform: null,
  cancelled: false,
  ...more,
});

const fetched = (stops: TrainStop[], stale = false): Fetched<Train> => ({
  data: {
    id: 'IC508', name: 'IC 508', type: 'IC', stops,
  },
  fetchedAt: unixAt(30, 16, 37),
  stale,
});

/** A train that starts and ends on 30 December. */
const dayStops = [
  stop('A', null, unixAt(30, 9, 0)),
  stop('B', unixAt(30, 9, 10), unixAt(30, 9, 12)),
  stop('C', unixAt(30, 9, 30), null),
];

/** A train that runs past midnight. */
const nightStops = [
  stop('A', null, unixAt(30, 23, 30)),
  stop('B', unixAt(30, 23, 58), unixAt(31, 0, 2)),
  stop('C', unixAt(31, 0, 30), null),
];

async function openPage(path: string) {
  const url = new URL(path, 'http://localhost');
  const locals: App.Locals = {};

  const event = {
    params: { id: decodeURIComponent(url.pathname.split('/').at(-1)!) }, url, locals, depends() {}, setHeaders() {},
  };

  const data = await load(event as unknown as Parameters<typeof load>[0]);
  const { body } = render(Page, { props: { data, params: event.params } as never });
  return {
    body, text: visibleText(body), locals, data,
  };
}

beforeEach(() => {
  getTrain.mockReset();
  getTrain.mockResolvedValue(fetched(dayStops));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => vi.useRealTimers());

describe('the address', () => {
  test('asks for the train on that date', async () => {
    await openPage('/train/IC508?date=2028-02-29');

    expect(getTrain.mock.calls).toEqual([['IC508', '2028-02-29']]);
  });

  test('without a date it is today in Belgium', async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 30, 23, 30) }); // 00:30 the next day in Belgium
    await openPage('/train/IC508');

    expect(getTrain.mock.calls).toEqual([['IC508', '2026-12-31']]);
  });

  // iRail gets only two digits of the year, so 1926 would silently give the train of 2026.
  test.each(['banana', '', '2026-02-30', '2027-02-29', '2026-13-01', '2026-1-5', '1926-12-30', '2126-12-30', '2026-12-30T10:00', ' 2026-12-30'])(
    'date=%s is a 400, without asking iRail',
    async (date) => {
      await expect(openPage(`/train/IC508?date=${encodeURIComponent(date)}`)).rejects.toMatchObject({ status: 400 });
      expect(getTrain).not.toHaveBeenCalled();
    },
  );

  test.each(['IC-508', 'IC%20508', 'BE.NMBS.IC508', 'ABCDEFGHIJKLM', 'stra%C3%9Fe', 'IC508%0A'])(
    '/train/%s is a 404, without asking iRail',
    async (id) => {
      await expect(openPage(`/train/${id}`)).rejects.toMatchObject({ status: 404 });
      expect(getTrain).not.toHaveBeenCalled();
    },
  );

  test('small letters redirect to the one real address', async () => {
    await expect(openPage('/train/ic508?date=2026-12-31')).rejects.toMatchObject({
      status: 308,
      location: '/train/IC508?date=2026-12-31',
    });

    await expect(openPage('/train/ic508')).rejects.toMatchObject({ location: '/train/IC508' });
    expect(getTrain).not.toHaveBeenCalled();
  });
});

describe('stops', () => {
  test('a station we have no page for is plain text', async () => {
    const station = { id: '008002549', name: 'Hamburg Hbf' };
    const hamburg = stop(station.name, unixAt(30, 9, 30), null, { station });
    getTrain.mockResolvedValue(fetched([dayStops[0]!, hamburg]));

    const { body, text } = await openPage('/train/IC508?date=2026-12-30');

    expect(text).toContain('Hamburg Hbf');
    expect(body).toContain('href="/station/008892007"');
    expect(body).not.toContain('008002549');
  });

  test('a stop with only its arrival cancelled keeps its departure', async () => {
    getTrain.mockResolvedValue(fetched([dayStops[0]!, stop('B', null, unixAt(30, 9, 12)), dayStops[2]!]));
    const { body, text } = await openPage('/train/IC508?date=2026-12-30');

    expect(text).toMatch(/Arrival cancelled\s+Departure 09:12/);
    expect(body).not.toContain('<s>');
  });

  test('a cancelled stop does not also show a delay', async () => {
    const cancelledStop = { ...dayStops[1]!, cancelled: true, arrivalDelayMin: 7 };
    getTrain.mockResolvedValue(fetched([dayStops[0]!, cancelledStop, dayStops[2]!]));

    expect((await openPage('/train/IC508?date=2026-12-30')).text).not.toContain('+7 min');
  });

  test('a train that calls twice at a station shows both', async () => {
    getTrain.mockResolvedValue(fetched([...dayStops.slice(0, 2), ...dayStops.slice(1)]));

    expect((await openPage('/train/IC508?date=2026-12-30')).body.match(/<li/g)).toHaveLength(4);
  });

  test('a fully cancelled train says so', async () => {
    const cancelledStops = dayStops.map((trainStop) => ({ ...trainStop, cancelled: true }));
    getTrain.mockResolvedValue(fetched(cancelledStops));
    expect((await openPage('/train/IC508?date=2026-12-30')).text).toContain('This train is cancelled.');

    getTrain.mockResolvedValue(fetched(dayStops));
    expect((await openPage('/train/IC508?date=2026-12-30')).text).not.toContain('ancelled');
  });
});

describe('around midnight', () => {
  test('times on the next day say so', async () => {
    getTrain.mockResolvedValue(fetched(nightStops));
    const { text } = await openPage('/train/IC508?date=2026-12-30');

    expect(text).toContain('Wednesday 30 December 2026');
    expect(text).toMatch(/Arrival 23:58\s+Departure 00:02 next day/);
    expect(text).toContain('Arrival 00:30 next day');
    expect(text.match(/next day/g)).toHaveLength(2);
  });

  // A board after midnight links with its own date, which can be the day after the train's start.
  test('a train past midnight links to the one of the day before', async () => {
    getTrain.mockResolvedValue(fetched(nightStops));
    const { body } = await openPage('/train/IC508?date=2026-12-30');

    expect(body).toContain('href="/train/IC508?date=2026-12-29"');
  });

  test('not when iRail already gave the one that left the day before', async () => {
    getTrain.mockResolvedValue(fetched(nightStops));
    const { body, text } = await openPage('/train/IC508?date=2026-12-31');

    expect(text).toContain('Wednesday 30 December 2026');
    expect(body).not.toContain('/train/');
  });

  test('a train within one day has no such link', async () => {
    expect((await openPage('/train/IC508?date=2026-12-30')).body).not.toContain('/train/');
  });
});

describe('a link from a station at night', () => {
  /** The stops of the train that starts on this day of December. */
  const nightTrainOf = (startDay: number) => [
    stop('A', null, unixAt(startDay, 23, 9)),
    stop('B', unixAt(startDay + 1, 0, 21), unixAt(startDay + 1, 0, 25)),
    stop('C', unixAt(startDay + 1, 0, 58), null),
  ];

  /** What iRail answers for each date. */
  function prepareAnswers(answersByDate: Record<string, TrainStop[] | Error>) {
    getTrain.mockImplementation(async (_id: string, date: string) => {
      const answer = answersByDate[date] ?? new Error(`not expected: ${date}`);
      if (answer instanceof Error) throw answer;
      return fetched(answer);
    });
  }

  const linkAt = (unix: number) => `/train/IC522?date=2026-12-31&at=${unix}`;
  const askedDates = () => getTrain.mock.calls.map(([, date]) => date);
  const redirectToDayBefore = { status: 307, location: '/train/IC522?date=2026-12-30' };

  test('goes to the train that started before midnight', async () => {
    prepareAnswers({ '2026-12-31': nightTrainOf(31), '2026-12-30': nightTrainOf(30) });

    await expect(openPage(linkAt(unixAt(31, 0, 25)))).rejects.toMatchObject(redirectToDayBefore);
    await expect(openPage(linkAt(unixAt(31, 0, 58)))).rejects.toMatchObject(redirectToDayBefore);
    expect(askedDates()).toEqual(['2026-12-31', '2026-12-30', '2026-12-31', '2026-12-30']);
  });

  test('also when iRail has none that starts on the new date', async () => {
    prepareAnswers({ '2026-12-31': new NotFoundError(''), '2026-12-30': nightTrainOf(30) });

    await expect(openPage(linkAt(unixAt(31, 0, 25)))).rejects.toMatchObject(redirectToDayBefore);
  });

  test.each([
    ['that starts at 00:10', unixAt(31, 0, 10), [
      stop('A', null, unixAt(31, 0, 10)),
      stop('B', unixAt(31, 0, 45), null),
    ]],
    ['that starts a few minutes later than the board says', unixAt(31, 0, 10), [
      stop('A', null, unixAt(31, 0, 14)),
      stop('B', unixAt(31, 0, 45), null),
    ]],
    ['at 04:50 that started that morning', unixAt(31, 4, 50), [
      stop('A', null, unixAt(31, 4, 20)),
      stop('B', unixAt(31, 4, 48), unixAt(31, 4, 50)),
      stop('C', unixAt(31, 5, 20), null),
    ]],
  ])('stays with a train %s, without another request', async (_, unix, stops) => {
    prepareAnswers({ '2026-12-31': stops });
    const { text } = await openPage(linkAt(unix));

    expect(text).toContain('Thursday 31 December 2026');
    expect(text).not.toContain('the one you chose');
    expect(askedDates()).toEqual(['2026-12-31']);
  });

  test.each([
    ['is not found', new NotFoundError('')],
    ['was not running then', [stop('A', null, unixAt(30, 9, 0)), stop('B', unixAt(30, 10, 0), null)]],
  ])('keeps the date if the train of the day before %s', async (_, answerForDayBefore) => {
    prepareAnswers({ '2026-12-31': nightTrainOf(31), '2026-12-30': answerForDayBefore });
    const { body, text } = await openPage(linkAt(unixAt(31, 0, 25)));

    expect(text).toContain('Starts on Thursday 31 December 2026');
    expect(text).toContain('This train starts later than the one you chose');
    expect(body).not.toContain('/train/');
  });

  test('does not send the visitor to the day before when it has already been tried', async () => {
    prepareAnswers({ '2026-12-31': new NotFoundError(''), '2026-12-30': new NotFoundError('') });
    const { body, text, locals } = await openPage(linkAt(unixAt(31, 0, 25)));

    expect(text).toContain('No information for this train on this date');
    expect(text).toContain('starts on this day, and for one that started the day before');
    expect(body).not.toContain('/train/');
    expect(locals.status).toBe(404);
  });

  test.each([
    ['the train that starts too late', nightTrainOf(31)],
    ['no train', new NotFoundError('')],
  ])('an outage during the check does not end in %s', async (_, answerForDate) => {
    prepareAnswers({ '2026-12-31': answerForDate, '2026-12-30': new UnavailableError('') });
    const { body, text, locals } = await openPage(linkAt(unixAt(31, 0, 25)));

    expect(text).toContain('Train information is unavailable right now');
    expect(text).not.toContain('No information for this train');
    expect(text).not.toMatch(/Start(s on| date)/);
    expect(locals.status).toBe(503);
    // Without JavaScript the button must do the check again.
    expect(body).toMatch(new RegExp(`name="at" value="${unixAt(31, 0, 25)}"`));
  });

  test('a moment that is not valid is ignored', async () => {
    prepareAnswers({ '2026-12-31': nightTrainOf(31) });

    const invalidMoments = ['banana', '', String(unixAt(30, 0, 25)), String(unixAt(31, 12, 0))];

    await oneByOne(invalidMoments, async (invalidMoment) => {
      expect((await openPage(`/train/IC522?date=2026-12-31&at=${invalidMoment}`)).body).not.toContain('name="at"');
    });

    expect(askedDates()).toEqual(Array(4).fill('2026-12-31'));
  });

  test('the refresh button of a train that was found has no moment', async () => {
    prepareAnswers({ '2026-12-31': [stop('A', null, unixAt(31, 0, 10)), stop('B', unixAt(31, 0, 45), null)] });

    expect((await openPage(linkAt(unixAt(31, 0, 10)))).body).not.toContain('name="at"');
  });
});

describe('the title', () => {
  const withCancelled = (stops: TrainStop[], cancelledIndexes: number[]) => (
    stops.map((trainStop, i) => ({ ...trainStop, cancelled: cancelledIndexes.includes(i) }))
  );

  const fourStops = [
    dayStops[0]!,
    dayStops[1]!,
    stop('C', unixAt(30, 9, 30), unixAt(30, 9, 32)),
    stop('D', unixAt(30, 9, 50), null),
  ];

  test.each([
    ['the ends', [], 'A to D'],
    ['the first stop that is not cancelled', [0], 'B to D'],
    ['the last stop that is not cancelled', [2, 3], 'A to B'],
    ['the planned ends of a fully cancelled train', [0, 1, 2, 3], 'A to D'],
    ['the planned ends when only one stop is left', [0, 1, 2], 'A to D'],
  ])('names %s', async (_, cancelledIndexes, expectedEnds) => {
    getTrain.mockResolvedValue(fetched(withCancelled(fourStops, cancelledIndexes)));

    expect((await openPage('/train/IC508?date=2026-12-30')).text).toContain(`IC 508 — ${expectedEnds} `);
  });
});

describe('when iRail has nothing', () => {
  test('old data says how old it is', async () => {
    getTrain.mockResolvedValue(fetched(dayStops, true));
    const { text, locals } = await openPage('/train/IC508?date=2026-12-30');

    expect(text).toContain('This is the information from 16:37');
    expect(text).toContain('09:10');
    expect(locals.status).toBeUndefined();
  });

  test('a train without details is a normal page with status 404', async () => {
    getTrain.mockRejectedValue(new NotFoundError('secret detail'));
    const { text, locals } = await openPage('/train/ICE15?date=2026-12-31');

    expect(text).toContain('No information for this train on this date');
    expect(text).toContain('Start date: Thursday 31 December 2026');
    expect(text).toContain('The date is the day the train starts');
    expect(text).not.toContain('secret detail');
    expect(locals.status).toBe(404);
  });

  test('iRail down', async () => {
    getTrain.mockRejectedValue(new UnavailableError('secret detail'));
    const { text, locals } = await openPage('/train/IC508?date=2026-12-31');

    expect(text).toContain('Train IC508');
    expect(text).toContain('Train information is unavailable right now');
    expect(text).not.toContain('secret detail');
    expect(locals.status).toBe(503);
  });

  test('a bug is not mistaken for an outage', async () => {
    getTrain.mockRejectedValue(new TypeError('bug'));

    await expect(openPage('/train/IC508?date=2026-12-31')).rejects.toThrow('bug');
  });
});

test('the page data has the train, with its stops in order, for the map', async () => {
  const { data } = await openPage('/train/IC508?date=2026-12-30');
  const { stops } = (data as { train: Fetched<Train> }).train.data;

  expect(stops.map(({ station }) => station.name)).toEqual(['A', 'B', 'C']);
});
