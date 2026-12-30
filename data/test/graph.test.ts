import { describe, expect, test } from 'vitest';
import {
  distanceInMetres, lengthInMetres, simplify, type LonLat, type Ring,
} from '../src/geo.ts';
import {
  buildGraph, snapStations, type Edge, type Graph, type OsmWay,
} from '../src/graph.ts';

// A square "Belgium": lon 3..5, lat 50..51.
const belgium: Ring[] = [[[3, 50], [5, 50], [5, 51], [3, 51], [3, 50]]];

/** At lat 50.5, this many degrees of longitude / latitude make one metre. */
const LON_DEGREES_PER_METRE = 1 / (111195 * Math.cos((50.5 * Math.PI) / 180));
const LAT_DEGREES_PER_METRE = 1 / 111195;

/** A point some metres east and north of 4.0, 50.5. */
const at = (eastM: number, northM: number): LonLat => [
  4 + eastM * LON_DEGREES_PER_METRE,
  50.5 + northM * LAT_DEGREES_PER_METRE,
];

/** A point some kilometres north of Belgium. */
const northOfBelgium = (km: number): LonLat => [4, 51 + km * 1000 * LAT_DEGREES_PER_METRE];

let lastWayId = 0;

function way(
  nodes: [osmNodeId: number, position: LonLat][],
  tags: Record<string, string> = {},
): OsmWay {
  lastWayId += 1;

  return {
    id: lastWayId,
    osmNodeIds: nodes.map(([osmNodeId]) => osmNodeId),
    points: nodes.map(([, position]) => position),
    tags: { railway: 'rail', ...tags },
  };
}

/** An edge that is not split yet: from node 0 to node 1, unless told otherwise. */
const edgeAlong = (
  points: LonLat[],
  { flags = 0, fromNodeNumber = 0, toNodeNumber = 1 }: Partial<Edge> = {},
): Edge => ({
  fromNodeNumber, toNodeNumber, flags, lengthM: lengthInMetres(points), points,
});

/** A straight kilometre to the east, this far north of 4.0, 50.5. */
const straightEdge = (northM: number, options?: Partial<Edge>) => (
  edgeAlong([at(0, northM), at(1000, northM)], options)
);

/** The kilometre of track after `straightEdge(0)`. */
const createNextStraightEdge = () => (
  edgeAlong([at(1000, 0), at(2000, 0)], { fromNodeNumber: 1, toNodeNumber: 2 })
);

/** Every edge must start and end where the other edges at that node do. */
function expectConsistent(graph: Graph) {
  const nodePositions = new Map<number, LonLat>();

  graph.edges.forEach(({ fromNodeNumber, toNodeNumber, points }) => {
    const ends = [[fromNodeNumber, points[0]!], [toNodeNumber, points.at(-1)!]] as const;

    ends.forEach(([nodeNumber, position]) => {
      expect(nodeNumber).toBeLessThan(graph.nodeCount);
      expect(nodePositions.get(nodeNumber) ?? position).toEqual(position);

      nodePositions.set(nodeNumber, position);
    });
  });

  expect(nodePositions.size).toBe(graph.nodeCount);
}

describe('buildGraph', () => {
  test('two ways sharing an OSM node id meet at one graph node', () => {
    // A T-junction: way 2 starts in the middle of way 1.
    const graph = buildGraph([
      way([[1, at(0, 0)], [2, at(500, 0)], [3, at(1000, 0)]]),
      way([[2, at(500, 0)], [4, at(500, 500)]]),
    ], belgium);

    expect(graph.nodeCount).toBe(4);
    expect(graph.edges).toHaveLength(3);

    const endNodeNumbers = graph.edges.flatMap((edge) => [edge.fromNodeNumber, edge.toNodeNumber]);

    const edgeCounts = [0, 1, 2, 3].map((nodeNumber) => (
      endNodeNumbers.filter((endNodeNumber) => endNodeNumber === nodeNumber).length
    ));

    expect(edgeCounts.sort()).toEqual([1, 1, 1, 3]);

    expectConsistent(graph);
  });

  test('a chain of ways without a junction becomes one edge', () => {
    const points = [at(0, 0), at(400, 100), at(800, 0), at(1200, 300), at(1600, 0)] as const;

    // The middle way runs the other way round, as often happens in OSM.
    const graph = buildGraph([
      way([[1, points[0]], [2, points[1]]]),
      way([[4, points[3]], [3, points[2]], [2, points[1]]]),
      way([[4, points[3]], [5, points[4]]]),
    ], belgium);

    expect(graph.nodeCount).toBe(2);
    expect(graph.edges).toHaveLength(1);

    const edge = graph.edges[0]!;
    expect(edge.points).toEqual(points);

    const expectedLengthM = lengthInMetres([...points]);
    const relativeError = Math.abs(edge.lengthM - expectedLengthM) / expectedLengthM;
    expect(relativeError).toBeLessThan(0.01);
  });

  test('a closed loop without a junction is kept', () => {
    const graph = buildGraph([
      way([[1, at(0, 0)], [2, at(100, 0)], [3, at(100, 100)], [1, at(0, 0)]]),
    ], belgium);

    expect(graph.nodeCount).toBe(1);
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]!.points).toHaveLength(4);
  });

  test('ways that cross without a shared node are not joined', () => {
    const graph = buildGraph([
      way([[1, at(-500, 0)], [2, at(500, 0)]]),
      way([[3, at(0, -500)], [4, at(0, 500)]]),
    ], belgium);

    expect(graph.nodeCount).toBe(4);
    expect(graph.edges).toHaveLength(2);
  });

  test('L1 is flagged 3, L2 is flagged 1, a crossover is flagged 4', () => {
    const flagsWith = (tags: Record<string, string>) => {
      const graph = buildGraph([way([[1, at(0, 0)], [2, at(500, 0)]], tags)], belgium);
      return graph.edges[0]!.flags;
    };

    expect(flagsWith({ ref: 'L1', highspeed: 'yes' })).toBe(3);
    expect(flagsWith({ ref: 'L3' })).toBe(3); // one way on L3 has no highspeed tag
    expect(flagsWith({ ref: 'L2', highspeed: 'yes' })).toBe(1);
    expect(flagsWith({ ref: 'L4', highspeed: 'yes' })).toBe(1);
    expect(flagsWith({ service: 'crossover' })).toBe(4);
    expect(flagsWith({ service: 'crossover', highspeed: 'yes' })).toBe(4);
    expect(flagsWith({ ref: 'L37', highspeed: 'no' })).toBe(0);
    expect(flagsWith({ ref: 'L161' })).toBe(0);
  });

  test('a chain is not contracted where the flags change', () => {
    const graph = buildGraph([
      way([[1, at(0, 0)], [2, at(500, 0)]], { ref: 'L36' }),
      way([[2, at(500, 0)], [3, at(1000, 0)]], { ref: 'L2' }),
    ], belgium);

    expect(graph.nodeCount).toBe(3);
    expect(graph.edges.map(({ flags }) => flags).sort()).toEqual([0, 1]);
  });

  test('edges further than 15 km outside Belgium are dropped', () => {
    const inMargin = way([[1, northOfBelgium(10)], [2, northOfBelgium(11)]]);
    const tooFar = way([[3, northOfBelgium(16)], [4, northOfBelgium(17)]]);

    const graph = buildGraph([inMargin, tooFar], belgium);

    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]!.points).toEqual([northOfBelgium(10), northOfBelgium(11)]);
  });

  test('a line leaving the margin ends at the first OSM node past 15 km', () => {
    // A node every kilometre, from 9.5 km inside Belgium to 30.5 km outside it.
    const nodes = Array.from({ length: 41 }, (_, i): [number, LonLat] => [
      i,
      northOfBelgium(i - 9.5),
    ]);

    const graph = buildGraph([way(nodes)], belgium);

    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]!.points.at(-1)).toEqual(northOfBelgium(15.5));
    expect(graph.nodeCount).toBe(2);
  });
});

describe('snapStations', () => {
  /** One straight kilometre of track. */
  const createSingleTrack = (): Graph => ({ nodeCount: 2, edges: [straightEdge(0)] });

  test('snapStations splits an edge at the closest point', () => {
    const before: Graph = { nodeCount: 2, edges: [straightEdge(0, { flags: 1 })] };

    const { graph, links } = snapStations(before, [at(300, 50)], 150);

    expect(graph.nodeCount).toBe(3);
    expect(graph.edges).toHaveLength(2);
    expect(links).toHaveLength(1);

    const link = links[0]!;
    expect(link.stationNumber).toBe(0);
    expect(link.lengthM).toBeCloseTo(50, 0);

    const [first, second] = graph.edges as [Edge, Edge];
    expect([first.fromNodeNumber, first.toNodeNumber]).toEqual([0, link.nodeNumber]);
    expect([second.fromNodeNumber, second.toNodeNumber]).toEqual([link.nodeNumber, 1]);

    expect(first.lengthM).toBeCloseTo(300, 0);
    expect(second.lengthM).toBeCloseTo(700, 0);
    expect([first.flags, second.flags]).toEqual([1, 1]);
    expect(distanceInMetres(first.points.at(-1)!, at(300, 0))).toBeLessThan(0.5);

    expectConsistent(graph);

    expect(before.edges).toHaveLength(1); // the input is left alone
  });

  test('a station beside two parallel tracks gets two links', () => {
    const parallelTracks: Graph = {
      nodeCount: 4,
      edges: [straightEdge(0), straightEdge(20, { fromNodeNumber: 2, toNodeNumber: 3 })],
    };

    const { graph, links } = snapStations(parallelTracks, [at(500, -30)], 150);

    expect(links).toHaveLength(2);
    expect(new Set(links.map(({ nodeNumber }) => nodeNumber)).size).toBe(2);
    expect(graph.edges).toHaveLength(4);

    expectConsistent(graph);
  });

  test('several stations on one edge each get their own node, in order', () => {
    const stationPositions = [at(800, 10), at(200, 10), at(500, -10)];

    const { graph, links } = snapStations(createSingleTrack(), stationPositions, 150);

    const lengthsToTenMetres = graph.edges.map(({ lengthM }) => Math.round(lengthM / 10) * 10);
    expect(lengthsToTenMetres).toEqual([200, 300, 300, 200]);

    // Along the track, station 1 comes first, then station 2, then station 0.
    const cutNodeNumbers = [2, 0, 1].map((edgeNumber) => graph.edges[edgeNumber]!.toNodeNumber);
    expect(links.map(({ stationNumber }) => stationNumber)).toEqual([0, 1, 2]);
    expect(links.map(({ nodeNumber }) => nodeNumber)).toEqual(cutNodeNumbers);

    expectConsistent(graph);
  });

  test('two stations at the same spot share a node', () => {
    const { graph, links } = snapStations(createSingleTrack(), [at(500, 10), at(500, -10)], 150);

    expect(graph.edges).toHaveLength(2);
    expect(links[0]!.nodeNumber).toBe(links[1]!.nodeNumber);
  });

  test('a station at the end of a track links to the existing node', () => {
    const { graph, links } = snapStations(createSingleTrack(), [at(1050, 0)], 150);

    expect(graph.edges).toHaveLength(1);
    expect(links).toEqual([{ stationNumber: 0, nodeNumber: 1, lengthM: expect.any(Number) }]);
  });

  test('a station further than the radius gets no link', () => {
    const { links } = snapStations(createSingleTrack(), [at(500, 160)], 150);

    expect(links).toEqual([]);
  });

  test('a track cut in two by a junction gets one link, at its closest point', () => {
    const cutTrack: Graph = { nodeCount: 3, edges: [straightEdge(0), createNextStraightEdge()] };

    const { links, graph } = snapStations(cutTrack, [at(950, 10)], 150);

    expect(links).toHaveLength(1);
    expect(links[0]!.lengthM).toBeCloseTo(10, 0);

    expectConsistent(graph);
  });

  test('an ordinary track keeps its link when only a restricted track comes closer', () => {
    const restrictedThenOrdinary: Graph = {
      nodeCount: 3,
      edges: [straightEdge(0, { flags: 3 }), createNextStraightEdge()],
    };

    const { links } = snapStations(restrictedThenOrdinary, [at(950, 10)], 150);

    expect(links).toHaveLength(2);
    expect(links.map(({ nodeNumber }) => nodeNumber)).toContain(1);
  });

  test('crossovers get no links', () => {
    const crossover: Graph = { nodeCount: 2, edges: [straightEdge(0, { flags: 4 })] };

    const { links } = snapStations(crossover, [at(500, 0)], 150);

    expect(links).toEqual([]);
  });
});

describe('simplify', () => {
  test('simplify keeps both end points', () => {
    const line = [at(0, 0), at(100, 5), at(200, -5), at(300, 0)];
    const lineOfTwoPoints = line.slice(0, 2);

    expect(simplify(line, 15)).toEqual([line[0]!, line[3]!]);
    expect(simplify(lineOfTwoPoints, 15)).toEqual(lineOfTwoPoints);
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
