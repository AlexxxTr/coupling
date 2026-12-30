import { render } from 'svelte/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Fetched, Train, TrainStop } from '#lib/types.ts';

const getTrain = vi.hoisted(() => vi.fn());
vi.mock('#lib/server/irail/index.ts', async (original) => ({ ...(await original<object>()), getTrain }));

const { NotFoundError, UnavailableError } = await import('#lib/server/irail/index.ts');
const { load } = await import('./+page.server.ts');
const { default: Page } = await import('./+page.svelte');

/** Belgian winter time on a day of December 2026. */
const at = (day: number, hour: number, minute: number) => Date.UTC(2026, 11, day, hour - 1, minute) / 1000;

const stop = (name: string, arrival: number | null, departure: number | null, more: Partial<TrainStop> = {}): TrainStop => ({
	station: { id: '008892007', name },
	arrival,
	departure,
	arrivalDelayMin: 0,
	departureDelayMin: 0,
	platform: null,
	cancelled: false,
	...more
});
const fetched = (stops: TrainStop[], stale = false): Fetched<Train> => ({
	data: { id: 'IC508', name: 'IC 508', type: 'IC', stops },
	fetchedAt: at(30, 16, 37),
	stale
});
const day = [
	stop('A', null, at(30, 9, 0)),
	stop('B', at(30, 9, 10), at(30, 9, 12)),
	stop('C', at(30, 9, 30), null)
];
const night = [
	stop('A', null, at(30, 23, 30)),
	stop('B', at(30, 23, 58), at(31, 0, 2)),
	stop('C', at(31, 0, 30), null)
];

async function open(path: string) {
	const url = new URL(path, 'http://localhost');
	const locals: App.Locals = {};
	const event = { params: { id: decodeURIComponent(url.pathname.split('/').at(-1)!) }, url, locals, depends() {}, setHeaders() {} };
	const data = await load(event as unknown as Parameters<typeof load>[0]);
	const { body } = render(Page, { props: { data, params: event.params } as never });
	const text = body.replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
	return { body, text, locals, data };
}

beforeEach(() => {
	getTrain.mockReset();
	getTrain.mockResolvedValue(fetched(day));
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.useRealTimers());

describe('the address', () => {
	test('asks for the train on that date', async () => {
		await open('/train/IC508?date=2028-02-29');
		expect(getTrain.mock.calls).toEqual([['IC508', '2028-02-29']]);
	});

	test('without a date it is today in Belgium', async () => {
		vi.useFakeTimers({ now: Date.UTC(2026, 11, 30, 23, 30) }); // 00:30 the next day in Belgium
		await open('/train/IC508');
		expect(getTrain.mock.calls).toEqual([['IC508', '2026-12-31']]);
	});

	// iRail gets only two digits of the year, so 1926 would silently give the train of 2026.
	test.each(['banana', '', '2026-02-30', '2027-02-29', '2026-13-01', '2026-1-5', '1926-12-30', '2126-12-30', '2026-12-30T10:00', ' 2026-12-30'])(
		'date=%s is a 400, without asking iRail',
		async (date) => {
			await expect(open(`/train/IC508?date=${encodeURIComponent(date)}`)).rejects.toMatchObject({ status: 400 });
			expect(getTrain).not.toHaveBeenCalled();
		}
	);

	test.each(['IC-508', 'IC%20508', 'BE.NMBS.IC508', 'ABCDEFGHIJKLM', 'stra%C3%9Fe', 'IC508%0A'])(
		'/train/%s is a 404, without asking iRail',
		async (id) => {
			await expect(open(`/train/${id}`)).rejects.toMatchObject({ status: 404 });
			expect(getTrain).not.toHaveBeenCalled();
		}
	);

	test('small letters redirect to the one real address', async () => {
		await expect(open('/train/ic508?date=2026-12-31')).rejects.toMatchObject({
			status: 308,
			location: '/train/IC508?date=2026-12-31'
		});
		await expect(open('/train/ic508')).rejects.toMatchObject({ location: '/train/IC508' });
		expect(getTrain).not.toHaveBeenCalled();
	});
});

describe('stops', () => {
	test('a station we have no page for is plain text', async () => {
		getTrain.mockResolvedValue(
			fetched([day[0]!, stop('Hamburg Hbf', at(30, 9, 30), null, { station: { id: '008002549', name: 'Hamburg Hbf' } })])
		);
		const { body, text } = await open('/train/IC508?date=2026-12-30');
		expect(text).toContain('Hamburg Hbf');
		expect(body).toContain('href="/station/008892007"');
		expect(body).not.toContain('008002549');
	});

	test('a stop with only its arrival cancelled keeps its departure', async () => {
		getTrain.mockResolvedValue(fetched([day[0]!, stop('B', null, at(30, 9, 12)), day[2]!]));
		const { body, text } = await open('/train/IC508?date=2026-12-30');
		expect(text).toMatch(/Arrival cancelled\s+Departure 09:12/);
		expect(body).not.toContain('<s>');
	});

	test('a cancelled stop does not also show a delay', async () => {
		getTrain.mockResolvedValue(
			fetched([day[0]!, { ...day[1]!, cancelled: true, arrivalDelayMin: 7 }, day[2]!])
		);
		expect((await open('/train/IC508?date=2026-12-30')).text).not.toContain('+7 min');
	});

	test('a train that calls twice at a station shows both', async () => {
		getTrain.mockResolvedValue(fetched([...day.slice(0, 2), ...day.slice(1)]));
		expect((await open('/train/IC508?date=2026-12-30')).body.match(/<li/g)).toHaveLength(4);
	});

	test('a fully cancelled train says so', async () => {
		getTrain.mockResolvedValue(fetched(day.map((stop) => ({ ...stop, cancelled: true }))));
		expect((await open('/train/IC508?date=2026-12-30')).text).toContain('This train is cancelled.');
		getTrain.mockResolvedValue(fetched(day));
		expect((await open('/train/IC508?date=2026-12-30')).text).not.toContain('ancelled');
	});
});

describe('around midnight', () => {
	test('times on the next day say so', async () => {
		getTrain.mockResolvedValue(fetched(night));
		const { text } = await open('/train/IC508?date=2026-12-30');
		expect(text).toContain('Wednesday 30 December 2026');
		expect(text).toMatch(/Arrival 23:58\s+Departure 00:02 next day/);
		expect(text).toContain('Arrival 00:30 next day');
		expect(text.match(/next day/g)).toHaveLength(2);
	});

	// A board after midnight links with its own date, which can be the day after the train's start.
	test('a train past midnight links to the one of the day before', async () => {
		getTrain.mockResolvedValue(fetched(night));
		const { body } = await open('/train/IC508?date=2026-12-30');
		expect(body).toContain('href="/train/IC508?date=2026-12-29"');
	});

	test('not when iRail already gave the one that left the day before', async () => {
		getTrain.mockResolvedValue(fetched(night));
		const { body, text } = await open('/train/IC508?date=2026-12-31');
		expect(text).toContain('Wednesday 30 December 2026');
		expect(body).not.toContain('/train/');
	});

	test('a train within one day has no such link', async () => {
		expect((await open('/train/IC508?date=2026-12-30')).body).not.toContain('/train/');
	});
});

describe('when iRail has nothing', () => {
	test('old data says how old it is', async () => {
		getTrain.mockResolvedValue(fetched(day, true));
		const { text, locals } = await open('/train/IC508?date=2026-12-30');
		expect(text).toContain('This is the information from 16:37');
		expect(text).toContain('09:10');
		expect(locals.status).toBeUndefined();
	});

	test('a train without details is a normal page with status 404', async () => {
		getTrain.mockRejectedValue(new NotFoundError('secret detail'));
		const { text, locals } = await open('/train/ICE15?date=2026-12-31');
		expect(text).toContain('No information for this train on this date');
		expect(text).not.toContain('secret detail');
		expect(locals.status).toBe(404);
	});

	test('iRail down', async () => {
		getTrain.mockRejectedValue(new UnavailableError('secret detail'));
		const { text, locals } = await open('/train/IC508?date=2026-12-31');
		expect(text).toContain('Train IC508');
		expect(text).toContain('Train information is unavailable right now');
		expect(text).not.toContain('secret detail');
		expect(locals.status).toBe(503);
	});

	test('a bug is not mistaken for an outage', async () => {
		getTrain.mockRejectedValue(new TypeError('bug'));
		await expect(open('/train/IC508?date=2026-12-31')).rejects.toThrow('bug');
	});
});

test('the page data has the train, with its stops in order, for the map', async () => {
	const { data } = await open('/train/IC508?date=2026-12-30');
	expect((data as { train: Fetched<Train> }).train.data.stops.map((stop) => stop.station.name)).toEqual(['A', 'B', 'C']);
});
