import { expect, test } from 'vitest';
import bookingUrl from './booking.ts';
import type { Journey, Leg, StationRef } from './types.ts';

const TIELT = { id: '008892254', name: 'Tielt' };
const GHENT = { id: '008892007', name: 'Ghent-Sint-Pieters' };
const BRUSSELS_SOUTH = { id: '008814001', name: 'Brussels-South/Brussels-Midi' };

const createLeg = (from: StationRef, to: StationRef, departure: number): Leg => ({
  trainId: 'IC100',
  trainName: 'IC 100',
  type: 'IC',
  direction: to.name,
  from,
  to,
  departure,
  arrival: departure + 1800,
  departureDelayMin: 0,
  arrivalDelayMin: 0,
  departurePlatform: null,
  arrivalPlatform: null,
  cancelled: false,
  stops: [from, to],
});

const createJourney = (departureTime: string, stations: StationRef[]): Journey => {
  const departure = Date.parse(departureTime) / 1000;

  const legs = stations.slice(1).map((station, index) => (
    createLeg(stations[index]!, station, departure + index * 3600)
  ));

  return {
    departure,
    arrival: legs.at(-1)!.arrival,
    durationMin: 0,
    changes: legs.length - 1,
    legs,
  };
};

const NEW_YEARS_EVE = '2026-12-31T09:26+01:00';

test('gives the address that the NMBS site itself uses for a search', () => {
  const journey = createJourney(NEW_YEARS_EVE, [TIELT, BRUSSELS_SOUTH]);

  expect(bookingUrl(journey)).toBe(
    'https://www.belgiantrain.be/en/buy/tickets/search?DepartureStationReference=8892254&ArrivalStationReference=8814001&TravelClassCode=2&JourneyTypeCode=1&DepartureDate=31/12/2026&ReturnDate=31/12/2026&rp=1&isUic=True',
  );
});

test('goes from the first to the last station, whatever the changes', () => {
  const direct = createJourney(NEW_YEARS_EVE, [TIELT, BRUSSELS_SOUTH]);
  const withChange = createJourney(NEW_YEARS_EVE, [TIELT, GHENT, BRUSSELS_SOUTH]);

  expect(bookingUrl(withChange)).toBe(bookingUrl(direct));
});

test('has the Belgian date just after midnight', () => {
  const journey = createJourney('2026-12-31T00:10+01:00', [TIELT, BRUSSELS_SOUTH]);

  expect(bookingUrl(journey)).toContain('DepartureDate=31/12/2026&ReturnDate=31/12/2026');
});

test('takes a station id without leading zeros', () => {
  const braineAlliance = { id: '8814217', name: 'Braine-Alliance' };
  const journey = createJourney(NEW_YEARS_EVE, [TIELT, braineAlliance]);

  expect(bookingUrl(journey)).toContain('ArrivalStationReference=8814217');
});

test('is the start page when a station has no international number', () => {
  const zwijndrecht = { id: '000000252', name: 'Zwijndrecht-Dorp' };
  const journeyFrom = createJourney(NEW_YEARS_EVE, [zwijndrecht, BRUSSELS_SOUTH]);
  const journeyTo = createJourney(NEW_YEARS_EVE, [BRUSSELS_SOUTH, zwijndrecht]);

  expect(bookingUrl(journeyFrom)).toBe('https://www.belgiantrain.be/en');
  expect(bookingUrl(journeyTo)).toBe('https://www.belgiantrain.be/en');
});
