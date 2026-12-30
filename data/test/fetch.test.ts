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
  afterEach, beforeEach, describe, expect, test, vi,
} from 'vitest';
import {
  fetchRaw, parseBelgium, parseBorders, parseTowns, parseWays, USER_AGENT,
} from '../src/fetch.ts';
import type { LonLat } from '../src/geo.ts';
import mockAgent from './network.ts';

const directories: string[] = [];

async function createTempDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'coupling-'));
  directories.push(directory);

  return directory;
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

/** A recorded answer, with most of its items left out. */
const recorded = (fixtureName: string) => (
  readFileSync(new URL(`./fixtures/${fixtureName}`, import.meta.url), 'utf8')
);

const JSON_REPLY_OPTIONS = { headers: { 'content-type': 'application/json' } };
const HTML_REPLY_OPTIONS = { headers: { 'content-type': 'text/html; charset=utf-8' } };
const TEXT_REPLY_OPTIONS = { headers: { 'content-type': 'text/plain; charset=utf-8' } };

/** A part of each query that the other ones don't have. */
const RAIL_QUERY_PART = 'way[railway=rail]';
const BORDERS_QUERY_PART = 'rel[boundary=administrative]';
const TOWNS_QUERY_PART = 'node(area)[place';

/** Overpass has one address; the query in the form says what is asked. */
const askedOverpassFor = (queryPart: string) => mockAgent().get('https://overpass-api.de').intercept({
  path: '/api/interpreter',
  method: 'POST',
  body: (form) => new URLSearchParams(form).get('data')?.includes(queryPart) ?? false,
});

const askedForIrailStations = () => mockAgent().get('https://api.irail.be').intercept({
  path: '/v1/stations/?format=json&lang=en',
});

const askedForStationsCsv = () => mockAgent().get('https://raw.githubusercontent.com').intercept({
  path: '/iRail/stations/master/stations.csv',
});

function answerAllButRail(): void {
  askedOverpassFor(BORDERS_QUERY_PART).reply(200, recorded('overpass-borders.json'), JSON_REPLY_OPTIONS);
  askedOverpassFor(TOWNS_QUERY_PART).reply(200, recorded('overpass-towns.json'), JSON_REPLY_OPTIONS);
  askedForIrailStations().reply(200, recorded('irail-stations.json'), JSON_REPLY_OPTIONS);
  askedForStationsCsv().reply(200, recorded('stations.csv'), TEXT_REPLY_OPTIONS);
}

/** Every address gives its recorded answer, once. */
function answerEverything(): void {
  askedOverpassFor(RAIL_QUERY_PART).reply(200, recorded('overpass-rail.json'), JSON_REPLY_OPTIONS);
  answerAllButRail();
}

const readRequests = () => mockAgent().getCallHistory()!.calls();

describe('fetchRaw', () => {
  test('saves every file once and skips files that exist', async () => {
    const directory = await createTempDirectory();
    answerEverything();

    await fetchRaw(directory, { pauseMs: 0 });

    const fixturesByFileName = {
      'borders.json': 'overpass-borders.json',
      'rail.json': 'overpass-rail.json',
      'stations.csv': 'stations.csv',
      'stations.json': 'irail-stations.json',
      'towns.json': 'overpass-towns.json',
    };

    expect((await readdir(directory)).sort()).toEqual(Object.keys(fixturesByFileName));

    await Promise.all(Object.entries(fixturesByFileName).map(async ([fileName, fixtureName]) => {
      const savedText = await readFile(join(directory, fileName), 'utf8');

      expect(savedText, fileName).toBe(recorded(fixtureName));
    }));

    const userAgents = readRequests()
      .map(({ headers }) => new Headers(headers as HeadersInit).get('user-agent'));

    expect(userAgents).toEqual(Array(5).fill(USER_AGENT));

    await fetchRaw(directory, { pauseMs: 0 });
    expect(readRequests()).toHaveLength(5);
  });

  test('asks one question at a time', async () => {
    let runningCount = 0;
    let mostAtOnce = 0;

    /** Takes a moment, so that a second question would overlap. */
    const slowly = (fixtureName: string) => async () => {
      runningCount += 1;
      mostAtOnce = Math.max(mostAtOnce, runningCount);
      await sleep(1);
      runningCount -= 1;

      return recorded(fixtureName);
    };

    askedOverpassFor(RAIL_QUERY_PART).reply(200, slowly('overpass-rail.json'), JSON_REPLY_OPTIONS);
    askedOverpassFor(BORDERS_QUERY_PART).reply(200, slowly('overpass-borders.json'), JSON_REPLY_OPTIONS);
    askedOverpassFor(TOWNS_QUERY_PART).reply(200, slowly('overpass-towns.json'), JSON_REPLY_OPTIONS);
    askedForIrailStations().reply(200, slowly('irail-stations.json'), JSON_REPLY_OPTIONS);
    askedForStationsCsv().reply(200, slowly('stations.csv'), TEXT_REPLY_OPTIONS);

    await fetchRaw(await createTempDirectory(), { pauseMs: 0 });

    expect(mostAtOnce).toBe(1);
  });

  test('tries again after 429, 504, a broken connection and an answer cut short by an error remark', async () => {
    const directory = await createTempDirectory();

    const answerCutShort = {
      ...JSON.parse(recorded('overpass-rail.json')),
      remark: 'runtime error: Query timed out',
    };

    answerCutShort.elements[0].id = 9;

    askedOverpassFor(RAIL_QUERY_PART).reply(429, '<html>Too Many Requests</html>', HTML_REPLY_OPTIONS);
    askedOverpassFor(RAIL_QUERY_PART).reply(504, '<html>Gateway Timeout</html>', HTML_REPLY_OPTIONS);
    askedOverpassFor(RAIL_QUERY_PART).replyWithError(new errors.SocketError('other side closed'));
    askedOverpassFor(RAIL_QUERY_PART).reply(200, answerCutShort, JSON_REPLY_OPTIONS);
    answerEverything();

    await fetchRaw(directory, { pauseMs: 0 });

    expect(await readFile(join(directory, 'rail.json'), 'utf8')).toBe(recorded('overpass-rail.json'));
    expect(readRequests()).toHaveLength(9);
  });

  describe('with fake timers', () => {
    const SIX_MINUTES_MS = 6 * 60_000;

    /** In real time: `expect.poll` would move the fake clock. */
    async function waitForFirstRequest(): Promise<void> {
      if (readRequests().length > 0) return;

      await sleep(1);
      await waitForFirstRequest();
    }

    beforeEach(() => {
      vi.useFakeTimers();

      // Vitest's fake timers don't change this one.
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((delayMs) => {
        const aborter = new AbortController();
        setTimeout(() => aborter.abort(new DOMException('Too late', 'TimeoutError')), delayMs);

        return aborter.signal;
      });
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    test('gives up on an answer after 6 minutes, and tries again', async () => {
      const directory = await createTempDirectory();

      askedOverpassFor(RAIL_QUERY_PART)
        .reply(200, 'too late', JSON_REPLY_OPTIONS)
        .delay(2 * SIX_MINUTES_MS);

      answerEverything();

      const download = fetchRaw(directory, { pauseMs: 0 });
      await waitForFirstRequest();

      const firstSignal: AbortSignal = vi.mocked(AbortSignal.timeout).mock.results[0]!.value;

      await vi.advanceTimersByTimeAsync(SIX_MINUTES_MS - 1);
      expect(firstSignal.aborted).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      expect(firstSignal.aborted).toBe(true);

      await download;

      expect(readRequests()).toHaveLength(6);
      expect(await readFile(join(directory, 'rail.json'), 'utf8')).toBe(recorded('overpass-rail.json'));
    });
  });

  test.each([
    ['an error remark', '{"elements":[],"remark":"runtime error: out of memory"}'],
    ['no elements', '{"elements":[]}'],
    ['HTML', '<html>'],
    ['half an answer', '{"elements":[{'],
  ])('an answer that stays bad is never saved: %s', async (_, body) => {
    const directory = await createTempDirectory();
    askedOverpassFor(RAIL_QUERY_PART).reply(200, body, JSON_REPLY_OPTIONS).times(5);

    await expect(fetchRaw(directory, { pauseMs: 0 })).rejects.toThrow('rail.json');

    expect(await readdir(directory)).toEqual([]);
  });

  test('a refused request is not repeated', async () => {
    askedOverpassFor(RAIL_QUERY_PART).reply(403, '<html>Forbidden</html>', HTML_REPLY_OPTIONS);

    await expect(fetchRaw(await createTempDirectory(), { pauseMs: 0 })).rejects.toThrow('403');

    expect(readRequests()).toHaveLength(1);
  });

  test('reads a compressed answer', async () => {
    const directory = await createTempDirectory();

    askedOverpassFor(RAIL_QUERY_PART).reply(200, gzipSync(recorded('overpass-rail.json')), {
      headers: { ...JSON_REPLY_OPTIONS.headers, 'content-encoding': 'gzip' },
    });

    answerAllButRail();

    await fetchRaw(directory, { pauseMs: 0 });

    expect(await readFile(join(directory, 'rail.json'), 'utf8')).toBe(recorded('overpass-rail.json'));
  });
});

const osmGeometry = (...points: LonLat[]) => points.map(([lon, lat]) => ({ lon, lat }));

/** A relation with these lines as its members, by their way id. */
const relation = (
  tags: Record<string, string>,
  linesByWay: Record<number, ReturnType<typeof osmGeometry>>,
) => ({
  type: 'relation',
  id: 1,
  tags,
  members: [
    { type: 'node', ref: 5, role: 'label' },
    ...Object.entries(linesByWay).map(([wayId, geometry]) => ({
      type: 'way', ref: Number(wayId), role: 'outer', geometry,
    })),
  ],
});

describe('parsers', () => {
  test('parseWays reads node ids, points and tags', () => {
    const railFile = {
      elements: [{
        type: 'way', id: 7, nodes: [1, 2], geometry: osmGeometry([4, 50], [4.1, 50]), tags: { ref: 'L1' },
      }],
    };

    expect(parseWays(railFile)).toEqual([{
      id: 7, osmNodeIds: [1, 2], points: [[4, 50], [4.1, 50]], tags: { ref: 'L1' },
    }]);
  });

  // West province: x 0..1; east province: x 1..2, with Brussels as a hole.
  // Ways 1 and 3 go around their west and east side, way 2 is the border between them, way 4 the
  // hole. Way 9 is the country's sea boundary, further west than the coast (way 1).
  const westOutline = osmGeometry([1, 0], [0, 0], [0, 1], [1, 1]);
  const betweenProvinces = osmGeometry([1, 0], [1, 1]);
  const eastOutline = osmGeometry([1, 1], [2, 1], [2, 0], [1, 0]);
  const brusselsOutline = osmGeometry([1.4, 0.4], [1.6, 0.4], [1.5, 0.6], [1.4, 0.4]);
  const seaBoundary = osmGeometry([1, 0], [-1, 0], [-1, 1], [1, 1]);

  const bordersFile = {
    elements: [
      relation({ admin_level: '2' }, { 3: eastOutline, 9: seaBoundary }),
      relation({ admin_level: '6' }, { 1: westOutline, 2: betweenProvinces }),
      relation({ admin_level: '6' }, { 2: betweenProvinces, 3: eastOutline, 4: brusselsOutline }),
      relation({ admin_level: '4' }, { 4: brusselsOutline }),
    ],
  };

  test("parseBelgium joins the country's ways into closed rings", () => {
    const rings = parseBelgium(bordersFile);

    expect(rings).toHaveLength(1);
    expect(rings[0]).toHaveLength(7);
    expect(rings[0]![0]).toEqual(rings[0]!.at(-1)!);
  });

  test('parseBelgium refuses an outline with a gap', () => {
    const withoutSeaBoundary = { elements: [relation({ admin_level: '2' }, { 3: eastOutline })] };

    expect(() => parseBelgium(withoutSeaBoundary)).toThrow('closed');
  });

  test('parseBorders gives each line one kind and follows the coast', () => {
    const borders = parseBorders(bordersFile);

    expect(borders.map(({ kind }) => kind)).toEqual([0, 1, 2]);
    expect(borders[0]!.points).toHaveLength(7); // ways 1 and 3, not the sea boundary
    expect(borders[0]!.points).toContainEqual([0, 0]);
    expect(borders[1]!.points).toEqual([[1, 0], [1, 1]]);
  });

  test('parseTowns prefers the English name and copes with a missing population', () => {
    const townNode = (tags: Record<string, string>) => ({
      type: 'node', id: 1, lon: 4, lat: 50, tags,
    });

    const townsFile = {
      elements: [
        townNode({ name: 'Bruxelles - Brussel', 'name:en': 'Brussels', population: '1 200 000' }),
        townNode({ name: 'Aalst' }),
      ],
    };

    expect(parseTowns(townsFile)).toEqual([
      { name: 'Brussels', position: [4, 50], population: 1200000 },
      { name: 'Aalst', position: [4, 50], population: 0 },
    ]);
  });
});
