import { readFileSync } from 'node:fs';
import {
  mkdtemp, readdir, readFile, rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { gzipSync } from 'node:zlib';
import { errors, Headers, type HeadersInit } from 'undici';
import {
  afterEach, describe, expect, test,
} from 'vitest';
import {
  fetchRaw, parseBelgium, parseBorders, parseTowns, parseWays, USER_AGENT,
} from '../src/fetch.ts';
import mockAgent from './network.ts';

const directories: string[] = [];

async function tempDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'coupling-'));
  directories.push(directory);

  return directory;
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

/** A recorded answer, with most of its items left out. */
const recorded = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

const JSON_ANSWER = { headers: { 'content-type': 'application/json' } };
const HTML_ANSWER = { headers: { 'content-type': 'text/html; charset=utf-8' } };
const TEXT_ANSWER = { headers: { 'content-type': 'text/plain; charset=utf-8' } };

/** What only that query has in it. */
const RAIL_QUERY = 'way[railway=rail]';
const BORDERS_QUERY = 'rel[boundary=administrative]';
const TOWNS_QUERY = 'node(area)[place';

/** Overpass has one address; the query in the form says what is asked. */
const overpass = (query: string) => mockAgent().get('https://overpass-api.de').intercept({
  path: '/api/interpreter',
  method: 'POST',
  body: (form) => new URLSearchParams(form).get('data')?.includes(query) ?? false,
});
const irailStations = () => mockAgent().get('https://api.irail.be').intercept({ path: '/v1/stations/?format=json&lang=en' });
const stationsCsv = () => mockAgent().get('https://raw.githubusercontent.com').intercept({ path: '/iRail/stations/master/stations.csv' });

function answerAllButRail(): void {
  overpass(BORDERS_QUERY).reply(200, recorded('overpass-borders.json'), JSON_ANSWER);
  overpass(TOWNS_QUERY).reply(200, recorded('overpass-towns.json'), JSON_ANSWER);
  irailStations().reply(200, recorded('irail-stations.json'), JSON_ANSWER);
  stationsCsv().reply(200, recorded('stations.csv'), TEXT_ANSWER);
}

/** Every address gives its recorded answer, once. */
function answerEverything(): void {
  overpass(RAIL_QUERY).reply(200, recorded('overpass-rail.json'), JSON_ANSWER);
  answerAllButRail();
}

const requests = () => mockAgent().getCallHistory()!.calls();

describe('fetchRaw', () => {
  test('saves every file once and skips files that exist', async () => {
    const directory = await tempDirectory();
    answerEverything();

    await fetchRaw(directory, { pauseMs: 0 });

    const saved = {
      'borders.json': 'overpass-borders.json',
      'rail.json': 'overpass-rail.json',
      'stations.csv': 'stations.csv',
      'stations.json': 'irail-stations.json',
      'towns.json': 'overpass-towns.json',
    };
    expect((await readdir(directory)).sort()).toEqual(Object.keys(saved));
    await Promise.all(Object.entries(saved).map(async ([name, fixture]) => {
      expect(await readFile(join(directory, name), 'utf8'), name).toBe(recorded(fixture));
    }));

    const agents = requests().map(({ headers }) => new Headers(headers as HeadersInit).get('user-agent'));
    expect(agents).toEqual(Array(5).fill(USER_AGENT));

    await fetchRaw(directory, { pauseMs: 0 });
    expect(requests()).toHaveLength(5);
  });

  test('asks one question at a time', async () => {
    let running = 0;
    let mostAtOnce = 0;
    /** Takes a moment, so that a second question would overlap. */
    const slowly = (fixture: string) => async () => {
      running += 1;
      mostAtOnce = Math.max(mostAtOnce, running);
      await sleep(1);
      running -= 1;

      return recorded(fixture);
    };
    overpass(RAIL_QUERY).reply(200, slowly('overpass-rail.json'), JSON_ANSWER);
    overpass(BORDERS_QUERY).reply(200, slowly('overpass-borders.json'), JSON_ANSWER);
    overpass(TOWNS_QUERY).reply(200, slowly('overpass-towns.json'), JSON_ANSWER);
    irailStations().reply(200, slowly('irail-stations.json'), JSON_ANSWER);
    stationsCsv().reply(200, slowly('stations.csv'), TEXT_ANSWER);

    await fetchRaw(await tempDirectory(), { pauseMs: 0 });

    expect(mostAtOnce).toBe(1);
  });

  test('tries again after 429, 504, a broken connection and an answer cut short by an error remark', async () => {
    const directory = await tempDirectory();
    const cutShort = { ...JSON.parse(recorded('overpass-rail.json')), remark: 'runtime error: Query timed out' };
    cutShort.elements[0].id = 9;
    overpass(RAIL_QUERY).reply(429, '<html>Too Many Requests</html>', HTML_ANSWER);
    overpass(RAIL_QUERY).reply(504, '<html>Gateway Timeout</html>', HTML_ANSWER);
    overpass(RAIL_QUERY).replyWithError(new errors.SocketError('other side closed'));
    overpass(RAIL_QUERY).reply(200, cutShort, JSON_ANSWER);
    answerEverything();

    await fetchRaw(directory, { pauseMs: 0 });

    expect(await readFile(join(directory, 'rail.json'), 'utf8')).toBe(recorded('overpass-rail.json'));
    expect(requests()).toHaveLength(9);
  });

  test.each([
    ['an error remark', '{"elements":[],"remark":"runtime error: out of memory"}'],
    ['no elements', '{"elements":[]}'],
    ['HTML', '<html>'],
    ['half an answer', '{"elements":[{'],
  ])('an answer that stays bad is never saved: %s', async (_, body) => {
    const directory = await tempDirectory();
    overpass(RAIL_QUERY).reply(200, body, JSON_ANSWER).times(5);

    await expect(fetchRaw(directory, { pauseMs: 0 })).rejects.toThrow('rail.json');

    expect(await readdir(directory)).toEqual([]);
  });

  test('a refused request is not repeated', async () => {
    overpass(RAIL_QUERY).reply(403, '<html>Forbidden</html>', HTML_ANSWER);

    await expect(fetchRaw(await tempDirectory(), { pauseMs: 0 })).rejects.toThrow('403');

    expect(requests()).toHaveLength(1);
  });

  test('reads a compressed answer', async () => {
    const directory = await tempDirectory();
    overpass(RAIL_QUERY).reply(200, gzipSync(recorded('overpass-rail.json')), {
      headers: { ...JSON_ANSWER.headers, 'content-encoding': 'gzip' },
    });
    answerAllButRail();

    await fetchRaw(directory, { pauseMs: 0 });

    expect(await readFile(join(directory, 'rail.json'), 'utf8')).toBe(recorded('overpass-rail.json'));
  });
});

const geometry = (...points: [number, number][]) => points.map(([lon, lat]) => ({ lon, lat }));
const relation = (
  tags: Record<string, string>,
  members: Record<number, ReturnType<typeof geometry>>,
) => ({
  type: 'relation',
  id: 1,
  tags,
  members: [
    { type: 'node', ref: 5, role: 'label' },
    ...Object.entries(members).map(([ref, g]) => ({
      type: 'way', ref: Number(ref), role: 'outer', geometry: g,
    })),
  ],
});

describe('parsers', () => {
  test('parseWays reads node ids, points and tags', () => {
    const osm = {
      elements: [{
        type: 'way', id: 7, nodes: [1, 2], geometry: geometry([4, 50], [4.1, 50]), tags: { ref: 'L1' },
      }],
    };
    expect(parseWays(osm)).toEqual([{
      id: 7, nodes: [1, 2], points: [[4, 50], [4.1, 50]], tags: { ref: 'L1' },
    }]);
  });

  // West province: x 0..1; east province: x 1..2, with Brussels as a hole.
  // Way 1 is the west side, 2 the shared border, 3 the east side, 4 the hole.
  // Way 9 is the country's sea boundary, further west than the coast (way 1).
  const west = geometry([1, 0], [0, 0], [0, 1], [1, 1]);
  const shared = geometry([1, 0], [1, 1]);
  const east = geometry([1, 1], [2, 1], [2, 0], [1, 0]);
  const hole = geometry([1.4, 0.4], [1.6, 0.4], [1.5, 0.6], [1.4, 0.4]);
  const sea = geometry([1, 0], [-1, 0], [-1, 1], [1, 1]);
  const osm = {
    elements: [
      relation({ admin_level: '2' }, { 3: east, 9: sea }),
      relation({ admin_level: '6' }, { 1: west, 2: shared }),
      relation({ admin_level: '6' }, { 2: shared, 3: east, 4: hole }),
      relation({ admin_level: '4' }, { 4: hole }),
    ],
  };

  test("parseBelgium joins the country's ways into closed rings", () => {
    const rings = parseBelgium(osm);
    expect(rings).toHaveLength(1);
    expect(rings[0]).toHaveLength(7);
    expect(rings[0]![0]).toEqual(rings[0]!.at(-1)!);
  });

  test('parseBelgium refuses an outline with a gap', () => {
    expect(() => parseBelgium({ elements: [relation({ admin_level: '2' }, { 3: east })] })).toThrow('closed');
  });

  test('parseBorders gives each line one kind and follows the coast', () => {
    const borders = parseBorders(osm);
    expect(borders.map((b) => b.kind)).toEqual([0, 1, 2]);
    expect(borders[0]!.points).toHaveLength(7); // ways 1 and 3, not the sea boundary
    expect(borders[0]!.points).toContainEqual([0, 0]);
    expect(borders[1]!.points).toEqual([[1, 0], [1, 1]]);
  });

  test('parseTowns prefers the English name and copes with a missing population', () => {
    const node = (tags: Record<string, string>) => ({
      type: 'node', id: 1, lon: 4, lat: 50, tags,
    });
    expect(parseTowns({
      elements: [
        node({ name: 'Bruxelles - Brussel', 'name:en': 'Brussels', population: '1 200 000' }),
        node({ name: 'Aalst' }),
      ],
    })).toEqual([
      { name: 'Brussels', at: [4, 50], population: 1200000 },
      { name: 'Aalst', at: [4, 50], population: 0 },
    ]);
  });
});
