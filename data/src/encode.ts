import type { Border } from './fetch.ts';
import type { LonLat } from './geo.ts';
import type { Edge, Link } from './graph.ts';

/** Station flag: the station has at least one link. */
export const ON_MAP = 1;

export interface MapInput {
  nodeCount: number;
  edges: Edge[];
  stations: { at: LonLat; flags: number; rank: number }[];
  links: Link[];
  towns: { at: LonLat; population: number }[];
  borders: Border[];
}

const MAGIC = 0x434d4150;
const VERSION = 1;
const HEADER_WORDS = 10;

/** Header counts after `nodes`, in file order, with the words each item takes. */
const wordsFor = (
  edges: number,
  points: number,
  stations: number,
  links: number,
  towns: number,
  borders: number,
  borderPoints: number,
) => HEADER_WORDS
  + edges * 6
  + points * 2
  + stations * 4
  + links * 3
  + towns * 3
  + borders * 3
  + borderPoints * 2;

const countPoints = (lines: { points: LonLat[] }[]) => lines
  .reduce((sum, { points }) => sum + points.length, 0);

/** Writes `map.bin`: little-endian 32-bit words, laid out as in the plan's "Shared contracts". */
export function encodeMap(map: MapInput): Uint8Array {
  const {
    nodeCount, edges, stations, links, towns, borders,
  } = map;
  const counts = [
    edges.length,
    countPoints(edges),
    stations.length,
    links.length,
    towns.length,
    borders.length,
    countPoints(borders),
  ] as const;
  const view = new DataView(new ArrayBuffer(wordsFor(...counts) * 4));
  let at = 0;
  /** An unsigned integer below `limit`. */
  const u = (value: number, limit: number, where: string) => {
    if (!Number.isInteger(value) || value < 0 || value >= limit) {
      throw new Error(`${where}: ${value} is not below ${limit}`);
    }
    view.setUint32(at, value, true);
    at += 4;
  };
  const f = (value: number, where: string) => {
    if (!Number.isFinite(value)) throw new Error(`${where}: ${value} is not a number`);
    view.setFloat32(at, value, true);
    at += 4;
  };
  const point = ([lon, lat]: LonLat, where: string) => {
    f(lon, where);
    f(lat, where);
  };
  const U32 = 2 ** 32;
  /** Writes where a line's points start and how many there are. Returns the next line's start. */
  const range = (first: number, { points }: { points: LonLat[] }, where: string) => {
    if (points.length < 2) throw new Error(`${where}: a line needs two points`);
    u(first, U32, where);
    u(points.length, U32, where);
    return first + points.length;
  };

  [MAGIC, VERSION, nodeCount, ...counts].forEach((value) => u(value, U32, 'header'));
  let first = 0;
  edges.forEach((edge, i) => {
    const where = `edge ${i}`;
    u(edge.from, nodeCount, where);
    u(edge.to, nodeCount, where);
    u(edge.flags, U32, where);
    f(edge.lengthM, where);
    first = range(first, edge, where);
  });
  edges.forEach(({ points }, i) => points.forEach((p) => point(p, `edge ${i}`)));
  stations.forEach((station, i) => {
    const where = `station ${i}`;
    point(station.at, where);
    u(station.flags, U32, where);
    f(station.rank, where);
  });
  links.forEach((link, i) => {
    const where = `link ${i}`;
    u(link.station, stations.length, where);
    u(link.node, nodeCount, where);
    f(link.lengthM, where);
  });
  towns.forEach((town, i) => {
    point(town.at, `town ${i}`);
    f(town.population, `town ${i}`);
  });
  first = 0;
  borders.forEach((border, i) => {
    u(border.kind, 3, `border ${i}`);
    first = range(first, border, `border ${i}`);
  });
  borders.forEach(({ points }, i) => points.forEach((p) => point(p, `border ${i}`)));
  return new Uint8Array(view.buffer);
}

/** Reads `map.bin` back. Numbers come back as 32-bit floats, so slightly rounded. */
export function decodeMap(bytes: Uint8Array): MapInput {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < HEADER_WORDS * 4) {
    throw new Error(`map.bin has a wrong length: ${bytes.length} bytes is less than its header`);
  }
  let at = 0;
  const u = () => {
    const value = view.getUint32(at, true);
    at += 4;
    return value;
  };
  const f = () => {
    const value = view.getFloat32(at, true);
    at += 4;
    return value;
  };
  const point = (): LonLat => [f(), f()];
  const list = <T>(count: number, read: () => T): T[] => Array.from({ length: count }, read);

  const magic = u();
  if (magic !== MAGIC) throw new Error(`Not a map file: wrong magic 0x${magic.toString(16)}`);
  const version = u();
  if (version !== VERSION) throw new Error(`map.bin has version ${version}, expected ${VERSION}`);
  const nodeCount = u();
  const counts = [u(), u(), u(), u(), u(), u(), u()] as const;
  const expected = wordsFor(...counts) * 4;
  if (bytes.length !== expected) {
    throw new Error(`map.bin has a wrong length: ${bytes.length} bytes, expected ${expected}`);
  }
  const [
    edgeCount,
    pointCount,
    stationCount,
    linkCount,
    townCount,
    borderCount,
    borderPointCount,
  ] = counts;

  const index = (limit: number, what: string) => {
    const value = u();
    if (value >= limit) throw new Error(`map.bin points to ${what} ${value} of ${limit}`);
    return value;
  };
  const pointRange = (total: number) => {
    const [first, count] = [u(), u()];
    if (first + count > total) {
      throw new Error(`map.bin has a line that ends at point ${first + count} of ${total}`);
    }
    return [first, first + count] as const;
  };

  const edgeRows = list(edgeCount, () => ({
    from: index(nodeCount, 'node'),
    to: index(nodeCount, 'node'),
    flags: u(),
    lengthM: f(),
    range: pointRange(pointCount),
  }));
  const points = list(pointCount, point);
  const stations = list(stationCount, () => ({ at: point(), flags: u(), rank: f() }));
  const links = list(linkCount, () => ({
    station: index(stationCount, 'station'),
    node: index(nodeCount, 'node'),
    lengthM: f(),
  }));
  const towns = list(townCount, () => ({ at: point(), population: f() }));
  const borderRows = list(borderCount, () => ({
    kind: index(3, 'border kind') as Border['kind'],
    range: pointRange(borderPointCount),
  }));
  const borderPoints = list(borderPointCount, point);
  return {
    nodeCount,
    edges: edgeRows.map(({ range, ...edge }) => ({ ...edge, points: points.slice(...range) })),
    stations,
    links,
    towns,
    borders: borderRows.map(({ kind, range }) => ({ kind, points: borderPoints.slice(...range) })),
  };
}
