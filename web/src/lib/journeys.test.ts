import { describe, expect, test } from 'vitest';
import { changesBefore, pickJourneys } from './journeys.ts';
import type { Journey, Leg } from './types.ts';

/** Belgian winter time on a day of December 2026. */
const at = (hour: number, minute: number, day = 31) => (
  Date.UTC(2026, 11, day, hour - 1, minute) / 1000
);

describe('pickJourneys', () => {
  const journey = (departure: number, arrival: number): Journey => ({
    departure, arrival, durationMin: (arrival - departure) / 60, changes: 0, legs: [],
  });
  /** Every hour on the hour, two hours long. */
  const hourly = (from: number, count: number) => (
    Array.from({ length: count }, (_, i) => journey(at(from + i, 0), at(from + i + 2, 0)))
  );

  test('by departure: the first 6, in the order of the list', () => {
    const list = hourly(8, 8);
    expect(pickJourneys(list, { date: '2026-12-31', time: '08:00', by: 'departure' })).toEqual(list.slice(0, 6));
  });

  test('by arrival: the 6 that arrive closest before the time, earliest first', () => {
    const list = hourly(4, 8); // arrivals 06:00 to 13:00
    const search = { date: '2026-12-31', time: '13:00', by: 'arrival' } as const;
    expect(pickJourneys(list, search)).toEqual(list.slice(2));
    expect(pickJourneys(list.toReversed(), search)).toEqual(list.slice(2));
  });

  test('by arrival: one that arrives too late comes after all that are in time', () => {
    const list = hourly(4, 8);
    const picked = pickJourneys(list, { date: '2026-12-31', time: '12:59', by: 'arrival' });
    expect(picked).toEqual(list.slice(1, 7));
  });

  test('by arrival: works over midnight', () => {
    const list = Array.from({ length: 8 }, (_, i) => (
      journey(at(20, i * 20, 30), at(22, i * 20, 30))
    ));
    const picked = pickJourneys(list, { date: '2026-12-31', time: '00:20', by: 'arrival' });
    expect(picked).toEqual(list.slice(2));
  });

  test.each(['departure', 'arrival'] as const)('by %s: leaves the cached list as it was', (by) => {
    const list = hourly(4, 8).toReversed();
    const before = structuredClone(list);
    pickJourneys(list, { date: '2026-12-31', time: '13:00', by });
    expect(list).toEqual(before);
  });
});

describe('changesBefore', () => {
  const A = { id: '1', name: 'A' };
  const B = { id: '2', name: 'B' };
  const C = { id: '3', name: 'C' };
  const leg = (departure: number, arrival: number, more: Partial<Leg> = {}): Leg => ({
    trainId: 'IC1',
    trainName: 'IC 1',
    type: 'IC',
    direction: '',
    from: A,
    to: B,
    departure,
    arrival,
    departureDelayMin: 0,
    arrivalDelayMin: 0,
    departurePlatform: null,
    arrivalPlatform: null,
    cancelled: false,
    stops: [],
    ...more,
  });
  const walk = (departure: number, arrival: number) => leg(departure, arrival, {
    trainId: '', trainName: 'Walk', type: 'WALK', from: B, to: C,
  });
  const first = (more: Partial<Leg> = {}) => leg(at(9, 0), at(10, 0), more);
  const second = (more: Partial<Leg> = {}) => (
    leg(at(10, 10), at(11, 0), { from: B, to: C, ...more })
  );

  test('a direct train has none', () => {
    expect(changesBefore([first()])).toEqual([null]);
  });

  test('names the station and the waiting time', () => {
    expect(changesBefore([first(), second()])).toEqual([
      null,
      {
        station: B, plannedMin: 10, waitMin: 10, atRisk: false,
      },
    ]);
  });

  test.each([
    ['the first train is late', 4, 0, 6, false],
    ['the next train is late', 0, 5, 15, false],
    ['both are late', 12, 5, 3, false],
    ['nothing is left', 10, 0, 0, true],
    ['the next train is gone', 13, 0, -3, true],
  ])('counts delays when %s', (_, arrivalDelayMin, departureDelayMin, waitMin, atRisk) => {
    expect(changesBefore([first({ arrivalDelayMin }), second({ departureDelayMin })])[1]).toEqual({
      station: B, plannedMin: 10, waitMin, atRisk,
    });
  });

  test('a planned change without any wait is not at risk', () => {
    const changes = changesBefore([first(), leg(at(10, 0), at(11, 0))]);
    expect(changes[1]).toMatchObject({ waitMin: 0, atRisk: false });
  });

  test('there is no waiting time for or after a cancelled train', () => {
    [
      [first({ cancelled: true }), second()],
      [first({ arrivalDelayMin: 30 }), second({ cancelled: true })],
    ].forEach((legs) => {
      expect(changesBefore(legs)[1]).toMatchObject({ waitMin: null, atRisk: false });
    });
  });

  test('a walk between two trains is one change, where the next train leaves', () => {
    const legs = [
      first(),
      walk(at(10, 0), at(10, 7)),
      leg(at(10, 15), at(11, 0), { from: C, to: A }),
    ];
    expect(changesBefore(legs)).toEqual([null, null, {
      station: C, plannedMin: 8, waitMin: 8, atRisk: false,
    }]);
    legs[0] = first({ arrivalDelayMin: 9 });
    expect(changesBefore(legs)[2]).toMatchObject({ waitMin: -1, atRisk: true });
  });

  test('a walk at the start or the end is not a change', () => {
    const legs = [walk(at(8, 50), at(9, 0)), first(), walk(at(10, 0), at(10, 7))];
    expect(changesBefore(legs)).toEqual([null, null, null]);
  });
});
