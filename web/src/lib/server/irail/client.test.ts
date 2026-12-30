import { gzipSync } from 'node:zlib';
import {
  errors,
  getGlobalDispatcher,
  Headers,
  setGlobalDispatcher,
  type Dispatcher,
  type HeadersInit,
} from 'undici';
import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import {
  askedFor,
  emptyLiveboard,
  errorAnswer,
  IRAIL_ORIGIN,
  JSON_HEADERS,
  recorded,
} from '../../../../test/irail.ts';
import { copyOf, mockAgent } from '../../../../test/network.ts';
import oneByOne from '../../../../test/one-by-one.ts';
import { createClient } from './client.ts';
import NotFoundError from './not-found-error.ts';
import UnavailableError from './unavailable-error.ts';

const START_MS = Date.parse('2026-12-31T08:00:00Z');
const START_UNIX = START_MS / 1000;

const GHENT = '008892007';
const LIEGE = '008841004';

/** This many different station ids. */
const stationIds = (count: number) => Array.from({ length: count }, (_, i) => `00${8_800_000 + i}`);

const liveboardUrl = (stationId: string) => `${IRAIL_ORIGIN}/v1/liveboard/?id=BE.NMBS.${stationId}&arrdep=departure&format=json&lang=en`;

const stationAskedFor = (path: string) => new URL(path, IRAIL_ORIGIN).searchParams.get('id')!.replace('BE.NMBS.', '');

/** Stands in for the real parsers: gives the id of the station that a liveboard is about. */
const parseStationId = (body: unknown) => {
  const { stationinfo } = body as { stationinfo: { id: string } };
  return stationinfo.id.replace('BE.NMBS.', '');
};

/** A new client. `getBoard` asks it for a liveboard, and gives the station's id as data. */
function setupClient() {
  const client = createClient();

  return {
    getBoard: (stationId: string, maxAgeSeconds = 30) => (
      client.get(liveboardUrl(stationId), maxAgeSeconds, parseStationId)
    ),
  };
}

/**
 * A new client, and an iRail that answers every request at once with `status`, until `setStatus`
 * changes it.
 */
function setup({ status: firstStatus = 200 } = {}) {
  let status = firstStatus;
  const setupMs = performance.now();
  const startsMs: number[] = [];
  const stationsAsked: string[] = [];

  askedFor('liveboard')
    .reply(({ path }) => {
      const stationId = stationAskedFor(path);
      // Measured apart from the wall clock, which some tests change.
      startsMs.push(performance.now() - setupMs);
      stationsAsked.push(stationId);

      if (status !== 200) return errorAnswer(status);

      return {
        statusCode: 200,
        data: emptyLiveboard(stationId),
        responseOptions: { headers: JSON_HEADERS },
      };
    })
    .persist();

  return {
    ...setupClient(),
    /** The moment of each request, in ms after the start of the test. */
    startsMs,
    /** The station of each request. */
    stationsAsked,
    setStatus: (newStatus: number) => {
      status = newStatus;
    },
  };
}

/** Settles a promise into a value, so that a later rejection is never unhandled. */
const settle = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

type EndOfBody = (
  handler: Dispatcher.DispatchHandler,
  controller: Dispatcher.DispatchController,
) => void;

/**
 * Answers still begin as prepared, but `atEnd` decides what happens instead of a normal end of the
 * body.
 */
function replaceEndOfBody(atEnd: EndOfBody) {
  const interceptor: Dispatcher.DispatcherComposeInterceptor = (
    dispatch,
  ) => (options, handler) => dispatch(options, {
    ...copyOf(handler),
    onResponseEnd: (controller) => atEnd(handler, controller),
  });

  setGlobalDispatcher(getGlobalDispatcher().compose(interceptor));
}

beforeEach(() => {
  vi.useFakeTimers({ now: START_MS });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('requests', () => {
  it('the User-Agent is the exact configured value', async () => {
    const { getBoard } = setup();

    await getBoard(GHENT);

    const [request] = mockAgent().getCallHistory()!.calls();
    const headers = new Headers(request!.headers as HeadersInit);

    expect(headers.get('user-agent')).toBe(
      'Coupling/0.1 (https://github.com/AlexxxTr/coupling; alexander.truyaert@outlook.com)',
    );

    expect(headers.get('accept')).toBe('application/json');
  });

  it('returns the parsed answer with the time it came in', async () => {
    askedFor('liveboard').reply(200, emptyLiveboard(GHENT), { headers: JSON_HEADERS }).delay(2000);

    const result = setupClient().getBoard(GHENT);
    await vi.advanceTimersByTimeAsync(2000);

    expect(await result).toEqual({ data: GHENT, fetchedAt: START_UNIX + 2, stale: false });
  });

  it('reads a compressed answer', async () => {
    askedFor('liveboard').reply(200, gzipSync(recorded('liveboard-ghent-departures')), {
      headers: { ...JSON_HEADERS, 'content-encoding': 'gzip' },
    });

    vi.useRealTimers(); // unpacking happens outside JavaScript

    expect((await setupClient().getBoard(GHENT)).data).toBe(GHENT);
  });

  it('follows a redirect', async () => {
    const newPath = '/v2/liveboard/ghent';
    askedFor('liveboard').reply(301, '', { headers: { location: newPath } });

    mockAgent()
      .get(IRAIL_ORIGIN)
      .intercept({ path: newPath })
      .reply(200, emptyLiveboard(GHENT), { headers: JSON_HEADERS });

    expect((await setupClient().getBoard(GHENT)).data).toBe(GHENT);
  });

  it.each([400, 404])('HTTP %i throws NotFoundError', async (status) => {
    const { getBoard } = setup({ status });

    await expect(getBoard(GHENT)).rejects.toBeInstanceOf(NotFoundError);
  });

  it.each([429, 500, 502, 504, 403])('HTTP %i throws UnavailableError', async (status) => {
    const { getBoard } = setup({ status });

    await expect(getBoard(GHENT)).rejects.toBeInstanceOf(UnavailableError);
  });

  it.each([
    ['refused', Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })],
    ['closed by the other side', new errors.SocketError('other side closed')],
    ['not made in time', new errors.ConnectTimeoutError('Connect Timeout Error')],
    ['silent for too long', new errors.HeadersTimeoutError('Headers Timeout Error')],
  ])('a network error without old data throws UnavailableError: connection %s', async (_, error) => {
    askedFor('liveboard').replyWithError(error);

    await expect(setupClient().getBoard(GHENT)).rejects.toBeInstanceOf(UnavailableError);
  });

  it('a connection that breaks halfway through the body throws UnavailableError', async () => {
    askedFor('liveboard').reply(200, '{"version":"1.4",', { headers: JSON_HEADERS });

    replaceEndOfBody((handler, controller) => {
      setTimeout(() => {
        handler.onResponseError?.(controller, new errors.SocketError('other side closed'));
      }, 1000);
    });

    const outcome = settle(setupClient().getBoard(GHENT));
    await vi.advanceTimersByTimeAsync(1000);

    expect(await outcome).toBeInstanceOf(UnavailableError);
  });

  it.each([
    ['invalid JSON', '<html>'],
    ['an answer the parser chokes on', 'null'],
  ])('%s without old data throws UnavailableError', async (_, body) => {
    askedFor('liveboard').reply(200, body, { headers: JSON_HEADERS });

    await expect(setupClient().getBoard(GHENT)).rejects.toBeInstanceOf(UnavailableError);
  });

  it('requests time out after 8 s', async () => {
    askedFor('liveboard').reply(200, emptyLiveboard(GHENT), { headers: JSON_HEADERS }).delay(60_000);

    let outcome: unknown = 'pending';

    settle(setupClient().getBoard(GHENT)).then((value) => {
      outcome = value;
    });

    await vi.advanceTimersByTimeAsync(7999);
    expect(outcome).toBe('pending');

    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toBeInstanceOf(UnavailableError);
    expect(vi.getTimerCount(), 'the request itself has stopped too').toBe(0);
  });

  it('the timeout also covers a body that never ends', async () => {
    askedFor('liveboard').reply(200, '{"version":"1.4",', { headers: JSON_HEADERS });
    let isBodyWaiting = false;

    replaceEndOfBody(() => {
      isBodyWaiting = true;
    });

    let outcome: unknown = 'pending';

    settle(setupClient().getBoard(GHENT)).then((value) => {
      outcome = value;
    });

    await vi.advanceTimersByTimeAsync(7999);
    expect(isBodyWaiting).toBe(true);
    expect(outcome).toBe('pending');

    await vi.advanceTimersByTimeAsync(1);
    expect(outcome).toBeInstanceOf(UnavailableError);
  });

  it('leaves no timer behind after an answer', async () => {
    const { getBoard } = setup();

    await getBoard(GHENT);

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('shared requests', () => {
  it('5 identical calls at once make 1 request', async () => {
    const { getBoard, stationsAsked } = setup();

    const results = await Promise.all(Array.from({ length: 5 }, () => getBoard(GHENT)));

    expect(stationsAsked).toHaveLength(1);
    expect(results.map((result) => result.data)).toEqual(Array(5).fill(GHENT));
  });

  it('a failed shared request fails all callers once, and the next call tries again', async () => {
    const { getBoard, stationsAsked, setStatus } = setup({ status: 503 });

    const failures = await Promise.all([settle(getBoard(GHENT)), settle(getBoard(GHENT))]);
    expect(failures).toEqual([expect.any(UnavailableError), expect.any(UnavailableError)]);
    expect(stationsAsked).toHaveLength(1);

    setStatus(200);
    expect((await getBoard(GHENT)).data).toBe(GHENT);
  });

  it('does not retry by itself', async () => {
    const { getBoard, stationsAsked } = setup({ status: 429 });

    await settle(getBoard(GHENT));
    await vi.advanceTimersByTimeAsync(60_000);

    expect(stationsAsked).toHaveLength(1);
  });
});

describe('rate limit', () => {
  /** The most requests that started within any 1-second window. */
  const busiestSecond = (startsMs: number[]) => {
    const countFrom = (fromMs: number) => (
      startsMs.filter((startMs) => startMs >= fromMs && startMs < fromMs + 1000).length
    );

    return Math.max(...startsMs.map(countFrom));
  };

  it('10 different calls never exceed 3 per second', async () => {
    const { getBoard, startsMs, stationsAsked } = setup();
    const stations = stationIds(10);

    const boards = Promise.all(stations.map((station) => getBoard(station)));
    await vi.advanceTimersByTimeAsync(5000);
    await boards;

    expect(startsMs).toHaveLength(10);
    expect(busiestSecond(startsMs)).toBe(3);
    expect(stationsAsked).toEqual(stations);
  });

  it('counts over any window, not per clock second', async () => {
    const { getBoard, startsMs } = setup();
    const [first, ...others] = stationIds(6);

    await getBoard(first!);
    await vi.advanceTimersByTimeAsync(900);
    const otherBoards = Promise.all(others.map((station) => getBoard(station)));
    await vi.advanceTimersByTimeAsync(3000);
    await otherBoards;

    expect(startsMs).toEqual([0, 900, 900, 1050, 1950, 1950]);
  });

  it('counts failed requests too', async () => {
    const { getBoard, startsMs } = setup({ status: 500 });

    const failures = Promise.all(stationIds(4).map((station) => settle(getBoard(station))));
    await vi.advanceTimersByTimeAsync(2000);
    await failures;

    expect(startsMs).toEqual([0, 0, 0, 1050]);
  });

  it('a call that waits more than 5 s fails, without a request', async () => {
    const { getBoard, stationsAsked } = setup();

    const outcomes = Promise.all(stationIds(20).map((station) => settle(getBoard(station))));
    await vi.advanceTimersByTimeAsync(5001);

    const results = await outcomes;
    expect(results.slice(0, 15).every((result) => !(result instanceof Error))).toBe(true);
    expect(results.slice(15)).toEqual(Array(5).fill(expect.any(UnavailableError)));

    await vi.advanceTimersByTimeAsync(10_000);
    expect(stationsAsked).toHaveLength(15);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stays clear of 1 s between a start and the third one after it', async () => {
    const { getBoard, startsMs } = setup();

    const boards = Promise.all(stationIds(4).map((station) => getBoard(station)));
    await vi.advanceTimersByTimeAsync(2000);
    await boards;

    expect(startsMs[3]! - startsMs[0]!).toBeGreaterThanOrEqual(1020);
  });

  it.each([
    ['2 s back', -2000],
    ['1 h back', -3600_000],
    ['6 s forward', 6000],
  ])('holds when the wall clock is set %s', async (_, changeMs) => {
    const { getBoard, startsMs } = setup();
    const stations = stationIds(7);

    const getBoards = (someStations: string[]) => (
      Promise.all(someStations.map((station) => settle(getBoard(station))))
    );

    await getBoards(stations.slice(0, 3));
    const askedBefore = getBoards(stations.slice(3, 5));
    vi.setSystemTime(START_MS + changeMs);
    const askedAfter = getBoards(stations.slice(5));
    await vi.advanceTimersByTimeAsync(3000);

    expect([...(await askedBefore), ...(await askedAfter)]).toEqual(
      stations.slice(3).map((data) => expect.objectContaining({ data })),
    );

    expect(startsMs).toHaveLength(7);
    expect(busiestSecond(startsMs)).toBe(3);
  });
});

describe('cache', () => {
  it('a second call within the cache time makes no request', async () => {
    const { getBoard, stationsAsked } = setup();

    const first = await getBoard(GHENT, 30);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(await getBoard(GHENT, 30)).toEqual(first);
    expect(stationsAsked).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1);

    expect(await getBoard(GHENT, 30)).toMatchObject({
      fetchedAt: START_UNIX + 30,
      stale: false,
    });

    expect(stationsAsked).toHaveLength(2);
  });

  it('a failed refresh returns the old data with stale true', async () => {
    const { getBoard, setStatus } = setup();

    await getBoard(GHENT);
    setStatus(503);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await getBoard(GHENT)).toEqual({ data: GHENT, fetchedAt: START_UNIX, stale: true });
  });

  it('data is fresh again once a refresh works', async () => {
    const { getBoard, setStatus } = setup();

    await getBoard(GHENT);
    setStatus(503);
    await vi.advanceTimersByTimeAsync(60_000);
    await getBoard(GHENT);

    setStatus(200);
    await vi.advanceTimersByTimeAsync(30_000);

    expect(await getBoard(GHENT)).toEqual({
      data: GHENT,
      fetchedAt: START_UNIX + 90,
      stale: false,
    });
  });

  it('for 30 s after a failed refresh the old data comes at once, without a request', async () => {
    const { getBoard, stationsAsked, setStatus } = setup();

    await getBoard(GHENT);
    setStatus(503);
    await vi.advanceTimersByTimeAsync(60_000);
    await getBoard(GHENT);

    await vi.advanceTimersByTimeAsync(29_999);
    expect(await getBoard(GHENT)).toEqual({ data: GHENT, fetchedAt: START_UNIX, stale: true });
    expect(stationsAsked).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(1);
    expect(await getBoard(GHENT)).toMatchObject({ stale: true });
    expect(stationsAsked).toHaveLength(3);

    await getBoard(GHENT);
    expect(stationsAsked).toHaveLength(3);
  });

  it('a failure of one URL does not hold back another', async () => {
    const { getBoard, stationsAsked, setStatus } = setup();

    await getBoard(GHENT);
    await getBoard(LIEGE);
    setStatus(503);
    await vi.advanceTimersByTimeAsync(60_000);
    await getBoard(GHENT);
    await getBoard(LIEGE);

    expect(stationsAsked).toHaveLength(4);
  });

  it('data expires on time when the wall clock is set back', async () => {
    const { getBoard, stationsAsked } = setup();

    await getBoard(GHENT);
    vi.setSystemTime(START_MS - 3600_000);
    await vi.advanceTimersByTimeAsync(30_000);

    expect(await getBoard(GHENT)).toMatchObject({
      fetchedAt: START_UNIX - 3600 + 30,
      stale: false,
    });

    expect(stationsAsked).toHaveLength(2);
  });

  it('data stays fresh when the wall clock is set forward', async () => {
    const { getBoard, stationsAsked } = setup();

    await getBoard(GHENT);
    vi.setSystemTime(START_MS + 3600_000);
    await vi.advanceTimersByTimeAsync(29_999);

    expect(await getBoard(GHENT)).toEqual({ data: GHENT, fetchedAt: START_UNIX, stale: false });
    expect(stationsAsked).toHaveLength(1);
  });

  it('a call that waits too long for the limiter gets the old data', async () => {
    const { getBoard } = setup();

    await getBoard(GHENT);
    await vi.advanceTimersByTimeAsync(60_000);
    const others = Promise.all(stationIds(20).map((station) => settle(getBoard(station))));
    const result = getBoard(GHENT);
    await vi.advanceTimersByTimeAsync(5001);
    await others;

    expect(await result).toEqual({ data: GHENT, fetchedAt: START_UNIX, stale: true });
  });

  it('"not found" is an answer: it is not hidden behind old data', async () => {
    const { getBoard, setStatus } = setup();

    await getBoard(GHENT);
    setStatus(404);
    await vi.advanceTimersByTimeAsync(60_000);

    await expect(getBoard(GHENT)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('the cache holds at most 500 entries', async () => {
    const { getBoard, stationsAsked } = setup();
    const stations = stationIds(501);

    await oneByOne(stations, async (station) => {
      await getBoard(station, 3600);
      await vi.advanceTimersByTimeAsync(400);
    });

    expect(stationsAsked).toHaveLength(501);

    await getBoard(stations[1]!, 3600);
    await getBoard(stations[500]!, 3600);
    expect(stationsAsked).toHaveLength(501);

    await getBoard(stations[0]!, 3600);
    expect(stationsAsked).toHaveLength(502);
  });

  it('a refreshed entry is no longer the oldest', async () => {
    const { getBoard, stationsAsked } = setup();
    const [oldest, ...others] = stationIds(501);
    const newest = others.pop()!;

    await oneByOne([oldest!, ...others], async (station) => {
      await getBoard(station, 3600);
      await vi.advanceTimersByTimeAsync(400);
    });

    await getBoard(oldest!, 1);
    await vi.advanceTimersByTimeAsync(400);
    await getBoard(newest, 3600);
    expect(stationsAsked).toHaveLength(502);

    await getBoard(oldest!, 3600);
    expect(stationsAsked).toHaveLength(502);
  });
});
