import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseJourneys, parseTrain } from '#lib/server/irail/parse.ts';
import type { Journey, Leg, Train } from '#lib/types.ts';
import {
  journeyLayers, stationLayers, toEngineLayers, trainLayers,
} from './highlight.ts';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../../../test/fixtures/${name}.json`, import.meta.url), 'utf8'));
const train = (name: string) => parseTrain(fixture(name));
const journeys = (name: string) => parseJourneys(fixture(name));

const stationsOf = (value: Train) => trainLayers(value)[0]!.legs[0]!.stations;
/** The train, not calling at the stops at these positions. */
const cancel = (value: Train, ...at: number[]): Train => ({
  ...value,
  stops: value.stops.map((stop, i) => (at.includes(i) ? { ...stop, cancelled: true } : stop)),
});

describe('trainLayers', () => {
  const ic508 = train('vehicle-ic508');
  const ids = ic508.stops.map((stop) => stop.station.id);

  it('a train gives one layer with style 10', () => {
    const legs = [{ allowRestricted: false, stations: ids }];
    expect(trainLayers(ic508)).toEqual([{ style: 10, legs }]);
  });

  it('types ICE EUR EUS TGV THA EST OUI NJ allow restricted lines and IC, EC, ECD do not', () => {
    const allows = (type: string) => trainLayers({ ...ic508, type })[0]!.legs[0]!.allowRestricted;
    ['ICE', 'EUR', 'EUS', 'TGV', 'THA', 'EST', 'OUI', 'NJ'].forEach((type) => {
      expect(allows(type), type).toBe(true);
    });
    ['IC', 'EC', 'ECD', 'L', 'P', 'S1', ''].forEach((type) => {
      expect(allows(type), type).toBe(false);
    });
  });

  it('leaves out cancelled stops at the ends, but passes the ones in between', () => {
    expect(stationsOf(cancel(ic508, 0, 1, 4, 10))).toEqual(ids.slice(2, 10));
  });

  it('a train that is cancelled completely, or but for one stop, keeps its planned route', () => {
    expect(stationsOf(cancel(ic508, ...ids.keys()))).toEqual(ids);
    expect(stationsOf(cancel(ic508, ...[...ids.keys()].slice(1)))).toEqual(ids);
  });
});

describe('journeyLayers', () => {
  const found = journeys('connections-two-changes');

  it('journey i gives style 11+i', () => {
    const layers = journeyLayers([found[0]!, found[0]!, found[0]!]);
    expect(layers.map(({ style }) => style)).toEqual([11, 12, 13]);
  });

  it('gives one leg per train, with every stop', () => {
    const journey = found.find(({ changes }) => changes === 2)!;
    expect(journeyLayers([journey])[0]!.legs).toEqual(
      journey.legs.map(({ stops }) => ({
        allowRestricted: false,
        stations: stops.map(({ id }) => id),
      })),
    );
  });

  it('only the legs on a high-speed train allow restricted lines', () => {
    const [first, second] = found.find(({ changes }) => changes === 2)!.legs as [Leg, Leg];
    const journey = { ...found[0]!, legs: [first, { ...second, type: 'ICE' }] };
    const { legs } = journeyLayers([journey])[0]!;
    expect(legs.map((leg) => leg.allowRestricted)).toEqual([false, true]);
  });

  it('leaves out walks', () => {
    const walking = journeys('edited-connections-walking-leg');
    const legs = walking.map((journey) => journey.legs.filter((leg) => leg.type !== 'WALK').length);
    expect(walking.flatMap((journey) => journey.legs).some((leg) => leg.type === 'WALK')).toBe(true);
    expect(journeyLayers(walking).map((layer) => layer.legs.length)).toEqual(legs);
  });

  it('draws no more journeys than there are colours', () => {
    expect(journeyLayers(Array<Journey>(8).fill(found[0]!))).toHaveLength(6);
  });
});

describe('toEngineLayers', () => {
  const known = new Map([['a', 0], ['b', 7], ['c', 3]]);

  it('gives positions for ids', () => {
    expect(toEngineLayers(stationLayers('b'), known)).toEqual([{ style: 10, legs: [{ allowRestricted: false, stations: [7] }] }]);
  });

  it('a stop missing from map-meta is skipped', () => {
    const layers = [{ style: 11, legs: [{ allowRestricted: true, stations: ['a', 'x', 'c'] }] }];
    const { legs } = toEngineLayers(layers, known)[0]!;
    expect(legs).toEqual([{ allowRestricted: true, stations: [0, 3] }]);
  });

  it('a layer without any known stop stays, so that the others keep their number', () => {
    const layer = (style: number, id: string) => ({
      style,
      legs: [{ allowRestricted: false, stations: [id] }],
    });
    const layers = toEngineLayers([layer(11, 'x'), layer(12, 'a')], known);
    expect(layers.map(({ style }) => style)).toEqual([11, 12]);
  });
});
