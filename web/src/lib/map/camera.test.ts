import { readFileSync } from 'node:fs';
import {
  beforeAll, describe, expect, it,
} from 'vitest';
import { viewBetween, viewOfLegs } from './camera.ts';
import { MapEngine } from './engine.ts';
import {
  fitBelgium, worldAt, type Size, type View,
} from './view.ts';

const DESKTOP = { w: 880, h: 720 };
const PHONE = { w: 390, h: 354 };
let engine: MapEngine;

beforeAll(async () => {
  engine = await MapEngine.load({
    readFile: async (fileName) => new Uint8Array(readFileSync(new URL(`../../../static/map/${fileName}`, import.meta.url))).buffer,
    measureText: (text) => text.length * 6.5,
  });
});

const stationNumberOf = (name: string) => {
  const stationNumber = engine.stations.findIndex((station) => station.name === name);

  expect(stationNumber, name).toBeGreaterThanOrEqual(0);

  return stationNumber;
};

/** The view of one leg that calls at these stations. */
const viewOf = (size: Size, ...names: string[]) => (
  viewOfLegs([names.map(stationNumberOf)], engine, size)!
);

/** Where a station is in the view, in pixels. */
function pointOf(view: View, { w, h }: Size, name: string) {
  const { lon, lat } = engine.stations[stationNumberOf(name)]!;
  const { x, y } = worldAt(lon, lat);
  const worldWidth = 256 * 2 ** view.zoom;
  return { x: (x - view.cx) * worldWidth + w / 2, y: (y - view.cy) * worldWidth + h / 2 };
}

/** The station has at least this much room on every side. */
function expectInside(view: View, size: Size, name: string, marginPx: number) {
  const { x, y } = pointOf(view, size, name);

  expect(Math.min(x, y, size.w - x, size.h - y), name).toBeGreaterThanOrEqual(marginPx - 0.1);
}

describe('viewOfLegs', () => {
  it.each(['Ghent-Sint-Pieters', 'Aachen Hbf', 'Eupen', 'Oostende'])('goes close to one station: %s', (name) => {
    const view = viewOf(DESKTOP, name);

    expect(view.zoom).toBe(12);
    expect(pointOf(view, DESKTOP, name).x).toBeCloseTo(440, 0);
    expect(pointOf(view, DESKTOP, name).y).toBeCloseTo(360, 0);
  });

  it.each([DESKTOP, PHONE])('shows every stop of a route', (size) => {
    const view = viewOf(size, 'Oostende', 'Leuven', 'Eupen');
    ['Oostende', 'Leuven', 'Eupen'].forEach((name) => expectInside(view, size, name, 48));
  });

  it.each([DESKTOP, PHONE])('leaves room at the sides for the longest names of large stations', (size) => {
    // 142 px wide in the font of the map.
    const view = viewOf(size, 'Brussels-South/Brussels-Midi', 'Eupen');
    const { x } = pointOf(view, size, 'Brussels-South/Brussels-Midi');

    expect(x).toBeGreaterThan(142 / 2);
    expect(x).toBeLessThan(80);
  });

  it.each([DESKTOP, PHONE])('follows a route abroad only to the end of the map', (size) => {
    const view = viewOf(size, 'Brussels-South/Brussels-Midi', 'Liège-Guillemins', 'Köln Hbf', 'Frankfurt am Main Hbf');

    ['Brussels-South/Brussels-Midi', 'Liège-Guillemins']
      .forEach((name) => expectInside(view, size, name, 48));

    expect(view.zoom).toBeGreaterThan(fitBelgium(size).zoom);
    expect(pointOf(view, size, 'Frankfurt am Main Hbf').x).toBeGreaterThan(size.w);
  });

  it('keeps the end of a route abroad away from the zoom buttons on a phone', () => {
    const stationNumbersOfIce = ['Brussels-South/Brussels-Midi', 'Liège-Guillemins', 'Aachen Hbf', 'Köln Hbf', 'Frankfurt am Main Hbf'].map(stationNumberOf);
    // Two journeys: the end of the first has nothing to do with the start of the second.
    const view = viewOfLegs([stationNumbersOfIce, stationNumbersOfIce], engine, PHONE)!;

    // The buttons end 108 px from the top. The line to Köln leaves the map below them.
    ['Aachen Hbf', 'Köln Hbf'].forEach((name) => {
      expect(pointOf(view, PHONE, name).y).toBeGreaterThan(120);
    });
  });

  it('shows Belgium and a station far away together, when that is possible', () => {
    const view = viewOf(DESKTOP, 'Frankfurt am Main Hbf');

    ['Frankfurt am Main Hbf', 'Oostende', 'Arlon']
      .forEach((name) => expectInside(view, DESKTOP, name, 40));
  });

  it('shows Belgium for a station that is too far away', () => {
    expect(viewOf(DESKTOP, 'Agde')).toEqual(fitBelgium(DESKTOP));
    expect(viewOf(PHONE, 'Agde')).toEqual(fitBelgium(PHONE));
  });

  it('shows Belgium when there are no stations', () => {
    expect(viewOf(DESKTOP)).toEqual(fitBelgium(DESKTOP));
  });

  it('is null when a station does not exist', () => {
    expect(viewOfLegs([[99_999]], engine, DESKTOP)).toBeNull();
  });

  it('leaves room for the route in a very low window', () => {
    const lowWindow = { w: 667, h: 166 };
    const view = viewOf(lowWindow, 'Oostende', 'Eupen');
    expectInside(view, lowWindow, 'Oostende', 20);

    expect(view.zoom).toBeGreaterThan(6.5);
  });
});

describe('viewBetween', () => {
  const from = { cx: 0.51, cy: 0.33, zoom: 7 };
  const to = { cx: 0.52, cy: 0.34, zoom: 12 };

  it('starts and ends exactly at the two views', () => {
    expect(viewBetween(from, to, 0)).toEqual(from);
    expect(viewBetween(from, to, 1)).toEqual(to);
    expect(viewBetween(from, { ...to, zoom: 7 }, 0.5).cx).toBeCloseTo(0.515, 10);
  });

  it('the place that is at the same point in both views stays there', () => {
    const distanceToCentre = (view: View, x: number) => (x - view.cx) * 2 ** view.zoom;
    const fixedX = (to.cx * 2 ** 12 - from.cx * 2 ** 7) / (2 ** 12 - 2 ** 7);

    const partOfTheWay = viewBetween(from, to, 0.4);

    expect(distanceToCentre(partOfTheWay, fixedX)).toBeCloseTo(distanceToCentre(from, fixedX), 8);
  });
});
