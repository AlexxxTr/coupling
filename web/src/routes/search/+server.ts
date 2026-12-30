import { searchStations } from '#lib/server/stations.ts';
import type { StationRef } from '#lib/types.ts';
import type { RequestHandler } from './$types';

/** Only what the suggestions need. */
export const GET: RequestHandler = ({ url }) => {
  const query = url.searchParams.get('q') ?? '';
  const suggestions: StationRef[] = searchStations(query).map(({ id, name }) => ({ id, name }));

  return Response.json(suggestions);
};
