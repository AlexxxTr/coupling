import { describe, expect, test } from 'vitest';
import unixAt from '../../test/unix-at.ts';
import { changesBefore, pickJourneys } from './journeys.ts';
import type { Journey, Leg } from './types.ts';

describe('pickJourneys', () => {
  const journey = (departure: number, arrival: number): Journey => ({
    departure, arrival, durationMin: (arrival - departure) / 60, changes: 0, legs: [],
  });

  /** Every hour on the hour, two hours long. */
  const hourlyJourneys = (firstHour: number, count: number) => (
    Array.from({ length: count }, (_, i) => {
      const hour = firstHour + i;
      return journey(unixAt(31, hour, 0), unixAt(31, hour + 2, 0));
    })
  );

  test('by departure: the first 6, in the order of the list', () => {
    const journeys = hourlyJourneys(8, 8);
    const search = { date: '2026-12-31', time: '08:00', by: 'departure' } as const;

    expect(pickJourneys(journeys, search)).toEqual(journeys.slice(0, 6));
  });

  test('by arrival: the 6 that arrive closest before the time, earliest first', () => {
    const journeys = hourlyJourneys(4, 8); // arrivals 06:00 to 13:00
    const search = { date: '2026-12-31', time: '13:00', by: 'arrival' } as const;

    expect(pickJourneys(journeys, search)).toEqual(journeys.slice(2));
    expect(pickJourneys(journeys.toReversed(), search)).toEqual(journeys.slice(2));
  });

  test('by arrival: one that arrives too late comes after all that are in time', () => {
    const journeys = hourlyJourneys(4, 8);
    const picked = pickJourneys(journeys, { date: '2026-12-31', time: '12:59', by: 'arrival' });

    expect(picked).toEqual(journeys.slice(1, 7));
  });

  test('by arrival: works over midnight', () => {
    const journeys = Array.from({ length: 8 }, (_, i) => (
      journey(unixAt(30, 20, i * 20), unixAt(30, 22, i * 20))
    ));

    const picked = pickJourneys(journeys, { date: '2026-12-31', time: '00:20', by: 'arrival' });

    expect(picked).toEqual(journeys.slice(2));
  });

  test.each(['departure', 'arrival'] as const)('by %s: leaves the cached list as it was', (by) => {
    const journeys = hourlyJourneys(4, 8).toReversed();
    const journeysBefore = structuredClone(journeys);

    pickJourneys(journeys, { date: '2026-12-31', time: '13:00', by });

    expect(journeys).toEqual(journeysBefore);
  });
});

describe('changesBefore', () => {
  const STATION_A = { id: '1', name: 'A' };
  const STATION_B = { id: '2', name: 'B' };
  const STATION_C = { id: '3', name: 'C' };

  const leg = (departure: number, arrival: number, overrides: Partial<Leg> = {}): Leg => ({
    trainId: 'IC1',
    trainName: 'IC 1',
    type: 'IC',
    direction: '',
    from: STATION_A,
    to: STATION_B,
    departure,
    arrival,
    departureDelayMin: 0,
    arrivalDelayMin: 0,
    departurePlatform: null,
    arrivalPlatform: null,
    cancelled: false,
    stops: [],
    ...overrides,
  });

  const walk = (departure: number, arrival: number) => leg(departure, arrival, {
    trainId: '', trainName: 'Walk', type: 'WALK', from: STATION_B, to: STATION_C,
  });

  const firstTrain = (overrides: Partial<Leg> = {}) => (
    leg(unixAt(31, 9, 0), unixAt(31, 10, 0), overrides)
  );

  const secondTrain = (overrides: Partial<Leg> = {}) => (
    leg(unixAt(31, 10, 10), unixAt(31, 11, 0), { from: STATION_B, to: STATION_C, ...overrides })
  );

  test('a direct train has none', () => {
    expect(changesBefore([firstTrain()])).toEqual([null]);
  });

  test('names the station and the waiting time', () => {
    expect(changesBefore([firstTrain(), secondTrain()])).toEqual([
      null,
      {
        station: STATION_B, plannedMin: 10, waitMin: 10, atRisk: false,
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
    const legs = [firstTrain({ arrivalDelayMin }), secondTrain({ departureDelayMin })];

    expect(changesBefore(legs)[1]).toEqual({
      station: STATION_B, plannedMin: 10, waitMin, atRisk,
    });
  });

  test('a planned change without any wait is not at risk', () => {
    const changes = changesBefore([firstTrain(), leg(unixAt(31, 10, 0), unixAt(31, 11, 0))]);

    expect(changes[1]).toMatchObject({ waitMin: 0, atRisk: false });
  });

  test('there is no waiting time for or after a cancelled train', () => {
    const legsWithFirstCancelled = [firstTrain({ cancelled: true }), secondTrain()];

    const legsWithSecondCancelled = [
      firstTrain({ arrivalDelayMin: 30 }),
      secondTrain({ cancelled: true }),
    ];

    [legsWithFirstCancelled, legsWithSecondCancelled].forEach((legs) => {
      expect(changesBefore(legs)[1]).toMatchObject({ waitMin: null, atRisk: false });
    });
  });

  test('a walk between two trains is one change, where the next train leaves', () => {
    const legs = [
      firstTrain(),
      walk(unixAt(31, 10, 0), unixAt(31, 10, 7)),
      leg(unixAt(31, 10, 15), unixAt(31, 11, 0), { from: STATION_C, to: STATION_A }),
    ];

    expect(changesBefore(legs)).toEqual([null, null, {
      station: STATION_C, plannedMin: 8, waitMin: 8, atRisk: false,
    }]);

    legs[0] = firstTrain({ arrivalDelayMin: 9 });
    expect(changesBefore(legs)[2]).toMatchObject({ waitMin: -1, atRisk: true });
  });

  test('a walk at the start or the end is not a change', () => {
    const legs = [
      walk(unixAt(31, 8, 50), unixAt(31, 9, 0)),
      firstTrain(),
      walk(unixAt(31, 10, 0), unixAt(31, 10, 7)),
    ];

    expect(changesBefore(legs)).toEqual([null, null, null]);
  });
});
