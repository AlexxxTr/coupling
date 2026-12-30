import { ON_MAP, type MapInput } from './encode.ts';
import { haversine } from './geo.ts';
import { hasFlag, HIGH_SPEED, RESTRICTED } from './graph.ts';

export interface StationMeta {
  id: string;
  name: string;
  altNames: string[];
  lat: number;
  lon: number;
  onMap: boolean;
  rank: number;
}
/** `map-meta.json`. Both lists are in the same order as in `map.bin`. */
export interface MapMeta { towns: string[]; stations: StationMeta[] }

export interface Rules {
  /**
   * Station ids that must be joined by track. `highSpeed`: the route has to use high-speed track.
   */
  routes: { from: string; to: string; highSpeed?: true }[];
  /** Belgian stations that truly have no track: id -> reason. */
  expectedUnlinked: Record<string, string>;
}

export const BELGIUM: Rules = {
  routes: [
    { from: '008892007', to: '008814001' }, // Gent-Sint-Pieters – Brussels-South
    { from: '008814001', to: '008821006' }, // Brussels-South – Antwerp-Central
    { from: '008833001', to: '008841004', highSpeed: true }, // Leuven – Liège-Guillemins
    { from: '008863008', to: '008866001' }, // Namur – Arlon
    { from: '008891702', to: '008891009' }, // Oostende – Brugge
    { from: '008831005', to: '008831765' }, // Hasselt – Genk
    { from: '008881000', to: '008885001' }, // Mons – Tournai
    { from: '008872009', to: '008863008' }, // Charleroi-Central – Namur
  ],
  expectedUnlinked: {
    '008865128': 'railway closed, now a cycle path (RAVeL L163)', // Bastogne-Nord
    '008865110': 'railway closed, now a cycle path (RAVeL L163)', // Bastogne-Sud
  },
};

const MAX_DETOUR = 1.6;
/**
 * Trains prefer a high-speed line over a slightly shorter ordinary one. The map engine uses the
 * same factor: engine/src/routing/track_cost.blood.
 */
const HIGH_SPEED_COST = 0.9;
const BELGIAN_ID = '0088';
const BORDER_KINDS = ['country', 'province', 'Brussels region'];

/**
 * The best route for an ordinary train between two stations, by index: Dijkstra over tracks and
 * links, without restricted tracks. Lengths are real metres and include the links.
 */
export function findRoute(
  map: MapInput,
  from: number,
  to: number,
): { lengthM: number; highSpeedM: number } | undefined {
  interface Route { cost: number; lengthM: number; highSpeedM: number }
  interface Step extends Route { to: number }
  // Stations are places too, numbered after the nodes.
  const steps: Step[][] = Array.from({ length: map.nodeCount + map.stations.length }, () => []);
  const join = (a: number, b: number, lengthM: number, highSpeed: boolean) => {
    const step = {
      cost: lengthM * (highSpeed ? HIGH_SPEED_COST : 1),
      lengthM,
      highSpeedM: highSpeed ? lengthM : 0,
    };
    steps[a]!.push({ to: b, ...step });
    steps[b]!.push({ to: a, ...step });
  };
  map.edges.forEach((edge) => {
    if (hasFlag(edge, RESTRICTED)) return;
    join(edge.from, edge.to, edge.lengthM, hasFlag(edge, HIGH_SPEED));
  });
  map.links.forEach((link) => {
    join(map.nodeCount + link.station, link.node, link.lengthM, false);
  });

  const target = map.nodeCount + to;
  const start: Route = { cost: 0, lengthM: 0, highSpeedM: 0 };
  const open = new Map([[map.nodeCount + from, start]]);
  const done = new Set<number>();
  while (open.size) {
    // Only a few hundred places are open at once, so looking through all of them is fast enough.
    const [place, best] = [...open]
      .reduce((cheapest, other) => (other[1].cost < cheapest[1].cost ? other : cheapest));
    if (place === target) return { lengthM: best.lengthM, highSpeedM: best.highSpeedM };
    open.delete(place);
    done.add(place);
    steps[place]!.forEach((step) => {
      const cost = best.cost + step.cost;
      if (done.has(step.to) || cost >= (open.get(step.to)?.cost ?? Infinity)) return;
      open.set(step.to, {
        cost,
        lengthM: best.lengthM + step.lengthM,
        highSpeedM: best.highSpeedM + step.highSpeedM,
      });
    });
  }
  return undefined;
}

/** Checks the map. `problems` is empty for a good one; `report` is worth printing either way. */
export function validate(
  map: MapInput,
  meta: MapMeta,
  rules: Rules,
): { problems: string[]; report: string[] } {
  const problems: string[] = [];
  const report: string[] = [];
  (['stations', 'towns'] as const).forEach((list) => {
    if (map[list].length !== meta[list].length) {
      problems.push(`map.bin has ${map[list].length} ${list}, map-meta.json ${meta[list].length}`);
    }
  });
  // The rest would only confuse.
  if (map.stations.length !== meta.stations.length) return { problems, report };

  const linked = new Set(map.links.map((link) => link.station));
  const unlisted = new Set(Object.keys(rules.expectedUnlinked));
  meta.stations.forEach(({
    id, name, lon, lat, onMap, rank,
  }, i) => {
    const station = map.stations[i]!;
    const { at, rank: mapRank } = station;
    const hasLink = linked.has(i);
    const label = `${name} (${id})`;
    const reason = rules.expectedUnlinked[id];
    unlisted.delete(id);
    // map.bin rounds to 32-bit floats.
    if (Math.fround(at[0]) !== Math.fround(lon) || Math.fround(at[1]) !== Math.fround(lat)) {
      problems.push(`${label} is at another place in map.bin`);
    }
    if (Math.fround(mapRank) !== Math.fround(rank)) problems.push(`${label} has another rank in map.bin`);
    if (onMap !== hasLink || hasFlag(station, ON_MAP) !== hasLink) {
      problems.push(`${label}: map flag, onMap and links do not agree`);
    }
    if (reason && hasLink) problems.push(`${label} is listed as having no track, but has a link`);
    else if (reason) report.push(`No track: ${label}, ${reason}`);
    else if (!hasLink && id.startsWith(BELGIAN_ID)) problems.push(`${label} has no track within reach`);
  });
  unlisted.forEach((id) => {
    problems.push(`${id} is listed as having no track, but is not a station`);
  });

  const indexOf = (id: string) => meta.stations.findIndex((station) => station.id === id);
  rules.routes.forEach(({ from, to, highSpeed }) => {
    const [a, b] = [indexOf(from), indexOf(to)];
    if (a < 0 || b < 0) {
      problems.push(`Route to check: no station ${a < 0 ? from : to}`);
      return;
    }
    const label = `${meta.stations[a]!.name}–${meta.stations[b]!.name}`;
    const route = findRoute(map, a, b);
    if (!route) {
      problems.push(`${label}: no path`);
      return;
    }
    const detour = route.lengthM / haversine(map.stations[a]!.at, map.stations[b]!.at);
    const km = (metres: number) => `${(metres / 1000).toFixed(1)} km`;
    report.push(`${label}: ${km(route.lengthM)}, ${detour.toFixed(2)} x straight line, ${km(route.highSpeedM)} high-speed`);
    if (detour > MAX_DETOUR) {
      problems.push(`${label}: ${detour.toFixed(2)} x the straight line, more than ${MAX_DETOUR}`);
    }
    if (highSpeed && !route.highSpeedM) problems.push(`${label}: no high-speed track used`);
  });

  BORDER_KINDS.forEach((name, kind) => {
    const lines = map.borders.filter((border) => border.kind === kind);
    if (!lines.length) problems.push(`No ${name} border`);
    // Province borders only separate two provinces, so those are open lines.
    if (kind !== 1 && lines.some(({ points }) => String(points[0]) !== String(points.at(-1)))) {
      problems.push(`A ${name} border is not closed`);
    }
  });
  return { problems, report };
}
