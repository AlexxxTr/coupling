import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import type { LonLat, Ring } from "./geo";
import type { OsmWay } from "./graph";

export const USER_AGENT = "Coupling/0.1 (https://github.com/AlexxxTr/coupling; alexander.truyaert@outlook.com)";
const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
const IRAIL_BASE_URL = process.env.IRAIL_BASE_URL ?? "https://api.irail.be/v1";
const STATIONS_CSV_URL = "https://raw.githubusercontent.com/iRail/stations/master/stations.csv";

const BBOX = "49.36,2.33,51.64,6.62";
const USAGE = '[usage!~"^(industrial|military|tourism|test)$"]';
const QUERIES = {
  "rail.json": `(
    way[railway=rail][!service]${USAGE}(${BBOX});
    way[railway=rail][service=crossover]${USAGE}(${BBOX});
  ); out geom;`,
  "borders.json": `(
    rel[boundary=administrative][admin_level=2]["ISO3166-1"="BE"];
    rel[boundary=administrative][admin_level=6]["ISO3166-2"~"^BE-"];
    rel[boundary=administrative][admin_level=4]["ISO3166-2"="BE-BRU"];
  ); out geom;`,
  "towns.json": `area[boundary=administrative][admin_level=2]["ISO3166-1"="BE"];
    node(area)[place~"^(city|town)$"]; out;`,
};

const ATTEMPTS = 5;
const TIMEOUT_MS = 6 * 60_000;

interface FetchOptions {
  get?: (url: string, init: RequestInit) => Promise<Response>;
  /** Wait between requests. Retries wait 6, 12, 24… times as long. */
  pauseMs?: number;
}

/** Downloads everything the build needs into `dir`. Files that already exist are kept; delete one to refresh it. */
export async function fetchRaw(dir: string, { get = fetch, pauseMs = 5000 }: FetchOptions = {}): Promise<void> {
  await mkdir(dir, { recursive: true });
  const save = async (name: string, url: string, check: (text: string) => void, form?: Record<string, string>) => {
    const path = join(dir, name);
    if (await Bun.file(path).exists()) return;
    const text = await download(name, url, check, form, get, pauseMs);
    await Bun.write(`${path}.part`, text);
    await rename(`${path}.part`, path);
    await Bun.sleep(pauseMs);
  };

  for (const [name, query] of Object.entries(QUERIES)) {
    await save(name, OVERPASS_URL, checkOverpass, { data: `[out:json][timeout:300];${query}` });
  }
  await save("stations.json", `${IRAIL_BASE_URL}/stations/?format=json&lang=en`, (text) => {
    if (!JSON.parse(text).station?.length) throw new Error("no stations in the answer");
  });
  await save("stations.csv", STATIONS_CSV_URL, (text) => {
    if (!text.startsWith("URI,name")) throw new Error("not the stations CSV");
  });
}

/** Overpass answers 200 even when a query ran out of time or memory; only the remark tells. */
function checkOverpass(text: string): void {
  const answer = JSON.parse(text);
  if (answer.remark) throw new Error(answer.remark);
  if (!answer.elements?.length) throw new Error("no elements in the answer");
}

async function download(
  name: string, url: string, check: (text: string) => void, form: Record<string, string> | undefined,
  get: NonNullable<FetchOptions["get"]>, pauseMs: number,
): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    let problem: string;
    let retry = true;
    try {
      const response = await get(url, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        ...(form && { method: "POST", body: new URLSearchParams(form) }),
      });
      if (response.ok) {
        const text = await response.text();
        check(text);
        return text;
      }
      problem = `HTTP ${response.status}`;
      retry = response.status === 429 || response.status >= 500;
    } catch (error) {
      problem = String(error);
    }
    if (!retry || attempt === ATTEMPTS) throw new Error(`Could not download ${name}: ${problem}`);
    await Bun.sleep(pauseMs * 6 * 2 ** (attempt - 1));
  }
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

/** `rail.json` */
export function parseWays(osm: OsmJson): OsmWay[] {
  return osm.elements.filter((e) => e.type === "way").map(({ id, nodes = [], geometry = [], tags = {} }) => {
    if (nodes.length !== geometry.length) throw new Error(`Way ${id} has nodes without a position`);
    return { id, nodes, points: geometry.map(toLonLat), tags };
  });
}

/** `borders.json`: the country's outline, including its part of the sea. */
export function parseBelgium(osm: OsmJson): Ring[] {
  const rings = joinLines([...waysOf(osm, "2").values()].flat());
  if (!rings.length || rings.some((ring) => !samePoint(ring[0]!, ring.at(-1)!))) {
    throw new Error("Belgium's outline is not closed");
  }
  return rings;
}

/**
 * `borders.json`: the lines to draw, each only once. The country's outline is made of the ways that only one
 * province has, because the country relation itself runs through the sea instead of along the coast.
 */
export function parseBorders(osm: OsmJson): Border[] {
  const brussels = waysOf(osm, "4");
  const kinds: [LonLat[][], LonLat[][], LonLat[][]] = [[], [], []];
  for (const [id, lines] of waysOf(osm, "6")) {
    kinds[brussels.has(id) ? 2 : lines.length > 1 ? 1 : 0].push(lines[0]!);
  }
  return ([0, 1, 2] as const).flatMap((kind) => joinLines(kinds[kind]).map((points) => ({ kind, points })));
}

/** `towns.json` */
export function parseTowns(osm: OsmJson): Town[] {
  return osm.elements.map(({ id, tags = {}, lon, lat }) => {
    const name = tags["name:en"] ?? tags.name;
    if (!name || lon === undefined || lat === undefined) throw new Error(`Town ${id} has no name or position`);
    // Some mappers write "18 337".
    return { name, at: [lon, lat], population: Number.parseInt((tags.population ?? "").replace(/\s/g, "")) || 0 };
  });
}

/** The member ways of all relations at one admin level: way id -> its line, once per relation that has it. */
function waysOf(osm: OsmJson, adminLevel: string): Map<number, LonLat[][]> {
  const ways = new Map<number, LonLat[][]>();
  for (const relation of osm.elements) {
    if (relation.type !== "relation" || relation.tags?.admin_level !== adminLevel) continue;
    for (const { type, ref, geometry } of relation.members ?? []) {
      if (type !== "way" || !geometry) continue;
      ways.set(ref, [...(ways.get(ref) ?? []), geometry.map(toLonLat)]);
    }
  }
  return ways;
}

const samePoint = (a: LonLat, b: LonLat) => a[0] === b[0] && a[1] === b[1];

/** Joins lines that share an end point into lines as long as possible. */
function joinLines(lines: LonLat[][]): LonLat[][] {
  const byEnd = new Map<string, Set<LonLat[]>>();
  const ends = (line: LonLat[]) => [String(line[0]), String(line.at(-1))];
  for (const line of lines) {
    for (const end of ends(line)) byEnd.set(end, (byEnd.get(end) ?? new Set()).add(line));
  }
  const take = (line: LonLat[]) => ends(line).forEach((end) => byEnd.get(end)!.delete(line));
  const extend = (line: LonLat[]) => {
    while (!samePoint(line[0]!, line.at(-1)!)) {
      const [next] = byEnd.get(String(line.at(-1))) ?? [];
      if (!next) return;
      take(next);
      const forward = samePoint(next[0]!, line.at(-1)!) ? next : next.toReversed();
      for (const p of forward.slice(1)) line.push(p);
    }
  };

  const joined: LonLat[][] = [];
  for (const first of lines) {
    if (!byEnd.get(String(first[0]))!.has(first)) continue;
    take(first);
    const line = [...first];
    extend(line);
    line.reverse();
    extend(line);
    joined.push(line.reverse());
  }
  return joined;
}
