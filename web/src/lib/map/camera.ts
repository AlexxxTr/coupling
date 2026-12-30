// Where the map should look for the stations of a page, and the way to get there.
import type { MapEngine } from './engine.ts';
import {
  BELGIUM, fitBelgium, fitBox, limit, SURROUNDINGS, worldAt, type Point, type Size, type View,
} from './view.ts';

/** Between the stations and the top and bottom. */
const PADDING = 48;
/**
 * On the left and right: room for half a name as long as Brussels-South/Brussels-Midi, and for the
 * zoom buttons.
 */
const SIDES = 76;

/** The place itself, or the nearest one that is still on the map. */
function nearest({ x, y }: Point): Point {
  const [first, last] = SURROUNDINGS;
  return { x: Math.min(Math.max(x, first.x), last.x), y: Math.min(Math.max(y, first.y), last.y) };
}

const isSame = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

function isVisible({ x, y }: Point, { cx, cy, zoom }: View, { w, h }: Size): boolean {
  const across = 256 * 2 ** zoom;
  return Math.abs(x - cx) * across < w / 2 && Math.abs(y - cy) * across < h / 2;
}

/**
 * The closest view of the stations along these routes, or of Belgium when there are none. Far
 * abroad the map is empty, so there it only shows in which direction a route goes on. null when a
 * station doesn't exist.
 */
export function cameraFor(
  routes: number[][],
  engine: Pick<MapEngine, 'stations' | 'fit'>,
  size: Size,
): View | null {
  const stations = routes.flat();
  if (stations.length === 0) return fitBelgium(size);
  // In a very low window, the padding may not take all the room.
  const padding = Math.min(PADDING, size.w / 5, size.h / 5);
  const sides = Math.min(SIDES, size.w / 5);
  // Leaving out the extra room at the sides gives the same centre and zoom.
  const inner = { w: size.w - 2 * (sides - padding), h: size.h };

  if (stations.some((station) => !engine.stations[station])) return null;
  const placeOf = (station: number) => {
    const { lon, lat } = engine.stations[station]!;
    return worldAt(lon, lat);
  };
  const places = stations.map(placeOf);
  const isNear = (place?: Point) => !!place && isSame(place, nearest(place));
  if (places.every(isNear)) {
    const view = engine.fit(stations, inner.w, inner.h, padding);
    return view && limit(view);
  }
  if (places.some(isNear)) {
    // Only the first stop abroad gives the direction in which the line leaves the map.
    const counted = routes.flatMap((route) => route
      .map(placeOf)
      .filter((place, i, along) => [place, along[i - 1], along[i + 1]].some(isNear)));
    return fitBox(counted.map(nearest), inner, padding);
  }

  const together = fitBox([...BELGIUM, ...places], inner, padding);
  return places.every((place) => isVisible(place, together, size)) ? together : fitBelgium(size);
}

/**
 * The view after this share (0..1) of a move. A place that is at the same point in both views stays
 * there.
 */
export function between(from: View, to: View, share: number): View {
  if (share <= 0) return from;
  if (share >= 1) return to;
  const zoom = from.zoom + (to.zoom - from.zoom) * share;
  const [start, now, end] = [2 ** -from.zoom, 2 ** -zoom, 2 ** -to.zoom];
  // The centre goes in step with the scale. Without a change of scale, that would divide by zero.
  const moved = Math.abs(to.zoom - from.zoom) < 0.001 ? share : (now - start) / (end - start);
  return {
    cx: from.cx + (to.cx - from.cx) * moved,
    cy: from.cy + (to.cy - from.cy) * moved,
    zoom,
  };
}
