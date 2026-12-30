import { expect, test } from 'vitest';
import { earlierUrl, journeyUrl, laterUrl } from './journey-links.ts';
import type { Journey } from './types.ts';

const toUnix = (iso: string) => Date.parse(iso) / 1000;

const journey = (departure: string, arrival: string): Journey => ({
  departure: toUnix(departure),
  arrival: toUnix(arrival),
  durationMin: 0,
  changes: 0,
  legs: [],
});

const stations = { from: '008892007', to: '008841004' };

const searchAddress = (date: string, time: string, by: string) => (
  `/journey?from=008892007&to=008841004&date=${date}&time=${encodeURIComponent(time)}&by=${by}`
);

test('a search is one address with everything in it', () => {
  const url = journeyUrl({
    ...stations, date: '2026-12-31', time: '09:00', by: 'arrival',
  });

  expect(url).toBe(searchAddress('2026-12-31', '09:00', 'arrival'));
});

// The second train overtakes the first, and the third is the slowest.
const journeys = [
  journey('2026-12-31T09:26+01:00', '2026-12-31T11:30+01:00'),
  journey('2026-12-31T09:41+01:00', '2026-12-31T11:11+01:00'),
  journey('2026-12-31T09:35+01:00', '2026-12-31T12:00+01:00'),
];

test('later = last departure + 1 min, by=departure', () => {
  expect(laterUrl(journeys, stations)).toBe(searchAddress('2026-12-31', '09:42', 'departure'));
});

test('earlier = first arrival − 1 min, by=arrival', () => {
  expect(earlierUrl(journeys, stations)).toBe(searchAddress('2026-12-31', '11:10', 'arrival'));
});

test('delays make no difference', () => {
  const leg = { departureDelayMin: 50, arrivalDelayMin: 50 } as Journey['legs'][number];
  const delayedJourneys = journeys.map((onTime) => ({ ...onTime, legs: [leg] }));

  expect(laterUrl(delayedJourneys, stations)).toBe(laterUrl(journeys, stations));
  expect(earlierUrl(delayedJourneys, stations)).toBe(earlierUrl(journeys, stations));
});

test('both work across midnight', () => {
  const aroundMidnight = [journey('2026-12-31T23:59+01:00', '2027-01-01T00:00+01:00')];

  expect(laterUrl(aroundMidnight, stations)).toBe(searchAddress('2027-01-01', '00:00', 'departure'));
  expect(earlierUrl(aroundMidnight, stations)).toBe(searchAddress('2026-12-31', '23:59', 'arrival'));
});
