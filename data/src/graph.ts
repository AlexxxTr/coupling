import {
  closestOnSegment, haversine, isWithin, lineLength, simplify, type LonLat, type Ring,
} from './geo.ts';

export interface OsmWay {
  id: number;
  /** OSM node ids, one for each point. */
  nodes: number[];
  points: LonLat[];
  tags: Record<string, string>;
}
export interface Edge { from: number; to: number; flags: number; lengthM: number; points: LonLat[] }
export interface Graph { nodeCount: number; edges: Edge[] }
export interface Link { station: number; node: number; lengthM: number }

export const HIGH_SPEED = 1;
/** L1 and L3: only for international and high-speed trains. */
export const RESTRICTED = 2;
/** Crossovers: used to find routes, never part of the base map. */
export const ROUTING_ONLY = 4;

const MARGIN_M = 15_000;
/** Whether a track has a flag, one of the three above. */
// eslint-disable-next-line no-bitwise -- map.bin has the flags as bits of one number
export const hasFlag = (track: { flags: number }, flag: number) => (track.flags & flag) !== 0;

/** Closer than this, two points count as the same graph node. */
const SAME_POINT_M = 1;

function flagsOf({ tags }: OsmWay): number {
  if (tags.service === 'crossover') return ROUTING_ONLY;
  // Infrabel's high-speed lines carry ref L1–L4. One way on L3 lacks highspeed=yes, so the ref
  // counts too.
  const refs = (tags.ref ?? '').split(';').map((ref) => ref.trim());
  const restricted = refs.includes('L1') || refs.includes('L3');
  const highSpeed = restricted
    || refs.includes('L2')
    || refs.includes('L4')
    || tags.highspeed === 'yes';
  return (highSpeed ? HIGH_SPEED : 0) + (restricted ? RESTRICTED : 0);
}

/**
 * Joins ways into a graph. Nodes are junctions, line ends and places where the flags change.
 * A line leaving the 15 km margin ends at its first OSM node past the limit.
 */
export function buildGraph(ways: OsmWay[], belgium: Ring[]): Graph {
  // 50 m is nothing next to the 15 km margin, and leaves about 15 times fewer points to test
  // against.
  const outline = belgium.map((ring) => simplify(ring, 50));
  const at = new Map<number, LonLat>();
  const near = new Map<number, boolean>();
  const isNear = (node: number) => {
    let known = near.get(node);
    if (known === undefined) {
      known = isWithin(at.get(node)!, outline, MARGIN_M);
      near.set(node, known);
    }
    return known;
  };

  interface Segment { a: number; b: number; flags: number; used: boolean }
  const segments: Segment[] = [];
  const touching = new Map<number, Segment[]>();
  const touch = (node: number, segment: Segment) => {
    const list = touching.get(node);
    if (list) list.push(segment);
    else touching.set(node, [segment]);
  };
  ways.forEach((way) => {
    const flags = flagsOf(way);
    way.nodes.forEach((node, i) => at.set(node, way.points[i]!));
    for (let i = 1; i < way.nodes.length; i += 1) {
      const [a, b] = [way.nodes[i - 1]!, way.nodes[i]!];
      if (a !== b && (isNear(a) || isNear(b))) {
        const segment = {
          a, b, flags, used: false,
        };
        segments.push(segment);
        touch(a, segment);
        touch(b, segment);
      }
    }
  });

  const ids = new Map<number, number>();
  const idOf = (node: number) => {
    if (!ids.has(node)) ids.set(node, ids.size);
    return ids.get(node)!;
  };
  const isGraphNode = (node: number) => {
    const [first, second, ...more] = touching.get(node)!;
    return !second || more.length > 0 || first!.flags !== second.flags;
  };
  const edges: Edge[] = [];
  const follow = (start: number, first: Segment) => {
    const points = [at.get(start)!];
    let node = start;
    let segment: Segment | undefined = first;
    while (segment) {
      segment.used = true;
      node = segment.a === node ? segment.b : segment.a;
      points.push(at.get(node)!);
      segment = isGraphNode(node) ? undefined : touching.get(node)!.find((s) => !s.used);
    }
    edges.push({
      from: idOf(start), to: idOf(node), flags: first.flags, lengthM: lineLength(points), points,
    });
  };
  touching.forEach((list, node) => {
    if (!isGraphNode(node)) return;
    list.forEach((segment) => {
      if (!segment.used) follow(node, segment);
    });
  });
  // What's left are closed loops without a junction; they may start anywhere.
  segments.forEach((segment) => {
    if (!segment.used) follow(segment.a, segment);
  });
  return { nodeCount: ids.size, edges };
}

interface Hit {
  station: number;
  edge: Edge;
  segment: number;
  t: number;
  distM: number;
  point: LonLat;
  end?: number;
}

function closestOnEdge(station: number, p: LonLat, edge: Edge): Hit {
  const { points } = edge;
  let best = { segment: 1, t: 0, distM: Infinity };
  for (let i = 1; i < points.length; i += 1) {
    const { t, distM } = closestOnSegment(p, points[i - 1]!, points[i]!);
    if (distM < best.distM) best = { segment: i, t, distM };
  }
  const [a, b] = [points[best.segment - 1]!, points[best.segment]!];
  const point: LonLat = [a[0] + best.t * (b[0] - a[0]), a[1] + best.t * (b[1] - a[1])];
  let end: number | undefined;
  if (haversine(point, points[0]!) < SAME_POINT_M) end = edge.from;
  else if (haversine(point, points.at(-1)!) < SAME_POINT_M) end = edge.to;
  return {
    station, edge, ...best, point, end,
  };
}

/**
 * Quick bounding-box test, so most edges are never measured. One degree is at least 60 km here in
 * any direction.
 */
function mayReach(p: LonLat, edge: Edge, radiusM: number): boolean {
  const pad = radiusM / 60_000;
  let [west, east, south, north] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < edge.points.length; i += 1) {
    const [lon, lat] = edge.points[i]!;
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return p[0] >= west - pad && p[0] <= east + pad && p[1] >= south - pad && p[1] <= north + pad;
}

/**
 * Links each station to the closest point of every track within the radius, adding a node there.
 *
 * Junctions cut one track into several edges, which would give a row of links along the same track,
 * and routes that start past the station. So a link at an edge's end is left out when the track
 * goes on to a closer point.
 */
export function snapStations(
  g: Graph,
  stations: LonLat[],
  radiusM: number,
): { graph: Graph; links: Link[] } {
  const hits: Hit[] = [];
  stations.forEach((p, station) => {
    const reach: Hit[] = [];
    g.edges.forEach((edge) => {
      if (hasFlag(edge, ROUTING_ONLY) || !mayReach(p, edge, radiusM)) return;
      const hit = closestOnEdge(station, p, edge);
      if (hit.distM <= radiusM) reach.push(hit);
    });
    const continues = (hit: Hit) => reach.some(({ edge, distM }) => (
      (edge.from === hit.end || edge.to === hit.end)
      && distM < hit.distM
      // A restricted track doesn't stand in for an ordinary one: ordinary trains can't use its
      // link.
      && (hasFlag(hit.edge, RESTRICTED) || !hasFlag(edge, RESTRICTED))
    ));
    hits.push(...reach.filter((hit) => hit.end === undefined || !continues(hit)));
  });

  let { nodeCount } = g;
  const links = new Map<string, Link>();
  const link = ({ station, distM }: Hit, node: number) => {
    const key = `${station}-${node}`;
    if (!links.has(key)) links.set(key, { station, node, lengthM: distM });
  };
  const cuts = new Map<Edge, Hit[]>();
  hits.forEach((hit) => {
    if (hit.end !== undefined) link(hit, hit.end);
    else cuts.set(hit.edge, [...(cuts.get(hit.edge) ?? []), hit]);
  });

  const edges: Edge[] = [];
  g.edges.forEach((edge) => {
    const onEdge = (cuts.get(edge) ?? []).sort((a, b) => a.segment - b.segment || a.t - b.t);
    let { from } = edge;
    let points = [edge.points[0]!];
    let next = 1; // the first original point not yet copied
    const close = (to: number) => {
      edges.push({
        from, to, flags: edge.flags, lengthM: lineLength(points), points,
      });
      from = to;
    };
    let last: Hit | undefined;
    onEdge.forEach((hit) => {
      if (!last || haversine(last.point, hit.point) >= SAME_POINT_M) {
        points.push(...edge.points.slice(next, hit.segment), hit.point);
        next = hit.segment;
        close(nodeCount);
        nodeCount += 1;
        points = [hit.point];
        last = hit;
      }
      link(hit, from);
    });
    points.push(...edge.points.slice(next));
    close(edge.to);
  });
  const sorted = [...links.values()].sort((a, b) => a.station - b.station || a.node - b.node);
  return { graph: { nodeCount, edges }, links: sorted };
}
