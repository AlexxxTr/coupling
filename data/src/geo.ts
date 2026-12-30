/** Longitude, latitude in degrees. */
export type LonLat = [longitude: number, latitude: number];

/** A closed line: the last point equals the first. Holes and exclaves are separate rings. */
export type Ring = LonLat[];

const EARTH_RADIUS_M = 6371008.8;
const RADIANS_PER_DEGREE = Math.PI / 180;

/** Rounded down, so that a margin in degrees never comes out too small. */
const METRES_PER_DEGREE_OF_LATITUDE = 111_000;

/** In a straight line over the earth's surface (the haversine formula). */
export function distanceInMetres(from: LonLat, to: LonLat): number {
  const [fromLon, fromLat] = from;
  const [toLon, toLat] = to;
  const sinHalfLat = Math.sin(((toLat - fromLat) * RADIANS_PER_DEGREE) / 2);
  const sinHalfLon = Math.sin(((toLon - fromLon) * RADIANS_PER_DEGREE) / 2);
  const cosProduct = Math.cos(fromLat * RADIANS_PER_DEGREE) * Math.cos(toLat * RADIANS_PER_DEGREE);
  const haversine = sinHalfLat * sinHalfLat + cosProduct * sinHalfLon * sinHalfLon;

  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(haversine));
}

export function lengthInMetres(line: LonLat[]): number {
  let lengthM = 0;
  for (let i = 1; i < line.length; i += 1) lengthM += distanceInMetres(line[i - 1]!, line[i]!);

  return lengthM;
}

/** The point of a segment that is closest to some position. */
export interface ClosestPoint {
  /** Where it is along the segment: from 0 at the start to 1 at the end. */
  share: number;
  /** From the position to this point. */
  distanceM: number;
}

/** Treats the earth as flat, which is fine up to about 50 km. */
export function closestOnSegment(position: LonLat, start: LonLat, end: LonLat): ClosestPoint {
  const metresPerLatDegree = RADIANS_PER_DEGREE * EARTH_RADIUS_M;
  const metresPerLonDegree = metresPerLatDegree * Math.cos(position[1] * RADIANS_PER_DEGREE);

  // In metres, with the position at 0, 0.
  const startX = (start[0] - position[0]) * metresPerLonDegree;
  const startY = (start[1] - position[1]) * metresPerLatDegree;
  const segmentX = (end[0] - start[0]) * metresPerLonDegree;
  const segmentY = (end[1] - start[1]) * metresPerLatDegree;

  const lengthSquared = segmentX * segmentX + segmentY * segmentY;
  const shareOnLine = -(startX * segmentX + startY * segmentY) / lengthSquared;
  const share = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, shareOnLine));

  return {
    share,
    distanceM: Math.hypot(startX + share * segmentX, startY + share * segmentY),
  };
}

/** Whether a line from the position to the east crosses the segment between these two points. */
function crossesToTheEast(position: LonLat, start: LonLat, end: LonLat): boolean {
  // By index: taking the pairs apart makes building the map take more than twice as long.
  const lat = position[1];
  const isStartNorth = start[1] > lat;
  const isEndNorth = end[1] > lat;
  if (isStartNorth === isEndNorth) return false;

  const shareAtLat = (lat - start[1]) / (end[1] - start[1]);
  return position[0] < start[0] + shareAtLat * (end[0] - start[0]);
}

/** Even-odd rule over all rings together, so holes count as outside. */
export function isInside(position: LonLat, rings: Ring[]): boolean {
  let isInsideSoFar = false;

  rings.forEach((ring) => {
    for (let i = 1; i < ring.length; i += 1) {
      if (crossesToTheEast(position, ring[i - 1]!, ring[i]!)) isInsideSoFar = !isInsideSoFar;
    }
  });

  return isInsideSoFar;
}

/** Whether a position is inside the rings, or at most `marginM` outside them. */
export function isInsideOrNear(position: LonLat, rings: Ring[], marginM: number): boolean {
  if (isInside(position, rings)) return true;

  const marginInDegrees = (marginM / METRES_PER_DEGREE_OF_LATITUDE) * 1.01;
  const south = position[1] - marginInDegrees;
  const north = position[1] + marginInDegrees;

  return rings.some((ring) => {
    for (let i = 1; i < ring.length; i += 1) {
      const start = ring[i - 1]!;
      const end = ring[i]!;

      // Skips segments clearly too far north or south, for speed.
      const mayBeNear = Math.max(start[1], end[1]) >= south && Math.min(start[1], end[1]) <= north;
      if (mayBeNear && closestOnSegment(position, start, end).distanceM <= marginM) return true;
    }

    return false;
  });
}

/**
 * Leaves out points that are at most `toleranceM` from the line without them (Douglas–Peucker).
 * Both end points stay, also when they are the same point.
 */
export function simplify(line: LonLat[], toleranceM: number): LonLat[] {
  const lastIndex = line.length - 1;
  const keptIndexes = new Set([0, lastIndex]);
  const partsToCheck: [firstIndex: number, lastIndex: number][] = [[0, lastIndex]];

  for (let part = partsToCheck.pop(); part; part = partsToCheck.pop()) {
    const [partStartIndex, partEndIndex] = part;
    let furthestIndex = -1;
    let furthestM = toleranceM;

    for (let i = partStartIndex + 1; i < partEndIndex; i += 1) {
      const { distanceM } = closestOnSegment(line[i]!, line[partStartIndex]!, line[partEndIndex]!);

      if (distanceM > furthestM) {
        furthestIndex = i;
        furthestM = distanceM;
      }
    }

    if (furthestIndex >= 0) {
      keptIndexes.add(furthestIndex);
      partsToCheck.push([partStartIndex, furthestIndex], [furthestIndex, partEndIndex]);
    }
  }

  return line.filter((_, i) => keptIndexes.has(i));
}
