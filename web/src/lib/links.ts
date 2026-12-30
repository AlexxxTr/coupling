import { toBrussels } from './time.ts';

/** Before this time, a train may well have started the day before. */
const NIGHT_ENDS = '05:00';

/**
 * The page of a train that is at some station at this moment (unix seconds, as scheduled).
 * iRail's date for a train is the day it starts, which a station doesn't tell. So at night the
 * moment goes along, and the train page finds the right day.
 */
export function trainUrl(trainId: string, unix: number): string {
  const { date, time } = toBrussels(unix);
  const url = `/train/${encodeURIComponent(trainId)}?date=${date}`;

  return time < NIGHT_ENDS ? `${url}&at=${unix}` : url;
}

/** The moment in a link made by `trainUrl`, or null if there is none or it doesn't fit the date. */
export function readNightUnix(text: string | null, date: string): number | null {
  if (!text || !/^\d{1,10}$/.test(text)) return null;

  const unix = Number(text);
  const brusselsTime = toBrussels(unix);
  const isNightOfDate = brusselsTime.date === date && brusselsTime.time < NIGHT_ENDS;

  return isNightOfDate ? unix : null;
}
