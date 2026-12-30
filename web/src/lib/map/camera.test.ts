import { readFileSync } from 'node:fs';
import {
  beforeAll, describe, expect, it,
} from 'vitest';
import { between, cameraFor } from './camera.ts';
import { MapEngine } from './engine.ts';
import {
  fitBelgium, worldAt, type Size, type View,
} from './view.ts';

const DESKTOP = { w: 880, h: 720 };
const PHONE = { w: 390, h: 354 };
let engine: MapEngine;

beforeAll(async () => {
  engine = await MapEngine.load({
    read: async (name) => new Uint8Array(readFileSync(new URL(`../../../static/map/${name}`, import.meta.url))).buffer,
    measure: (text) => text.length * 6.5,
  });
});

const index = (name: string) => {
  const found = engine.stations.findIndex((station) => station.name === name);
  expect(found, name).toBeGreaterThanOrEqual(0);
  return found;
};
const camera = (size: Size, ...names: string[]) => cameraFor([names.map(index)], engine, size)!;

/** Where a station is in the view, in pixels. */
function pixels(view: View, { w, h }: Size, name: string) {
  const { lon, lat } = engine.stations[index(name)]!;
  const { x, y } = worldAt(lon, lat);
  const across = 256 * 2 ** view.zoom;
  return { x: (x - view.cx) * across + w / 2, y: (y - view.cy) * across + h / 2 };
}
function expectInside(view: View, size: Size, name: string, margin: number) {
  const { x, y } = pixels(view, size, name);
  expect(Math.min(x, y, size.w - x, size.h - y), name).toBeGreaterThanOrEqual(margin - 0.1);
}

describe('cameraFor', () => {
  it.each(['Ghent-Sint-Pieters', 'Aachen Hbf', 'Eupen', 'Oostende'])('goes close to one station: %s', (name) => {
    const view = camera(DESKTOP, name);
    expect(view.zoom).toBe(12);
    expect(pixels(view, DESKTOP, name).x).toBeCloseTo(440, 0);
    expect(pixels(view, DESKTOP, name).y).toBeCloseTo(360, 0);
  });

  it.each([DESKTOP, PHONE])('shows every stop of a route', (size) => {
    const view = camera(size, 'Oostende', 'Leuven', 'Eupen');
    ['Oostende', 'Leuven', 'Eupen'].forEach((name) => expectInside(view, size, name, 48));
  });

  it.each([DESKTOP, PHONE])('leaves room at the sides for the longest names of large stations', (size) => {
    // 142 px wide in the font of the map.
    const view = camera(size, 'Brussels-South/Brussels-Midi', 'Eupen');
    const { x } = pixels(view, size, 'Brussels-South/Brussels-Midi');
    expect(x).toBeGreaterThan(142 / 2);
    expect(x).toBeLessThan(80);
  });

  it.each([DESKTOP, PHONE])('follows a route abroad only to the end of the map', (size) => {
    const view = camera(size, 'Brussels-South/Brussels-Midi', 'Liège-Guillemins', 'Köln Hbf', 'Frankfurt am Main Hbf');
    ['Brussels-South/Brussels-Midi', 'Liège-Guillemins']
      .forEach((name) => expectInside(view, size, name, 48));
    expect(view.zoom).toBeGreaterThan(fitBelgium(size).zoom);
    expect(pixels(view, size, 'Frankfurt am Main Hbf').x).toBeGreaterThan(size.w);
  });

  it('keeps the end of a route abroad away from the zoom buttons on a phone', () => {
    const ice = ['Brussels-South/Brussels-Midi', 'Liège-Guillemins', 'Aachen Hbf', 'Köln Hbf', 'Frankfurt am Main Hbf'].map(index);
    // Two journeys: the end of the first has nothing to do with the start of the second.
    const view = cameraFor([ice, ice], engine, PHONE)!;
    // The buttons end 108 px from the top. The line to Köln leaves the map below them.
    ['Aachen Hbf', 'Köln Hbf'].forEach((name) => {
      expect(pixels(view, PHONE, name).y).toBeGreaterThan(120);
    });
  });

  it('shows Belgium and a station far away together, when that is possible', () => {
    const view = camera(DESKTOP, 'Frankfurt am Main Hbf');
    ['Frankfurt am Main Hbf', 'Oostende', 'Arlon']
      .forEach((name) => expectInside(view, DESKTOP, name, 40));
  });

  it('shows Belgium for a station that is too far away', () => {
    expect(camera(DESKTOP, 'Agde')).toEqual(fitBelgium(DESKTOP));
    expect(camera(PHONE, 'Agde')).toEqual(fitBelgium(PHONE));
  });

  it('shows Belgium when there are no stations', () => {
    expect(camera(DESKTOP)).toEqual(fitBelgium(DESKTOP));
  });

  it('is null when a station does not exist', () => {
    expect(cameraFor([[99_999]], engine, DESKTOP)).toBeNull();
  });

  it('leaves room for the route in a very low window', () => {
    const low = { w: 667, h: 166 };
    const view = camera(low, 'Oostende', 'Eupen');
    expectInside(view, low, 'Oostende', 20);
    expect(view.zoom).toBeGreaterThan(6.5);
  });
});

describe('between', () => {
  const from = { cx: 0.51, cy: 0.33, zoom: 7 };
  const to = { cx: 0.52, cy: 0.34, zoom: 12 };

  it('starts and ends exactly at the two views', () => {
    expect(between(from, to, 0)).toEqual(from);
    expect(between(from, to, 1)).toEqual(to);
    expect(between(from, { ...to, zoom: 7 }, 0.5).cx).toBeCloseTo(0.515, 10);
  });

  it('the place that is at the same point in both views stays there', () => {
    const at = (view: View, x: number) => (x - view.cx) * 2 ** view.zoom;
    const fixed = (to.cx * 2 ** 12 - from.cx * 2 ** 7) / (2 ** 12 - 2 ** 7);
    expect(at(between(from, to, 0.4), fixed)).toBeCloseTo(at(from, fixed), 8);
  });
});
