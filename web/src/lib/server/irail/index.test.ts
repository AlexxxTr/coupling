import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { createIrail, NotFoundError } from './index.ts';

const fixture = (name: string) =>
	readFileSync(new URL(`../../../../test/fixtures/${name}.json`, import.meta.url), 'utf8');

function setup(name: string, baseUrl?: string) {
	const fetch = vi.fn<(url: string) => Promise<Response>>(async () => new Response(fixture(name)));
	const irail = createIrail({ baseUrl, fetch: fetch as unknown as typeof globalThis.fetch });
	return { irail, fetch, url: () => new URL(fetch.mock.calls[0]?.[0] ?? '') };
}

it('getBoard asks for one station, by id with prefix', async () => {
	const { irail, url } = setup('liveboard-ghent-arrivals');
	const { data, stale } = await irail.getBoard('008892007', 'arrival');
	expect(data).toHaveLength(10);
	expect(stale).toBe(false);
	expect(url().origin + url().pathname).toBe('https://api.irail.be/v1/liveboard/');
	expect(Object.fromEntries(url().searchParams)).toEqual({
		id: 'BE.NMBS.008892007',
		arrdep: 'arrival',
		format: 'json',
		lang: 'en'
	});
});

it('departures and arrivals of one station are cached apart', async () => {
	const { irail, fetch } = setup('liveboard-empty');
	await irail.getBoard('008892007', 'departure');
	await irail.getBoard('008892007', 'arrival');
	expect(fetch).toHaveBeenCalledTimes(2);
});

it('getTrain asks for one train on one date', async () => {
	const { irail, url } = setup('vehicle-ic508');
	expect((await irail.getTrain('IC508', '2026-12-31')).data.name).toBe('IC 508');
	expect(url().pathname).toBe('/v1/vehicle/');
	expect(Object.fromEntries(url().searchParams)).toEqual({
		id: 'BE.NMBS.IC508',
		date: '311226',
		format: 'json',
		lang: 'en'
	});
});

const search = { from: '008892007', to: '008841004', date: '2026-12-31', time: '09:00', by: 'arrival' } as const;

it('getJourneys sends the typed Belgian time as it is', async () => {
	const { irail, url } = setup('connections-ghent-liege');
	expect((await irail.getJourneys(search)).data).toHaveLength(2);
	expect(url().pathname).toBe('/v1/connections/');
	expect(Object.fromEntries(url().searchParams)).toEqual({
		from: 'BE.NMBS.008892007',
		to: 'BE.NMBS.008841004',
		date: '311226',
		time: '0900',
		timesel: 'arrival',
		format: 'json',
		lang: 'en'
	});
});

it('a journey to the same station is not found, without asking iRail', async () => {
	const { irail, fetch } = setup('connections-ghent-liege');
	await expect(irail.getJourneys({ ...search, to: search.from })).rejects.toBeInstanceOf(NotFoundError);
	expect(fetch).not.toHaveBeenCalled();
});

it('the base URL can be changed, with or without a slash at the end', async () => {
	for (const baseUrl of ['http://localhost:4000/v1', 'http://localhost:4000/v1/']) {
		const { irail, url } = setup('vehicle-ic508', baseUrl);
		await irail.getTrain('IC508', '2026-12-31');
		expect(url().origin + url().pathname).toBe('http://localhost:4000/v1/vehicle/');
	}
});
