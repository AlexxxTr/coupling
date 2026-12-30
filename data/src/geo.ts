/** Longitude, latitude in degrees. */
export type LonLat = [number, number];
/** A closed line: the last point equals the first. Holes and exclaves are separate rings. */
export type Ring = LonLat[];

const EARTH_M = 6371008.8;
const RAD = Math.PI / 180;

export function haversine(a: LonLat, b: LonLat): number {
  const s = Math.sin(((b[1] - a[1]) * RAD) / 2);
  const t = Math.sin(((b[0] - a[0]) * RAD) / 2);
  const chord = s * s + Math.cos(a[1] * RAD) * Math.cos(b[1] * RAD) * t * t;
  return 2 * EARTH_M * Math.asin(Math.sqrt(chord));
}

export function lineLength(points: LonLat[]): number {
  let sum = 0;
  for (let i = 1; i < points.length; i += 1) sum += haversine(points[i - 1]!, points[i]!);
  return sum;
}

/**
 * The point on segment a–b closest to p. `t` runs from 0 at a to 1 at b. Flat-earth maths, fine up
 * to ~50 km.
 */
export function closestOnSegment(
  p: LonLat,
  a: LonLat,
  b: LonLat,
): { t: number; distM: number } {
  const y1 = RAD * EARTH_M;
  const x1 = y1 * Math.cos(p[1] * RAD);
  const ax = (a[0] - p[0]) * x1;
  const ay = (a[1] - p[1]) * y1;
  const dx = (b[0] - a[0]) * x1;
  const dy = (b[1] - a[1]) * y1;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2));
  return { t, distM: Math.hypot(ax + t * dx, ay + t * dy) };
}

/** Even-odd rule over all rings together, so holes count as outside. */
export function isInside(p: LonLat, rings: Ring[]): boolean {
  let inside = false;
  rings.forEach((ring) => {
    for (let i = 1; i < ring.length; i += 1) {
      const a = ring[i - 1]!;
      const b = ring[i]!;
      if (a[1] > p[1] !== b[1] > p[1]
        && p[0] < a[0] + ((p[1] - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) inside = !inside;
    }
  });
  return inside;
}

export function isWithin(p: LonLat, rings: Ring[], marginM: number): boolean {
  if (isInside(p, rings)) return true;
  const latPad = (marginM / 111_000) * 1.01;
  const south = p[1] - latPad;
  const north = p[1] + latPad;
  return rings.some((ring) => {
    for (let i = 1; i < ring.length; i += 1) {
      const a = ring[i - 1]!;
      const b = ring[i]!;
      // Skips segments clearly too far north or south, for speed.
      const mayBeClose = Math.max(a[1], b[1]) >= south && Math.min(a[1], b[1]) <= north;
      if (mayBeClose && closestOnSegment(p, a, b).distM <= marginM) return true;
    }
    return false;
  });
}

/** Douglas–Peucker. Both end points stay, also when they are the same point. */
export function simplify(points: LonLat[], toleranceM: number): LonLat[] {
  const keep = new Set([0, points.length - 1]);
  const todo: [number, number][] = [[0, points.length - 1]];
  for (let range = todo.pop(); range; range = todo.pop()) {
    const [first, last] = range;
    let worst = -1;
    let worstM = toleranceM;
    for (let i = first + 1; i < last; i += 1) {
      const { distM } = closestOnSegment(points[i]!, points[first]!, points[last]!);
      if (distM > worstM) [worst, worstM] = [i, distM];
    }
    if (worst >= 0) {
      keep.add(worst);
      todo.push([first, worst], [worst, last]);
    }
  }
  return points.filter((_, i) => keep.has(i));
}
