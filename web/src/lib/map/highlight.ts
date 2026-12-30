// What the pages want to see on the map, in station ids: they don't know the engine's station
// numbers.
import { JOURNEY_COLOURS } from '#lib/palette.ts';
import { endsOf } from '#lib/stops.ts';
import type { Journey, Train } from '#lib/types.ts';
import type { HighlightLayer } from './engine.ts';
import { FIRST_JOURNEY_STYLE, TRAIN_STYLE } from './theme.ts';

/** A HighlightLayer with station ids. */
export interface RouteLayer {
  style: number;
  legs: { allowRestricted: boolean; stationIds: string[] }[];
}

/** The trains that may use the high-speed lines L1 and L3. The others go around them. */
const HIGH_SPEED_TYPES = new Set(['ICE', 'EUR', 'EUS', 'TGV', 'THA', 'EST', 'OUI', 'NJ']);

/**
 * From where the train really starts to where it ends. In between, cancelled stops stay: the train
 * usually still passes there, and without them the route could take another line.
 */
export function trainLayers({ type, stops }: Train): RouteLayer[] {
  const { first, last } = endsOf(stops);
  const passedStops = stops.slice(stops.indexOf(first), stops.lastIndexOf(last) + 1);

  const leg = {
    allowRestricted: HIGH_SPEED_TYPES.has(type),
    stationIds: passedStops.map(({ station }) => station.id),
  };

  return [{ style: TRAIN_STYLE, legs: [leg] }];
}

/**
 * One layer per journey, in the same order. A walk is not drawn, as it doesn't follow the tracks.
 * The stations at both ends of a walk between trains get the ring of a change.
 */
export function journeyLayers(journeys: Journey[]): RouteLayer[] {
  return journeys.slice(0, JOURNEY_COLOURS.length).map(({ legs }, i) => ({
    style: FIRST_JOURNEY_STYLE + i,
    legs: legs
      .filter((leg) => leg.type !== 'WALK')
      .map((leg) => ({
        allowRestricted: HIGH_SPEED_TYPES.has(leg.type),
        stationIds: leg.stops.map(({ id }) => id),
      })),
  }));
}

/**
 * Only the dot and the name of a station, also when it is not on the map itself. There is no line,
 * so no red.
 */
export function stationLayers(stationId: string): RouteLayer[] {
  return [{ style: TRAIN_STYLE, legs: [{ allowRestricted: false, stationIds: [stationId] }] }];
}

/**
 * The same layers with station numbers. Stations that aren't in `stationNumbersById` are left
 * out.
 */
export function toEngineLayers(
  layers: RouteLayer[],
  stationNumbersById: Map<string, number>,
): HighlightLayer[] {
  return layers.map(({ style, legs }) => ({
    style,
    legs: legs.map(({ allowRestricted, stationIds }) => ({
      allowRestricted,
      stationNumbers: stationIds
        .map((stationId) => stationNumbersById.get(stationId))
        .filter((stationNumber) => stationNumber !== undefined),
    })),
  }));
}
