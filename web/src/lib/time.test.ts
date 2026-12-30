import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { brusselsNow, formatTime, shift, toIrailDate, toIrailTime } from './time.ts';

const unix = (iso: string) => Date.parse(iso) / 1000;

it('writes dates and times the way iRail wants them', () => {
	expect(toIrailDate('2026-12-31')).toBe('311226');
	expect(toIrailDate('2027-01-05')).toBe('050127');
	expect(toIrailTime('09:05')).toBe('0905');
});

describe.each([
	['UTC', 0],
	['America/New_York', 300],
	['Asia/Tokyo', -540]
])('with TZ=%s', (tz, offsetInWinter) => {
	beforeEach(() => {
		vi.stubEnv('TZ', tz);
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllEnvs();
	});

	it('really runs in that timezone', () => {
		expect(new Date(1798705560_000).getTimezoneOffset()).toBe(offsetInWinter);
	});

	it('1798705560 formats as 09:26', () => {
		expect(formatTime(1798705560)).toBe('09:26');
	});

	it('a July timestamp formats at UTC+2', () => {
		expect(formatTime(unix('2026-07-15T07:00:00Z'))).toBe('09:00');
	});

	it('midnight is 00:00, not 24:00', () => {
		expect(formatTime(unix('2026-12-30T23:00:00Z'))).toBe('00:00');
		expect(shift(unix('2026-12-30T23:00:00Z'), 0)).toEqual({ date: '2026-12-31', time: '00:00' });
	});

	it('shift crosses midnight into the next date', () => {
		expect(shift(unix('2026-12-31T22:50:00Z'), 15)).toEqual({ date: '2027-01-01', time: '00:05' });
	});

	it('shift goes back over midnight with negative minutes', () => {
		expect(shift(unix('2026-12-31T23:00:00Z'), -1)).toEqual({ date: '2026-12-31', time: '23:59' });
	});

	it('shift skips the missing hour on 29 March 2026', () => {
		expect(shift(unix('2026-03-29T00:59:00Z'), 0)).toEqual({ date: '2026-03-29', time: '01:59' });
		expect(shift(unix('2026-03-29T00:59:00Z'), 1)).toEqual({ date: '2026-03-29', time: '03:00' });
	});

	it('shift repeats the double hour on 25 October 2026', () => {
		expect(shift(unix('2026-10-25T00:59:00Z'), 0)).toEqual({ date: '2026-10-25', time: '02:59' });
		expect(shift(unix('2026-10-25T00:59:00Z'), 1)).toEqual({ date: '2026-10-25', time: '02:00' });
		expect(shift(unix('2026-10-25T00:59:00Z'), 61)).toEqual({ date: '2026-10-25', time: '03:00' });
	});

	it('brusselsNow gives the Belgian date, also when the server is on another day', () => {
		vi.useFakeTimers({ now: Date.parse('2026-07-15T22:30:00Z') });
		expect(brusselsNow()).toEqual({ date: '2026-07-16', time: '00:30' });
	});
});
