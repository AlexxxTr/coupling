import { searchStations } from '#lib/server/stations.ts';
import { brusselsNow } from '#lib/time.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ url, setHeaders }) => {
  setHeaders({ 'cache-control': 'private, no-store' }); // it has the current time in it

  const query = (url.searchParams.get('q') ?? '').trim().slice(0, 100);

  return {
    now: brusselsNow(),
    query,
    foundStations: searchStations(query, 20).map(({ id, name }) => ({ id, name })),
  };
};
