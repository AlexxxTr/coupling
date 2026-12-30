import {
  afterEach, expect, it, vi,
} from 'vitest';
import {
  askedFor, errorAnswer, JSON_HEADERS, recorded,
} from '../../../../test/irail.ts';
import { mockAgent } from '../../../../test/network.ts';
import { createIrail, NotFoundError, UnavailableError } from './index.ts';

afterEach(() => vi.useRealTimers());

/** The addresses that were asked, in order. */
const readRequestedUrls = () => mockAgent().getCallHistory()!.calls()
  .map(({ fullUrl }) => new URL(fullUrl));

it('getBoard asks for one station, by id with prefix', async () => {
  askedFor('liveboard').reply(200, recorded('liveboard-ghent-arrivals'), { headers: JSON_HEADERS });

  const { data, stale } = await createIrail().getBoard('008892007', 'arrival');

  expect(data).toHaveLength(10);
  expect(stale).toBe(false);

  const [url] = readRequestedUrls();
  expect(url!.origin + url!.pathname).toBe('https://api.irail.be/v1/liveboard/');

  expect(Object.fromEntries(url!.searchParams)).toEqual({
    id: 'BE.NMBS.008892007',
    arrdep: 'arrival',
    format: 'json',
    lang: 'en',
  });
});

it('departures and arrivals of one station are cached apart', async () => {
  const irail = createIrail();
  askedFor('liveboard').reply(200, recorded('liveboard-ghent-departures'), { headers: JSON_HEADERS });
  askedFor('liveboard').reply(200, recorded('liveboard-ghent-arrivals'), { headers: JSON_HEADERS });

  await irail.getBoard('008892007', 'departure');
  await irail.getBoard('008892007', 'arrival');

  expect(readRequestedUrls()).toHaveLength(2);
});

it('getTrain asks for one train on one date', async () => {
  askedFor('vehicle').reply(200, recorded('vehicle-ic508'), { headers: JSON_HEADERS });

  const { data } = await createIrail().getTrain('IC508', '2026-12-31');

  expect(data.name).toBe('IC 508');

  const [url] = readRequestedUrls();
  expect(url!.pathname).toBe('/v1/vehicle/');

  expect(Object.fromEntries(url!.searchParams)).toEqual({
    id: 'BE.NMBS.IC508',
    date: '311226',
    format: 'json',
    lang: 'en',
  });
});

/** A search as the journey page sends it. */
const search = {
  from: '008892007', to: '008841004', date: '2026-12-31', time: '09:00', by: 'arrival',
} as const;

it('getJourneys sends the typed Belgian time as it is', async () => {
  askedFor('connections').reply(200, recorded('connections-ghent-liege'), { headers: JSON_HEADERS });

  const { data } = await createIrail().getJourneys(search);

  expect(data).toHaveLength(2);

  const [url] = readRequestedUrls();
  expect(url!.pathname).toBe('/v1/connections/');

  expect(Object.fromEntries(url!.searchParams)).toEqual({
    from: 'BE.NMBS.008892007',
    to: 'BE.NMBS.008841004',
    date: '311226',
    time: '0900',
    timesel: 'arrival',
    format: 'json',
    lang: 'en',
  });
});

it('a journey to the same station is not found, without asking iRail', async () => {
  const journeys = createIrail().getJourneys({ ...search, to: search.from });

  await expect(journeys).rejects.toBeInstanceOf(NotFoundError);
  expect(readRequestedUrls()).toEqual([]);
});

it.each(['http://localhost:4000/v1', 'http://localhost:4000/v1/'])('the base URL can be changed: %s', async (baseUrl) => {
  askedFor('vehicle', 'http://localhost:4000').reply(200, recorded('vehicle-ic508'), { headers: JSON_HEADERS });

  await createIrail({ baseUrl }).getTrain('IC508', '2026-12-31');

  const [url] = readRequestedUrls();

  expect(url!.origin + url!.pathname).toBe('http://localhost:4000/v1/vehicle/');
});

type Irail = ReturnType<typeof createIrail>;

it.each([
  ['a board', 15, 'liveboard', 'liveboard-ghent-departures', (irail: Irail) => irail.getBoard('008892007', 'departure')],
  ['a train', 60, 'vehicle', 'vehicle-ic508', (irail: Irail) => irail.getTrain('IC508', '2026-12-31')],
  ['journeys', 60, 'connections', 'connections-ghent-liege', (irail: Irail) => irail.getJourneys(search)],
] as const)('during an outage the last answer for %s is shown for %i minutes', async (_, minutes, endpoint, fixtureName, ask) => {
  vi.useFakeTimers();
  const irail = createIrail();
  askedFor(endpoint).reply(200, recorded(fixtureName), { headers: JSON_HEADERS });
  askedFor(endpoint).reply(() => errorAnswer(503)).persist();

  await ask(irail);
  await vi.advanceTimersByTimeAsync(minutes * 60_000 - 1);
  expect(await ask(irail)).toMatchObject({ stale: true });

  await vi.advanceTimersByTimeAsync(1);
  await expect(ask(irail)).rejects.toBeInstanceOf(UnavailableError);
});

// The page of a night train looks for the train of the day before every time it refreshes.
it('a train that is not found is not asked for again when the page refreshes after a minute', async () => {
  vi.useFakeTimers();
  const irail = createIrail();
  askedFor('vehicle').reply(() => errorAnswer(404)).persist();

  await expect(irail.getTrain('IC523', '2026-12-30')).rejects.toBeInstanceOf(NotFoundError);
  await vi.advanceTimersByTimeAsync(65_000);
  await expect(irail.getTrain('IC523', '2026-12-30')).rejects.toBeInstanceOf(NotFoundError);

  expect(readRequestedUrls()).toHaveLength(1);
});
