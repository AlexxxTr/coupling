import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  fitBelgium, Gesture, limit, move, wheelZoom, worldAt, type Point, type View,
} from './view.ts';

const SIZE = { w: 880, h: 800 };
function at(lon: number, lat: number) {
  const { x, y } = worldAt(lon, lat);
  return { cx: x, cy: y };
}

const BRUSSELS: View = { ...at(4.36, 50.85), zoom: 11 };

/** Where a place is on the screen, by the engine's formula. */
function pixel(view: View, place: Point): Point {
  const scale = 256 * 2 ** view.zoom;
  return {
    x: (place.x - view.cx) * scale + SIZE.w / 2,
    y: (place.y - view.cy) * scale + SIZE.h / 2,
  };
}

/** The box around all tracks and borders in the real map.bin. */
function dataBox() {
  const file = readFileSync(new URL('../../../static/map/map.bin', import.meta.url));
  const bytes = new Uint8Array(file).buffer;
  const [
    edges = 0,
    points = 0,
    stations = 0,
    links = 0,
    towns = 0,
    borders = 0,
    borderPoints = 0,
  ] = new Uint32Array(bytes, 0, 10).slice(3);
  const floats = new Float32Array(bytes);
  const pointsAt = 10 + edges * 6;
  const borderPointsAt = pointsAt + points * 2 + stations * 4 + links * 3 + towns * 3 + borders * 3;
  const box = {
    west: Infinity, south: Infinity, east: -Infinity, north: -Infinity,
  };
  ([[pointsAt, points], [borderPointsAt, borderPoints]] as const).forEach(([start, count]) => {
    for (let i = start; i < start + count * 2; i += 2) {
      box.west = Math.min(box.west, floats[i]!);
      box.east = Math.max(box.east, floats[i]!);
      box.south = Math.min(box.south, floats[i + 1]!);
      box.north = Math.max(box.north, floats[i + 1]!);
    }
  });
  return box;
}

describe('move', () => {
  it('zooming at a point keeps that point still', () => {
    const mouse = { x: 700, y: 130 };
    const scale = 256 * 2 ** BRUSSELS.zoom;
    const place = {
      x: BRUSSELS.cx + (mouse.x - 440) / scale,
      y: BRUSSELS.cy + (mouse.y - 400) / scale,
    };
    [10.2, 11.4, 13].forEach((zoom) => {
      const zoomed = move(BRUSSELS, SIZE, mouse, mouse, zoom);
      expect(zoomed.zoom).toBe(zoom);
      expect(pixel(zoomed, place).x).toBeCloseTo(mouse.x, 6);
      expect(pixel(zoomed, place).y).toBeCloseTo(mouse.y, 6);
    });
  });

  it('dragging takes the place under the finger along', () => {
    const moved = move(BRUSSELS, SIZE, { x: 100, y: 100 }, { x: 160, y: 75 });
    const centre = pixel(moved, { x: BRUSSELS.cx, y: BRUSSELS.cy });
    expect(centre.x).toBeCloseTo(440 + 60, 6);
    expect(centre.y).toBeCloseTo(400 - 25, 6);
    expect(moved.zoom).toBe(11);
  });

  it('zooming further than allowed does not shift the map', () => {
    const closest = { ...BRUSSELS, zoom: 14 };
    const still = move(closest, SIZE, { x: 10, y: 10 }, { x: 10, y: 10 }, 15);
    expect(still.zoom).toBe(14);
    expect(still.cx).toBeCloseTo(closest.cx, 12);
    expect(still.cy).toBeCloseTo(closest.cy, 12);
  });
});

describe('limit', () => {
  it("the view cannot leave Belgium's surroundings", () => {
    const {
      west, south, east, north,
    } = dataBox();
    const [first, last] = [worldAt(west, north), worldAt(east, south)];
    const northWest = limit({ cx: 0, cy: 0, zoom: 3 });
    const southEast = limit({ cx: 1, cy: 1, zoom: 20 });
    // Three decimals of a degree in the constants: about 100 metres.
    expect(northWest.cx).toBeCloseTo(first.x, 5);
    expect(northWest.cy).toBeCloseTo(first.y, 5);
    expect(southEast.cx).toBeCloseTo(last.x, 5);
    expect(southEast.cy).toBeCloseTo(last.y, 5);
    expect([northWest.zoom, southEast.zoom]).toEqual([6.5, 14]);
  });

  it('leaves a view inside alone', () => expect(limit(BRUSSELS)).toEqual(BRUSSELS));

  it('holds for every way to move', () => {
    const far = move(BRUSSELS, SIZE, { x: 0, y: 0 }, { x: 1e6, y: 1e6 });
    expect(far).toEqual(limit(far));
  });
});

describe('fitBelgium', () => {
  const corners = [worldAt(2.541, 51.506), worldAt(6.409, 49.496)];

  it.each([{ w: 880, h: 800 }, { w: 390, h: 354 }, { w: 1500, h: 400 }])('shows the whole country in $w x $h', (size) => {
    const view = fitBelgium(size);
    const scale = 256 * 2 ** view.zoom;
    const [a, b] = corners.map(({ x, y }) => ({
      x: (x - view.cx) * scale + size.w / 2,
      y: (y - view.cy) * scale + size.h / 2,
    })) as [Point, Point];
    expect(Math.min(a.x, a.y)).toBeGreaterThanOrEqual(23.9);
    expect(b.x).toBeLessThanOrEqual(size.w - 23.9);
    expect(b.y).toBeLessThanOrEqual(size.h - 23.9);
    // As large as possible: it touches the margin on one side.
    expect(Math.min(a.x, a.y)).toBeLessThan(24.5);
  });

  it('stays a usable view when there is hardly any room', () => {
    expect(fitBelgium({ w: 40, h: 30 }).zoom).toBe(6.5);
  });
});

describe('wheelZoom', () => {
  const wheel = (deltaY: number, more = {}) => wheelZoom({
    deltaY, deltaMode: 0, ctrlKey: false, ...more,
  }, 800);

  it('up is closer, down is further', () => {
    expect(wheel(-100)).toBeGreaterThan(0);
    expect(wheel(100)).toBe(-wheel(-100));
  });

  it('counts lines and pages as more than pixels', () => {
    expect(wheel(-3, { deltaMode: 1 })).toBeCloseTo(wheel(-48));
    expect(wheel(-0.1, { deltaMode: 2 })).toBeCloseTo(wheel(-80));
  });

  it('a pinch on a trackpad, which has small steps, counts more', () => {
    expect(wheel(-5, { ctrlKey: true })).toBeGreaterThan(2 * wheel(-5));
  });

  it('one event is never more than one level', () => {
    expect(wheel(-9999)).toBe(1);
    expect(wheel(9999)).toBe(-1);
  });
});

describe('Gesture', () => {
  it('a press that hardly moves is a tap', () => {
    const gesture = new Gesture();
    gesture.down(1, { x: 50, y: 50 });
    expect(gesture.move(1, { x: 52, y: 51 })).toBeNull();
    expect(gesture.up(1)).toEqual({ x: 50, y: 50 });
  });

  it('a drag moves the map by the whole distance and is not a tap, even back where it began', () => {
    const gesture = new Gesture();
    gesture.down(1, { x: 50, y: 50 });
    expect(gesture.move(1, { x: 53, y: 50 })).toBeNull();
    expect(gesture.move(1, { x: 80, y: 50 })).toEqual({
      from: { x: 50, y: 50 },
      to: { x: 80, y: 50 },
      zoom: 0,
    });
    expect(gesture.move(1, { x: 50, y: 50 })).toEqual({
      from: { x: 80, y: 50 },
      to: { x: 50, y: 50 },
      zoom: 0,
    });
    expect(gesture.up(1)).toBeNull();
  });

  it('two fingers zoom by their distance and move the map with their middle', () => {
    const gesture = new Gesture();
    gesture.down(1, { x: 100, y: 100 });
    gesture.down(2, { x: 200, y: 100 });
    expect(gesture.move(2, { x: 300, y: 100 })).toEqual({
      from: { x: 150, y: 100 },
      to: { x: 200, y: 100 },
      zoom: 1,
    });
  });

  it('after a pinch, the finger that is left drags on without a jump and is not a tap', () => {
    const gesture = new Gesture();
    gesture.down(1, { x: 100, y: 100 });
    gesture.down(2, { x: 200, y: 100 });
    expect(gesture.up(2)).toBeNull();
    expect(gesture.move(1, { x: 101, y: 100 })).toEqual({
      from: { x: 100, y: 100 },
      to: { x: 101, y: 100 },
      zoom: 0,
    });
    expect(gesture.up(1)).toBeNull();
  });

  it('fingers on the same spot do not zoom to infinity', () => {
    const gesture = new Gesture();
    gesture.down(1, { x: 100, y: 100 });
    gesture.down(2, { x: 100, y: 100 });
    expect(gesture.move(2, { x: 140, y: 100 })!.zoom).toBe(0);
    expect(gesture.move(2, { x: 100, y: 100 })!.zoom).toBe(0);
  });

  it('a press that the browser takes over is not a tap, and unknown pointers do nothing', () => {
    const gesture = new Gesture();
    gesture.down(1, { x: 50, y: 50 });
    gesture.cancel(1);
    expect(gesture.up(1)).toBeNull();
    expect(gesture.move(1, { x: 90, y: 90 })).toBeNull();
    gesture.down(2, { x: 10, y: 10 });
    expect(gesture.up(2)).toEqual({ x: 10, y: 10 });
  });
});
