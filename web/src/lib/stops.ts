import { shift } from './time.ts';
import type { TrainStop } from './types.ts';

/** A train's times can differ a little between a station's list and its own page. */
const TOLERANCE_S = 10 * 60;

/** The first and the last scheduled time of a train, or null if it has no times. */
function travelTimes(stops: TrainStop[]): { start: number; end: number } | null {
  const times = stops
    .flatMap((stop) => [stop.arrival, stop.departure])
    .filter((time) => time !== null);
  return times.length === 0 ? null : { start: times[0]!, end: times.at(-1)! };
}

/** The Belgian dates of the first and the last time of a train, or null if it has no times. */
export function travelDates(stops: TrainStop[]): { first: string; last: string } | null {
  const times = travelTimes(stops);
  return times && { first: shift(times.start, 0).date, last: shift(times.end, 0).date };
}

export function startsAfter(stops: TrainStop[], time: number): boolean {
  const times = travelTimes(stops);
  return times !== null && times.start > time + TOLERANCE_S;
}

export function isRunningAt(stops: TrainStop[], time: number): boolean {
  const times = travelTimes(stops);
  return times !== null && times.start <= time + TOLERANCE_S && time <= times.end + TOLERANCE_S;
}

/** The last moment (unix seconds) in the train's times, with their delays. */
export function endWithDelay(stops: TrainStop[]): number {
  return Math.max(
    ...stops.flatMap((stop) => [
      (stop.arrival ?? 0) + stop.arrivalDelayMin * 60,
      (stop.departure ?? 0) + stop.departureDelayMin * 60,
    ]),
  );
}

/** Where the train really starts and ends. The planned ends if it doesn't run at all. */
export function ends(stops: TrainStop[]): { first: TrainStop; last: TrainStop } {
  const running = stops.filter((stop) => !stop.cancelled);
  const named = running.length > 1 ? running : stops;
  return { first: named[0]!, last: named.at(-1)! };
}
