import { error } from '@sveltejs/kit';
import { getBoard, NotFoundError, UnavailableError } from '#lib/server/irail/index.ts';
import { stationById } from '#lib/server/stations.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({
  params, url, locals, depends, setHeaders,
}) => {
  const station = stationById(params.id);
  if (!station) error(404, 'Station not found');

  depends('coupling:board');
  // The server has its own cache. A browser that keeps the page would show old departures.
  setHeaders({ 'cache-control': 'private, no-store' });

  const show = url.searchParams.get('show') === 'arrivals' ? 'arrivals' : 'departures';
  const shared = { station: { id: station.id, name: station.name }, show } as const;

  try {
    const board = await getBoard(station.id, show === 'arrivals' ? 'arrival' : 'departure');
    return { ...shared, board, problem: null };
  } catch (cause) {
    if (cause instanceof NotFoundError) return { ...shared, board: null, problem: 'unknown' as const };
    if (!(cause instanceof UnavailableError)) throw cause;

    console.warn(cause.message);
    locals.status = 503;

    return { ...shared, board: null, problem: 'unavailable' as const };
  }
};
