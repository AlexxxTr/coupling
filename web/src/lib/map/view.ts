// What the map shows, and how pointers and the wheel change it. Only arithmetic: no DOM.

/**
 * The centre on the Web Mercator square (0..1 over the whole world), and the zoom: the world is
 * 256·2^zoom px wide.
 */
export interface View { cx: number; cy: number; zoom: number }
/** CSS pixels, from the top left of the map. */
export interface Point { x: number; y: number }
export interface Size { w: number; h: number }
/** The place at `from` goes to `to`, and the zoom changes by `zoom`. */
export interface Move { from: Point; to: Point; zoom: number }

const MIN_ZOOM = 6.5;
const MAX_ZOOM = 14;

export function worldAt(lon: number, lat: number): Point {
  return {
    x: (lon + 180) / 360,
    y: (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2,
  };
}

/**
 * The boxes around the country's border, and around everything in map.bin: [north-west,
 * south-east].
 */
export const BELGIUM = [worldAt(2.541, 51.506), worldAt(6.409, 49.496)] as const;
export const SURROUNDINGS = [worldAt(2.356, 51.633), worldAt(6.618, 49.374)] as const;

/** Between Belgium and the sides, when all of it is shown. */
const MARGIN = 24;

const pixelsAcross = (zoom: number) => 256 * 2 ** zoom;
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/** The nearest view that is allowed. */
export function limit({ cx, cy, zoom }: View): View {
  const [first, last] = SURROUNDINGS;
  return {
    cx: clamp(cx, first.x, last.x),
    cy: clamp(cy, first.y, last.y),
    zoom: clamp(zoom, MIN_ZOOM, MAX_ZOOM),
  };
}

/** Brings the place at `from` to `to`, at another zoom if given. */
export function move(
  view: View,
  { w, h }: Size,
  from: Point,
  to: Point,
  wantedZoom = view.zoom,
): View {
  const zoom = clamp(wantedZoom, MIN_ZOOM, MAX_ZOOM);
  const before = pixelsAcross(view.zoom);
  const after = pixelsAcross(zoom);
  return limit({
    cx: view.cx + (from.x - w / 2) / before - (to.x - w / 2) / after,
    cy: view.cy + (from.y - h / 2) / before - (to.y - h / 2) / after,
    zoom,
  });
}

/** The closest view with all these places at least `padding` from the sides. */
export function fitBox(places: readonly Point[], { w, h }: Size, padding: number): View {
  const [xs, ys] = [places.map(({ x }) => x), places.map(({ y }) => y)];
  const [west, east] = [Math.min(...xs), Math.max(...xs)];
  const [north, south] = [Math.min(...ys), Math.max(...ys)];
  const across = Math.min(
    Math.max(w - 2 * padding, 1) / (east - west),
    Math.max(h - 2 * padding, 1) / (south - north),
  );
  return limit({ cx: (west + east) / 2, cy: (north + south) / 2, zoom: Math.log2(across / 256) });
}

/** All of Belgium, as large as possible. */
export function fitBelgium({ w, h }: Size): View {
  return fitBox(BELGIUM, { w, h }, MARGIN);
}

type Wheel = Pick<WheelEvent, 'deltaY' | 'deltaMode' | 'ctrlKey'>;

/** How many pixels `deltaY` is counted in: a wheel can also turn by lines or by pages. */
function wheelUnit(deltaMode: number, pageHeight: number): number {
  if (deltaMode === 1) return 16;
  return deltaMode === 2 ? pageHeight : 1;
}

/**
 * How much one wheel event zooms. A trackpad pinch arrives as a wheel with ctrlKey, in small steps.
 */
export function wheelZoom({ deltaY, deltaMode, ctrlKey }: Wheel, pageHeight: number): number {
  const pixels = deltaY * wheelUnit(deltaMode, pageHeight);
  return clamp(-pixels * (ctrlKey ? 0.01 : 0.003), -1, 1);
}

/** A press may move this far and still be a tap. */
const TAP_REACH = 6;

/** Follows the mouse button or the fingers that are on the map. */
export class Gesture {
  #pointers = new Map<number, Point>();

  /** Where it was pressed, as long as this can still become a tap. */
  #pressed: Point | null = null;

  down(id: number, at: Point) {
    this.#pressed = this.#pointers.size === 0 ? at : null;
    this.#pointers.set(id, at);
  }

  /** How the map should move along, or null when it shouldn't. */
  move(id: number, at: Point): Move | null {
    if (!this.#pointers.has(id)) return null;
    if (this.#pressed) {
      // The pointer stays where it was, so once this is a drag, the map catches up.
      if (Math.hypot(at.x - this.#pressed.x, at.y - this.#pressed.y) <= TAP_REACH) return null;
      this.#pressed = null;
    }
    const before = this.#grip();
    this.#pointers.set(id, at);
    const after = this.#grip();
    const zoom = before.spread > 0 && after.spread > 0
      ? Math.log2(after.spread / before.spread)
      : 0;
    return { from: before.middle, to: after.middle, zoom };
  }

  /** Where the tap was, or null when it was a drag or a pinch. */
  up(id: number): Point | null {
    const tap = this.#pointers.has(id) ? this.#pressed : null;
    this.cancel(id);
    return tap;
  }

  cancel(id: number) {
    if (this.#pointers.delete(id)) this.#pressed = null;
  }

  /** The middle of the fingers, and how far they are from it on average. */
  #grip() {
    const all = [...this.#pointers.values()];
    const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / all.length;
    const middle = { x: mean(all.map(({ x }) => x)), y: mean(all.map(({ y }) => y)) };
    return { middle, spread: mean(all.map(({ x, y }) => Math.hypot(x - middle.x, y - middle.y))) };
  }
}
