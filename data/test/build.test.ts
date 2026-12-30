import {
  afterEach, beforeEach, describe, expect, test,
} from 'vitest';
import {
  mkdtemp, readdir, readFile, rm,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildMap, writeMap, type RawFiles } from '../src/build.ts';
import { decodeMap } from '../src/encode.ts';
import { lengthInMetres, type LonLat } from '../src/geo.ts';
import type { Rules } from '../src/validate.ts';

const osmGeometry = (...points: LonLat[]) => points.map(([lon, lat]) => ({ lon, lat }));

/** A relation with these lines as its members, by their way id. */
const relation = (admin_level: string, linesByWay: Record<string, LonLat[]>) => ({
  type: 'relation',
  id: 1,
  tags: { admin_level },
  members: Object.entries(linesByWay).map(([wayId, points]) => ({
    type: 'way',
    ref: Number(wayId),
    geometry: osmGeometry(...points),
  })),
});

const irailStation = (
  id: string,
  name: string,
  standardname: string,
  [lon, lat]: LonLat,
) => ({
  id: `BE.NMBS.${id}`, name, standardname, locationX: String(lon), locationY: String(lat),
});

// Two provinces beside each other: the way around each of them, and the border between them.
const westOutline: LonLat[] = [[4, 50], [3, 50], [3, 51], [4, 51]];
const betweenProvinces: LonLat[] = [[4, 50], [4, 51]];
const eastOutline: LonLat[] = [[4, 51], [5, 51], [5, 50], [4, 50]];
const brusselsOutline: LonLat[] = [[4.4, 50.4], [4.6, 50.4], [4.5, 50.6], [4.4, 50.4]];
// Two separate rings of the country, as Baarle-Hertog has many. Under 1 km around:
const tinyRing: LonLat[] = [[4.8, 50.8], [4.803, 50.8], [4.803, 50.803], [4.8, 50.8]];
// About 9 km around:
const largeRing: LonLat[] = [[4.2, 50.8], [4.23, 50.8], [4.23, 50.83], [4.2, 50.8]];

const TRACK: LonLat[] = [[4.1, 50.5], [4.15, 50.50012], [4.2, 50.5]];

const createRawFiles = (): RawFiles => ({
  rail: {
    elements: [{
      // Ghent sits beside the start; the bend of about 13 m disappears when the line is
      // simplified.
      type: 'way',
      id: 1,
      nodes: [1, 2, 3],
      tags: {},
      geometry: osmGeometry(...TRACK),
    }],
  },
  borders: {
    elements: [
      relation('2', { 1: westOutline, 3: eastOutline }),
      relation('6', { 1: westOutline, 2: betweenProvinces, 5: largeRing }),
      relation('6', {
        2: betweenProvinces, 3: eastOutline, 4: brusselsOutline, 6: tinyRing,
      }),
      relation('4', { 4: brusselsOutline }),
    ],
  },
  towns: {
    elements: [{
      type: 'node', id: 1, lon: 4.5, lat: 50.5, tags: { name: 'Brussel', 'name:en': 'Brussels' },
    }],
  },
  stations: {
    station: [
      irailStation('008800001', 'Ghent', 'Gent', [4.1, 50.5005]),
      irailStation('008800002', 'B', 'B', [4.2, 50.5]),
      irailStation('008400003', 'Far', 'Far', [9, 50]),
    ],
  },
  stationsCsv: [
    'URI,name,alternative-fr,alternative-nl,alternative-de,alternative-en,avg_stop_times',
    'http://irail.be/stations/NMBS/008800001,Gent,Gand,Gent,,Ghent,12.5',
    'http://irail.be/stations/NMBS/008800002,B,,,,,',
  ].join('\n'),
});

const createRules = (): Rules => ({
  routes: [{ from: '008800001', to: '008800002' }],
  expectedUnlinked: {},
});

describe('buildMap', () => {
  test('stations get a rank, other names, and are on the map when they have a link', () => {
    const { map, meta } = buildMap(createRawFiles());

    expect(meta.stations).toEqual([
      {
        id: '008800001', name: 'Ghent', altNames: ['Gent', 'Gand'], lat: 50.5005, lon: 4.1, onMap: true, rank: 12.5,
      },
      {
        id: '008800002', name: 'B', altNames: [], lat: 50.5, lon: 4.2, onMap: true, rank: 0,
      },
      {
        id: '008400003', name: 'Far', altNames: [], lat: 50, lon: 9, onMap: false, rank: 0,
      },
    ]);

    expect(map.stations).toEqual([
      { position: [4.1, 50.5005], flags: 1, rank: 12.5 },
      { position: [4.2, 50.5], flags: 1, rank: 0 }, // empty in the CSV
      { position: [9, 50], flags: 0, rank: 0 }, // not in the CSV
    ]);

    expect(map.links.map(({ stationNumber }) => stationNumber)).toEqual([0, 1]);
  });

  test('towns without a population get 0', () => {
    const { map, meta } = buildMap(createRawFiles());

    expect(meta.towns).toEqual(['Brussels']);
    expect(map.towns).toEqual([{ position: [4.5, 50.5], population: 0 }]);
  });

  test('tracks are simplified but keep their real length', () => {
    const { edges } = buildMap(createRawFiles()).map;

    expect(edges).toHaveLength(1);

    const { points, lengthM } = edges[0]!;
    expect(points).toEqual([[4.1, 50.5], [4.2, 50.5]]);
    expect(lengthM).toBeCloseTo(lengthInMetres(TRACK), 6);
    expect(lengthM).toBeGreaterThan(lengthInMetres(points) + 0.01);
  });

  test('borders keep their kind; country rings under 3 km around are left out', () => {
    const { borders } = buildMap(createRawFiles()).map;

    // The outline has 6 points: the one halfway along its straight north side is simplified away.
    const kindsAndPointCounts = borders.map(({ kind, points }) => [kind, points.length]);

    expect(kindsAndPointCounts).toEqual([[0, 6], [0, 4], [1, 2], [2, 4]]);
  });

  test('a CSV with other columns or quotes is refused', () => {
    const withoutRank = { ...createRawFiles(), stationsCsv: 'URI,name\nx,y' };
    const withQuotes = { ...createRawFiles(), stationsCsv: `${createRawFiles().stationsCsv}\n"a,b",c` };

    expect(() => buildMap(withoutRank)).toThrow('avg_stop_times');
    expect(() => buildMap(withQuotes)).toThrow('quotes');
  });
});

describe('writeMap', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'coupling-'));
  });

  afterEach(() => rm(directory, { recursive: true }));

  test('writes both files, the same bytes every time', async () => {
    const fileNames = ['map-meta.json', 'map.bin'];
    const readFiles = () => Promise.all(fileNames.map((name) => readFile(join(directory, name))));

    await writeMap(buildMap(createRawFiles()), directory, createRules());
    expect((await readdir(directory)).sort()).toEqual(fileNames);

    const firstFiles = await readFiles();

    await writeMap(buildMap(createRawFiles()), directory, createRules());
    expect(await readFiles()).toEqual(firstFiles);

    const [metaFile, mapFile] = firstFiles;
    expect(decodeMap(mapFile!).stations).toHaveLength(3);
    expect(JSON.parse(new TextDecoder().decode(metaFile))).toEqual(buildMap(createRawFiles()).meta);
  });

  test('writes nothing when a check fails', async () => {
    const strictRules: Rules = {
      ...createRules(),
      routes: [{ from: '008800001', to: '008800002', highSpeed: true }],
    };

    await expect(writeMap(buildMap(createRawFiles()), directory, strictRules)).rejects.toThrow('no high-speed track used');

    expect(await readdir(directory)).toEqual([]);
  });
});
