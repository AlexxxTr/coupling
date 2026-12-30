import type {
  BoardEntry, Journey, Leg, StationRef, Train, TrainStop,
} from '../../types.ts';
import UnavailableError from './unavailable-error.ts';

// iRail's JSON is converted XML: numbers and booleans are strings, and a list can be
// absent, null, one bare object or an array. Whatever we can't read is an UnavailableError.

type Raw = Record<string, unknown>;

function malformed(what: string): UnavailableError {
  return new UnavailableError(`iRail sent something unreadable: ${what}`);
}

function asObject(value: unknown): Raw | null {
  const isObject = typeof value === 'object' && value !== null && !Array.isArray(value);
  return isObject ? (value as Raw) : null;
}

function toText(value: unknown): string | null {
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function toNumber(value: unknown, what: string): number {
  const number = typeof value === 'number' ? value : Number(toText(value) ?? NaN);
  if (!Number.isFinite(number)) throw malformed(`${what} ${JSON.stringify(value)}`);
  return number;
}

function toObject(value: unknown, what: string): Raw {
  const object = asObject(value);
  if (!object) throw malformed(`${what} ${JSON.stringify(value)}`);
  return object;
}

/** Absent, null and '' are no items, and one bare object is one item. */
function toItems(value: unknown, key: string): Raw[] {
  const items = value ?? '';
  if (items === '') return [];
  return (Array.isArray(items) ? items : [items]).map((item) => toObject(item, key));
}

/**
 * The items of a list such as `{ number: '2', stop: [...] }`, or of just the array.
 * Without items, `number` has to agree: a number above 0 means that they got lost. An object that
 * doesn't even have the key is only a list if it says that it has none.
 */
function toList(parent: unknown, key: string): Raw[] {
  const list = asObject(parent);
  if (!list) return toItems(parent, key);
  const items = toItems(list[key], key);
  const number = Number(list.number); // NaN when it isn't there
  if (items.length === 0 && (number > 0 || (!(key in list) && number !== 0))) {
    throw malformed(`a list without ${key}`);
  }
  return items;
}

/** Every real answer has a version. Without it or the list itself, this isn't an answer. */
function toRoot(body: unknown, listKey: string): Raw {
  const root = toObject(body, 'answer');
  if (!(listKey in root) && !('version' in root)) throw malformed(`an answer without ${listKey}`);
  return root;
}

function isSet(flag: unknown): boolean {
  return Number(flag) > 0;
}

/** iRail's seconds as whole minutes. Early counts as on time. */
function toDelay(value: unknown): number {
  return Math.max(0, Math.floor(toNumber(value ?? 0, 'delay') / 60));
}

function toPlatform(value: unknown): string | null {
  const platform = toText(value);
  return platform === '?' ? null : platform;
}

function withoutPrefix(id: string): string {
  return id.replace(/^BE\.NMBS\./, '');
}

/** 'IC', 'S1', 'P'…, or '' when iRail doesn't say. */
function toType(value: Raw): string {
  return toText(asObject(value.vehicleinfo)?.type) ?? '';
}

function toStation(value: Raw): StationRef {
  const info = toObject(value.stationinfo, 'stationinfo');
  const id = toText(info.id);
  const name = toText(info.name) ?? toText(value.station);
  if (!id || !name) throw malformed('a station without id or name');
  return { id: withoutPrefix(id), name };
}

function toVehicle(value: Raw): { trainId: string; trainName: string } {
  const id = toText(value.vehicle);
  if (!id) throw malformed('a train without id');
  const trainId = withoutPrefix(id);
  return { trainId, trainName: toText(asObject(value.vehicleinfo)?.shortname) ?? trainId };
}

/**
 * A train can skip only half a stop: it ends early (departure cancelled) or starts late
 * (arrival cancelled). It still calls there, so only the cancelled half becomes null.
 */
function toTrainStop(stop: Raw, isFirst: boolean, isLast: boolean): TrainStop {
  const noArrival = isSet(stop.arrivalCanceled);
  const noDeparture = isSet(stop.departureCanceled);
  let cancelled: boolean;
  if (noArrival === noDeparture) cancelled = noArrival || isSet(stop.canceled);
  else cancelled = (isFirst && noDeparture) || (isLast && noArrival);
  return {
    station: toStation(stop),
    arrival:
      isFirst || (noArrival && !cancelled)
        ? null
        : toNumber(stop.scheduledArrivalTime ?? stop.time, 'arrival time'),
    departure:
      isLast || (noDeparture && !cancelled)
        ? null
        : toNumber(stop.scheduledDepartureTime ?? stop.time, 'departure time'),
    arrivalDelayMin: toDelay(stop.arrivalDelay),
    departureDelayMin: toDelay(stop.departureDelay),
    platform: toPlatform(stop.platform),
    cancelled,
  };
}

/** A walk is a leg too, with type 'WALK' and an empty trainId. */
function toLeg(departure: Raw, arrival: Raw): Leg {
  const from = toStation(departure);
  const to = toStation(arrival);
  const between = toList(departure.stops, 'stop').map(toStation);
  const walking = isSet(departure.walking) || !departure.vehicle;
  return {
    ...(walking ? { trainId: '', trainName: 'Walk' } : toVehicle(departure)),
    type: walking ? 'WALK' : toType(departure),
    direction: walking ? '' : (toText(asObject(departure.direction)?.name) ?? to.name),
    from,
    to,
    departure: toNumber(departure.time, 'time'),
    arrival: toNumber(arrival.time, 'time'),
    departureDelayMin: toDelay(departure.delay),
    arrivalDelayMin: toDelay(arrival.delay),
    departurePlatform: toPlatform(departure.platform),
    arrivalPlatform: toPlatform(arrival.platform),
    cancelled: isSet(departure.canceled) || isSet(arrival.canceled),
    stops: [from, ...between, to].filter((stop, i, all) => stop.id !== all[i - 1]?.id),
  };
}

export function parseBoard(body: unknown, direction: 'departure' | 'arrival'): BoardEntry[] {
  const root = toRoot(body, `${direction}s`);
  return toList(root[`${direction}s`], direction).map((entry) => ({
    ...toVehicle(entry),
    other: toStation(entry),
    time: toNumber(entry.time, 'time'),
    delayMin: toDelay(entry.delay),
    platform: toPlatform(entry.platform),
    cancelled: isSet(entry.canceled),
  }));
}

export function parseTrain(body: unknown): Train {
  const root = toRoot(body, 'stops');
  const stops = toList(root.stops, 'stop');
  if (stops.length === 0) throw malformed('a train without stops');
  const { trainId: id, trainName: name } = toVehicle(root);
  return {
    id,
    name,
    type: toType(root),
    stops: stops.map((stop, i) => toTrainStop(stop, i === 0, i === stops.length - 1)),
  };
}

export function parseJourneys(body: unknown): Journey[] {
  const root = toRoot(body, 'connection');
  return toItems(root.connection, 'connection').map((connection) => {
    // Each via is one change: its arrival ends a leg and its departure starts the next.
    const vias = toList(connection.vias, 'via');
    const departures = [connection.departure, ...vias.map((via) => via.departure)];
    const arrivals = [...vias.map((via) => via.arrival), connection.arrival];
    const legs = departures.map((start, i) => (
      toLeg(toObject(start, 'departure'), toObject(arrivals[i], 'arrival'))
    ));
    const { departure } = legs[0]!;
    const { arrival } = legs.at(-1)!;
    const trains = legs.filter((leg) => leg.type !== 'WALK').length;
    return {
      departure,
      arrival,
      durationMin: Math.round((arrival - departure) / 60),
      changes: Math.max(0, trains - 1),
      legs,
    };
  });
}
