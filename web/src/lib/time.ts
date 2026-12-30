/** A Belgian calendar date (YYYY-MM-DD) and clock time (HH:mm). */
export interface BrusselsTime {
  date: string;
  time: string;
}

const formatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Brussels',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

function toBrussels(unix: number): BrusselsTime {
  const parts = Object.fromEntries(
    formatter.formatToParts(unix * 1000).map(({ type, value }) => [type, value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

/** '2026-12-31' becomes '311226'. */
export function toIrailDate(date: string): string {
  return date.slice(8, 10) + date.slice(5, 7) + date.slice(2, 4);
}

/** '09:05' becomes '0905'. iRail reads it as Belgian time. */
export function toIrailTime(time: string): string {
  return time.replace(':', '');
}

/** Unix seconds as Belgian clock time, 'HH:mm'. */
export function formatTime(unix: number): string {
  return toBrussels(unix).time;
}

export function brusselsNow(): BrusselsTime {
  return toBrussels(Date.now() / 1000);
}

/** The Belgian date and time a number of minutes after (or before) a moment. */
export function shift(unix: number, minutes: number): BrusselsTime {
  return toBrussels(unix + minutes * 60);
}

/**
 * The date a number of days later, or '' if the first one doesn't exist. '2026-02-30' becomes
 * March.
 */
export function addDays(date: string, days: number): string {
  const moment = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(moment.getTime())) return '';
  moment.setUTCDate(moment.getUTCDate() + days);
  return moment.toISOString().slice(0, 10);
}

/**
 * Whether the text is a real date as YYYY-MM-DD. Only this century: iRail gets two digits of the
 * year, so for 1926 it would answer with the trains of 2026.
 */
export function isDate(text: string): boolean {
  return /^20\d\d-\d\d-\d\d$/.test(text) && addDays(text, 0) === text;
}

/** Whether the text is a clock time as HH:mm. */
export function isTime(text: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(text);
}

const longDate = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

/**
 * '2026-12-31' becomes 'Thursday 31 December 2026', the same in every browser and on the server.
 */
export function formatDate(date: string): string {
  return longDate
    .formatToParts(new Date(`${date}T00:00:00Z`))
    .filter(({ type }) => type !== 'literal')
    .map(({ value }) => value)
    .join(' ');
}

/**
 * How the Belgian day of a moment differs from a date, so that 00:12 can't be mistaken for that
 * morning.
 */
export function dayNote(unix: number, date: string): string {
  const day = shift(unix, 0).date;
  if (day === date) return '';
  if (day === addDays(date, 1)) return 'next day';
  return day === addDays(date, -1) ? 'day before' : formatDate(day);
}

/** 125 becomes '2 h 05'. */
export function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
}
