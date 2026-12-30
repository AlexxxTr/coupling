import {
  mkdir, readFile, rename, writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { Agent, setGlobalDispatcher } from 'undici';
import {
  decodeMap, encodeMap, ON_MAP, type MapInput,
} from './encode.ts';
import {
  fetchRaw, parseBelgium, parseBorders, parseTowns, parseWays, TIMEOUT_MS, type OsmJson,
} from './fetch.ts';
import { lineLength, simplify, type LonLat } from './geo.ts';
import { buildGraph, snapStations } from './graph.ts';
import {
  BELGIUM, validate, type MapMeta, type Rules,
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
const SIMPLIFY_M = 15;
/**
 * Country outlines shorter than this all around are left out. Baarle-Hertog is 30 separate pieces
 * and holes, most of them a few fields wide: at any useful zoom they are specks. Its two biggest
 * pieces stay.
 */
const MIN_COUNTRY_RING_M = 3000;
const ID_PREFIX = 'BE.NMBS.';

/** The iRail/stations CSV: id -> how busy the station is, and its names in four languages. */
function parseStationsCsv(csv: string): Map<string, { rank: number; names: string[] }> {
  if (csv.includes('"')) throw new Error('stations.csv has quotes, which this simple reader cannot handle');
  const [header = '', ...lines] = csv.trim().split(/\r?\n/);
  const columns = header.split(',');
  const column = (name: string) => {
    const i = columns.indexOf(name);
    if (i < 0) throw new Error(`stations.csv has no column ${name}`);
    return i;
  };
  const uri = column('URI');
  const rank = column('avg_stop_times');
  const names = ['fr', 'nl', 'de', 'en'].map((language) => column(`alternative-${language}`));
  return new Map(lines.map((line) => {
    const cells = line.split(',');
    if (cells.length !== columns.length) throw new Error(`stations.csv has a broken line: ${line}`);
    const id = cells[uri]!.split('/').at(-1)!;
    return [id, { rank: Number(cells[rank]), names: names.map((i) => cells[i]!) }];
  }));
}

export function buildMap(raw: RawFiles): { map: MapInput; meta: MapMeta } {
  const info = parseStationsCsv(raw.stationsCsv);
  const list = raw.stations.station.map((station) => {
    if (!station.id.startsWith(ID_PREFIX)) throw new Error(`Unexpected station id ${station.id}`);
    const id = station.id.slice(ID_PREFIX.length);
    const { rank = 0, names = [] } = info.get(id) ?? {};
    const altNames = [...new Set([station.standardname, ...names])]
      .filter((name) => name && name !== station.name);
    const at: LonLat = [Number(station.locationX), Number(station.locationY)];
    return {
      id, name: station.name, altNames, at, rank,
    };
  });

  const { graph, links } = snapStations(
    buildGraph(parseWays(raw.rail), parseBelgium(raw.borders)),
    list.map(({ at }) => at),
    LINK_RADIUS_M,
  );
  const linked = new Set(links.map((link) => link.station));
  const towns = parseTowns(raw.towns);
  return {
    map: {
      nodeCount: graph.nodeCount,
      edges: graph.edges.map((edge) => ({ ...edge, points: simplify(edge.points, SIMPLIFY_M) })),
      stations: list.map(({ at, rank }, i) => ({ at, flags: linked.has(i) ? ON_MAP : 0, rank })),
      links,
      towns: towns.map(({ at, population }) => ({ at, population })),
      borders: parseBorders(raw.borders)
        .filter(({ kind, points }) => kind !== 0 || lineLength(points) >= MIN_COUNTRY_RING_M)
        .map(({ kind, points }) => ({ kind, points: simplify(points, SIMPLIFY_M) })),
    },
    meta: {
      towns: towns.map(({ name }) => name),
      stations: list.map(({
        id, name, altNames, at: [lon, lat], rank,
      }, i) => ({
        id, name, altNames, lat, lon, onMap: linked.has(i), rank,
      })),
    },
  };
}

/** Checks the finished files and only then writes them. Returns lines to print. */
export async function writeMap(
  { map, meta }: { map: MapInput; meta: MapMeta },
  dir: string,
  rules: Rules,
): Promise<string[]> {
  const bytes = encodeMap(map);
  const { problems, report } = validate(decodeMap(bytes), meta, rules);
  if (problems.length) {
    throw new Error(['The map is not good enough, nothing was written:', ...problems].join('\n  '));
  }

  await mkdir(dir, { recursive: true });
  const mapPath = join(dir, 'map.bin');
  const metaPath = join(dir, 'map-meta.json');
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

  const readText = (name: string) => readFile(join(rawDirectory, name), 'utf8');
  const readJson = async (name: string) => JSON.parse(await readText(name));
  const built = buildMap({
    rail: await readJson('rail.json'),
    borders: await readJson('borders.json'),
    towns: await readJson('towns.json'),
    stations: await readJson('stations.json'),
    stationsCsv: await readText('stations.csv'),
  });

  const report = await writeMap(built, join(import.meta.dirname, '../../web/static/map'), BELGIUM);
  process.stdout.write(`${report.join('\n')}\n`);
}
