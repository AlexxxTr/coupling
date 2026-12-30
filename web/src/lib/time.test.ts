import {
  afterEach, beforeEach, describe, expect, it, vi,
} from 'vitest';
import {
  addDays,
  brusselsNow,
  dayNote,
  formatDate,
  formatDuration,
  formatTime,
  isDate,
  isTime,
  brusselsTimeAfter,
  toBrussels,
  toIrailDate,
  toIrailTime,
} from './time.ts';

const toUnix = (iso: string) => Date.parse(iso) / 1000;

it('writes dates and times the way iRail wants them', () => {
  expect(toIrailDate('2026-12-31')).toBe('311226');
  expect(toIrailDate('2027-01-05')).toBe('050127');
  expect(toIrailTime('09:05')).toBe('0905');
});

describe.each([
  ['UTC', 0],
  ['America/New_York', 300],
  ['Asia/Tokyo', -540],
])('with TZ=%s', (timeZone, winterOffsetMin) => {
  beforeEach(() => {
    vi.stubEnv('TZ', timeZone);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('really runs in that timezone', () => {
    expect(new Date(1798705560_000).getTimezoneOffset()).toBe(winterOffsetMin);
  });

  it('1798705560 formats as 09:26', () => {
    expect(formatTime(1798705560)).toBe('09:26');
  });

  it('a July timestamp formats at UTC+2', () => {
    expect(formatTime(toUnix('2026-07-15T07:00:00Z'))).toBe('09:00');
  });

  it('midnight is 00:00, not 24:00', () => {
    expect(formatTime(toUnix('2026-12-30T23:00:00Z'))).toBe('00:00');
    expect(toBrussels(toUnix('2026-12-30T23:00:00Z'))).toEqual({ date: '2026-12-31', time: '00:00' });
  });

  it('brusselsTimeAfter crosses midnight into the next date', () => {
    expect(brusselsTimeAfter(toUnix('2026-12-31T22:50:00Z'), 15)).toEqual({ date: '2027-01-01', time: '00:05' });
  });

  it('brusselsTimeAfter goes back over midnight with negative minutes', () => {
    expect(brusselsTimeAfter(toUnix('2026-12-31T23:00:00Z'), -1)).toEqual({ date: '2026-12-31', time: '23:59' });
  });

  it('brusselsTimeAfter skips the missing hour on 29 March 2026', () => {
    expect(toBrussels(toUnix('2026-03-29T00:59:00Z'))).toEqual({ date: '2026-03-29', time: '01:59' });
    expect(brusselsTimeAfter(toUnix('2026-03-29T00:59:00Z'), 1)).toEqual({ date: '2026-03-29', time: '03:00' });
  });

  it('brusselsTimeAfter repeats the double hour on 25 October 2026', () => {
    expect(toBrussels(toUnix('2026-10-25T00:59:00Z'))).toEqual({ date: '2026-10-25', time: '02:59' });
    expect(brusselsTimeAfter(toUnix('2026-10-25T00:59:00Z'), 1)).toEqual({ date: '2026-10-25', time: '02:00' });
    expect(brusselsTimeAfter(toUnix('2026-10-25T00:59:00Z'), 61)).toEqual({ date: '2026-10-25', time: '03:00' });
  });

  it('knows which dates exist', () => {
    expect(['2026-12-31', '2028-02-29'].map(isDate)).toEqual([true, true]);
    expect(['2026-02-30', '2027-02-29', '2026-13-01', '1926-12-30', '2026-12-31\n', ''].some(isDate)).toBe(false);
  });

  it('knows which clock times exist', () => {
    expect(['00:00', '09:05', '23:59'].every(isTime)).toBe(true);
    expect(['24:00', '9:05', '09:60', '09:05:00', '0905', '09:05\n', '', 'noon'].some(isTime)).toBe(false);
  });

  it('writes a duration', () => {
    expect([0, 45, 60, 125, 725].map(formatDuration)).toEqual(['0 min', '45 min', '1 h 00', '2 h 05', '12 h 05']);
  });

  it('says how a moment lies around a date', () => {
    const unixAt0012 = toUnix('2026-12-30T23:12:00Z');

    expect(dayNote(unixAt0012, '2026-12-31')).toBe('');
    expect(dayNote(unixAt0012, '2026-12-30')).toBe('next day');
    expect(dayNote(unixAt0012, '2027-01-01')).toBe('day before');
    expect(dayNote(unixAt0012, '2026-12-28')).toBe('Thursday 31 December 2026');
  });

  it('counts days over the end of a year and the change to summer time', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
  });

  it('writes a date in full', () => {
    expect(formatDate('2026-12-31')).toBe('Thursday 31 December 2026');
    expect(formatDate('2027-03-01')).toBe('Monday 1 March 2027');
  });

  it('brusselsNow gives the Belgian date, also when the server is on another day', () => {
    vi.useFakeTimers({ now: Date.parse('2026-07-15T22:30:00Z') });

    expect(brusselsNow()).toEqual({ date: '2026-07-16', time: '00:30' });
  });
});
