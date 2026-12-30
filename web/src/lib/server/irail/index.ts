import { toIrailDate, toIrailTime } from '../../time.ts';
import type {
  BoardEntry, Fetched, Journey, JourneySearch, Train,
} from '../../types.ts';
import { createClient, type CacheTimes } from './client.ts';
import NotFoundError from './not-found-error.ts';
import { parseBoard, parseJourneys, parseTrain } from './parse.ts';

export { default as NotFoundError } from './not-found-error.ts';
export { default as UnavailableError } from './unavailable-error.ts';

const DEFAULT_BASE_URL = 'https://api.irail.be/v1';

const BOARD_TIMES: CacheTimes = {
  maxAgeSeconds: 30,
  maxStaleAgeSeconds: 15 * 60,
  maxNotFoundAgeSeconds: 60,
};

const TRAIN_TIMES: CacheTimes = {
  maxAgeSeconds: 30,
  maxStaleAgeSeconds: 60 * 60,
  // Longer than the minute between two refreshes of the train page, which may look for the train of
  // the day before each time.
  maxNotFoundAgeSeconds: 90,
};

const JOURNEYS_TIMES: CacheTimes = {
  maxAgeSeconds: 60,
  maxStaleAgeSeconds: 60 * 60,
  maxNotFoundAgeSeconds: 60,
};

/** For tests. The site uses the one shared instance below. */
export function createIrail({ baseUrl }: { baseUrl?: string } = {}) {
  const baseWithoutSlash = (baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const client = createClient();

  const urlOf = (path: string, params: Record<string, string>) => {
    const query = new URLSearchParams({ ...params, format: 'json', lang: 'en' });
    return `${baseWithoutSlash}/${path}/?${query}`;
  };

  const withPrefix = (id: string) => `BE.NMBS.${id}`;

  return {
    getBoard(stationId: string, direction: 'departure' | 'arrival'): Promise<Fetched<BoardEntry[]>> {
      return client.get(
        urlOf('liveboard', { id: withPrefix(stationId), arrdep: direction }),
        BOARD_TIMES,
        (body) => parseBoard(body, direction),
      );
    },

    getTrain(trainId: string, date: string): Promise<Fetched<Train>> {
      return client.get(
        urlOf('vehicle', { id: withPrefix(trainId), date: toIrailDate(date) }),
        TRAIN_TIMES,
        parseTrain,
      );
    },

    async getJourneys({
      from, to, date, time, by,
    }: JourneySearch): Promise<Fetched<Journey[]>> {
      // iRail answered 504 every time we tried this, which would look like an outage.
      if (from === to) throw new NotFoundError('A journey needs two different stations');

      return client.get(
        urlOf('connections', {
          from: withPrefix(from),
          to: withPrefix(to),
          date: toIrailDate(date),
          time: toIrailTime(time),
          timesel: by,
        }),
        JOURNEYS_TIMES,
        parseJourneys,
      );
    },
  };
}

// One instance, so that the whole server shares one cache and one rate limit.
export const { getBoard, getTrain, getJourneys } = createIrail({
  baseUrl: process.env.IRAIL_BASE_URL,
});
