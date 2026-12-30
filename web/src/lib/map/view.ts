// What the map shows, and how pointers and the wheel change it. Only arithmetic: no DOM.

/**
 * The centre on the Web Mercator square (0..1 over the whole world), and the zoom: the world is
 * 256·2^zoom px wide.
 */
export interface View { cx: number; cy: number; zoom: number }

/** A place on that square. */
export interface WorldPoint { x: number; y: number }

/** CSS pixels, from the top left of the map. */
export interface Point { x: number; y: number }

export interface Size { w: number; h: number }

/** The place at `from` goes to `to`, and the zoom goes up by `zoomChange`. */
export interface Move { from: Point; to: Point; zoomChange: number }

const MIN_ZOOM = 6.5;
const MAX_ZOOM = 14;

export function worldAt(lon: number, lat: number): WorldPoint {
  return {
    x: (lon + 180) / 360,
    y: (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2,
  };
}

/**
 * The boxes around the country's border, and around everything in map.bin: [north-west,
 * south-east].
 */
export const BELGIUM_BOX = [worldAt(2.541, 51.506), worldAt(6.409, 49.496)] as const;
export const SURROUNDINGS_BOX = [worldAt(2.356, 51.633), worldAt(6.618, 49.374)] as const;

/** Between Belgium and the sides, when all of it is shown. */
const MARGIN_PX = 24;

/** How wide the whole world is. */
export const pixelsAcross = (zoom: number) => 256 * 2 ** zoom;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/** The nearest view that is allowed. */
export function limitView({ cx, cy, zoom }: View): View {
  const [northWest, southEast] = SURROUNDINGS_BOX;

  return {
    cx: clamp(cx, northWest.x, southEast.x),
    cy: clamp(cy, northWest.y, southEast.y),
    zoom: clamp(zoom, MIN_ZOOM, MAX_ZOOM),
  };
}

/** Brings the place at `from` to `to`, at another zoom if given. */
export function moveView(
  view: View,
  { w, h }: Size,
  from: Point,
  to: Point,
  wantedZoom = view.zoom,
): View {
  const zoom = clamp(wantedZoom, MIN_ZOOM, MAX_ZOOM);
  const oldWorldWidth = pixelsAcross(view.zoom);
  const newWorldWidth = pixelsAcross(zoom);

  return limitView({
    cx: view.cx + (from.x - w / 2) / oldWorldWidth - (to.x - w / 2) / newWorldWidth,
    cy: view.cy + (from.y - h / 2) / oldWorldWidth - (to.y - h / 2) / newWorldWidth,
    zoom,
  });
}

/** The closest view with all these places at least `paddingPx` from the sides. */
export function fitPlaces(places: readonly WorldPoint[], { w, h }: Size, paddingPx: number): View {
  const allX = places.map(({ x }) => x);
  const allY = places.map(({ y }) => y);
  const [west, east] = [Math.min(...allX), Math.max(...allX)];
  const [north, south] = [Math.min(...allY), Math.max(...allY)];

  const worldWidth = Math.min(
    Math.max(w - 2 * paddingPx, 1) / (east - west),
    Math.max(h - 2 * paddingPx, 1) / (south - north),
  );

  return limitView({
    cx: (west + east) / 2,
    cy: (north + south) / 2,
    zoom: Math.log2(worldWidth / pixelsAcross(0)),
  });
}

/** All of Belgium, as large as possible. */
export function fitBelgium(size: Size): View {
  return fitPlaces(BELGIUM_BOX, size, MARGIN_PX);
}

type WheelTurn = Pick<WheelEvent, 'deltaY' | 'deltaMode' | 'ctrlKey'>;

/** How much one pixel of the wheel zooms. */
const ZOOM_PER_WHEEL_PIXEL = 0.003;
const ZOOM_PER_PINCH_PIXEL = 0.01;

/** The size of what `deltaY` counts: a wheel can also turn by lines or by pages. */
function wheelUnitPx(deltaMode: number, pageHeight: number): number {
  if (deltaMode === 1) return 16;
  if (deltaMode === 2) return pageHeight;

  return 1;
}

/**
 * How much one wheel event zooms. A trackpad pinch arrives as a wheel with ctrlKey, in small steps.
 */
export function wheelZoomChange(
  { deltaY, deltaMode, ctrlKey }: WheelTurn,
  pageHeight: number,
): number {
  const deltaPx = deltaY * wheelUnitPx(deltaMode, pageHeight);
  const zoomPerPixel = ctrlKey ? ZOOM_PER_PINCH_PIXEL : ZOOM_PER_WHEEL_PIXEL;

  return clamp(-deltaPx * zoomPerPixel, -1, 1);
}

/** A press may move this far and still be a tap. */
const TAP_REACH_PX = 6;

/** Follows the mouse button or the fingers that are on the map. */
export class Gesture {
  #pointers = new Map<number, Point>();

  /** Where it was pressed, as long as this can still become a tap. */
  #tapPoint: Point | null = null;

  down(pointerId: number, point: Point) {
    this.#tapPoint = this.#pointers.size === 0 ? point : null;
    this.#pointers.set(pointerId, point);
  }

  /** How the map should move along, or null when it shouldn't. */
  move(pointerId: number, point: Point): Move | null {
    if (!this.#pointers.has(pointerId)) return null;

    if (this.#tapPoint) {
      // The pointer stays where it was, so once this is a drag, the map catches up.
      const distancePx = Math.hypot(point.x - this.#tapPoint.x, point.y - this.#tapPoint.y);
      if (distancePx <= TAP_REACH_PX) return null;

      this.#tapPoint = null;
    }

    const before = this.#grip();
    this.#pointers.set(pointerId, point);
    const after = this.#grip();
    const isPinch = before.spread > 0 && after.spread > 0;
    const zoomChange = isPinch ? Math.log2(after.spread / before.spread) : 0;

    return { from: before.middle, to: after.middle, zoomChange };
  }

  /** Where the tap was, or null when it was a drag or a pinch. */
  up(pointerId: number): Point | null {
    const tapPoint = this.#pointers.has(pointerId) ? this.#tapPoint : null;
    this.cancel(pointerId);

    return tapPoint;
  }

  cancel(pointerId: number) {
    if (this.#pointers.delete(pointerId)) this.#tapPoint = null;
  }

  /** The middle of the fingers, and how far they are from it on average. */
  #grip(): { middle: Point; spread: number } {
    const points = [...this.#pointers.values()];

    const average = (values: number[]) => (
      values.reduce((sum, value) => sum + value, 0) / values.length
    );

    const middle = {
      x: average(points.map(({ x }) => x)),
      y: average(points.map(({ y }) => y)),
    };

    const distances = points.map(({ x, y }) => Math.hypot(x - middle.x, y - middle.y));

    return { middle, spread: average(distances) };
  }
}
