import { describe, expect, it } from 'vitest';
import { parseJourneys, parseTrain } from '#lib/server/irail/parse.ts';
import type { Journey, Leg, Train } from '#lib/types.ts';
import { recorded } from '../../../test/irail.ts';
import {
  journeyLayers, stationLayers, toEngineLayers, trainLayers,
} from './highlight.ts';

const recordedTrain = (fixtureName: string) => parseTrain(JSON.parse(recorded(fixtureName)));

const recordedJourneys = (fixtureName: string) => (
  parseJourneys(JSON.parse(recorded(fixtureName)))
);

const stationIdsOnMap = (train: Train) => trainLayers(train)[0]!.legs[0]!.stationIds;

/** The train, not calling at the stops with these indexes. */
const withCancelledStops = (train: Train, stopIndexes: number[]): Train => ({
  ...train,
  stops: train.stops.map((stop, i) => ({
    ...stop,
    cancelled: stop.cancelled || stopIndexes.includes(i),
  })),
});

describe('trainLayers', () => {
  const ic508 = recordedTrain('vehicle-ic508');
  const stationIds = ic508.stops.map((stop) => stop.station.id);

  it('a train gives one layer with style 10', () => {
    const legs = [{ allowRestricted: false, stationIds }];

    expect(trainLayers(ic508)).toEqual([{ style: 10, legs }]);
  });

  it('types ICE EUR EUS TGV THA EST OUI NJ allow restricted lines and IC, EC, ECD do not', () => {
    const allowsRestricted = (type: string) => {
      const [layer] = trainLayers({ ...ic508, type });
      return layer!.legs[0]!.allowRestricted;
    };

    ['ICE', 'EUR', 'EUS', 'TGV', 'THA', 'EST', 'OUI', 'NJ'].forEach((type) => {
      expect(allowsRestricted(type), type).toBe(true);
    });

    ['IC', 'EC', 'ECD', 'L', 'P', 'S1', ''].forEach((type) => {
      expect(allowsRestricted(type), type).toBe(false);
    });
  });

  it('leaves out cancelled stops at the ends, but passes the ones in between', () => {
    const partlyCancelled = withCancelledStops(ic508, [0, 1, 4, 10]);

    expect(stationIdsOnMap(partlyCancelled)).toEqual(stationIds.slice(2, 10));
  });

  it('a train that is cancelled completely, or but for one stop, keeps its planned route', () => {
    const allStopIndexes = [...stationIds.keys()];
    const fullyCancelled = withCancelledStops(ic508, allStopIndexes);
    const withOneStopLeft = withCancelledStops(ic508, allStopIndexes.slice(1));

    expect(stationIdsOnMap(fullyCancelled)).toEqual(stationIds);
    expect(stationIdsOnMap(withOneStopLeft)).toEqual(stationIds);
  });
});

describe('journeyLayers', () => {
  const journeys = recordedJourneys('connections-two-changes');

  it('journey i gives style 11+i', () => {
    const layers = journeyLayers([journeys[0]!, journeys[0]!, journeys[0]!]);

    expect(layers.map(({ style }) => style)).toEqual([11, 12, 13]);
  });

  it('gives one leg per train, with every stop', () => {
    const journey = journeys.find(({ changes }) => changes === 2)!;

    expect(journeyLayers([journey])[0]!.legs).toEqual(
      journey.legs.map(({ stops }) => ({
        allowRestricted: false,
        stationIds: stops.map(({ id }) => id),
      })),
    );
  });

  it('only the legs on a high-speed train allow restricted lines', () => {
    const [first, second] = journeys.find(({ changes }) => changes === 2)!.legs as [Leg, Leg];
    const journey = { ...journeys[0]!, legs: [first, { ...second, type: 'ICE' }] };
    const { legs } = journeyLayers([journey])[0]!;

    expect(legs.map((leg) => leg.allowRestricted)).toEqual([false, true]);
  });

  it('leaves out walks', () => {
    const journeysWithWalk = recordedJourneys('edited-connections-walking-leg');

    const trainCounts = journeysWithWalk.map(({ legs }) => (
      legs.filter(({ type }) => type !== 'WALK').length
    ));

    expect(journeysWithWalk.flatMap((journey) => journey.legs).some((leg) => leg.type === 'WALK')).toBe(true);
    expect(journeyLayers(journeysWithWalk).map((layer) => layer.legs.length)).toEqual(trainCounts);
  });

  it('draws no more journeys than there are colours', () => {
    expect(journeyLayers(Array<Journey>(8).fill(journeys[0]!))).toHaveLength(6);
  });
});

describe('toEngineLayers', () => {
  const stationNumbersById = new Map([['a', 0], ['b', 7], ['c', 3]]);

  it('gives station numbers for ids', () => {
    const layers = toEngineLayers(stationLayers('b'), stationNumbersById);

    const legs = [{ allowRestricted: false, stationNumbers: [7] }];
    expect(layers).toEqual([{ style: 10, legs }]);
  });

  it('a stop missing from map-meta is skipped', () => {
    const layers = [{ style: 11, legs: [{ allowRestricted: true, stationIds: ['a', 'x', 'c'] }] }];
    const { legs } = toEngineLayers(layers, stationNumbersById)[0]!;

    expect(legs).toEqual([{ allowRestricted: true, stationNumbers: [0, 3] }]);
  });

  it('a layer without any known stop stays, so that the others keep their number', () => {
    const layerOf = (style: number, stationId: string) => ({
      style,
      legs: [{ allowRestricted: false, stationIds: [stationId] }],
    });

    const layers = toEngineLayers([layerOf(11, 'x'), layerOf(12, 'a')], stationNumbersById);

    expect(layers.map(({ style }) => style)).toEqual([11, 12]);
  });
});
