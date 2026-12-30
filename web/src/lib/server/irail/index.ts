import { toIrailDate, toIrailTime } from '../../time.ts';
import type { BoardEntry, Fetched, Journey, Train } from '../../types.ts';
import { createClient, NotFoundError } from './client.ts';
import { parseBoard, parseJourneys, parseTrain } from './parse.ts';

export { NotFoundError, UnavailableError } from './client.ts';

const DEFAULT_BASE_URL = 'https://api.irail.be/v1';
const BOARD_TTL = 30;
const TRAIN_TTL = 30;
const JOURNEYS_TTL = 60;

export interface JourneySearch {
	from: string;
	to: string;
	date: string;
	time: string;
	/** Whether date and time are for the departure or the arrival. */
	by: 'departure' | 'arrival';
}

/** For tests. The site uses the one shared instance below. */
export function createIrail({
	baseUrl,
	...clientOptions
}: { baseUrl?: string } & Parameters<typeof createClient>[0] = {}) {
	const base = (baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, '');
	const client = createClient(clientOptions);
	const url = (path: string, params: Record<string, string>) =>
		`${base}/${path}/?${new URLSearchParams({ ...params, format: 'json', lang: 'en' })}`;
	const prefixed = (id: string) => `BE.NMBS.${id}`;

	return {
		getBoard(stationId: string, direction: 'departure' | 'arrival'): Promise<Fetched<BoardEntry[]>> {
			return client.get(
				url('liveboard', { id: prefixed(stationId), arrdep: direction }),
				BOARD_TTL,
				(body) => parseBoard(body, direction)
			);
		},

		getTrain(trainId: string, date: string): Promise<Fetched<Train>> {
			return client.get(
				url('vehicle', { id: prefixed(trainId), date: toIrailDate(date) }),
				TRAIN_TTL,
				parseTrain
			);
		},

		async getJourneys({ from, to, date, time, by }: JourneySearch): Promise<Fetched<Journey[]>> {
			// iRail answered 504 every time we tried this, which would look like an outage.
			if (from === to) throw new NotFoundError('A journey needs two different stations');
			return client.get(
				url('connections', {
					from: prefixed(from),
					to: prefixed(to),
					date: toIrailDate(date),
					time: toIrailTime(time),
					timesel: by
				}),
				JOURNEYS_TTL,
				parseJourneys
			);
		}
	};
}

// One instance, so that the whole server shares one cache and one rate limit.
export const { getBoard, getTrain, getJourneys } = createIrail({ baseUrl: process.env.IRAIL_BASE_URL });
