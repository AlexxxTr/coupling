import type {
  BoardEntry, Journey, Leg, StationRef, Train, TrainStop,
} from '../../types.ts';
import UnavailableError from './unavailable-error.ts';

// iRail's JSON is converted XML: numbers and booleans are strings, and a list can be
// absent, null, one bare object or an array. Whatever we can't read is an UnavailableError.

type RawObject = Record<string, unknown>;

function unreadable(what: string): UnavailableError {
  return new UnavailableError(`iRail sent something unreadable: ${what}`);
}

function toObjectOrNull(value: unknown): RawObject | null {
  const isObject = typeof value === 'object' && value !== null && !Array.isArray(value);
  return isObject ? (value as RawObject) : null;
}

function toTextOrNull(value: unknown): string | null {
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function toNumber(value: unknown, what: string): number {
  const number = typeof value === 'number' ? value : Number(toTextOrNull(value) ?? NaN);
  if (!Number.isFinite(number)) throw unreadable(`${what} ${JSON.stringify(value)}`);
  return number;
}

function toObject(value: unknown, what: string): RawObject {
  const object = toObjectOrNull(value);
  if (!object) throw unreadable(`${what} ${JSON.stringify(value)}`);
  return object;
}

/** Absent, null and '' are no items, and one bare object is one item. */
function toItems(value: unknown, key: string): RawObject[] {
  if (value === undefined || value === null || value === '') return [];

  const items = Array.isArray(value) ? value : [value];
  return items.map((item) => toObject(item, key));
}

/**
 * The items of a list such as `{ number: '2', stop: [...] }`, or of just the array.
 * Without items, `number` has to agree: a number above 0 means that they got lost. An object that
 * doesn't even have the key is only a list if it says that it has none.
 */
function toList(rawList: unknown, key: string): RawObject[] {
  const listObject = toObjectOrNull(rawList);
  if (!listObject) return toItems(rawList, key);

  const items = toItems(listObject[key], key);
  const statedCount = Number(listObject.number); // NaN when it isn't there
  const hasLostItems = statedCount > 0 || (!(key in listObject) && statedCount !== 0);
  if (items.length === 0 && hasLostItems) throw unreadable(`a list without ${key}`);

  return items;
}

/** Every real answer has a version. Without it or the list itself, this isn't an answer. */
function toRoot(body: unknown, listKey: string): RawObject {
  const root = toObject(body, 'answer');
  if (!(listKey in root) && !('version' in root)) throw unreadable(`an answer without ${listKey}`);
  return root;
}

function isTrue(flag: unknown): boolean {
  return Number(flag) > 0;
}

/** iRail's seconds as whole minutes. Early counts as on time. */
function toDelayMin(value: unknown): number {
  const delaySeconds = toNumber(value ?? 0, 'delay');
  return Math.max(0, Math.floor(delaySeconds / 60));
}

function toPlatform(value: unknown): string | null {
  const platform = toTextOrNull(value);
  return platform === '?' ? null : platform;
}

function withoutPrefix(id: string): string {
  return id.replace(/^BE\.NMBS\./, '');
}

/** 'IC', 'S1', 'P'…, or '' when iRail doesn't say. */
function toTrainType(train: RawObject): string {
  return toTextOrNull(toObjectOrNull(train.vehicleinfo)?.type) ?? '';
}

function toStation(call: RawObject): StationRef {
  const stationInfo = toObject(call.stationinfo, 'stationinfo');
  const id = toTextOrNull(stationInfo.id);
  const name = toTextOrNull(stationInfo.name) ?? toTextOrNull(call.station);
  if (!id || !name) throw unreadable('a station without id or name');
  return { id: withoutPrefix(id), name };
}

function toTrainRef(train: RawObject): { trainId: string; trainName: string } {
  const prefixedId = toTextOrNull(train.vehicle);
  if (!prefixedId) throw unreadable('a train without id');

  const trainId = withoutPrefix(prefixedId);
  const trainName = toTextOrNull(toObjectOrNull(train.vehicleinfo)?.shortname) ?? trainId;

  return { trainId, trainName };
}

/**
 * A train can skip only half a stop: it ends early (departure cancelled) or starts late
 * (arrival cancelled). It still calls there, so only the cancelled half becomes null.
 */
function toTrainStop(stop: RawObject, isFirst: boolean, isLast: boolean): TrainStop {
  const isArrivalCancelled = isTrue(stop.arrivalCanceled);
  const isDepartureCancelled = isTrue(stop.departureCanceled);
  let isCancelled: boolean;

  if (isArrivalCancelled === isDepartureCancelled) {
    isCancelled = isArrivalCancelled || isTrue(stop.canceled);
  } else {
    // The first stop only has a departure and the last one only an arrival.
    isCancelled = (isFirst && isDepartureCancelled) || (isLast && isArrivalCancelled);
  }

  const hasArrival = !isFirst && (isCancelled || !isArrivalCancelled);
  const hasDeparture = !isLast && (isCancelled || !isDepartureCancelled);

  return {
    station: toStation(stop),
    arrival: hasArrival
      ? toNumber(stop.scheduledArrivalTime ?? stop.time, 'arrival time')
      : null,
    departure: hasDeparture
      ? toNumber(stop.scheduledDepartureTime ?? stop.time, 'departure time')
      : null,
    arrivalDelayMin: toDelayMin(stop.arrivalDelay),
    departureDelayMin: toDelayMin(stop.departureDelay),
    platform: toPlatform(stop.platform),
    cancelled: isCancelled,
  };
}

/** What only a train has, or what stands there for a walk. */
function toTransport(departure: RawObject, destination: StationRef) {
  const isWalk = isTrue(departure.walking) || !departure.vehicle;

  if (isWalk) {
    return {
      trainId: '', trainName: 'Walk', type: 'WALK', direction: '',
    };
  }

  return {
    ...toTrainRef(departure),
    type: toTrainType(departure),
    direction: toTextOrNull(toObjectOrNull(departure.direction)?.name) ?? destination.name,
  };
}

/** A walk is a leg too, with type 'WALK' and an empty trainId. */
function toLeg(departure: RawObject, arrival: RawObject): Leg {
  const from = toStation(departure);
  const to = toStation(arrival);
  const stopsBetween = toList(departure.stops, 'stop').map(toStation);

  return {
    ...toTransport(departure, to),
    from,
    to,
    departure: toNumber(departure.time, 'time'),
    arrival: toNumber(arrival.time, 'time'),
    departureDelayMin: toDelayMin(departure.delay),
    arrivalDelayMin: toDelayMin(arrival.delay),
    departurePlatform: toPlatform(departure.platform),
    arrivalPlatform: toPlatform(arrival.platform),
    cancelled: isTrue(departure.canceled) || isTrue(arrival.canceled),
    // A station that comes twice in a row is one stop.
    stops: [from, ...stopsBetween, to].filter((stop, i, stops) => stop.id !== stops[i - 1]?.id),
  };
}

export function parseBoard(body: unknown, direction: 'departure' | 'arrival'): BoardEntry[] {
  const listKey = `${direction}s`;
  const root = toRoot(body, listKey);

  return toList(root[listKey], direction).map((entry) => ({
    ...toTrainRef(entry),
    other: toStation(entry),
    time: toNumber(entry.time, 'time'),
    delayMin: toDelayMin(entry.delay),
    platform: toPlatform(entry.platform),
    cancelled: isTrue(entry.canceled),
  }));
}

export function parseTrain(body: unknown): Train {
  const root = toRoot(body, 'stops');
  const stops = toList(root.stops, 'stop');
  if (stops.length === 0) throw unreadable('a train without stops');

  const lastIndex = stops.length - 1;
  const { trainId: id, trainName: name } = toTrainRef(root);

  return {
    id,
    name,
    type: toTrainType(root),
    stops: stops.map((stop, i) => toTrainStop(stop, i === 0, i === lastIndex)),
  };
}

export function parseJourneys(body: unknown): Journey[] {
  const root = toRoot(body, 'connection');

  return toItems(root.connection, 'connection').map((connection) => {
    // Each via is one change: its arrival ends a leg and its departure starts the next.
    const vias = toList(connection.vias, 'via');
    const legDepartures = [connection.departure, ...vias.map((via) => via.departure)];
    const legArrivals = [...vias.map((via) => via.arrival), connection.arrival];

    const legs = legDepartures.map((legDeparture, i) => (
      toLeg(toObject(legDeparture, 'departure'), toObject(legArrivals[i], 'arrival'))
    ));

    const { departure } = legs[0]!;
    const { arrival } = legs.at(-1)!;
    const trainCount = legs.filter((leg) => leg.type !== 'WALK').length;

    return {
      departure,
      arrival,
      durationMin: Math.round((arrival - departure) / 60),
      changes: Math.max(0, trainCount - 1),
      legs,
    };
  });
}
