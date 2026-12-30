import { describe, expect, test } from 'vitest';
import {
  haversine, simplify, type LonLat, type Ring,
} from '../src/geo.ts';
import {
  buildGraph, snapStations, type Edge, type Graph, type OsmWay,
} from '../src/graph.ts';

// A square "Belgium": lon 3..5, lat 50..51.
const belgium: Ring[] = [[[3, 50], [5, 50], [5, 51], [3, 51], [3, 50]]];

/** At lat 50.5, this many degrees of longitude / latitude make one metre. */
const LON_M = 1 / (111195 * Math.cos((50.5 * Math.PI) / 180));
const LAT_M = 1 / 111195;
/** A point x metres east and y metres north of 4.0, 50.5. */
const at = (x: number, y: number): LonLat => [4 + x * LON_M, 50.5 + y * LAT_M];

let wayId = 0;
function way(nodes: [id: number, at: LonLat][], tags: Record<string, string> = {}): OsmWay {
  wayId += 1;
  return {
    id: wayId,
    nodes: nodes.map((n) => n[0]),
    points: nodes.map((n) => n[1]),
    tags: { railway: 'rail', ...tags },
  };
}
const lineLength = (points: LonLat[]) => points.slice(1)
  .reduce((sum, p, i) => sum + haversine(points[i]!, p), 0);
/** Every edge must start and end where the other edges at that node do. */
function expectConsistent(g: Graph) {
  const where = new Map<number, LonLat>();
  g.edges.forEach((e) => {
    ([[e.from, e.points[0]!], [e.to, e.points.at(-1)!]] as const).forEach(([node, p]) => {
      expect(node).toBeLessThan(g.nodeCount);
      expect(where.get(node) ?? p).toEqual(p);
      where.set(node, p);
    });
  });
  expect(where.size).toBe(g.nodeCount);
}
const straight = (y: number, flags = 0, from = 0, to = 1): Edge => {
  const points = [at(0, y), at(1000, y)];
  return {
    from, to, flags, lengthM: lineLength(points), points,
  };
};

describe('buildGraph', () => {
  test('two ways sharing an OSM node id meet at one graph node', () => {
    // A T-junction: way 2 starts in the middle of way 1.
    const g = buildGraph([
      way([[1, at(0, 0)], [2, at(500, 0)], [3, at(1000, 0)]]),
      way([[2, at(500, 0)], [4, at(500, 500)]]),
    ], belgium);
    expect(g.nodeCount).toBe(4);
    expect(g.edges).toHaveLength(3);
    const ends = g.edges.flatMap((e) => [e.from, e.to]);
    const degrees = [0, 1, 2, 3].map((n) => ends.filter((e) => e === n).length).sort();
    expect(degrees).toEqual([1, 1, 1, 3]);
    expectConsistent(g);
  });

  test('a chain of ways without a junction becomes one edge', () => {
    // The middle way runs the other way round, as often happens in OSM.
    const [a, b, c, d, e] = [at(0, 0), at(400, 100), at(800, 0), at(1200, 300), at(1600, 0)];
    const g = buildGraph([
      way([[1, a], [2, b]]),
      way([[4, d], [3, c], [2, b]]),
      way([[4, d], [5, e]]),
    ], belgium);
    expect(g.nodeCount).toBe(2);
    expect(g.edges).toHaveLength(1);
    const edge = g.edges[0]!;
    expect(edge.points).toEqual([a, b, c, d, e]);
    const expected = lineLength([a, b, c, d, e]);
    expect(Math.abs(edge.lengthM - expected) / expected).toBeLessThan(0.01);
  });

  test('a closed loop without a junction is kept', () => {
    const g = buildGraph([
      way([[1, at(0, 0)], [2, at(100, 0)], [3, at(100, 100)], [1, at(0, 0)]]),
    ], belgium);
    expect(g.nodeCount).toBe(1);
    expect(g.edges).toHaveLength(1);
    expect(g.edges[0]!.points).toHaveLength(4);
  });

  test('ways that cross without a shared node are not joined', () => {
    const g = buildGraph([
      way([[1, at(-500, 0)], [2, at(500, 0)]]),
      way([[3, at(0, -500)], [4, at(0, 500)]]),
    ], belgium);
    expect(g.nodeCount).toBe(4);
    expect(g.edges).toHaveLength(2);
  });

  test('L1 is flagged 3, L2 is flagged 1, a crossover is flagged 4', () => {
    const flags = (tags: Record<string, string>) => {
      const g = buildGraph([way([[1, at(0, 0)], [2, at(500, 0)]], tags)], belgium);
      return g.edges[0]!.flags;
    };
    expect(flags({ ref: 'L1', highspeed: 'yes' })).toBe(3);
    expect(flags({ ref: 'L3' })).toBe(3); // one way on L3 has no highspeed tag
    expect(flags({ ref: 'L2', highspeed: 'yes' })).toBe(1);
    expect(flags({ ref: 'L4', highspeed: 'yes' })).toBe(1);
    expect(flags({ service: 'crossover' })).toBe(4);
    expect(flags({ service: 'crossover', highspeed: 'yes' })).toBe(4);
    expect(flags({ ref: 'L37', highspeed: 'no' })).toBe(0);
    expect(flags({ ref: 'L161' })).toBe(0);
  });

  test('a chain is not contracted where the flags change', () => {
    const g = buildGraph([
      way([[1, at(0, 0)], [2, at(500, 0)]], { ref: 'L36' }),
      way([[2, at(500, 0)], [3, at(1000, 0)]], { ref: 'L2' }),
    ], belgium);
    expect(g.nodeCount).toBe(3);
    expect(g.edges.map((e) => e.flags).sort()).toEqual([0, 1]);
  });

  test('edges further than 15 km outside Belgium are dropped', () => {
    const north = (km: number): LonLat => [4, 51 + km * 1000 * LAT_M];
    const g = buildGraph([
      way([[1, north(10)], [2, north(11)]]), // in the margin: kept
      way([[3, north(16)], [4, north(17)]]), // too far: dropped
    ], belgium);
    expect(g.edges).toHaveLength(1);
    expect(g.edges[0]!.points).toEqual([north(10), north(11)]);
  });

  test('a line leaving the margin ends at the first OSM node past 15 km', () => {
    const north = (km: number): LonLat => [4, 51 + km * 1000 * LAT_M];
    const nodes = Array.from({ length: 41 }, (_, i): [number, LonLat] => [i, north(i - 9.5)]);
    const g = buildGraph([way(nodes)], belgium);
    expect(g.edges).toHaveLength(1);
    expect(g.edges[0]!.points.at(-1)).toEqual(north(15.5));
    expect(g.nodeCount).toBe(2);
  });
});

describe('snapStations', () => {
  test('snapStations splits an edge at the closest point', () => {
    const before: Graph = { nodeCount: 2, edges: [straight(0, 1)] };
    const { graph, links } = snapStations(before, [at(300, 50)], 150);
    expect(graph.nodeCount).toBe(3);
    expect(graph.edges).toHaveLength(2);
    expect(links).toHaveLength(1);
    expect(links[0]!.station).toBe(0);
    expect(links[0]!.lengthM).toBeCloseTo(50, 0);
    const [first, second] = graph.edges as [Edge, Edge];
    const { node } = links[0]!;
    expect([first.from, first.to, second.from, second.to]).toEqual([0, node, node, 1]);
    expect(first.lengthM).toBeCloseTo(300, 0);
    expect(second.lengthM).toBeCloseTo(700, 0);
    expect([first.flags, second.flags]).toEqual([1, 1]);
    expect(haversine(first.points.at(-1)!, at(300, 0))).toBeLessThan(0.5);
    expectConsistent(graph);
    expect(before.edges).toHaveLength(1); // the input is left alone
  });

  test('a station beside two parallel tracks gets two links', () => {
    const before: Graph = { nodeCount: 4, edges: [straight(0), straight(20, 0, 2, 3)] };
    const { graph, links } = snapStations(before, [at(500, -30)], 150);
    expect(links).toHaveLength(2);
    expect(new Set(links.map((l) => l.node)).size).toBe(2);
    expect(graph.edges).toHaveLength(4);
    expectConsistent(graph);
  });

  test('several stations on one edge each get their own node, in order', () => {
    const before: Graph = { nodeCount: 2, edges: [straight(0)] };
    const stations = [at(800, 10), at(200, 10), at(500, -10)];
    const { graph, links } = snapStations(before, stations, 150);
    expect(graph.edges.map((e) => Math.round(e.lengthM / 10) * 10)).toEqual([200, 300, 300, 200]);
    expect(links.map((l) => l.station)).toEqual([0, 1, 2]);
    expect(links.map((l) => l.node)).toEqual([2, 0, 1].map((i) => graph.edges[i]!.to));
    expectConsistent(graph);
  });

  test('two stations at the same spot share a node', () => {
    const before: Graph = { nodeCount: 2, edges: [straight(0)] };
    const { graph, links } = snapStations(before, [at(500, 10), at(500, -10)], 150);
    expect(graph.edges).toHaveLength(2);
    expect(links[0]!.node).toBe(links[1]!.node);
  });

  test('a station at the end of a track links to the existing node', () => {
    const before: Graph = { nodeCount: 2, edges: [straight(0)] };
    const { graph, links } = snapStations(before, [at(1050, 0)], 150);
    expect(graph.edges).toHaveLength(1);
    expect(links).toEqual([{ station: 0, node: 1, lengthM: expect.any(Number) }]);
  });

  test('a station further than the radius gets no link', () => {
    const before: Graph = { nodeCount: 2, edges: [straight(0)] };
    expect(snapStations(before, [at(500, 160)], 150).links).toEqual([]);
  });

  test('a track cut in two by a junction gets one link, at its closest point', () => {
    const east = [at(1000, 0), at(2000, 0)];
    const edges = [straight(0), {
      from: 1, to: 2, flags: 0, lengthM: lineLength(east), points: east,
    }];
    const { links, graph } = snapStations({ nodeCount: 3, edges }, [at(950, 10)], 150);
    expect(links).toHaveLength(1);
    expect(links[0]!.lengthM).toBeCloseTo(10, 0);
    expectConsistent(graph);
  });

  test('an ordinary track keeps its link when only a restricted track comes closer', () => {
    const east = [at(1000, 0), at(2000, 0)];
    const edges = [straight(0, 3), {
      from: 1, to: 2, flags: 0, lengthM: lineLength(east), points: east,
    }];
    const { links } = snapStations({ nodeCount: 3, edges }, [at(950, 10)], 150);
    expect(links).toHaveLength(2);
    expect(links.map((l) => l.node)).toContain(1);
  });

  test('crossovers get no links', () => {
    const { links } = snapStations({ nodeCount: 2, edges: [straight(0, 4)] }, [at(500, 0)], 150);
    expect(links).toEqual([]);
  });
});

describe('simplify', () => {
  test('simplify keeps both end points', () => {
    const line = [at(0, 0), at(100, 5), at(200, -5), at(300, 0)];
    expect(simplify(line, 15)).toEqual([line[0]!, line[3]!]);
    expect(simplify([line[0]!, line[1]!], 15)).toEqual([line[0]!, line[1]!]);
  });

  test('simplify keeps corners bigger than the tolerance', () => {
    const line = [at(0, 0), at(100, 5), at(200, 100), at(300, 5), at(400, 0)];
    expect(simplify(line, 15)).toContainEqual(at(200, 100));
  });

  test('simplify keeps the shape of a closed ring', () => {
    const ring = [at(0, 0), at(500, 0), at(500, 500), at(0, 500), at(0, 0)];
    expect(simplify(ring, 15)).toEqual(ring);
  });
});
