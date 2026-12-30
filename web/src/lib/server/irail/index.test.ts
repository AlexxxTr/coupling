import { expect, it } from 'vitest';
import { askedFor, JSON_HEADERS, recorded } from '../../../../test/irail.ts';
import { mockAgent } from '../../../../test/network.ts';
import { createIrail, NotFoundError } from './index.ts';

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
