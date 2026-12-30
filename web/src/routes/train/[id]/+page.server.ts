import { error, redirect } from '@sveltejs/kit';
import { getTrain, NotFoundError, UnavailableError } from '#lib/server/irail/index.ts';
import { nightTime } from '#lib/links.ts';
import { stationById } from '#lib/server/stations.ts';
import { isRunningAt, startsAfter } from '#lib/stops.ts';
import { addDays, brusselsNow, isDate } from '#lib/time.ts';
import type { Fetched, Train } from '#lib/types.ts';
import type { PageServerLoad } from './$types';

/** iRail's train that starts on this date, or null if it has none. */
async function findTrain(id: string, date: string): Promise<Fetched<Train> | null> {
  try {
    return await getTrain(id, date);
  } catch (cause) {
    if (cause instanceof NotFoundError) return null;
    throw cause;
  }
}

export const load: PageServerLoad = async ({
  params, url, locals, depends, setHeaders,
}) => {
  const { id } = params;
  if (!/^[A-Z0-9]{1,12}$/i.test(id)) error(404, 'Train not found');
  // One address per train, so that ic508 and IC508 don't cost iRail two requests.
  if (id !== id.toUpperCase()) redirect(308, `/train/${id.toUpperCase()}${url.search}`);

  const date = url.searchParams.get('date') ?? brusselsNow().date;
  if (!isDate(date)) error(400, 'Not a valid date');

  // Only in links to a train that is at a station at night. See `trainUrl`.
  const at = nightTime(url.searchParams.get('at'), date);

  depends('coupling:train');
  // The server has its own cache. A browser that keeps the page would show old delays.
  setHeaders({ 'cache-control': 'private, no-store' });

  const shared = {
    id, date, at, withoutPage: [] as string[],
  };
  try {
    const train = await findTrain(id, date);
    // iRail's date is the day the train starts, so the one we want may be of the day before.
    // If iRail fails here we can't tell, and the page says that there is no information right now.
    if (at !== null && (!train || startsAfter(train.data.stops, at))) {
      const dayBefore = addDays(date, -1);
      const earlier = await findTrain(id, dayBefore);
      if (earlier && isRunningAt(earlier.data.stops, at)) redirect(307, `/train/${id}?date=${dayBefore}`);
    }
    // Normal for some international trains: iRail lists them at stations but has no details.
    if (!train) {
      locals.status = 404;
      return { ...shared, train: null, problem: 'unknown' as const };
    }
    const ids = train.data.stops.map((stop) => stop.station.id);
    return {
      ...shared,
      train,
      withoutPage: ids.filter((stationId) => !stationById(stationId)),
      problem: null,
    };
  } catch (cause) {
    if (!(cause instanceof UnavailableError)) throw cause;
    console.warn(cause.message);
    locals.status = 503;
    return { ...shared, train: null, problem: 'unavailable' as const };
  }
};
