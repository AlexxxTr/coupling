import { error, redirect } from '@sveltejs/kit';
import { journeyUrl } from '#lib/journey-links.ts';
import { pickJourneys } from '#lib/journeys.ts';
import { getJourneys, NotFoundError, UnavailableError } from '#lib/server/irail/index.ts';
import { searchStations, stationById } from '#lib/server/stations.ts';
import { brusselsNow, isDate, isTime } from '#lib/time.ts';
import type { StationField } from '#lib/types.ts';
import type { PageServerLoad } from './$types';

/** The value is a station id, or text as typed. */
function toField(value: string | null): StationField {
  const text = (value ?? '').trim().slice(0, 100);
  const station = stationById(text) ?? searchStations(text, 1)[0];
  if (!station) return { text, chosen: null };

  return { text: station.name, chosen: { id: station.id, name: station.name } };
}

export const load: PageServerLoad = async ({
  url, locals, depends, setHeaders,
}) => {
  const now = brusselsNow();
  const date = url.searchParams.get('date') ?? now.date;
  const time = url.searchParams.get('time') ?? now.time;
  if (!isDate(date) || !isTime(time)) error(400, 'Not a valid date or time');
  const by = url.searchParams.get('by') === 'arrival' ? 'arrival' : 'departure';

  depends('coupling:journeys');
  // The server has its own cache. A browser that keeps the page would show old delays.
  setHeaders({ 'cache-control': 'private, no-store' });

  const from = toField(url.searchParams.get('from'));
  const to = toField(url.searchParams.get('to'));

  const commonData = {
    from, to, date, time, by, journeys: null,
  } as const;

  if (!from.chosen || !to.chosen) {
    const isUnknown = [from, to].some(({ text, chosen }) => text && !chosen);
    return { ...commonData, problem: isUnknown ? ('unmatched' as const) : ('incomplete' as const) };
  }

  // One address per search, that means the same tomorrow or for someone else.
  const search = {
    from: from.chosen.id, to: to.chosen.id, date, time, by,
  } as const;

  // The order doesn't matter: the form has its own. A second value or an unknown parameter does.
  const isCleanAddress = url.searchParams.size === Object.keys(search).length
    && Object.entries(search).every(([name, value]) => url.searchParams.get(name) === value);

  if (!isCleanAddress) redirect(307, journeyUrl(search));

  if (search.from === search.to) return { ...commonData, problem: 'same' as const };

  try {
    const answer = await getJourneys(search);
    const journeys = { ...answer, data: pickJourneys(answer.data, search) };

    return { ...commonData, journeys, problem: answer.data.length === 0 ? ('none' as const) : null };
  } catch (cause) {
    if (cause instanceof NotFoundError) return { ...commonData, problem: 'none' as const };
    if (!(cause instanceof UnavailableError)) throw cause;

    console.warn(cause.message);
    locals.status = 503;

    return { ...commonData, problem: 'unavailable' as const };
  }
};
