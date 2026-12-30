import { error, redirect } from '@sveltejs/kit';
import { getTrain, NotFoundError, UnavailableError } from '#lib/server/irail/index.ts';
import { stationById } from '#lib/server/stations.ts';
import { brusselsNow, isDate } from '#lib/time.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, url, locals, depends, setHeaders }) => {
	const { id } = params;
	if (!/^[A-Z0-9]{1,12}$/i.test(id)) error(404, 'Train not found');
	// One address per train, so that ic508 and IC508 don't cost iRail two requests.
	if (id !== id.toUpperCase()) redirect(308, `/train/${id.toUpperCase()}${url.search}`);

	const date = url.searchParams.get('date') ?? brusselsNow().date;
	if (!isDate(date)) error(400, 'Not a valid date');

	depends('coupling:train');
	// The server has its own cache. A browser that keeps the page would show old delays.
	setHeaders({ 'cache-control': 'private, no-store' });

	const shared = { id, date, withoutPage: [] as string[] };
	try {
		const train = await getTrain(id, date);
		const ids = train.data.stops.map((stop) => stop.station.id);
		return { ...shared, train, withoutPage: ids.filter((id) => !stationById(id)), problem: null };
	} catch (cause) {
		// Normal for some international trains: iRail lists them at stations but has no details.
		if (cause instanceof NotFoundError) {
			locals.status = 404;
			return { ...shared, train: null, problem: 'unknown' as const };
		}
		if (!(cause instanceof UnavailableError)) throw cause;
		console.warn(cause.message);
		locals.status = 503;
		return { ...shared, train: null, problem: 'unavailable' as const };
	}
};
