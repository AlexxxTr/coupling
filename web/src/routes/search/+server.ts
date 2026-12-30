import { json } from '@sveltejs/kit';
import { searchStations } from '#lib/server/stations.ts';
import type { StationRef } from '#lib/types.ts';
import type { RequestHandler } from './$types';

/** Only what the suggestions need. */
export const GET: RequestHandler = ({ url }) => {
  const found: StationRef[] = searchStations(url.searchParams.get('q') ?? '').map(({ id, name }) => ({
    id,
    name,
  }));
  return json(found);
};
