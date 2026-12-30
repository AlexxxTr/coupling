import { existsSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fetch } from 'undici';
import type { LonLat, Ring } from './geo.ts';
import type { OsmWay } from './graph.ts';

export const USER_AGENT = 'Coupling/0.1 (https://github.com/AlexxxTr/coupling; alexander.truyaert@outlook.com)';
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const IRAIL_BASE_URL = process.env.IRAIL_BASE_URL ?? 'https://api.irail.be/v1';
const STATIONS_CSV_URL = 'https://raw.githubusercontent.com/iRail/stations/master/stations.csv';

const BBOX = '49.36,2.33,51.64,6.62';
const USAGE = '[usage!~"^(industrial|military|tourism|test)$"]';
const QUERIES = {
  'rail.json': `(
    way[railway=rail][!service]${USAGE}(${BBOX});
    way[railway=rail][service=crossover]${USAGE}(${BBOX});
  ); out geom;`,
  'borders.json': `(
    rel[boundary=administrative][admin_level=2]["ISO3166-1"="BE"];
    rel[boundary=administrative][admin_level=6]["ISO3166-2"~"^BE-"];
    rel[boundary=administrative][admin_level=4]["ISO3166-2"="BE-BRU"];
  ); out geom;`,
  'towns.json': `area[boundary=administrative][admin_level=2]["ISO3166-1"="BE"];
    node(area)[place~"^(city|town)$"]; out;`,
};

const ATTEMPTS = 5;
/** Overpass itself may work on a question for 5 minutes. */
export const TIMEOUT_MS = 6 * 60_000;

/** Overpass answers 200 even when a query ran out of time or memory; only the remark tells. */
function checkOverpass(text: string): void {
  const answer = JSON.parse(text);

  if (answer.remark) throw new Error(answer.remark);
  if (!answer.elements?.length) throw new Error('no elements in the answer');
}

function checkStations(text: string): void {
  if (!JSON.parse(text).station?.length) throw new Error('no stations in the answer');
}

function checkStationsCsv(text: string): void {
  if (!text.startsWith('URI,name')) throw new Error('not the stations CSV');
}

interface Download {
  /** The name of the file, also for messages. */
  name: string;
  url: string;
  /** Throws when the answer is not what we asked for. */
  check: (text: string) => void;
  /** Sent with POST. Without a form the request is a GET. */
  form?: Record<string, string>;
}

const DOWNLOADS: Download[] = [
  ...Object.entries(QUERIES).map(([name, query]) => ({
    name,
    url: OVERPASS_URL,
    check: checkOverpass,
    form: { data: `[out:json][timeout:300];${query}` },
  })),
  { name: 'stations.json', url: `${IRAIL_BASE_URL}/stations/?format=json&lang=en`, check: checkStations },
  { name: 'stations.csv', url: STATIONS_CSV_URL, check: checkStationsCsv },
];

async function getText(download: Download, pauseMs: number, attempt = 1): Promise<string> {
  const {
    name, url, check, form,
  } = download;
  let problem: string;
  let canRetry = true;

  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(form && { method: 'POST', body: new URLSearchParams(form) }),
    });

    if (response.ok) {
      const text = await response.text();
      check(text);

      return text;
    }

    problem = `HTTP ${response.status}`;
    canRetry = response.status === 429 || response.status >= 500;
  } catch (error) {
    problem = String(error);
  }

  if (!canRetry || attempt === ATTEMPTS) {
    throw new Error(`Could not download ${name}: ${problem}`);
  }

  await sleep(pauseMs * 6 * 2 ** (attempt - 1));

  return getText(download, pauseMs, attempt + 1);
}

interface FetchOptions {
  /** Wait between requests. Retries wait 6, 12, 24… times as long. */
  pauseMs?: number;
}

/**
 * Downloads everything the build needs into `directory`. Files that already exist are kept; delete
 * one to refresh it.
 */
export async function fetchRaw(
  directory: string,
  { pauseMs = 5000 }: FetchOptions = {},
): Promise<void> {
  await mkdir(directory, { recursive: true });

  // One after the other: each download waits for the one before it.
  await DOWNLOADS.reduce(async (previous, download) => {
    await previous;

    const path = join(directory, download.name);
    if (existsSync(path)) return;

    const text = await getText(download, pauseMs);
    await writeFile(`${path}.part`, text);
    await rename(`${path}.part`, path);

    await sleep(pauseMs);
  }, Promise.resolve());
}

// --- Reading the saved files ---

interface OsmPoint { lon: number; lat: number }
interface OsmElement {
  type: string;
  id: number;
  tags?: Record<string, string>;
  nodes?: number[];
  geometry?: OsmPoint[];
  members?: { type: string; ref: number; geometry?: OsmPoint[] }[];
  lon?: number;
  lat?: number;
}
export interface OsmJson { elements: OsmElement[] }

export interface Town { name: string; at: LonLat; population: number }
/** 0 = country, 1 = province, 2 = Brussels region. */
export interface Border { kind: 0 | 1 | 2; points: LonLat[] }

const toLonLat = ({ lon, lat }: OsmPoint): LonLat => [lon, lat];

/**
 * The member ways of all relations at one admin level: way id -> its line, once per relation that
 * has it.
 */
function waysOf(osm: OsmJson, adminLevel: string): Map<number, LonLat[][]> {
  const ways = new Map<number, LonLat[][]>();
  osm.elements.forEach((relation) => {
    if (relation.type !== 'relation' || relation.tags?.admin_level !== adminLevel) return;
    relation.members?.forEach(({ type, ref, geometry }) => {
      if (type !== 'way' || !geometry) return;
      ways.set(ref, [...(ways.get(ref) ?? []), geometry.map(toLonLat)]);
    });
  });
  return ways;
}

const samePoint = (a: LonLat, b: LonLat) => a[0] === b[0] && a[1] === b[1];

/** Joins lines that share an end point into lines as long as possible. */
function joinLines(lines: LonLat[][]): LonLat[][] {
  const byEnd = new Map<string, Set<LonLat[]>>();
  const ends = (line: LonLat[]) => [String(line[0]), String(line.at(-1))];
  lines.forEach((line) => {
    ends(line).forEach((end) => byEnd.set(end, (byEnd.get(end) ?? new Set()).add(line)));
  });
  const take = (line: LonLat[]) => ends(line).forEach((end) => byEnd.get(end)!.delete(line));
  const extend = (line: LonLat[]) => {
    while (!samePoint(line[0]!, line.at(-1)!)) {
      const [next] = byEnd.get(String(line.at(-1))) ?? [];
      if (!next) return;
      take(next);
      const forward = samePoint(next[0]!, line.at(-1)!) ? next : next.toReversed();
      line.push(...forward.slice(1));
    }
  };

  const joined: LonLat[][] = [];
  lines.forEach((first) => {
    if (!byEnd.get(String(first[0]))!.has(first)) return;
    take(first);
    const line = [...first];
    extend(line);
    line.reverse();
    extend(line);
    joined.push(line.reverse());
  });
  return joined;
}

/** `rail.json` */
export function parseWays(osm: OsmJson): OsmWay[] {
  return osm.elements.filter((e) => e.type === 'way').map(({
    id, nodes = [], geometry = [], tags = {},
  }) => {
    if (nodes.length !== geometry.length) throw new Error(`Way ${id} has nodes without a position`);
    return {
      id, nodes, points: geometry.map(toLonLat), tags,
    };
  });
}

/** `borders.json`: the country's outline, including its part of the sea. */
export function parseBelgium(osm: OsmJson): Ring[] {
  const rings = joinLines([...waysOf(osm, '2').values()].flat());
  if (!rings.length || rings.some((ring) => !samePoint(ring[0]!, ring.at(-1)!))) {
    throw new Error("Belgium's outline is not closed");
  }
  return rings;
}

/**
 * `borders.json`: the lines to draw, each only once. The country's outline is made of the ways that
 * only one province has, because the country relation itself runs through the sea instead of along
 * the coast.
 */
export function parseBorders(osm: OsmJson): Border[] {
  const brussels = waysOf(osm, '4');
  const kinds: [LonLat[][], LonLat[][], LonLat[][]] = [[], [], []];
  waysOf(osm, '6').forEach((lines, id) => {
    const outerKind = lines.length > 1 ? 1 : 0;
    kinds[brussels.has(id) ? 2 : outerKind].push(lines[0]!);
  });
  return ([0, 1, 2] as const)
    .flatMap((kind) => joinLines(kinds[kind]).map((points) => ({ kind, points })));
}

/** `towns.json` */
export function parseTowns(osm: OsmJson): Town[] {
  return osm.elements.map(({
    id, tags = {}, lon, lat,
  }) => {
    const name = tags['name:en'] ?? tags.name;
    if (!name || lon === undefined || lat === undefined) {
      throw new Error(`Town ${id} has no name or position`);
    }
    // Some mappers write "18 337".
    const population = Number.parseInt((tags.population ?? '').replace(/\s/g, ''), 10) || 0;
    return { name, at: [lon, lat], population };
  });
}
