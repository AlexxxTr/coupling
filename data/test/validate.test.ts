import { describe, expect, test } from 'vitest';
import type { MapInput } from '../src/encode.ts';
import type { Edge } from '../src/graph.ts';
import {
  findRoute, validate, type MapMeta, type Rules,
} from '../src/validate.ts';

const edge = (from: number, to: number, lengthM: number, flags = 0): Edge => ({
  from, to, flags, lengthM, points: [[4, 50], [4.1, 50]],
});

/**
 * Stations 0 and 1 are 7,148 m apart in a straight line. An ordinary track (nodes 0-1) joins them, and so does
 * a slightly longer high-speed one (nodes 2-3). Station 2 is closed and has no track.
 */
const sample = (): { map: MapInput; meta: MapMeta; rules: Rules } => ({
  map: {
    nodeCount: 4,
    edges: [edge(0, 1, 7200), edge(2, 3, 7500, 1)],
    stations: [
      { at: [4, 50], flags: 1, rank: 1 },
      { at: [4.1, 50], flags: 1, rank: 1 },
      { at: [5, 50], flags: 0, rank: 0 },
    ],
    links: [
      { station: 0, node: 0, lengthM: 10 }, { station: 0, node: 2, lengthM: 20 },
      { station: 1, node: 1, lengthM: 10 }, { station: 1, node: 3, lengthM: 20 },
    ],
    towns: [{ at: [4, 50], population: 0 }],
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
const problemsAfter = (change: (sample_: ReturnType<typeof sample>) => void) => {
  const s = sample();
  change(s);
  return validate(s.map, s.meta, s.rules).problems;
};

describe('findRoute', () => {
  test('adds up track and link lengths', () => {
    const { map } = sample();
    map.edges.pop();
    expect(findRoute(map, 0, 1)).toEqual({ lengthM: 7220, highSpeedM: 0 });
  });

  test('high-speed track counts for 0.9 of its length, but the real length is reported', () => {
    const { map } = sample();
    expect(findRoute(map, 0, 1)).toEqual({ lengthM: 7540, highSpeedM: 7500 });
    map.edges[1]!.lengthM = 8100; // 0.9 x 8100 + 40 is more than 7220
    expect(findRoute(map, 0, 1)).toEqual({ lengthM: 7220, highSpeedM: 0 });
  });

  test('never uses restricted track', () => {
    const { map } = sample();
    map.edges[1]!.flags = 3;
    expect(findRoute(map, 0, 1)).toEqual({ lengthM: 7220, highSpeedM: 0 });
    map.edges[0]!.flags = 2;
    expect(findRoute(map, 0, 1)).toBeUndefined();
  });

  test('runs along edges in both directions, over crossovers, and changes track at a station', () => {
    const { map } = sample();
    // 0 -> node 0 -> node 1 -> station 1 -> node 3 -> node 4 -> station 2
    map.nodeCount = 5;
    map.edges = [edge(1, 0, 100), edge(4, 3, 200, 4)];
    map.links.push({ station: 2, node: 4, lengthM: 5 });
    expect(findRoute(map, 0, 2)).toEqual({ lengthM: 10 + 100 + 10 + 20 + 200 + 5, highSpeedM: 0 });
  });

  test('gives nothing when the tracks do not connect', () => {
    expect(findRoute(sample().map, 0, 2)).toBeUndefined();
  });
});

describe('validate', () => {
  test('a good map has no problems, and the report names exceptions and routes', () => {
    const { map, meta, rules } = sample();
    const { problems, report } = validate(map, meta, rules);
    expect(problems).toEqual([]);
    expect(report).toEqual([
      'No track: Closed (008800003), railway closed',
      'A–B: 7.5 km, 1.05 x straight line, 7.5 km high-speed',
    ]);
  });

  test('a Belgian station without a link fails, a foreign one does not', () => {
    expect(problemsAfter((s) => {
      s.rules.expectedUnlinked = {};
    })).toEqual(['Closed (008800003) has no track within reach']);
    expect(problemsAfter((s) => {
      s.rules.expectedUnlinked = {};
      s.meta.stations[2]!.id = '008400003';
    })).toEqual([]);
  });

  test('an exception that has a link, or does not exist, fails', () => {
    expect(problemsAfter((s) => {
      s.rules.expectedUnlinked['008800001'] = 'closed';
    }))
      .toEqual(['A (008800001) is listed as having no track, but has a link']);
    expect(problemsAfter((s) => {
      s.rules.expectedUnlinked['008899999'] = 'closed';
    }))
      .toEqual(['008899999 is listed as having no track, but is not a station']);
  });

  test('a route that is missing, too long or without high-speed track fails', () => {
    expect(problemsAfter((s) => {
      s.map.edges = [];
    })).toEqual(['A–B: no path']);
    expect(problemsAfter((s) => {
      s.map.edges = [edge(0, 1, 11500, 1)];
    }))
      .toEqual(['A–B: 1.61 x the straight line, more than 1.6']);
    // The limit is on real metres: at 0.9 of its length this one would pass.
    expect(problemsAfter((s) => {
      s.map.edges = [edge(0, 1, 12000, 1)];
    })).toHaveLength(1);
    expect(problemsAfter((s) => {
      s.map.edges = [edge(0, 1, 11400, 1)];
    })).toEqual([]);
    expect(problemsAfter((s) => {
      s.map.edges.pop();
    })).toEqual(['A–B: no high-speed track used']);
  });

  test('a route to an unknown station fails', () => {
    expect(problemsAfter((s) => {
      s.rules.routes[0]!.to = '008812345';
    })).toEqual(['Route to check: no station 008812345']);
  });

  test('the rank must be the same in both files, as far as 32-bit floats go', () => {
    expect(problemsAfter((s) => {
      s.map.stations[0]!.rank = Math.fround(12.3); s.meta.stations[0]!.rank = 12.3;
    })).toEqual([]);
    expect(problemsAfter((s) => {
      s.meta.stations[0]!.rank = 7;
    })).toEqual(['A (008800001) has another rank in map.bin']);
  });

  test('the map flag, the links and onMap must agree', () => {
    expect(problemsAfter((s) => {
      s.map.stations[0]!.flags = 0;
    })).toEqual(['A (008800001): map flag, onMap and links do not agree']);
    expect(problemsAfter((s) => {
      s.meta.stations[2]!.onMap = true;
    }))
      .toEqual(['Closed (008800003): map flag, onMap and links do not agree']);
  });

  test('the two files must list the same stations and towns', () => {
    expect(problemsAfter((s) => {
      s.meta.towns = [];
    })).toEqual(['map.bin has 1 towns, map-meta.json 0']);
    expect(problemsAfter((s) => {
      s.meta.stations.pop();
    })).toEqual(['map.bin has 3 stations, map-meta.json 2']);
    expect(problemsAfter((s) => {
      s.meta.stations[1]!.lat = 51;
    }))
      .toEqual(['B (008800002) is at another place in map.bin']);
  });

  test('every kind of border must be there, and outlines must be closed', () => {
    expect(problemsAfter((s) => {
      s.map.borders.splice(1, 1);
    })).toEqual(['No province border']);
    expect(problemsAfter((s) => {
      s.map.borders[0]!.points.pop();
    })).toEqual(['A country border is not closed']);
    expect(problemsAfter((s) => {
      s.map.borders[2]!.points.pop();
    })).toEqual(['A Brussels region border is not closed']);
  });
});
