import { shift } from './time.ts';

/** Before this time, a train may well have started the day before. */
const NIGHT_ENDS = '05:00';

/**
 * The page of a train that is at some station at this moment (unix seconds, as scheduled).
 * iRail's date for a train is the day it starts, which a station doesn't tell. So at night the moment
 * goes along, and the train page finds the right day.
 */
export function trainUrl(trainId: string, time: number): string {
  const there = shift(time, 0);
  const url = `/train/${encodeURIComponent(trainId)}?date=${there.date}`;
  return there.time < NIGHT_ENDS ? `${url}&at=${time}` : url;
}

/** The moment in a link made by `trainUrl`, or null if there is none or it doesn't fit the date. */
export function nightTime(text: string | null, date: string): number | null {
  if (!text || !/^\d{1,10}$/.test(text)) return null;
  const there = shift(Number(text), 0);
  return there.date === date && there.time < NIGHT_ENDS ? Number(text) : null;
}
