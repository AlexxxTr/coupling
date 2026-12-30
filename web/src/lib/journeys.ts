import { toBrussels } from './time.ts';
import type {
  Journey, JourneySearch, Leg, StationRef,
} from './types.ts';

/** As many as there are colours for them. */
const MAX_JOURNEYS = 6;

const byDepartureThenArrival = (first: Journey, second: Journey) => (
  first.departure - second.departure || first.arrival - second.arrival
);

const latestArrivalFirst = (first: Journey, second: Journey) => (
  second.arrival - first.arrival || second.departure - first.departure
);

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
    const brusselsArrival = toBrussels(journey.arrival);
    return `${brusselsArrival.date} ${brusselsArrival.time}` > `${date} ${time}`;
  };

  // Both start with the journeys closest to the time.
  const inTime = journeys.filter((journey) => !isLate(journey)).sort(latestArrivalFirst);
  const tooLate = journeys.filter(isLate).sort(latestArrivalFirst).reverse();

  return [...inTime, ...tooLate]
    .slice(0, MAX_JOURNEYS)
    .sort(byDepartureThenArrival);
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

function toChange(previousTrain: Leg, walkSeconds: number, nextTrain: Leg): Change {
  const plannedMin = Math.round((nextTrain.departure - previousTrain.arrival - walkSeconds) / 60);
  const isCancelled = previousTrain.cancelled || nextTrain.cancelled;

  const waitMin = isCancelled
    ? null
    : plannedMin + nextTrain.departureDelayMin - previousTrain.arrivalDelayMin;

  return {
    station: nextTrain.from,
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
  let previousTrain: Leg | null = null;
  let walkSeconds = 0;

  return legs.map((leg) => {
    if (leg.type === 'WALK') {
      walkSeconds += leg.arrival - leg.departure;

      return null;
    }

    const change = previousTrain && toChange(previousTrain, walkSeconds, leg);
    previousTrain = leg;
    walkSeconds = 0;

    return change;
  });
}
