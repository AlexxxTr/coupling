import { describe, expect, test } from 'vitest';
import type { MapInput } from '../src/encode.ts';
import type { Edge } from '../src/graph.ts';
import {
  findRoute, validate, type MapMeta, type Rules,
} from '../src/validate.ts';

const edge = (
  fromNodeNumber: number,
  toNodeNumber: number,
  lengthM: number,
  flags = 0,
): Edge => ({
  fromNodeNumber, toNodeNumber, flags, lengthM, points: [[4, 50], [4.1, 50]],
});

/**
 * Stations 0 and 1 are 7,148 m apart in a straight line. An ordinary track (nodes 0-1) joins them,
 * and so does a slightly longer high-speed one (nodes 2-3). Station 2 is closed and has no track.
 */
const createSample = (): { map: MapInput; meta: MapMeta; rules: Rules } => ({
  map: {
    nodeCount: 4,
    edges: [edge(0, 1, 7200), edge(2, 3, 7500, 1)],
    stations: [
      { position: [4, 50], flags: 1, rank: 1 },
      { position: [4.1, 50], flags: 1, rank: 1 },
      { position: [5, 50], flags: 0, rank: 0 },
    ],
    links: [
      { stationNumber: 0, nodeNumber: 0, lengthM: 10 },
      { stationNumber: 0, nodeNumber: 2, lengthM: 20 },
      { stationNumber: 1, nodeNumber: 1, lengthM: 10 },
      { stationNumber: 1, nodeNumber: 3, lengthM: 20 },
    ],
    towns: [{ position: [4, 50], population: 0 }],
    borders: [
      { kind: 0, points: [[3, 49], [6, 49], [6, 51], [3, 49]] },
      { kind: 1, points: [[4, 49], [4, 51]] },
      { kind: 2, points: [[4, 50], [4.1, 50], [4.1, 50.1], [4, 50]] },
    ],
  },
  meta: {
    towns: ['Town'],
    stations: [
      {
        id: '008800001', name: 'A', altNames: [], lon: 4, lat: 50, onMap: true, rank: 1,
      },
      {
        id: '008800002', name: 'B', altNames: [], lon: 4.1, lat: 50, onMap: true, rank: 1,
      },
      {
        id: '008800003', name: 'Closed', altNames: [], lon: 5, lat: 50, onMap: false, rank: 0,
      },
    ],
  },
  rules: {
    routes: [{ from: '008800001', to: '008800002', highSpeed: true }],
    expectedUnlinked: { '008800003': 'railway closed' },
  },
});

const problemsOf = ({ map, meta, rules }: ReturnType<typeof createSample>) => (
  validate(map, meta, rules).problems
);

describe('findRoute', () => {
  test('adds up track and link lengths', () => {
    const { map } = createSample();
    map.edges.pop(); // the high-speed one

    expect(findRoute(map, 0, 1)).toEqual({ lengthM: 7220, highSpeedM: 0 });
  });

  test('high-speed track counts for 0.9 of its length, but the real length is reported', () => {
    const { map } = createSample();
    expect(findRoute(map, 0, 1)).toEqual({ lengthM: 7540, highSpeedM: 7500 });

    map.edges[1]!.lengthM = 8100; // 0.9 x 8100 + 40 is more than 7220
    expect(findRoute(map, 0, 1)).toEqual({ lengthM: 7220, highSpeedM: 0 });
  });

  test('never uses restricted track', () => {
    const { map } = createSample();

    map.edges[1]!.flags = 3;
    expect(findRoute(map, 0, 1)).toEqual({ lengthM: 7220, highSpeedM: 0 });

    map.edges[0]!.flags = 2;
    expect(findRoute(map, 0, 1)).toBeUndefined();
  });

  test('runs along edges in both directions, over crossovers, and changes track at a station', () => {
    const { map } = createSample();
    // station 0 -> node 0 -> node 1 -> station 1 -> node 3 -> node 4 -> station 2
    map.nodeCount = 5;
    map.edges = [edge(1, 0, 100), edge(4, 3, 200, 4)];
    map.links.push({ stationNumber: 2, nodeNumber: 4, lengthM: 5 });

    expect(findRoute(map, 0, 2)).toEqual({ lengthM: 10 + 100 + 10 + 20 + 200 + 5, highSpeedM: 0 });
  });

  test('gives nothing when the tracks do not connect', () => {
    expect(findRoute(createSample().map, 0, 2)).toBeUndefined();
  });
});

describe('validate', () => {
  test('a good map has no problems, and the report names exceptions and routes', () => {
    const { map, meta, rules } = createSample();
    const { problems, report } = validate(map, meta, rules);

    expect(problems).toEqual([]);

    expect(report).toEqual([
      'No track: Closed (008800003), railway closed',
      'A–B: 7.5 km, 1.05 x straight line, 7.5 km high-speed',
    ]);
  });

  test('a Belgian station without a link fails, a foreign one does not', () => {
    const sampleWithUnlistedStation = createSample();
    sampleWithUnlistedStation.rules.expectedUnlinked = {};
    expect(problemsOf(sampleWithUnlistedStation)).toEqual(['Closed (008800003) has no track within reach']);

    const sampleWithForeignStation = createSample();
    sampleWithForeignStation.rules.expectedUnlinked = {};
    sampleWithForeignStation.meta.stations[2]!.id = '008400003';
    expect(problemsOf(sampleWithForeignStation)).toEqual([]);
  });

  test('an exception that has a link, or does not exist, fails', () => {
    const sampleWithOpenStation = createSample();
    sampleWithOpenStation.rules.expectedUnlinked['008800001'] = 'closed';
    expect(problemsOf(sampleWithOpenStation)).toEqual(['A (008800001) is listed as having no track, but has a link']);

    const sampleWithUnknownStation = createSample();
    sampleWithUnknownStation.rules.expectedUnlinked['008899999'] = 'closed';
    expect(problemsOf(sampleWithUnknownStation)).toEqual(['008899999 is listed as having no track, but is not a station']);
  });

  test('a route that is missing, too long or without high-speed track fails', () => {
    const sampleWithoutTracks = createSample();
    sampleWithoutTracks.map.edges = [];
    expect(problemsOf(sampleWithoutTracks)).toEqual(['A–B: no path']);

    const sampleWithLongTrack = createSample();
    sampleWithLongTrack.map.edges = [edge(0, 1, 11500, 1)];
    expect(problemsOf(sampleWithLongTrack)).toEqual(['A–B: 1.61 x the straight line, more than 1.6']);

    // The limit is on real metres: at 0.9 of its length this one would pass.
    const sampleWithLongFastTrack = createSample();
    sampleWithLongFastTrack.map.edges = [edge(0, 1, 12000, 1)];
    expect(problemsOf(sampleWithLongFastTrack)).toHaveLength(1);

    const sampleJustUnderLimit = createSample();
    sampleJustUnderLimit.map.edges = [edge(0, 1, 11400, 1)];
    expect(problemsOf(sampleJustUnderLimit)).toEqual([]);

    const sampleWithoutFastTrack = createSample();
    sampleWithoutFastTrack.map.edges.pop();
    expect(problemsOf(sampleWithoutFastTrack)).toEqual(['A–B: no high-speed track used']);
  });

  test('a route to an unknown station fails', () => {
    const sampleWithUnknownEnd = createSample();
    sampleWithUnknownEnd.rules.routes[0]!.to = '008812345';

    expect(problemsOf(sampleWithUnknownEnd)).toEqual(['Route to check: no station 008812345']);
  });

  test('the rank must be the same in both files, as far as 32-bit floats go', () => {
    const sampleWithRoundedRank = createSample();
    sampleWithRoundedRank.map.stations[0]!.rank = Math.fround(12.3);
    sampleWithRoundedRank.meta.stations[0]!.rank = 12.3;
    expect(problemsOf(sampleWithRoundedRank)).toEqual([]);

    const sampleWithOtherRank = createSample();
    sampleWithOtherRank.meta.stations[0]!.rank = 7;
    expect(problemsOf(sampleWithOtherRank)).toEqual(['A (008800001) has another rank in map.bin']);
  });

  test('the map flag, the links and onMap must agree', () => {
    const sampleWithoutFlag = createSample();
    sampleWithoutFlag.map.stations[0]!.flags = 0;
    expect(problemsOf(sampleWithoutFlag)).toEqual(['A (008800001): map flag, onMap and links do not agree']);

    const sampleWithWrongOnMap = createSample();
    sampleWithWrongOnMap.meta.stations[2]!.onMap = true;
    expect(problemsOf(sampleWithWrongOnMap)).toEqual(['Closed (008800003): map flag, onMap and links do not agree']);
  });

  test('the two files must list the same stations and towns', () => {
    const sampleWithoutTowns = createSample();
    sampleWithoutTowns.meta.towns = [];
    expect(problemsOf(sampleWithoutTowns)).toEqual(['map.bin has 1 towns, map-meta.json 0']);

    const sampleWithMissingStation = createSample();
    sampleWithMissingStation.meta.stations.pop();
    expect(problemsOf(sampleWithMissingStation)).toEqual(['map.bin has 3 stations, map-meta.json 2']);

    const sampleWithMovedStation = createSample();
    sampleWithMovedStation.meta.stations[1]!.lat = 51;
    expect(problemsOf(sampleWithMovedStation)).toEqual(['B (008800002) is at another place in map.bin']);
  });

  test('every kind of border must be there, and outlines must be closed', () => {
    const sampleWithoutProvinces = createSample();
    sampleWithoutProvinces.map.borders.splice(1, 1);
    expect(problemsOf(sampleWithoutProvinces)).toEqual(['No province border']);

    const sampleWithOpenCountry = createSample();
    sampleWithOpenCountry.map.borders[0]!.points.pop();
    expect(problemsOf(sampleWithOpenCountry)).toEqual(['A country border is not closed']);

    const sampleWithOpenRegion = createSample();
    sampleWithOpenRegion.map.borders[2]!.points.pop();
    expect(problemsOf(sampleWithOpenRegion)).toEqual(['A Brussels region border is not closed']);
  });
});
