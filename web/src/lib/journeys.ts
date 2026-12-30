import { shift } from './time.ts';
import type {
  Journey, JourneySearch, Leg, StationRef,
} from './types.ts';

/** As many as there are colours for them. */
const MAX_JOURNEYS = 6;

/**
 * The journeys to show, as a new list. iRail lists what leaves after a time in order, so those are
 * the first ones. For an arrival it gives journeys before the time, and the last ones fit best.
 */
export function pickJourneys(
  journeys: Journey[],
  { date, time, by }: Pick<JourneySearch, 'date' | 'time' | 'by'>,
): Journey[] {
  if (by === 'departure') return journeys.slice(0, MAX_JOURNEYS);

  const isLate = (journey: Journey) => {
    const arrival = shift(journey.arrival, 0);
    return `${arrival.date} ${arrival.time}` > `${date} ${time}`;
  };
  const latestFirst = (a: Journey, b: Journey) => (
    b.arrival - a.arrival || b.departure - a.departure
  );
  const inTime = journeys.filter((journey) => !isLate(journey)).sort(latestFirst);
  const late = journeys.filter(isLate).sort(latestFirst).reverse();
  return [...inTime, ...late]
    .slice(0, MAX_JOURNEYS)
    .sort((a, b) => a.departure - b.departure || a.arrival - b.arrival);
}

export interface Change {
  station: StationRef;
  /** Minutes between the trains, without the time to walk to another station. */
  plannedMin: number;
  /**
   * The same with the delays of now, so it can be negative. Null if one of the trains is cancelled.
   */
  waitMin: number | null;
  /** Delays have used up all the time there was. */
  atRisk: boolean;
}

function toChange(previous: Leg, walkS: number, next: Leg): Change {
  const plannedMin = Math.round((next.departure - previous.arrival - walkS) / 60);
  const waitMin = previous.cancelled || next.cancelled
    ? null
    : plannedMin + next.departureDelayMin - previous.arrivalDelayMin;
  return {
    station: next.from,
    plannedMin,
    waitMin,
    atRisk: waitMin !== null && waitMin <= 0 && waitMin < plannedMin,
  };
}

/**
 * For each leg the change of trains just before it, or null. A walk in between is part of the
 * change.
 */
export function changesBefore(legs: Leg[]): (Change | null)[] {
  let previous: Leg | null = null;
  let walkS = 0;
  return legs.map((leg) => {
    if (leg.type === 'WALK') {
      walkS += leg.arrival - leg.departure;
      return null;
    }
    const change = previous && toChange(previous, walkS, leg);
    previous = leg;
    walkS = 0;
    return change;
  });
}
