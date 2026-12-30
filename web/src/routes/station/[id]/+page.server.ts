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

  const tab = url.searchParams.get('show') === 'arrivals' ? 'arrivals' : 'departures';
  const commonData = { station: { id: station.id, name: station.name }, tab } as const;

  try {
    const board = await getBoard(station.id, tab === 'arrivals' ? 'arrival' : 'departure');
    return { ...commonData, board, problem: null };
  } catch (cause) {
    if (cause instanceof NotFoundError) return { ...commonData, board: null, problem: 'unknown' as const };
    if (!(cause instanceof UnavailableError)) throw cause;

    console.warn(cause.message);
    locals.status = 503;

    return { ...commonData, board: null, problem: 'unavailable' as const };
  }
};
