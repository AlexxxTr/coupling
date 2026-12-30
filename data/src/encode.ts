import type { Border } from './fetch.ts';
import type { LonLat } from './geo.ts';
import type { Edge, Link } from './graph.ts';

/** Station flag: the station has at least one link. */
export const ON_MAP = 1;

export interface MapInput {
  nodeCount: number;
  edges: Edge[];
  stations: { position: LonLat; flags: number; rank: number }[];
  links: Link[];
  towns: { position: LonLat; population: number }[];
  borders: Border[];
}

const MAGIC = 0x434d4150;
const VERSION = 1;
const HEADER_WORDS = 10;
const BYTES_PER_WORD = 4;
const BORDER_KIND_COUNT = 3;

/** Every number that fits in 32 bits is below this. */
const U32_LIMIT = 2 ** 32;

/**
 * The size of the whole file, in words. The counts are those in the header after `nodes`, in that
 * order.
 */
const countFileWords = (
  edgeCount: number,
  pointCount: number,
  stationCount: number,
  linkCount: number,
  townCount: number,
  borderCount: number,
  borderPointCount: number,
) => HEADER_WORDS
  + edgeCount * 6
  + pointCount * 2
  + stationCount * 4
  + linkCount * 3
  + townCount * 3
  + borderCount * 3
  + borderPointCount * 2;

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

  const file = new DataView(new ArrayBuffer(countFileWords(...counts) * BYTES_PER_WORD));
  let byteOffset = 0;

  // Each of these writes at the end of what is there. `item` is for the message when it can't.

  const writeUnsigned = (value: number, limit: number, item: string) => {
    if (!Number.isInteger(value) || value < 0 || value >= limit) {
      throw new Error(`${item}: ${value} is not below ${limit}`);
    }

    file.setUint32(byteOffset, value, true);
    byteOffset += BYTES_PER_WORD;
  };

  const writeFloat = (value: number, item: string) => {
    if (!Number.isFinite(value)) throw new Error(`${item}: ${value} is not a number`);

    file.setFloat32(byteOffset, value, true);
    byteOffset += BYTES_PER_WORD;
  };

  const writePosition = ([lon, lat]: LonLat, item: string) => {
    writeFloat(lon, item);
    writeFloat(lat, item);
  };

  /** Says for each line where its points are in the section that `writePoints` fills. */
  const createRangeWriter = () => {
    let firstPointIndex = 0;

    return ({ points }: { points: LonLat[] }, item: string) => {
      if (points.length < 2) throw new Error(`${item}: a line needs two points`);

      writeUnsigned(firstPointIndex, U32_LIMIT, item);
      writeUnsigned(points.length, U32_LIMIT, item);
      firstPointIndex += points.length;
    };
  };

  const writePoints = (lines: { points: LonLat[] }[], itemName: string) => {
    lines.forEach(({ points }, i) => {
      points.forEach((point) => writePosition(point, `${itemName} ${i}`));
    });
  };

  [MAGIC, VERSION, nodeCount, ...counts].forEach((value) => {
    writeUnsigned(value, U32_LIMIT, 'header');
  });

  const writeEdgeRange = createRangeWriter();

  edges.forEach((edge, i) => {
    const item = `edge ${i}`;
    writeUnsigned(edge.fromNodeNumber, nodeCount, item);
    writeUnsigned(edge.toNodeNumber, nodeCount, item);
    writeUnsigned(edge.flags, U32_LIMIT, item);
    writeFloat(edge.lengthM, item);
    writeEdgeRange(edge, item);
  });

  writePoints(edges, 'edge');

  stations.forEach((station, i) => {
    const item = `station ${i}`;
    writePosition(station.position, item);
    writeUnsigned(station.flags, U32_LIMIT, item);
    writeFloat(station.rank, item);
  });

  links.forEach((link, i) => {
    const item = `link ${i}`;
    writeUnsigned(link.stationNumber, stations.length, item);
    writeUnsigned(link.nodeNumber, nodeCount, item);
    writeFloat(link.lengthM, item);
  });

  towns.forEach((town, i) => {
    const item = `town ${i}`;
    writePosition(town.position, item);
    writeFloat(town.population, item);
  });

  const writeBorderRange = createRangeWriter();

  borders.forEach((border, i) => {
    const item = `border ${i}`;
    writeUnsigned(border.kind, BORDER_KIND_COUNT, item);
    writeBorderRange(border, item);
  });

  writePoints(borders, 'border');

  return new Uint8Array(file.buffer);
}

/** Reads `map.bin` back. Numbers come back as 32-bit floats, so slightly rounded. */
export function decodeMap(bytes: Uint8Array): MapInput {
  if (bytes.length < HEADER_WORDS * BYTES_PER_WORD) {
    throw new Error(`map.bin has a wrong length: ${bytes.length} bytes is less than its header`);
  }

  const file = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let byteOffset = 0;

  // Each of these reads what comes next in the file.

  const readUnsigned = () => {
    const value = file.getUint32(byteOffset, true);
    byteOffset += BYTES_PER_WORD;

    return value;
  };

  const readFloat = () => {
    const value = file.getFloat32(byteOffset, true);
    byteOffset += BYTES_PER_WORD;

    return value;
  };

  const readPosition = (): LonLat => [readFloat(), readFloat()];

  const readIndex = (limit: number, itemName: string) => {
    const index = readUnsigned();
    if (index >= limit) throw new Error(`map.bin points to ${itemName} ${index} of ${limit}`);

    return index;
  };

  /** Where a line's points start and end, as arguments for `slice`. */
  const readPointRange = (totalPointCount: number) => {
    const startIndex = readUnsigned();
    const endIndex = startIndex + readUnsigned();

    if (endIndex > totalPointCount) {
      throw new Error(`map.bin has a line that ends at point ${endIndex} of ${totalPointCount}`);
    }

    return [startIndex, endIndex] as const;
  };

  const readList = <T>(count: number, readItem: () => T): T[] => (
    Array.from({ length: count }, readItem)
  );

  const magic = readUnsigned();
  if (magic !== MAGIC) throw new Error(`Not a map file: wrong magic 0x${magic.toString(16)}`);

  const version = readUnsigned();
  if (version !== VERSION) throw new Error(`map.bin has version ${version}, expected ${VERSION}`);

  const nodeCount = readUnsigned();

  const counts = [
    readUnsigned(),
    readUnsigned(),
    readUnsigned(),
    readUnsigned(),
    readUnsigned(),
    readUnsigned(),
    readUnsigned(),
  ] as const;

  const [
    edgeCount,
    pointCount,
    stationCount,
    linkCount,
    townCount,
    borderCount,
    borderPointCount,
  ] = counts;

  const expectedBytes = countFileWords(...counts) * BYTES_PER_WORD;

  if (bytes.length !== expectedBytes) {
    throw new Error(`map.bin has a wrong length: ${bytes.length} bytes, expected ${expectedBytes}`);
  }

  const edgesWithoutPoints = readList(edgeCount, () => ({
    fromNodeNumber: readIndex(nodeCount, 'node'),
    toNodeNumber: readIndex(nodeCount, 'node'),
    flags: readUnsigned(),
    lengthM: readFloat(),
    pointRange: readPointRange(pointCount),
  }));

  const edgePoints = readList(pointCount, readPosition);

  const stations = readList(stationCount, () => ({
    position: readPosition(),
    flags: readUnsigned(),
    rank: readFloat(),
  }));

  const links = readList(linkCount, () => ({
    stationNumber: readIndex(stationCount, 'station'),
    nodeNumber: readIndex(nodeCount, 'node'),
    lengthM: readFloat(),
  }));

  const towns = readList(townCount, () => ({
    position: readPosition(),
    population: readFloat(),
  }));

  const bordersWithoutPoints = readList(borderCount, () => ({
    kind: readIndex(BORDER_KIND_COUNT, 'border kind') as Border['kind'],
    pointRange: readPointRange(borderPointCount),
  }));

  const borderPoints = readList(borderPointCount, readPosition);

  return {
    nodeCount,
    edges: edgesWithoutPoints.map(({ pointRange, ...edge }) => ({
      ...edge,
      points: edgePoints.slice(...pointRange),
    })),
    stations,
    links,
    towns,
    borders: bordersWithoutPoints.map(({ kind, pointRange }) => ({
      kind,
      points: borderPoints.slice(...pointRange),
    })),
  };
}
