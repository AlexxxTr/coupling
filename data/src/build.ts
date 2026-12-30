import {
  mkdir, readFile, rename, writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { Agent, setGlobalDispatcher } from 'undici';
import {
  decodeMap, encodeMap, ON_MAP, type MapInput,
} from './encode.ts';
import {
  fetchRaw,
  parseBelgium,
  parseBorders,
  parseTowns,
  parseWays,
  TIMEOUT_MS,
  type Border,
  type OsmJson,
} from './fetch.ts';
import { lengthInMetres, simplify, type LonLat } from './geo.ts';
import { buildGraph, snapStations } from './graph.ts';
import {
  BELGIUM_RULES, validate, type MapMeta, type Rules,
} from './validate.ts';

interface IrailStation {
  id: string;
  name: string;
  standardname: string;
  locationX: string;
  locationY: string;
}

/** What `fetchRaw` saved. */
export interface RawFiles {
  rail: OsmJson;
  borders: OsmJson;
  towns: OsmJson;
  stations: { station: IrailStation[] };
  stationsCsv: string;
}

const LINK_RADIUS_M = 150;

/** How far a simplified line may be from the real one. */
const LINE_TOLERANCE_M = 15;

/**
 * Country outlines shorter than this all around are left out. Baarle-Hertog is 30 separate pieces
 * and holes, most of them a few fields wide: at any useful zoom they are specks. Its two biggest
 * pieces stay.
 */
const MIN_COUNTRY_RING_M = 3000;

const ID_PREFIX = 'BE.NMBS.';

/** What the CSV adds to a station of iRail: how busy it is, and its names in four languages. */
interface StationExtras { rank: number; names: string[] }

/** Reads the iRail/stations CSV. The keys are station ids. */
function parseStationsCsv(csv: string): Map<string, StationExtras> {
  if (csv.includes('"')) throw new Error('stations.csv has quotes, which this simple reader cannot handle');

  const [header = '', ...lines] = csv.trim().split(/\r?\n/);
  const columnNames = header.split(',');

  const columnIndexOf = (columnName: string) => {
    const columnIndex = columnNames.indexOf(columnName);
    if (columnIndex < 0) throw new Error(`stations.csv has no column ${columnName}`);

    return columnIndex;
  };

  const uriIndex = columnIndexOf('URI');
  const rankIndex = columnIndexOf('avg_stop_times');

  const nameIndexes = ['fr', 'nl', 'de', 'en']
    .map((language) => columnIndexOf(`alternative-${language}`));

  return new Map(lines.map((line) => {
    const cells = line.split(',');
    if (cells.length !== columnNames.length) throw new Error(`stations.csv has a broken line: ${line}`);

    const id = cells[uriIndex]!.split('/').at(-1)!;
    const names = nameIndexes.map((nameIndex) => cells[nameIndex]!);

    return [id, { rank: Number(cells[rankIndex]), names }];
  }));
}

interface Station {
  id: string;
  name: string;
  altNames: string[];
  position: LonLat;
  rank: number;
}

function toStation(irailStation: IrailStation, extrasById: Map<string, StationExtras>): Station {
  const {
    id: prefixedId, name, standardname, locationX, locationY,
  } = irailStation;

  if (!prefixedId.startsWith(ID_PREFIX)) throw new Error(`Unexpected station id ${prefixedId}`);

  const id = prefixedId.slice(ID_PREFIX.length);
  const { rank = 0, names = [] } = extrasById.get(id) ?? {};

  const altNames = [...new Set([standardname, ...names])]
    .filter((altName) => altName && altName !== name);

  return {
    id, name, altNames, position: [Number(locationX), Number(locationY)], rank,
  };
}

/** The borders worth drawing, with as few points as possible. */
function bordersToDraw(osm: OsmJson): Border[] {
  const isLargeEnough = ({ kind, points }: Border) => (
    kind !== 0 || lengthInMetres(points) >= MIN_COUNTRY_RING_M
  );

  return parseBorders(osm)
    .filter(isLargeEnough)
    .map(({ kind, points }) => ({ kind, points: simplify(points, LINE_TOLERANCE_M) }));
}

export function buildMap(raw: RawFiles): { map: MapInput; meta: MapMeta } {
  const extrasById = parseStationsCsv(raw.stationsCsv);
  const stations = raw.stations.station.map((station) => toStation(station, extrasById));
  const towns = parseTowns(raw.towns);

  const { graph, links } = snapStations(
    buildGraph(parseWays(raw.rail), parseBelgium(raw.borders)),
    stations.map(({ position }) => position),
    LINK_RADIUS_M,
  );

  const linkedStationNumbers = new Set(links.map(({ stationNumber }) => stationNumber));

  const map: MapInput = {
    nodeCount: graph.nodeCount,
    edges: graph.edges.map((edge) => ({
      ...edge,
      points: simplify(edge.points, LINE_TOLERANCE_M),
    })),
    stations: stations.map(({ position, rank }, stationNumber) => ({
      position,
      flags: linkedStationNumbers.has(stationNumber) ? ON_MAP : 0,
      rank,
    })),
    links,
    towns: towns.map(({ position, population }) => ({ position, population })),
    borders: bordersToDraw(raw.borders),
  };

  const meta: MapMeta = {
    towns: towns.map(({ name }) => name),
    stations: stations.map(({
      id, name, altNames, position: [lon, lat], rank,
    }, stationNumber) => ({
      id, name, altNames, lat, lon, onMap: linkedStationNumbers.has(stationNumber), rank,
    })),
  };

  return { map, meta };
}

/** Checks the finished files and only then writes them. Returns lines to print. */
export async function writeMap(
  { map, meta }: { map: MapInput; meta: MapMeta },
  directory: string,
  rules: Rules,
): Promise<string[]> {
  const bytes = encodeMap(map);
  const { problems, report } = validate(decodeMap(bytes), meta, rules);

  if (problems.length) {
    throw new Error(['The map is not good enough, nothing was written:', ...problems].join('\n  '));
  }

  await mkdir(directory, { recursive: true });
  const mapPath = join(directory, 'map.bin');
  const metaPath = join(directory, 'map-meta.json');

  // Both are whole before the first one gets its real name.
  await writeFile(`${mapPath}.part`, bytes);
  await writeFile(`${metaPath}.part`, `${JSON.stringify(meta)}\n`);
  await rename(`${mapPath}.part`, mapPath);
  await rename(`${metaPath}.part`, metaPath);

  return [...report, `map.bin: ${bytes.length} bytes`];
}

if (import.meta.main) {
  // Undici gives up after 5 minutes without an answer, which is sooner than fetchRaw does.
  setGlobalDispatcher(new Agent({ headersTimeout: TIMEOUT_MS, bodyTimeout: TIMEOUT_MS }));

  const rawDirectory = join(import.meta.dirname, '../raw');
  await fetchRaw(rawDirectory);

  const readText = (fileName: string) => readFile(join(rawDirectory, fileName), 'utf8');
  const readJson = async (fileName: string) => JSON.parse(await readText(fileName));

  const mapAndMeta = buildMap({
    rail: await readJson('rail.json'),
    borders: await readJson('borders.json'),
    towns: await readJson('towns.json'),
    stations: await readJson('stations.json'),
    stationsCsv: await readText('stations.csv'),
  });

  const mapDirectory = join(import.meta.dirname, '../../web/static/map');
  const report = await writeMap(mapAndMeta, mapDirectory, BELGIUM_RULES);
  process.stdout.write(`${report.join('\n')}\n`);
}
