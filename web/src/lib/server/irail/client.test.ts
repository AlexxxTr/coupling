import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, NotFoundError, UnavailableError } from './client.ts';

const START = Date.parse('2026-12-31T08:00:00Z');
const START_SECONDS = START / 1000;

type FakeFetch = (url: string, init: RequestInit) => Promise<Response>;
const ok: FakeFetch = async (url) => Response.json({ url });
const parse = (body: unknown) => (body as { url: string }).url;

/**
 * A client on a fake server; `starts` is the moment of each request in ms, measured
 * apart from the wall clock, which some tests change.
 */
function setup(answer: FakeFetch = ok) {
	const origin = performance.now();
	const starts: number[] = [];
	const fetch = vi.fn<FakeFetch>((url, init) => {
		starts.push(performance.now() - origin);
		return answer(url, init);
	});
	const client = createClient({ fetch: fetch as unknown as typeof globalThis.fetch });
	return { client, fetch, starts, get: (url: string, ttl = 30) => client.get(url, ttl, parse) };
}

/** Settles a promise into a value, so that a later rejection is never unhandled. */
const settle = (promise: Promise<unknown>) => promise.catch((error: unknown) => error);

beforeEach(() => {
	vi.useFakeTimers({ now: START });
});
afterEach(() => {
	vi.useRealTimers();
});

describe('requests', () => {
	it('the User-Agent is the exact configured value', async () => {
		const { get, fetch } = setup();
		await get('/a');
		const headers = new Headers(fetch.mock.calls[0]?.[1].headers);
		expect(headers.get('user-agent')).toBe(
			'Coupling/0.1 (https://github.com/AlexxxTr/coupling; alexander.truyaert@outlook.com)'
		);
	});

	it('returns the parsed answer with the time it came in', async () => {
		const { get } = setup(async (url) => {
			await new Promise((resolve) => setTimeout(resolve, 2000));
			return Response.json({ url });
		});
		const result = get('/a');
		await vi.advanceTimersByTimeAsync(2000);
		expect(await result).toEqual({ data: '/a', fetchedAt: START_SECONDS + 2, stale: false });
	});

	it.each([400, 404])('HTTP %i throws NotFoundError', async (status) => {
		const { get } = setup(async () => Response.json({ exception: 'X' }, { status }));
		await expect(get('/a')).rejects.toBeInstanceOf(NotFoundError);
	});

	it.each([429, 500, 502, 504, 403])('HTTP %i throws UnavailableError', async (status) => {
		const { get } = setup(async () => new Response('<html>', { status }));
		await expect(get('/a')).rejects.toBeInstanceOf(UnavailableError);
	});

	it.each<[string, FakeFetch]>([
		['a network error', () => Promise.reject(new TypeError('fetch failed'))],
		['invalid JSON', async () => new Response('<html>')],
		['an answer the parser chokes on', async () => Response.json(null)]
	])('%s without old data throws UnavailableError', async (_, answer) => {
		await expect(setup(answer).get('/a')).rejects.toBeInstanceOf(UnavailableError);
	});

	it('requests time out after 8 s', async () => {
		const { get } = setup(
			(_, init) =>
				new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason)))
		);
		let outcome: unknown = 'pending';
		void settle(get('/a')).then((value) => (outcome = value));
		await vi.advanceTimersByTimeAsync(7999);
		expect(outcome).toBe('pending');
		await vi.advanceTimersByTimeAsync(1);
		expect(outcome).toBeInstanceOf(UnavailableError);
	});

	it('the timeout also covers a body that never ends', async () => {
		const { get } = setup(
			async (_, init) =>
				new Response(
					new ReadableStream({
						start: (stream) =>
							init.signal?.addEventListener('abort', () => stream.error(init.signal?.reason))
					})
				)
		);
		const result = settle(get('/a'));
		await vi.advanceTimersByTimeAsync(8000);
		expect(await result).toBeInstanceOf(UnavailableError);
	});

	it('leaves no timer behind after an answer', async () => {
		const { get } = setup();
		await get('/a');
		expect(vi.getTimerCount()).toBe(0);
	});
});

describe('shared requests', () => {
	it('5 identical calls at once make 1 request', async () => {
		const { get, fetch } = setup();
		const results = await Promise.all(Array.from({ length: 5 }, () => get('/a')));
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(results.map((result) => result.data)).toEqual(Array(5).fill('/a'));
	});

	it('a failed shared request fails all callers once, and the next call tries again', async () => {
		let up = false;
		const { get, fetch } = setup(async (url) => (up ? Response.json({ url }) : new Response('', { status: 503 })));
		const errors = await Promise.all([settle(get('/a')), settle(get('/a'))]);
		expect(errors).toEqual([expect.any(UnavailableError), expect.any(UnavailableError)]);
		expect(fetch).toHaveBeenCalledTimes(1);
		up = true;
		expect((await get('/a')).data).toBe('/a');
	});

	it('does not retry by itself', async () => {
		const { get, fetch } = setup(async () => new Response('', { status: 429 }));
		await settle(get('/a'));
		await vi.advanceTimersByTimeAsync(60_000);
		expect(fetch).toHaveBeenCalledTimes(1);
	});
});

describe('rate limit', () => {
	/** The most requests that started within any 1-second window. */
	const busiestSecond = (starts: number[]) =>
		Math.max(...starts.map((from) => starts.filter((at) => at >= from && at < from + 1000).length));

	it('10 different calls never exceed 3 per second', async () => {
		const { get, starts, fetch } = setup();
		const all = Promise.all(Array.from({ length: 10 }, (_, i) => get(`/${i}`)));
		await vi.advanceTimersByTimeAsync(5000);
		await all;
		expect(starts).toHaveLength(10);
		expect(busiestSecond(starts)).toBe(3);
		expect(fetch.mock.calls.map(([url]) => url)).toEqual(Array.from({ length: 10 }, (_, i) => `/${i}`));
	});

	it('counts over any window, not per clock second', async () => {
		const { get, starts } = setup();
		await get('/a');
		await vi.advanceTimersByTimeAsync(900);
		const rest = Promise.all(['/b', '/c', '/d', '/e', '/f'].map((url) => get(url)));
		await vi.advanceTimersByTimeAsync(3000);
		await rest;
		expect(starts).toEqual([0, 900, 900, 1050, 1950, 1950]);
	});

	it('counts failed requests too', async () => {
		const { get, starts } = setup(async () => new Response('', { status: 500 }));
		const all = Promise.all(['/a', '/b', '/c', '/d'].map((url) => settle(get(url))));
		await vi.advanceTimersByTimeAsync(2000);
		await all;
		expect(starts).toEqual([0, 0, 0, 1050]);
	});

	it('a call that waits more than 5 s fails, without a request', async () => {
		const { get, fetch } = setup();
		const all = Array.from({ length: 20 }, (_, i) => settle(get(`/${i}`)));
		await vi.advanceTimersByTimeAsync(5001);
		const results = await Promise.all(all);
		expect(results.slice(0, 15).every((result) => !(result instanceof Error))).toBe(true);
		expect(results.slice(15)).toEqual(Array(5).fill(expect.any(UnavailableError)));
		await vi.advanceTimersByTimeAsync(10_000);
		expect(fetch).toHaveBeenCalledTimes(15);
		expect(vi.getTimerCount()).toBe(0);
	});

	it('stays clear of 1 s between a start and the third one after it', async () => {
		const { get, starts } = setup();
		const all = Promise.all(['/a', '/b', '/c', '/d'].map((url) => get(url)));
		await vi.advanceTimersByTimeAsync(2000);
		await all;
		expect(starts[3]! - starts[0]!).toBeGreaterThanOrEqual(1020);
	});

	it.each([
		['2 s back', -2000],
		['1 h back', -3600_000],
		['6 s forward', 6000]
	])('holds when the wall clock is set %s', async (_, change) => {
		const { get, starts } = setup();
		await Promise.all(['/a', '/b', '/c'].map((url) => get(url)));
		const waiting = Promise.all(['/d', '/e'].map((url) => settle(get(url))));
		vi.setSystemTime(START + change);
		const later = Promise.all(['/f', '/g'].map((url) => settle(get(url))));
		await vi.advanceTimersByTimeAsync(3000);
		expect([...(await waiting), ...(await later)]).toEqual(
			['/d', '/e', '/f', '/g'].map((data) => expect.objectContaining({ data }))
		);
		expect(starts).toHaveLength(7);
		expect(busiestSecond(starts)).toBe(3);
	});
});

describe('cache', () => {
	/** A server that works until `down` gives it a status to fail with. */
	function flaky() {
		let status = 200;
		const fake = setup(async (url) => (status === 200 ? Response.json({ url }) : new Response('', { status })));
		return { ...fake, down: (code: number) => (status = code) };
	}

	it('a second call within the cache time makes no request', async () => {
		const { get, fetch } = setup();
		const first = await get('/a', 30);
		await vi.advanceTimersByTimeAsync(29_999);
		expect(await get('/a', 30)).toEqual(first);
		expect(fetch).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(await get('/a', 30)).toMatchObject({ fetchedAt: START_SECONDS + 30, stale: false });
		expect(fetch).toHaveBeenCalledTimes(2);
	});

	it('a failed refresh returns the old data with stale true', async () => {
		const { get, down } = flaky();
		await get('/a');
		down(503);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(await get('/a')).toEqual({ data: '/a', fetchedAt: START_SECONDS, stale: true });
	});

	it('data is fresh again once a refresh works', async () => {
		const { get, down } = flaky();
		await get('/a');
		down(503);
		await vi.advanceTimersByTimeAsync(60_000);
		await get('/a');
		down(200);
		await vi.advanceTimersByTimeAsync(30_000);
		expect(await get('/a')).toEqual({ data: '/a', fetchedAt: START_SECONDS + 90, stale: false });
	});

	it('for 30 s after a failed refresh the old data comes at once, without a request', async () => {
		const { get, fetch, down } = flaky();
		await get('/a');
		down(503);
		await vi.advanceTimersByTimeAsync(60_000);
		await get('/a');
		await vi.advanceTimersByTimeAsync(29_999);
		expect(await get('/a')).toEqual({ data: '/a', fetchedAt: START_SECONDS, stale: true });
		expect(fetch).toHaveBeenCalledTimes(2);
		await vi.advanceTimersByTimeAsync(1);
		expect(await get('/a')).toMatchObject({ stale: true });
		expect(fetch).toHaveBeenCalledTimes(3);
		await get('/a');
		expect(fetch).toHaveBeenCalledTimes(3);
	});

	it('a failure of one URL does not hold back another', async () => {
		const { get, fetch, down } = flaky();
		await get('/a');
		await get('/b');
		down(503);
		await vi.advanceTimersByTimeAsync(60_000);
		await get('/a');
		await get('/b');
		expect(fetch).toHaveBeenCalledTimes(4);
	});

	it('data expires on time when the wall clock is set back', async () => {
		const { get, fetch } = setup();
		await get('/a');
		vi.setSystemTime(START - 3600_000);
		await vi.advanceTimersByTimeAsync(30_000);
		expect(await get('/a')).toMatchObject({ fetchedAt: START_SECONDS - 3600 + 30, stale: false });
		expect(fetch).toHaveBeenCalledTimes(2);
	});

	it('data stays fresh when the wall clock is set forward', async () => {
		const { get, fetch } = setup();
		await get('/a');
		vi.setSystemTime(START + 3600_000);
		await vi.advanceTimersByTimeAsync(29_999);
		expect(await get('/a')).toEqual({ data: '/a', fetchedAt: START_SECONDS, stale: false });
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('a call that waits too long for the limiter gets the old data', async () => {
		const { get } = setup();
		await get('/old');
		await vi.advanceTimersByTimeAsync(60_000);
		const others = Array.from({ length: 20 }, (_, i) => settle(get(`/${i}`)));
		const result = get('/old');
		await vi.advanceTimersByTimeAsync(5001);
		await Promise.all(others);
		expect(await result).toEqual({ data: '/old', fetchedAt: START_SECONDS, stale: true });
	});

	it('"not found" is an answer: it is not hidden behind old data', async () => {
		const { get, down } = flaky();
		await get('/a');
		down(404);
		await vi.advanceTimersByTimeAsync(60_000);
		await expect(get('/a')).rejects.toBeInstanceOf(NotFoundError);
	});

	it('the cache holds at most 500 entries', async () => {
		const { get, fetch } = setup();
		for (let i = 0; i <= 500; i++) {
			await get(`/${i}`, 3600);
			await vi.advanceTimersByTimeAsync(400);
		}
		expect(fetch).toHaveBeenCalledTimes(501);
		await get('/1', 3600);
		await get('/500', 3600);
		expect(fetch).toHaveBeenCalledTimes(501);
		await get('/0', 3600);
		expect(fetch).toHaveBeenCalledTimes(502);
	});

	it('a refreshed entry is no longer the oldest', async () => {
		const { get, fetch } = setup();
		for (let i = 0; i < 500; i++) {
			await get(`/${i}`, 3600);
			await vi.advanceTimersByTimeAsync(400);
		}
		await get('/0', 1);
		await vi.advanceTimersByTimeAsync(400);
		await get('/new', 3600);
		expect(fetch).toHaveBeenCalledTimes(502);
		await get('/0', 3600);
		expect(fetch).toHaveBeenCalledTimes(502);
	});
});
