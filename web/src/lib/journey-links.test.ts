import { expect, test } from 'vitest';
import { earlierUrl, journeyUrl, laterUrl } from './journey-links.ts';
import type { Journey } from './types.ts';

const unix = (iso: string) => Date.parse(iso) / 1000;
const journey = (departure: string, arrival: string): Journey => ({
  departure: unix(departure),
  arrival: unix(arrival),
  durationMin: 0,
  changes: 0,
  legs: [],
});
const stations = { from: '008892007', to: '008841004' };
const address = (date: string, time: string, by: string) => `/journey?from=008892007&to=008841004&date=${date}&time=${encodeURIComponent(time)}&by=${by}`;

test('a search is one address with everything in it', () => {
  expect(journeyUrl({
    ...stations, date: '2026-12-31', time: '09:00', by: 'arrival',
  })).toBe(
    address('2026-12-31', '09:00', 'arrival'),
  );
});

// The second train overtakes the first, and the third is the slowest.
const list = [
  journey('2026-12-31T09:26+01:00', '2026-12-31T11:30+01:00'),
  journey('2026-12-31T09:41+01:00', '2026-12-31T11:11+01:00'),
  journey('2026-12-31T09:35+01:00', '2026-12-31T12:00+01:00'),
];

test('later = last departure + 1 min, by=departure', () => {
  expect(laterUrl(list, stations)).toBe(address('2026-12-31', '09:42', 'departure'));
});

test('earlier = first arrival − 1 min, by=arrival', () => {
  expect(earlierUrl(list, stations)).toBe(address('2026-12-31', '11:10', 'arrival'));
});

test('delays make no difference', () => {
  const leg = { departureDelayMin: 50, arrivalDelayMin: 50 } as Journey['legs'][number];
  const late = list.map((journey) => ({ ...journey, legs: [leg] }));
  expect(laterUrl(late, stations)).toBe(laterUrl(list, stations));
  expect(earlierUrl(late, stations)).toBe(earlierUrl(list, stations));
});

test('both work across midnight', () => {
  const night = [journey('2026-12-31T23:59+01:00', '2027-01-01T00:00+01:00')];
  expect(laterUrl(night, stations)).toBe(address('2027-01-01', '00:00', 'departure'));
  expect(earlierUrl(night, stations)).toBe(address('2026-12-31', '23:59', 'arrival'));
});
