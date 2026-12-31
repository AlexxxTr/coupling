import { toBrussels } from './time.ts';
import type { Journey, StationRef } from './types.ts';

/** Where the NMBS site starts, for a journey that its search can't be filled in with. */
const START_PAGE = 'https://www.belgiantrain.be/en';

/** The address of a real search on the site. Only the Dutch one is known to work. */
const SEARCH_PAGE = 'https://www.belgiantrain.be/nl/buy/tickets/search';

/** '008892254' becomes '8892254', the international station number that the NMBS site uses. */
function toUicNumber(station: StationRef | undefined): string | null {
  return /^(?:00)?([1-9]\d{6})$/.exec(station?.id ?? '')?.[1] ?? null;
}

/**
 * Where to buy a ticket: the search on the NMBS site, filled in with the stations and the day. The
 * address we know has no field for the time.
 */
export default function bookingUrl(journey: Journey): string {
  const fromNumber = toUicNumber(journey.legs.at(0)?.from);
  const toNumber = toUicNumber(journey.legs.at(-1)?.to);
  if (!fromNumber || !toNumber) return START_PAGE;

  const [year, month, day] = toBrussels(journey.departure).date.split('-');
  const departureDate = `${day}/${month}/${year}`;

  const fields = [
    `DepartureStationReference=${fromNumber}`,
    `ArrivalStationReference=${toNumber}`,
    'TravelClassCode=2', // second class
    'JourneyTypeCode=1', // as in the search that this format comes from
    `DepartureDate=${departureDate}`,
    `ReturnDate=${departureDate}`,
    'rp=1',
    'isUic=True',
  ];

  return `${SEARCH_PAGE}?${fields.join('&')}`;
}
