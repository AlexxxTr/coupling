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

const GHENT_ID = '008892007';
const LIEGE_ID = '008841004';

/** This many different station ids. */
const createStationIds = (count: number) => Array.from({ length: count }, (_, i) => `00${8_800_000 + i}`);

const liveboardUrl = (stationId: string) => `${IRAIL_ORIGIN}/v1/liveboard/?id=BE.NMBS.${stationId}&arrdep=departure&format=json&lang=en`;

const stationIdAskedFor = (path: string) => new URL(path, IRAIL_ORIGIN).searchParams.get('id')!.replace('BE.NMBS.', '');

/** Stands in for the real parsers: gives the id of the station that a liveboard is about. */
const parseStationId = (body: unknown) => {
  const { stationinfo } = body as { stationinfo: { id: string } };
  return stationinfo.id.replace('BE.NMBS.', '');
};

/** A new client. `getBoard` asks it for a liveboard, and gives the station's id as data. */
function setupClient() {
  const client = createClient();

  return {
    getBoard: (stationId: string, maxAgeSeconds = 30) => client.get(
      liveboardUrl(stationId),
      { maxAgeSeconds, maxStaleAgeSeconds: 15 * 60, maxNotFoundAgeSeconds: 60 },
      parseStationId,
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
  const askedStationIds: string[] = [];

  askedFor('liveboard')
    .reply(({ path }) => {
      const stationId = stationIdAskedFor(path);
      // Measured apart from the wall clock, which some tests change.
      startsMs.push(performance.now() - setupMs);
      askedStationIds.push(stationId);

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
    /** The station that each request asks about. */
    askedStationIds,
    setStatus: (newStatus: number) => {
      status = newStatus;
    },
  };
}

/** Settles a promise into a value, so that a later rejection is never unhandled. */
const settle = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

/** Asks for all these boards at once. */
const settleBoards = (
  getBoard: (stationId: string) => Promise<unknown>,
  stationIds: string[],
) => Promise.all(stationIds.map((stationId) => settle(getBoard(stationId))));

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

    await getBoard(GHENT_ID);

    const [request] = mockAgent().getCallHistory()!.calls();
    const headers = new Headers(request!.headers as HeadersInit);

    expect(headers.get('user-agent')).toBe(
      'Coupling/0.1 (https://github.com/AlexxxTr/coupling; alexander.truyaert@outlook.com)',
    );

    expect(headers.get('accept')).toBe('application/json');
  });

  it('returns the parsed answer with the time it came in', async () => {
    askedFor('liveboard').reply(200, emptyLiveboard(GHENT_ID), { headers: JSON_HEADERS }).delay(2000);

    const result = setupClient().getBoard(GHENT_ID);
    await vi.advanceTimersByTimeAsync(2000);

    expect(await result).toEqual({ data: GHENT_ID, fetchedAt: START_UNIX + 2, stale: false });
  });

  it('reads a compressed answer', async () => {
    askedFor('liveboard').reply(200, gzipSync(recorded('liveboard-ghent-departures')), {
      headers: { ...JSON_HEADERS, 'content-encoding': 'gzip' },
    });

    vi.useRealTimers(); // unpacking happens outside JavaScript

    expect((await setupClient().getBoard(GHENT_ID)).data).toBe(GHENT_ID);
  });

  it('follows a redirect', async () => {
    const newPath = '/v2/liveboard/ghent';
    askedFor('liveboard').reply(301, '', { headers: { location: newPath } });

    mockAgent()
      .get(IRAIL_ORIGIN)
      .intercept({ path: newPath })
      .reply(200, emptyLiveboard(GHENT_ID), { headers: JSON_HEADERS });

    expect((await setupClient().getBoard(GHENT_ID)).data).toBe(GHENT_ID);
  });

  it.each([400, 404])('HTTP %i throws NotFoundError', async (status) => {
    const { getBoard } = setup({ status });

    await expect(getBoard(GHENT_ID)).rejects.toBeInstanceOf(NotFoundError);
  });

  it.each([429, 500, 502, 504, 403])('HTTP %i throws UnavailableError', async (status) => {
    const { getBoard } = setup({ status });

    await expect(getBoard(GHENT_ID)).rejects.toBeInstanceOf(UnavailableError);
  });

  it('stops the download of an error page', async () => {
    let downloadController: Dispatcher.DispatchController | undefined;
    askedFor('liveboard').reply(503, 'the start of a long page');

    // The rest of the page never comes.
    replaceEndOfBody((_, controller) => {
      downloadController = controller;
    });

    await expect(setupClient().getBoard(GHENT_ID)).rejects.toBeInstanceOf(UnavailableError);

    expect(downloadController!.aborted).toBe(true);
  });

  it.each([
    ['refused', Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })],
    ['closed by the other side', new errors.SocketError('other side closed')],
    ['not made in time', new errors.ConnectTimeoutError('Connect Timeout Error')],
    ['silent for too long', new errors.HeadersTimeoutError('Headers Timeout Error')],
  ])('a network error without old data throws UnavailableError: connection %s', async (_, error) => {
    askedFor('liveboard').replyWithError(error);

    await expect(setupClient().getBoard(GHENT_ID)).rejects.toBeInstanceOf(UnavailableError);
  });

  it('a connection that breaks halfway through the body throws UnavailableError', async () => {
    askedFor('liveboard').reply(200, '{"version":"1.4",', { headers: JSON_HEADERS });

    replaceEndOfBody((handler, controller) => {
      setTimeout(() => {
        handler.onResponseError?.(controller, new errors.SocketError('other side closed'));
      }, 1000);
    });

    const outcome = settle(setupClient().getBoard(GHENT_ID));
    await vi.advanceTimersByTimeAsync(1000);

    expect(await outcome).toBeInstanceOf(UnavailableError);
  });

  it.each([
    ['invalid JSON', '<html>'],
    ['an answer the parser chokes on', 'null'],
  ])('%s without old data throws UnavailableError', async (_, body) => {
    askedFor('liveboard').reply(200, body, { headers: JSON_HEADERS });

    await expect(setupClient().getBoard(GHENT_ID)).rejects.toBeInstanceOf(UnavailableError);
  });

  it('requests time out after 8 s', async () => {
    askedFor('liveboard').reply(200, emptyLiveboard(GHENT_ID), { headers: JSON_HEADERS }).delay(60_000);

    let outcome: unknown = 'pending';

    settle(setupClient().getBoard(GHENT_ID)).then((value) => {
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

    settle(setupClient().getBoard(GHENT_ID)).then((value) => {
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

    await getBoard(GHENT_ID);

    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('shared requests', () => {
  it('5 identical calls at once make 1 request', async () => {
    const { getBoard, askedStationIds } = setup();

    const results = await Promise.all(Array.from({ length: 5 }, () => getBoard(GHENT_ID)));

    expect(askedStationIds).toHaveLength(1);
    expect(results.map((result) => result.data)).toEqual(Array(5).fill(GHENT_ID));
  });

  it('a failed shared request fails all callers once, and the next call tries again', async () => {
    const { getBoard, askedStationIds, setStatus } = setup({ status: 503 });

    const failures = await Promise.all([settle(getBoard(GHENT_ID)), settle(getBoard(GHENT_ID))]);
    expect(failures).toEqual([expect.any(UnavailableError), expect.any(UnavailableError)]);
    expect(askedStationIds).toHaveLength(1);

    setStatus(200);
    expect((await getBoard(GHENT_ID)).data).toBe(GHENT_ID);
  });

  it('does not retry by itself', async () => {
    const { getBoard, askedStationIds } = setup({ status: 429 });

    await settle(getBoard(GHENT_ID));
    await vi.advanceTimersByTimeAsync(60_000);

    expect(askedStationIds).toHaveLength(1);
  });
});

describe('rate limit', () => {
  /** The most requests that started within any 1-second window. */
  const countInBusiestSecond = (startsMs: number[]) => {
    const countFrom = (fromMs: number) => (
      startsMs.filter((startMs) => startMs >= fromMs && startMs < fromMs + 1000).length
    );

    return Math.max(...startsMs.map(countFrom));
  };

  it('10 different calls never exceed 3 per second', async () => {
    const { getBoard, startsMs, askedStationIds } = setup();
    const stationIds = createStationIds(10);

    const boards = Promise.all(stationIds.map((stationId) => getBoard(stationId)));
    await vi.advanceTimersByTimeAsync(5000);
    await boards;

    expect(startsMs).toHaveLength(10);
    expect(countInBusiestSecond(startsMs)).toBe(3);
    expect(askedStationIds).toEqual(stationIds);
  });

  it('counts over any window, not per clock second', async () => {
    const { getBoard, startsMs } = setup();
    const [firstId, ...otherIds] = createStationIds(6);

    await getBoard(firstId!);
    await vi.advanceTimersByTimeAsync(900);
    const otherBoards = Promise.all(otherIds.map((stationId) => getBoard(stationId)));
    await vi.advanceTimersByTimeAsync(3000);
    await otherBoards;

    expect(startsMs).toEqual([0, 900, 900, 1050, 1950, 1950]);
  });

  it('counts failed requests too', async () => {
    const { getBoard, startsMs } = setup({ status: 500 });

    const failures = settleBoards(getBoard, createStationIds(4));
    await vi.advanceTimersByTimeAsync(2000);
    await failures;

    expect(startsMs).toEqual([0, 0, 0, 1050]);
  });

  it('a call that waits more than 5 s fails, without a request', async () => {
    const { getBoard, askedStationIds } = setup();

    const outcomes = settleBoards(getBoard, createStationIds(20));
    await vi.advanceTimersByTimeAsync(5001);

    const results = await outcomes;
    expect(results.slice(0, 15).every((result) => !(result instanceof Error))).toBe(true);
    expect(results.slice(15)).toEqual(Array(5).fill(expect.any(UnavailableError)));

    await vi.advanceTimersByTimeAsync(10_000);
    expect(askedStationIds).toHaveLength(15);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stays clear of 1 s between a start and the third one after it', async () => {
    const { getBoard, startsMs } = setup();

    const boards = Promise.all(createStationIds(4).map((stationId) => getBoard(stationId)));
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
    const stationIds = createStationIds(7);

    const getBoards = (someStationIds: string[]) => settleBoards(getBoard, someStationIds);

    await getBoards(stationIds.slice(0, 3));
    const boardsAskedBefore = getBoards(stationIds.slice(3, 5));
    vi.setSystemTime(START_MS + changeMs);
    const boardsAskedAfter = getBoards(stationIds.slice(5));
    await vi.advanceTimersByTimeAsync(3000);

    expect([...(await boardsAskedBefore), ...(await boardsAskedAfter)]).toEqual(
      stationIds.slice(3).map((stationId) => expect.objectContaining({ data: stationId })),
    );

    expect(startsMs).toHaveLength(7);
    expect(countInBusiestSecond(startsMs)).toBe(3);
  });
});

describe('cache', () => {
  it('a second call within the cache time makes no request', async () => {
    const { getBoard, askedStationIds } = setup();

    const first = await getBoard(GHENT_ID, 30);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(await getBoard(GHENT_ID, 30)).toEqual(first);
    expect(askedStationIds).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1);

    expect(await getBoard(GHENT_ID, 30)).toMatchObject({
      fetchedAt: START_UNIX + 30,
      stale: false,
    });

    expect(askedStationIds).toHaveLength(2);
  });

  it('a failed refresh returns the old data with stale true', async () => {
    const { getBoard, setStatus } = setup();

    await getBoard(GHENT_ID);
    setStatus(503);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await getBoard(GHENT_ID)).toEqual({
      data: GHENT_ID, fetchedAt: START_UNIX, stale: true,
    });
  });

  it('data is fresh again once a refresh works', async () => {
    const { getBoard, setStatus } = setup();

    await getBoard(GHENT_ID);
    setStatus(503);
    await vi.advanceTimersByTimeAsync(60_000);
    await getBoard(GHENT_ID);

    setStatus(200);
    await vi.advanceTimersByTimeAsync(30_000);

    expect(await getBoard(GHENT_ID)).toEqual({
      data: GHENT_ID,
      fetchedAt: START_UNIX + 90,
      stale: false,
    });
  });

  it('for 30 s after a failed refresh the old data comes at once, without a request', async () => {
    const { getBoard, askedStationIds, setStatus } = setup();

    await getBoard(GHENT_ID);
    setStatus(503);
    await vi.advanceTimersByTimeAsync(60_000);
    await getBoard(GHENT_ID);

    await vi.advanceTimersByTimeAsync(29_999);

    expect(await getBoard(GHENT_ID)).toEqual({
      data: GHENT_ID, fetchedAt: START_UNIX, stale: true,
    });

    expect(askedStationIds).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(1);
    expect(await getBoard(GHENT_ID)).toMatchObject({ stale: true });
    expect(askedStationIds).toHaveLength(3);

    await getBoard(GHENT_ID);
    expect(askedStationIds).toHaveLength(3);
  });

  it('a failure of one URL does not hold back another', async () => {
    const { getBoard, askedStationIds, setStatus } = setup();

    await getBoard(GHENT_ID);
    await getBoard(LIEGE_ID);

    setStatus(503);
    await vi.advanceTimersByTimeAsync(60_000);
    await getBoard(GHENT_ID);
    await getBoard(LIEGE_ID);

    expect(askedStationIds).toHaveLength(4);
  });

  it('data expires on time when the wall clock is set back', async () => {
    const { getBoard, askedStationIds } = setup();

    await getBoard(GHENT_ID);
    vi.setSystemTime(START_MS - 3600_000);
    await vi.advanceTimersByTimeAsync(30_000);

    expect(await getBoard(GHENT_ID)).toMatchObject({
      fetchedAt: START_UNIX - 3600 + 30,
      stale: false,
    });

    expect(askedStationIds).toHaveLength(2);
  });

  it('data stays fresh when the wall clock is set forward', async () => {
    const { getBoard, askedStationIds } = setup();

    await getBoard(GHENT_ID);
    vi.setSystemTime(START_MS + 3600_000);
    await vi.advanceTimersByTimeAsync(29_999);

    expect(await getBoard(GHENT_ID)).toEqual({
      data: GHENT_ID, fetchedAt: START_UNIX, stale: false,
    });

    expect(askedStationIds).toHaveLength(1);
  });

  it('data of 15 minutes old is not shown any more, not even just after a failure', async () => {
    const { getBoard, askedStationIds, setStatus } = setup();

    await getBoard(GHENT_ID);
    setStatus(503);
    await vi.advanceTimersByTimeAsync(15 * 60_000 - 1);
    expect(await getBoard(GHENT_ID)).toMatchObject({ fetchedAt: START_UNIX, stale: true });
    expect(askedStationIds).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(1);
    await expect(getBoard(GHENT_ID)).rejects.toBeInstanceOf(UnavailableError);
    expect(askedStationIds, 'and iRail is asked again').toHaveLength(3);

    setStatus(200);
    expect(await getBoard(GHENT_ID)).toMatchObject({ stale: false });
  });

  it('data that becomes too old while waiting for iRail is not shown', async () => {
    const { getBoard } = setup();

    await getBoard(GHENT_ID);
    await vi.advanceTimersByTimeAsync(15 * 60_000 - 1000);

    const otherBoards = settleBoards(getBoard, createStationIds(20));
    const outcome = settle(getBoard(GHENT_ID));
    await vi.advanceTimersByTimeAsync(5001);
    await otherBoards;

    expect(await outcome).toBeInstanceOf(UnavailableError);
  });

  it('setting the wall clock does not change when data is too old', async () => {
    const { getBoard, setStatus } = setup();

    await getBoard(GHENT_ID);
    setStatus(503);
    vi.setSystemTime(START_MS + 24 * 3600_000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await getBoard(GHENT_ID)).toMatchObject({ stale: true });

    vi.setSystemTime(START_MS - 24 * 3600_000);
    await vi.advanceTimersByTimeAsync(14 * 60_000);
    await expect(getBoard(GHENT_ID)).rejects.toBeInstanceOf(UnavailableError);
  });

  it('a call that waits too long for the limiter gets the old data', async () => {
    const { getBoard } = setup();

    await getBoard(GHENT_ID);
    await vi.advanceTimersByTimeAsync(60_000);

    const otherBoards = settleBoards(getBoard, createStationIds(20));
    const result = getBoard(GHENT_ID);
    await vi.advanceTimersByTimeAsync(5001);
    await otherBoards;

    expect(await result).toEqual({ data: GHENT_ID, fetchedAt: START_UNIX, stale: true });
  });

  it('"not found" is an answer: it is not hidden behind old data', async () => {
    const { getBoard, setStatus } = setup();

    await getBoard(GHENT_ID);
    setStatus(404);
    await vi.advanceTimersByTimeAsync(60_000);

    await expect(getBoard(GHENT_ID)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('the cache holds at most 500 entries', async () => {
    const { getBoard, askedStationIds } = setup();
    const stationIds = createStationIds(501);

    await oneByOne(stationIds, async (stationId) => {
      await getBoard(stationId, 3600);
      await vi.advanceTimersByTimeAsync(400);
    });

    expect(askedStationIds).toHaveLength(501);

    await getBoard(stationIds[1]!, 3600);
    await getBoard(stationIds[500]!, 3600);
    expect(askedStationIds).toHaveLength(501);

    await getBoard(stationIds[0]!, 3600);
    expect(askedStationIds).toHaveLength(502);
  });

  it('a refreshed entry is no longer the oldest', async () => {
    const { getBoard, askedStationIds } = setup();
    const [oldestId, ...otherIds] = createStationIds(501);
    const newestId = otherIds.pop()!;

    await oneByOne([oldestId!, ...otherIds], async (stationId) => {
      await getBoard(stationId, 3600);
      await vi.advanceTimersByTimeAsync(400);
    });

    await getBoard(oldestId!, 1);
    await vi.advanceTimersByTimeAsync(400);
    await getBoard(newestId, 3600);
    expect(askedStationIds).toHaveLength(502);

    await getBoard(oldestId!, 3600);
    expect(askedStationIds).toHaveLength(502);
  });
});

describe('"not found"', () => {
  it('is remembered for 60 s', async () => {
    const { getBoard, askedStationIds } = setup({ status: 404 });

    await expect(getBoard(GHENT_ID)).rejects.toBeInstanceOf(NotFoundError);
    await vi.advanceTimersByTimeAsync(59_999);
    await expect(getBoard(GHENT_ID)).rejects.toBeInstanceOf(NotFoundError);
    expect(askedStationIds).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1);
    await expect(getBoard(GHENT_ID)).rejects.toBeInstanceOf(NotFoundError);
    expect(askedStationIds).toHaveLength(2);
  });

  it('is shared by callers at the same time, and says nothing about other URLs', async () => {
    const { getBoard, askedStationIds } = setup({ status: 404 });

    const outcomes = await settleBoards(getBoard, [GHENT_ID, GHENT_ID, LIEGE_ID]);

    expect(outcomes).toEqual(Array(3).fill(expect.any(NotFoundError)));
    expect(askedStationIds).toEqual([GHENT_ID, LIEGE_ID]);
  });

  it('gives way to a later good answer', async () => {
    const { getBoard, askedStationIds, setStatus } = setup({ status: 404 });

    await settle(getBoard(GHENT_ID));
    setStatus(200);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await getBoard(GHENT_ID)).toMatchObject({ data: GHENT_ID, stale: false });
    expect(await getBoard(GHENT_ID)).toMatchObject({ data: GHENT_ID, stale: false });
    expect(askedStationIds).toHaveLength(2);
  });

  it('counts for more than old data and an earlier failure', async () => {
    const { getBoard, askedStationIds, setStatus } = setup();

    await getBoard(GHENT_ID);
    setStatus(503);
    await vi.advanceTimersByTimeAsync(60_000);
    await getBoard(GHENT_ID);

    setStatus(404);
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(getBoard(GHENT_ID)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getBoard(GHENT_ID)).rejects.toBeInstanceOf(NotFoundError);
    expect(askedStationIds).toHaveLength(3);
  });

  it('does not throw away old data: that still helps in an outage after it', async () => {
    const { getBoard, setStatus } = setup();

    await getBoard(GHENT_ID);
    setStatus(404);
    await vi.advanceTimersByTimeAsync(60_000);
    await settle(getBoard(GHENT_ID));

    setStatus(503);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(await getBoard(GHENT_ID)).toEqual({
      data: GHENT_ID, fetchedAt: START_UNIX, stale: true,
    });
  });

  it('counts for the 500 entries of the cache', async () => {
    const { getBoard, askedStationIds, setStatus } = setup();
    const [firstId, ...unknownIds] = createStationIds(501);

    await getBoard(firstId!, 3600);
    await vi.advanceTimersByTimeAsync(400);
    setStatus(404);

    await oneByOne(unknownIds, async (stationId) => {
      await settle(getBoard(stationId));
      await vi.advanceTimersByTimeAsync(400);
    });

    setStatus(200);
    await getBoard(firstId!, 3600);
    expect(askedStationIds).toHaveLength(502);
  });
});
