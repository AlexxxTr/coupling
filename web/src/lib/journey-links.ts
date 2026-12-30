import { brusselsTimeAfter } from './time.ts';
import type { Journey, JourneySearch } from './types.ts';

type SearchedStations = Pick<JourneySearch, 'from' | 'to'>;

/** The one address of a search. */
export function journeyUrl({
  from, to, date, time, by,
}: JourneySearch): string {
  const query = new URLSearchParams({
    from, to, date, time, by,
  });

  return `/journey?${query}`;
}

/** The journeys that arrive before all of these. The list can't be empty. */
export function earlierUrl(journeys: Journey[], { from, to }: SearchedStations): string {
  const firstArrivalUnix = Math.min(...journeys.map((journey) => journey.arrival));

  return journeyUrl({
    from, to, ...brusselsTimeAfter(firstArrivalUnix, -1), by: 'arrival',
  });
}

/** The journeys that leave after all of these. The list can't be empty. */
export function laterUrl(journeys: Journey[], { from, to }: SearchedStations): string {
  const lastDepartureUnix = Math.max(...journeys.map((journey) => journey.departure));

  return journeyUrl({
    from, to, ...brusselsTimeAfter(lastDepartureUnix, 1), by: 'departure',
  });
}
