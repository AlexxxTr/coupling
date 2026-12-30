import {
  closestOnSegment,
  distanceInMetres,
  isInsideOrNear,
  lengthInMetres,
  simplify,
  type ClosestPoint,
  type LonLat,
  type Ring,
} from './geo.ts';

export interface OsmWay {
  id: number;
  /** One for each point. */
  osmNodeIds: number[];
  points: LonLat[];
  tags: Record<string, string>;
}

// The numbers below are indexes, as in the engine: a node number is below `nodeCount`, and a
// station number is its index in the list of stations.

/** A piece of track between two nodes. */
export interface Edge {
  fromNodeNumber: number;
  toNodeNumber: number;
  flags: number;
  lengthM: number;
  points: LonLat[];
}

export interface Graph { nodeCount: number; edges: Edge[] }

/** Joins a station to a track beside it. */
export interface Link { stationNumber: number; nodeNumber: number; lengthM: number }

export const HIGH_SPEED = 1;

/** L1 and L3: only for international and high-speed trains. */
export const RESTRICTED = 2;

/** Crossovers: used to find routes, never part of the base map. */
export const ROUTING_ONLY = 4;

/** Whether an edge or a station has this flag. */
// eslint-disable-next-line no-bitwise -- map.bin has the flags as bits of one number
export const hasFlag = (item: { flags: number }, flag: number) => (item.flags & flag) !== 0;

/** Tracks further than this outside Belgium are left out. */
const MARGIN_M = 15_000;

/** 50 m is nothing next to that margin, and leaves about 15 times fewer points to test against. */
const OUTLINE_TOLERANCE_M = 50;

/** Closer than this, two points count as the same graph node. */
const SAME_POINT_M = 1;

/** One degree is at least this long here, in any direction. */
const MIN_METRES_PER_DEGREE = 60_000;

function flagsOf({ tags }: OsmWay): number {
  if (tags.service === 'crossover') return ROUTING_ONLY;

  // Infrabel's high-speed lines carry ref L1–L4. One way on L3 lacks highspeed=yes, so the ref
  // counts too.
  const lineNames = (tags.ref ?? '').split(';').map((lineName) => lineName.trim());
  const isRestricted = lineNames.includes('L1') || lineNames.includes('L3');

  const isHighSpeed = isRestricted
    || lineNames.includes('L2')
    || lineNames.includes('L4')
    || tags.highspeed === 'yes';

  return (isHighSpeed ? HIGH_SPEED : 0) + (isRestricted ? RESTRICTED : 0);
}

/** The piece of a way between two OSM nodes that follow each other. */
interface Segment {
  startOsmId: number;
  endOsmId: number;
  flags: number;
  isUsed: boolean;
}

/** The segments near Belgium, and where their OSM nodes are. */
interface NearbyTracks {
  segments: Segment[];
  segmentsByOsmNode: Map<number, Segment[]>;
  positions: Map<number, LonLat>;
}

/** Keeps every segment that has at least one end inside Belgium or its margin. */
function collectNearbyTracks(ways: OsmWay[], belgium: Ring[]): NearbyTracks {
  const outline = belgium.map((ring) => simplify(ring, OUTLINE_TOLERANCE_M));
  const segments: Segment[] = [];
  const segmentsByOsmNode = new Map<number, Segment[]>();
  const positions = new Map<number, LonLat>();
  const nearness = new Map<number, boolean>();

  const isNear = (osmNodeId: number) => {
    let isNodeNear = nearness.get(osmNodeId);

    if (isNodeNear === undefined) {
      isNodeNear = isInsideOrNear(positions.get(osmNodeId)!, outline, MARGIN_M);
      nearness.set(osmNodeId, isNodeNear);
    }

    return isNodeNear;
  };

  const addToNode = (osmNodeId: number, segment: Segment) => {
    const segmentsHere = segmentsByOsmNode.get(osmNodeId);

    if (segmentsHere) segmentsHere.push(segment);
    else segmentsByOsmNode.set(osmNodeId, [segment]);
  };

  ways.forEach((way) => {
    const flags = flagsOf(way);
    way.osmNodeIds.forEach((osmNodeId, i) => positions.set(osmNodeId, way.points[i]!));

    for (let i = 1; i < way.osmNodeIds.length; i += 1) {
      const startOsmId = way.osmNodeIds[i - 1]!;
      const endOsmId = way.osmNodeIds[i]!;

      if (startOsmId !== endOsmId && (isNear(startOsmId) || isNear(endOsmId))) {
        const segment = {
          startOsmId, endOsmId, flags, isUsed: false,
        };

        segments.push(segment);
        addToNode(startOsmId, segment);
        addToNode(endOsmId, segment);
      }
    }
  });

  return { segments, segmentsByOsmNode, positions };
}

/**
 * Joins ways into a graph. Nodes are junctions, line ends and places where the flags change.
 * A line leaving the 15 km margin ends at its first OSM node past the limit.
 */
export function buildGraph(ways: OsmWay[], belgium: Ring[]): Graph {
  const { segments, segmentsByOsmNode, positions } = collectNearbyTracks(ways, belgium);
  const edges: Edge[] = [];
  const nodeNumbers = new Map<number, number>();

  /** Gives the graph's nodes their numbers, in the order in which they are first asked for. */
  const nodeNumberOf = (osmNodeId: number) => {
    if (!nodeNumbers.has(osmNodeId)) nodeNumbers.set(osmNodeId, nodeNumbers.size);
    return nodeNumbers.get(osmNodeId)!;
  };

  const isGraphNode = (osmNodeId: number) => {
    const [first, second, ...others] = segmentsByOsmNode.get(osmNodeId)!;
    return !second || others.length > 0 || first!.flags !== second.flags;
  };

  /** Adds the edge that starts with this segment and goes on to the next graph node. */
  const addEdge = (startOsmId: number, firstSegment: Segment) => {
    const points = [positions.get(startOsmId)!];
    let osmNodeId = startOsmId;
    let segment: Segment | undefined = firstSegment;

    while (segment) {
      segment.isUsed = true;
      osmNodeId = segment.startOsmId === osmNodeId ? segment.endOsmId : segment.startOsmId;
      points.push(positions.get(osmNodeId)!);

      segment = isGraphNode(osmNodeId)
        ? undefined
        : segmentsByOsmNode.get(osmNodeId)!.find(({ isUsed }) => !isUsed);
    }

    edges.push({
      fromNodeNumber: nodeNumberOf(startOsmId),
      toNodeNumber: nodeNumberOf(osmNodeId),
      flags: firstSegment.flags,
      lengthM: lengthInMetres(points),
      points,
    });
  };

  segmentsByOsmNode.forEach((segmentsHere, osmNodeId) => {
    if (!isGraphNode(osmNodeId)) return;

    segmentsHere.forEach((segment) => {
      if (!segment.isUsed) addEdge(osmNodeId, segment);
    });
  });

  // What's left are closed loops without a junction; they may start anywhere.
  segments.forEach((segment) => {
    if (!segment.isUsed) addEdge(segment.startOsmId, segment);
  });

  return { nodeCount: nodeNumbers.size, edges };
}

/** The point of an edge that is closest to a station. */
interface SnapPoint extends ClosestPoint {
  stationNumber: number;
  edge: Edge;
  /** The segment of the edge that it is on, by the index of the point where that segment ends. */
  segmentEndIndex: number;
  position: LonLat;
  /** The edge's own node here, when the point is at one of its ends. */
  endNodeNumber?: number;
}

function closestOnEdge(stationNumber: number, stationPosition: LonLat, edge: Edge): SnapPoint {
  const { points } = edge;
  let closest = { segmentEndIndex: 1, share: 0, distanceM: Infinity };

  for (let i = 1; i < points.length; i += 1) {
    const { share, distanceM } = closestOnSegment(stationPosition, points[i - 1]!, points[i]!);
    if (distanceM < closest.distanceM) closest = { segmentEndIndex: i, share, distanceM };
  }

  const [startLon, startLat] = points[closest.segmentEndIndex - 1]!;
  const [endLon, endLat] = points[closest.segmentEndIndex]!;

  const position: LonLat = [
    startLon + closest.share * (endLon - startLon),
    startLat + closest.share * (endLat - startLat),
  ];

  const isAt = (point: LonLat) => distanceInMetres(position, point) < SAME_POINT_M;
  let endNodeNumber: number | undefined;

  if (isAt(points[0]!)) endNodeNumber = edge.fromNodeNumber;
  else if (isAt(points.at(-1)!)) endNodeNumber = edge.toNodeNumber;

  return {
    stationNumber, edge, ...closest, position, endNodeNumber,
  };
}

/** Quick bounding-box test, so most edges are never measured. */
function mayReach([lon, lat]: LonLat, edge: Edge, radiusM: number): boolean {
  const marginInDegrees = radiusM / MIN_METRES_PER_DEGREE;
  let [west, east, south, north] = [Infinity, -Infinity, Infinity, -Infinity];

  for (let i = 0; i < edge.points.length; i += 1) {
    const [pointLon, pointLat] = edge.points[i]!;
    west = Math.min(west, pointLon);
    east = Math.max(east, pointLon);
    south = Math.min(south, pointLat);
    north = Math.max(north, pointLat);
  }

  return lon >= west - marginInDegrees
    && lon <= east + marginInDegrees
    && lat >= south - marginInDegrees
    && lat <= north + marginInDegrees;
}

/**
 * The closest point of every track within the radius of a station.
 *
 * Junctions cut one track into several edges, which would give a row of links along the same track,
 * and routes that start past the station. So a point at an edge's end is left out when the track
 * goes on to a closer point.
 */
function snapPointsOf(
  stationNumber: number,
  stationPosition: LonLat,
  edges: Edge[],
  radiusM: number,
): SnapPoint[] {
  const withinRadius: SnapPoint[] = [];

  edges.forEach((edge) => {
    if (hasFlag(edge, ROUTING_ONLY) || !mayReach(stationPosition, edge, radiusM)) return;

    const snapPoint = closestOnEdge(stationNumber, stationPosition, edge);
    if (snapPoint.distanceM <= radiusM) withinRadius.push(snapPoint);
  });

  const comesCloserFurtherOn = ({ endNodeNumber, distanceM, edge }: SnapPoint) => (
    withinRadius.some((other) => {
      const isConnected = other.edge.fromNodeNumber === endNodeNumber
        || other.edge.toNodeNumber === endNodeNumber;

      // A restricted track doesn't stand in for an ordinary one: ordinary trains can't use its
      // link.
      const canStandIn = hasFlag(edge, RESTRICTED) || !hasFlag(other.edge, RESTRICTED);

      return isConnected && canStandIn && other.distanceM < distanceM;
    })
  );

  return withinRadius.filter((snapPoint) => (
    snapPoint.endNodeNumber === undefined || !comesCloserFurtherOn(snapPoint)
  ));
}

const inOrderAlongEdge = (first: SnapPoint, second: SnapPoint) => (
  first.segmentEndIndex - second.segmentEndIndex || first.share - second.share
);

const byStationThenNode = (first: Link, second: Link) => (
  first.stationNumber - second.stationNumber || first.nodeNumber - second.nodeNumber
);

/** Links each station to the tracks within the radius, adding nodes where the links arrive. */
export function snapStations(
  graph: Graph,
  stationPositions: LonLat[],
  radiusM: number,
): { graph: Graph; links: Link[] } {
  const links = new Map<string, Link>();

  const addLink = ({ stationNumber, distanceM }: SnapPoint, nodeNumber: number) => {
    const key = `${stationNumber}-${nodeNumber}`;
    if (!links.has(key)) links.set(key, { stationNumber, nodeNumber, lengthM: distanceM });
  };

  // A point at an edge's end uses the node that is there. The other ones cut their edge in two.
  const cutsByEdge = new Map<Edge, SnapPoint[]>();

  stationPositions.forEach((stationPosition, stationNumber) => {
    snapPointsOf(stationNumber, stationPosition, graph.edges, radiusM).forEach((snapPoint) => {
      const { edge, endNodeNumber } = snapPoint;

      if (endNodeNumber !== undefined) addLink(snapPoint, endNodeNumber);
      else cutsByEdge.set(edge, [...(cutsByEdge.get(edge) ?? []), snapPoint]);
    });
  });

  const edges: Edge[] = [];
  let { nodeCount } = graph;

  graph.edges.forEach((edge) => {
    const cuts = (cutsByEdge.get(edge) ?? []).sort(inOrderAlongEdge);

    // The piece that is being made: from the last cut, or from the start of the edge.
    let pieceStartNodeNumber = edge.fromNodeNumber;
    let piecePoints = [edge.points[0]!];
    let lastCut: SnapPoint | undefined;

    /** The first point of the whole edge that is not in a piece yet. */
    let nextPointIndex = 1;

    const addPiece = (endNodeNumber: number) => {
      edges.push({
        fromNodeNumber: pieceStartNodeNumber,
        toNodeNumber: endNodeNumber,
        flags: edge.flags,
        lengthM: lengthInMetres(piecePoints),
        points: piecePoints,
      });
    };

    cuts.forEach((cut) => {
      // Cuts at the same place share one node.
      const isAtLastCut = lastCut !== undefined
        && distanceInMetres(lastCut.position, cut.position) < SAME_POINT_M;

      const cutNodeNumber = isAtLastCut ? pieceStartNodeNumber : nodeCount;
      addLink(cut, cutNodeNumber);
      if (isAtLastCut) return;

      piecePoints.push(...edge.points.slice(nextPointIndex, cut.segmentEndIndex), cut.position);
      addPiece(cutNodeNumber);
      nodeCount += 1;

      pieceStartNodeNumber = cutNodeNumber;
      piecePoints = [cut.position];
      nextPointIndex = cut.segmentEndIndex;
      lastCut = cut;
    });

    piecePoints.push(...edge.points.slice(nextPointIndex));
    addPiece(edge.toNodeNumber);
  });

  return { graph: { nodeCount, edges }, links: [...links.values()].sort(byStationThenNode) };
}
