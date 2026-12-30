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
import { lineLength, type LonLat } from '../src/geo.ts';
import type { Rules } from '../src/validate.ts';

const geometry = (...points: LonLat[]) => points.map(([lon, lat]) => ({ lon, lat }));
const relation = (admin_level: string, members: Record<string, LonLat[]>) => ({
  type: 'relation',
  id: 1,
  tags: { admin_level },
  members: Object.entries(members).map(([ref, points]) => ({ type: 'way', ref: Number(ref), geometry: geometry(...points) })),
});
const station = (id: string, name: string, standardname: string, lon: number, lat: number) => ({
  id: `BE.NMBS.${id}`, name, standardname, locationX: String(lon), locationY: String(lat),
});

const west: LonLat[] = [[4, 50], [3, 50], [3, 51], [4, 51]];
const shared: LonLat[] = [[4, 50], [4, 51]];
const east: LonLat[] = [[4, 51], [5, 51], [5, 50], [4, 50]];
const brussels: LonLat[] = [[4.4, 50.4], [4.6, 50.4], [4.5, 50.6], [4.4, 50.4]];
// Under 1 km around.
const parcel: LonLat[] = [[4.8, 50.8], [4.803, 50.8], [4.803, 50.803], [4.8, 50.8]];
// About 9 km around.
const exclave: LonLat[] = [[4.2, 50.8], [4.23, 50.8], [4.23, 50.83], [4.2, 50.8]];

const raw = (): RawFiles => ({
  rail: {
    elements: [{
      // Station A sits beside the start; the bend of about 13 m disappears when the line is
      // simplified.
      type: 'way',
      id: 1,
      nodes: [1, 2, 3],
      tags: {},
      geometry: geometry([4.1, 50.5], [4.15, 50.50012], [4.2, 50.5]),
    }],
  },
  borders: {
    elements: [
      relation('2', { 1: west, 3: east }),
      relation('6', { 1: west, 2: shared, 5: exclave }),
      relation('6', {
        2: shared, 3: east, 4: brussels, 6: parcel,
      }),
      relation('4', { 4: brussels }),
    ],
  },
  towns: {
    elements: [{
      type: 'node', id: 1, lon: 4.5, lat: 50.5, tags: { name: 'Brussel', 'name:en': 'Brussels' },
    }],
  },
  stations: {
    station: [
      station('008800001', 'Ghent', 'Gent', 4.1, 50.5005),
      station('008800002', 'B', 'B', 4.2, 50.5),
      station('008400003', 'Far', 'Far', 9, 50),
    ],
  },
  stationsCsv: [
    'URI,name,alternative-fr,alternative-nl,alternative-de,alternative-en,avg_stop_times',
    'http://irail.be/stations/NMBS/008800001,Gent,Gand,Gent,,Ghent,12.5',
    'http://irail.be/stations/NMBS/008800002,B,,,,,',
  ].join('\n'),
});
const rules = (): Rules => ({ routes: [{ from: '008800001', to: '008800002' }], expectedUnlinked: {} });

describe('buildMap', () => {
  test('stations get a rank, other names, and are on the map when they have a link', () => {
    const { map, meta } = buildMap(raw());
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
      { at: [4.1, 50.5005], flags: 1, rank: 12.5 },
      { at: [4.2, 50.5], flags: 1, rank: 0 }, // empty in the CSV
      { at: [9, 50], flags: 0, rank: 0 }, // not in the CSV
    ]);
    expect(map.links.map((l) => l.station)).toEqual([0, 1]);
  });

  test('towns without a population get 0', () => {
    const { map, meta } = buildMap(raw());
    expect(meta.towns).toEqual(['Brussels']);
    expect(map.towns).toEqual([{ at: [4.5, 50.5], population: 0 }]);
  });

  test('tracks are simplified but keep their real length', () => {
    const { edges } = buildMap(raw()).map;
    expect(edges).toHaveLength(1);
    expect(edges[0]!.points).toEqual([[4.1, 50.5], [4.2, 50.5]]);
    const real = lineLength([[4.1, 50.5], [4.15, 50.50012], [4.2, 50.5]]);
    expect(edges[0]!.lengthM).toBeCloseTo(real, 6);
    expect(edges[0]!.lengthM).toBeGreaterThan(lineLength(edges[0]!.points) + 0.01);
  });

  test('borders keep their kind; country rings under 3 km around are left out', () => {
    const { borders } = buildMap(raw()).map;
    // The outline has 6 points: the one halfway along its straight north side is simplified away.
    expect(borders.map((b) => [b.kind, b.points.length])).toEqual([[0, 6], [0, 4], [1, 2], [2, 4]]);
  });

  test('a CSV with other columns or quotes is refused', () => {
    expect(() => buildMap({ ...raw(), stationsCsv: 'URI,name\nx,y' })).toThrow('avg_stop_times');
    expect(() => buildMap({ ...raw(), stationsCsv: `${raw().stationsCsv}\n"a,b",c` })).toThrow('quotes');
  });
});

describe('writeMap', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'coupling-'));
  });
  afterEach(() => rm(dir, { recursive: true }));
  const read = (name: string) => readFile(join(dir, name));

  test('writes both files, the same bytes every time', async () => {
    const files = ['map-meta.json', 'map.bin'];
    await writeMap(buildMap(raw()), dir, rules());
    expect((await readdir(dir)).sort()).toEqual(files);
    const first = await Promise.all(files.map(read));
    await writeMap(buildMap(raw()), dir, rules());
    expect(await Promise.all(files.map(read))).toEqual(first);
    expect(decodeMap(first[1]!).stations).toHaveLength(3);
    expect(JSON.parse(new TextDecoder().decode(first[0]))).toEqual(buildMap(raw()).meta);
  });

  test('writes nothing when a check fails', async () => {
    const strict = { ...rules(), routes: [{ from: '008800001', to: '008800002', highSpeed: true as const }] };
    await expect(writeMap(buildMap(raw()), dir, strict)).rejects.toThrow('no high-speed track used');
    expect(await readdir(dir)).toEqual([]);
  });
});
