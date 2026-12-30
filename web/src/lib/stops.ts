import { shift } from './time.ts';
import type { TrainStop } from './types.ts';

/** The Belgian dates of the first and the last time of a train, or null if it has no times. */
export function travelDates(stops: TrainStop[]): { first: string; last: string } | null {
	const times = stops.flatMap((stop) => [stop.arrival, stop.departure]).filter((time) => time !== null);
	if (times.length === 0) return null;
	return { first: shift(times[0]!, 0).date, last: shift(times.at(-1)!, 0).date };
}
