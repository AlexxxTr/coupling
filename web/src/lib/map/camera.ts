// Where the map should look for the stations of a page, and the way to get there.
import type { MapEngine } from './engine.ts';
import {
  BELGIUM_BOX,
  fitBelgium,
  fitPlaces,
  limitView,
  pixelsAcross,
  SURROUNDINGS_BOX,
  worldAt,
  type Size,
  type View,
  type WorldPoint,
} from './view.ts';

/** Between the stations and the top and bottom. */
const PADDING_PX = 48;

/**
 * On the left and right: room for half a name as long as Brussels-South/Brussels-Midi, and for the
 * zoom buttons.
 */
const SIDE_PADDING_PX = 76;

/** Two zooms closer than this are the same. */
const ZOOM_TOLERANCE = 0.001;

/** What the camera needs of the engine. */
export type FittingEngine = Pick<MapEngine, 'stations' | 'fit'>;

/** The place itself, or the nearest one that is still on the map. */
function nearestOnMap({ x, y }: WorldPoint): WorldPoint {
  const [northWest, southEast] = SURROUNDINGS_BOX;

  return {
    x: Math.min(Math.max(x, northWest.x), southEast.x),
    y: Math.min(Math.max(y, northWest.y), southEast.y),
  };
}

function isOnMap(place: WorldPoint): boolean {
  const nearest = nearestOnMap(place);
  return place.x === nearest.x && place.y === nearest.y;
}

function isVisible({ x, y }: WorldPoint, { cx, cy, zoom }: View, { w, h }: Size): boolean {
  const worldWidth = pixelsAcross(zoom);
  return Math.abs(x - cx) * worldWidth < w / 2 && Math.abs(y - cy) * worldWidth < h / 2;
}

/**
 * The closest view of the stations of these legs, or of Belgium when there are none. Far abroad the
 * map is empty, so there it only shows in which direction a route goes on. null when a station
 * doesn't exist.
 */
export function viewOfLegs(
  stationNumbersByLeg: number[][],
  engine: FittingEngine,
  size: Size,
): View | null {
  const stationNumbers = stationNumbersByLeg.flat();
  if (stationNumbers.length === 0) return fitBelgium(size);
  if (stationNumbers.some((stationNumber) => !engine.stations[stationNumber])) return null;

  // In a very low window, the padding may not take all the room.
  const paddingPx = Math.min(PADDING_PX, size.w / 5, size.h / 5);
  const sidePaddingPx = Math.min(SIDE_PADDING_PX, size.w / 5);
  // Leaving out the extra room at the sides gives the same centre and zoom.
  const innerSize = { w: size.w - 2 * (sidePaddingPx - paddingPx), h: size.h };

  const placeOf = (stationNumber: number) => {
    const { lon, lat } = engine.stations[stationNumber]!;
    return worldAt(lon, lat);
  };

  const places = stationNumbers.map(placeOf);

  if (places.every(isOnMap)) {
    const view = engine.fit(stationNumbers, innerSize.w, innerSize.h, paddingPx);
    return view && limitView(view);
  }

  if (places.some(isOnMap)) {
    // Only the first stop abroad gives the direction in which the line leaves the map.
    const placesThatCount = stationNumbersByLeg.flatMap((legStationNumbers) => legStationNumbers
      .map(placeOf)
      .filter((place, i, placesOfLeg) => {
        const neighbours = [placesOfLeg[i - 1], placesOfLeg[i + 1]];
        return isOnMap(place) || neighbours.some((neighbour) => neighbour && isOnMap(neighbour));
      }));

    return fitPlaces(placesThatCount.map(nearestOnMap), innerSize, paddingPx);
  }

  const viewWithBelgium = fitPlaces([...BELGIUM_BOX, ...places], innerSize, paddingPx);
  const showsAll = places.every((place) => isVisible(place, viewWithBelgium, size));

  return showsAll ? viewWithBelgium : fitBelgium(size);
}

/**
 * The view after this share (0..1) of a move. A place that is at the same point in both views stays
 * there.
 */
export function viewBetween(from: View, to: View, share: number): View {
  if (share <= 0) return from;
  if (share >= 1) return to;

  const zoom = from.zoom + (to.zoom - from.zoom) * share;
  const startScale = 2 ** -from.zoom;
  const scale = 2 ** -zoom;
  const endScale = 2 ** -to.zoom;

  // The centre goes in step with the scale. Without a change of scale, that would divide by zero.
  const keepsZoom = Math.abs(to.zoom - from.zoom) < ZOOM_TOLERANCE;
  const centreShare = keepsZoom ? share : (scale - startScale) / (endScale - startScale);

  return {
    cx: from.cx + (to.cx - from.cx) * centreShare,
    cy: from.cy + (to.cy - from.cy) * centreShare,
    zoom,
  };
}
