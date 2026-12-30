import { toBrussels } from './time.ts';
import type { TrainStop } from './types.ts';

/** A train's times can differ a little between a station's list and its own page. */
const TOLERANCE_SECONDS = 10 * 60;

/** The first and the last scheduled time of a train, or null if it has no times. */
function travelTimes(stops: TrainStop[]): { startUnix: number; endUnix: number } | null {
  const unixTimes = stops
    .flatMap((stop) => [stop.arrival, stop.departure])
    .filter((unix) => unix !== null);

  if (unixTimes.length === 0) return null;

  return { startUnix: unixTimes[0]!, endUnix: unixTimes.at(-1)! };
}

/** The Belgian dates of the first and the last time of a train, or null if it has no times. */
export function travelDates(stops: TrainStop[]): { first: string; last: string } | null {
  const times = travelTimes(stops);
  return times && { first: toBrussels(times.startUnix).date, last: toBrussels(times.endUnix).date };
}

export function startsAfter(stops: TrainStop[], unix: number): boolean {
  const times = travelTimes(stops);
  return times !== null && times.startUnix > unix + TOLERANCE_SECONDS;
}

export function isRunningAt(stops: TrainStop[], unix: number): boolean {
  const times = travelTimes(stops);
  if (!times) return false;

  const { startUnix, endUnix } = times;
  return startUnix <= unix + TOLERANCE_SECONDS && unix <= endUnix + TOLERANCE_SECONDS;
}

/** The last moment (unix seconds) in the train's times, with their delays. */
export function endUnixWithDelay(stops: TrainStop[]): number {
  const unixTimesWithDelay = stops.flatMap((stop) => [
    (stop.arrival ?? 0) + stop.arrivalDelayMin * 60,
    (stop.departure ?? 0) + stop.departureDelayMin * 60,
  ]);

  return Math.max(...unixTimesWithDelay);
}

/** Where the train really starts and ends. The planned ends if it doesn't run at all. */
export function endsOf(stops: TrainStop[]): { first: TrainStop; last: TrainStop } {
  const servedStops = stops.filter((stop) => !stop.cancelled);
  const stopsOnRoute = servedStops.length > 1 ? servedStops : stops;

  return { first: stopsOnRoute[0]!, last: stopsOnRoute.at(-1)! };
}
