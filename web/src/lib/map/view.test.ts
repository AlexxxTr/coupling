import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  fitBelgium,
  Gesture,
  limitView,
  moveView,
  wheelZoomChange,
  worldAt,
  type Point,
  type View,
  type WorldPoint,
} from './view.ts';

const SIZE = { w: 880, h: 800 };

const brusselsPlace = worldAt(4.36, 50.85);
const BRUSSELS_VIEW: View = { cx: brusselsPlace.x, cy: brusselsPlace.y, zoom: 11 };

/** Where a place is on the screen, by the engine's formula. */
function pointOf(view: View, place: WorldPoint): Point {
  const worldWidth = 256 * 2 ** view.zoom;

  return {
    x: (place.x - view.cx) * worldWidth + SIZE.w / 2,
    y: (place.y - view.cy) * worldWidth + SIZE.h / 2,
  };
}

/** The box around all tracks and borders in the real map.bin. */
function boxAroundMap() {
  const mapFile = readFileSync(new URL('../../../static/map/map.bin', import.meta.url));
  const bytes = new Uint8Array(mapFile).buffer;

  const [
    edgeCount = 0,
    pointCount = 0,
    stationCount = 0,
    linkCount = 0,
    townCount = 0,
    borderCount = 0,
    borderPointCount = 0,
  ] = new Uint32Array(bytes, 0, 10).slice(3);

  // In words.
  const pointsStartIndex = 10 + edgeCount * 6;

  const borderPointsStartIndex = pointsStartIndex
    + pointCount * 2
    + stationCount * 4
    + linkCount * 3
    + townCount * 3
    + borderCount * 3;

  const floats = new Float32Array(bytes);

  const box = {
    west: Infinity, south: Infinity, east: -Infinity, north: -Infinity,
  };

  const addPoints = (startIndex: number, count: number) => {
    for (let i = startIndex; i < startIndex + count * 2; i += 2) {
      const lon = floats[i]!;
      const lat = floats[i + 1]!;
      box.west = Math.min(box.west, lon);
      box.east = Math.max(box.east, lon);
      box.south = Math.min(box.south, lat);
      box.north = Math.max(box.north, lat);
    }
  };

  addPoints(pointsStartIndex, pointCount);
  addPoints(borderPointsStartIndex, borderPointCount);

  return box;
}

describe('moveView', () => {
  it('zooming at a point keeps that point still', () => {
    const mouse = { x: 700, y: 130 };
    const worldWidth = 256 * 2 ** BRUSSELS_VIEW.zoom;

    const place = {
      x: BRUSSELS_VIEW.cx + (mouse.x - 440) / worldWidth,
      y: BRUSSELS_VIEW.cy + (mouse.y - 400) / worldWidth,
    };

    [10.2, 11.4, 13].forEach((zoom) => {
      const zoomedView = moveView(BRUSSELS_VIEW, SIZE, mouse, mouse, zoom);

      expect(zoomedView.zoom).toBe(zoom);
      expect(pointOf(zoomedView, place).x).toBeCloseTo(mouse.x, 6);
      expect(pointOf(zoomedView, place).y).toBeCloseTo(mouse.y, 6);
    });
  });

  it('dragging takes the place under the finger along', () => {
    const movedView = moveView(BRUSSELS_VIEW, SIZE, { x: 100, y: 100 }, { x: 160, y: 75 });
    const centre = pointOf(movedView, { x: BRUSSELS_VIEW.cx, y: BRUSSELS_VIEW.cy });

    expect(centre.x).toBeCloseTo(440 + 60, 6);
    expect(centre.y).toBeCloseTo(400 - 25, 6);
    expect(movedView.zoom).toBe(11);
  });

  it('zooming further than allowed does not shift the map', () => {
    const closestView = { ...BRUSSELS_VIEW, zoom: 14 };
    const zoomedView = moveView(closestView, SIZE, { x: 10, y: 10 }, { x: 10, y: 10 }, 15);

    expect(zoomedView.zoom).toBe(14);
    expect(zoomedView.cx).toBeCloseTo(closestView.cx, 12);
    expect(zoomedView.cy).toBeCloseTo(closestView.cy, 12);
  });
});

describe('limitView', () => {
  it("the view cannot leave Belgium's surroundings", () => {
    const {
      west, south, east, north,
    } = boxAroundMap();

    const northWestCorner = worldAt(west, north);
    const southEastCorner = worldAt(east, south);

    const northWestView = limitView({ cx: 0, cy: 0, zoom: 3 });
    const southEastView = limitView({ cx: 1, cy: 1, zoom: 20 });

    // Three decimals of a degree in the constants: about 100 metres.
    expect(northWestView.cx).toBeCloseTo(northWestCorner.x, 5);
    expect(northWestView.cy).toBeCloseTo(northWestCorner.y, 5);
    expect(southEastView.cx).toBeCloseTo(southEastCorner.x, 5);
    expect(southEastView.cy).toBeCloseTo(southEastCorner.y, 5);
    expect([northWestView.zoom, southEastView.zoom]).toEqual([6.5, 14]);
  });

  it('leaves a view inside alone', () => {
    expect(limitView(BRUSSELS_VIEW)).toEqual(BRUSSELS_VIEW);
  });

  it('holds for every way to move', () => {
    const farView = moveView(BRUSSELS_VIEW, SIZE, { x: 0, y: 0 }, { x: 1e6, y: 1e6 });

    expect(farView).toEqual(limitView(farView));
  });
});

describe('fitBelgium', () => {
  const corners = [worldAt(2.541, 51.506), worldAt(6.409, 49.496)];

  it.each([{ w: 880, h: 800 }, { w: 390, h: 354 }, { w: 1500, h: 400 }])('shows the whole country in $w x $h', (size) => {
    const view = fitBelgium(size);
    const worldWidth = 256 * 2 ** view.zoom;

    const [northWest, southEast] = corners.map(({ x, y }) => ({
      x: (x - view.cx) * worldWidth + size.w / 2,
      y: (y - view.cy) * worldWidth + size.h / 2,
    })) as [Point, Point];

    const smallestMargin = Math.min(northWest.x, northWest.y);

    expect(smallestMargin).toBeGreaterThanOrEqual(23.9);
    expect(southEast.x).toBeLessThanOrEqual(size.w - 23.9);
    expect(southEast.y).toBeLessThanOrEqual(size.h - 23.9);
    // As large as possible: it touches the margin on one side.
    expect(smallestMargin).toBeLessThan(24.5);
  });

  it('stays a usable view when there is hardly any room', () => {
    expect(fitBelgium({ w: 40, h: 30 }).zoom).toBe(6.5);
  });
});

describe('wheelZoomChange', () => {
  const zoomChangeOf = (deltaY: number, overrides = {}) => wheelZoomChange({
    deltaY, deltaMode: 0, ctrlKey: false, ...overrides,
  }, 800);

  it('up is closer, down is further', () => {
    expect(zoomChangeOf(-100)).toBeGreaterThan(0);
    expect(zoomChangeOf(100)).toBe(-zoomChangeOf(-100));
  });

  it('counts lines and pages as more than pixels', () => {
    expect(zoomChangeOf(-3, { deltaMode: 1 })).toBeCloseTo(zoomChangeOf(-48));
    expect(zoomChangeOf(-0.1, { deltaMode: 2 })).toBeCloseTo(zoomChangeOf(-80));
  });

  it('a pinch on a trackpad, which has small steps, counts more', () => {
    expect(zoomChangeOf(-5, { ctrlKey: true })).toBeGreaterThan(2 * zoomChangeOf(-5));
  });

  it('one event is never more than one level', () => {
    expect(zoomChangeOf(-9999)).toBe(1);
    expect(zoomChangeOf(9999)).toBe(-1);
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
      zoomChange: 0,
    });

    expect(gesture.move(1, { x: 50, y: 50 })).toEqual({
      from: { x: 80, y: 50 },
      to: { x: 50, y: 50 },
      zoomChange: 0,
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
      zoomChange: 1,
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
      zoomChange: 0,
    });

    expect(gesture.up(1)).toBeNull();
  });

  it('fingers on the same spot do not zoom to infinity', () => {
    const gesture = new Gesture();
    gesture.down(1, { x: 100, y: 100 });
    gesture.down(2, { x: 100, y: 100 });

    expect(gesture.move(2, { x: 140, y: 100 })!.zoomChange).toBe(0);
    expect(gesture.move(2, { x: 100, y: 100 })!.zoomChange).toBe(0);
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
