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

/** South, west, north, east: Belgium with room around it. */
const BOUNDING_BOX = '49.36,2.33,51.64,6.62';
const ONLY_PUBLIC_TRACKS = '[usage!~"^(industrial|military|tourism|test)$"]';

/** By the name of the file that keeps the answer. */
const OVERPASS_QUERIES = {
  'rail.json': `(
    way[railway=rail][!service]${ONLY_PUBLIC_TRACKS}(${BOUNDING_BOX});
    way[railway=rail][service=crossover]${ONLY_PUBLIC_TRACKS}(${BOUNDING_BOX});
  ); out geom;`,
  'borders.json': `(
    rel[boundary=administrative][admin_level=2]["ISO3166-1"="BE"];
    rel[boundary=administrative][admin_level=6]["ISO3166-2"~"^BE-"];
    rel[boundary=administrative][admin_level=4]["ISO3166-2"="BE-BRU"];
  ); out geom;`,
  'towns.json': `area[boundary=administrative][admin_level=2]["ISO3166-1"="BE"];
    node(area)[place~"^(city|town)$"]; out;`,
};

const MAX_ATTEMPTS = 5;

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
  /** Where the answer is saved. Messages use it too. */
  fileName: string;
  url: string;
  /** Throws when the answer is not what we asked for. */
  checkAnswer: (text: string) => void;
  /** Sent with POST. Without a form the request is a GET. */
  form?: Record<string, string>;
}

const DOWNLOADS: Download[] = [
  ...Object.entries(OVERPASS_QUERIES).map(([fileName, query]) => ({
    fileName,
    url: OVERPASS_URL,
    checkAnswer: checkOverpass,
    form: { data: `[out:json][timeout:300];${query}` },
  })),
  {
    fileName: 'stations.json',
    url: `${IRAIL_BASE_URL}/stations/?format=json&lang=en`,
    checkAnswer: checkStations,
  },
  {
    fileName: 'stations.csv',
    url: STATIONS_CSV_URL,
    checkAnswer: checkStationsCsv,
  },
];

async function getText(download: Download, pauseMs: number, attempt = 1): Promise<string> {
  const {
    fileName, url, checkAnswer, form,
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
      checkAnswer(text);

      return text;
    }

    problem = `HTTP ${response.status}`;
    canRetry = response.status === 429 || response.status >= 500;
  } catch (error) {
    problem = String(error);
  }

  if (!canRetry || attempt === MAX_ATTEMPTS) {
    throw new Error(`Could not download ${fileName}: ${problem}`);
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
  await DOWNLOADS.reduce(async (previousDownloads, download) => {
    await previousDownloads;

    const path = join(directory, download.fileName);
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

export interface Town { name: string; position: LonLat; population: number }

/** 0 = country, 1 = province, 2 = Brussels region. */
export interface Border { kind: 0 | 1 | 2; points: LonLat[] }

const toLonLat = ({ lon, lat }: OsmPoint): LonLat => [lon, lat];

/**
 * The member ways of all relations at one admin level: way id -> its line, once per relation that
 * has it.
 */
function memberWaysOf(osm: OsmJson, adminLevel: string): Map<number, LonLat[][]> {
  const linesByWay = new Map<number, LonLat[][]>();

  osm.elements.forEach((element) => {
    if (element.type !== 'relation' || element.tags?.admin_level !== adminLevel) return;

    element.members?.forEach(({ type, ref: wayId, geometry }) => {
      if (type !== 'way' || !geometry) return;

      const linesSoFar = linesByWay.get(wayId) ?? [];
      linesByWay.set(wayId, [...linesSoFar, geometry.map(toLonLat)]);
    });
  });

  return linesByWay;
}

const isSamePoint = (first: LonLat, second: LonLat) => (
  first[0] === second[0] && first[1] === second[1]
);

const isClosed = (line: LonLat[]) => isSamePoint(line[0]!, line.at(-1)!);

/** Joins lines that share an end point into lines as long as possible. */
function joinLines(lines: LonLat[][]): LonLat[][] {
  /** The lines that are not in a joined line yet, by the point they start or end at. */
  const unusedByEnd = new Map<string, Set<LonLat[]>>();
  const endKeysOf = (line: LonLat[]) => [String(line[0]), String(line.at(-1))];

  lines.forEach((line) => {
    endKeysOf(line).forEach((endKey) => {
      const linesHere = unusedByEnd.get(endKey) ?? new Set();
      unusedByEnd.set(endKey, linesHere.add(line));
    });
  });

  const markUsed = (line: LonLat[]) => {
    endKeysOf(line).forEach((endKey) => unusedByEnd.get(endKey)!.delete(line));
  };

  /** Adds lines at the end, until the line is closed or nothing fits. */
  const extend = (line: LonLat[]) => {
    while (!isClosed(line)) {
      const end = line.at(-1)!;
      const [nextLine] = unusedByEnd.get(String(end)) ?? [];
      if (!nextLine) return;

      markUsed(nextLine);
      const awayFromEnd = isSamePoint(nextLine[0]!, end) ? nextLine : nextLine.toReversed();
      line.push(...awayFromEnd.slice(1));
    }
  };

  const joinedLines: LonLat[][] = [];

  lines.forEach((line) => {
    const isUnused = unusedByEnd.get(String(line[0]))!.has(line);
    if (!isUnused) return;

    markUsed(line);
    const joinedLine = [...line];

    // First at its end, then at its start.
    extend(joinedLine);
    joinedLine.reverse();
    extend(joinedLine);
    joinedLine.reverse();

    joinedLines.push(joinedLine);
  });

  return joinedLines;
}

/** `rail.json` */
export function parseWays(osm: OsmJson): OsmWay[] {
  const ways = osm.elements.filter(({ type }) => type === 'way');

  return ways.map(({
    id, nodes = [], geometry = [], tags = {},
  }) => {
    if (nodes.length !== geometry.length) throw new Error(`Way ${id} has nodes without a position`);

    return {
      id, osmNodeIds: nodes, points: geometry.map(toLonLat), tags,
    };
  });
}

/** `borders.json`: the country's outline, including its part of the sea. */
export function parseBelgium(osm: OsmJson): Ring[] {
  const outline = joinLines([...memberWaysOf(osm, '2').values()].flat());
  if (!outline.length || !outline.every(isClosed)) throw new Error("Belgium's outline is not closed");

  return outline;
}

/**
 * `borders.json`: the lines to draw, each only once. The country's outline is made of the ways that
 * only one province has, because the country relation itself runs through the sea instead of along
 * the coast.
 */
export function parseBorders(osm: OsmJson): Border[] {
  const brusselsWays = memberWaysOf(osm, '4');
  const provinceWays = memberWaysOf(osm, '6');
  const linesByKind: Record<Border['kind'], LonLat[][]> = { 0: [], 1: [], 2: [] };

  provinceWays.forEach((sameLines, wayId) => {
    const isBetweenProvinces = sameLines.length > 1;
    const kindOutsideBrussels = isBetweenProvinces ? 1 : 0;
    const kind = brusselsWays.has(wayId) ? 2 : kindOutsideBrussels;
    linesByKind[kind].push(sameLines[0]!);
  });

  return ([0, 1, 2] as const).flatMap((kind) => (
    joinLines(linesByKind[kind]).map((points) => ({ kind, points }))
  ));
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
    const digits = (tags.population ?? '').replace(/\s/g, '');
    const population = Number.parseInt(digits, 10) || 0;

    return { name, position: [lon, lat], population };
  });
}
