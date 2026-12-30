import { ON_MAP, type MapInput } from './encode.ts';
import type { Border } from './fetch.ts';
import { distanceInMetres } from './geo.ts';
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

export const BELGIUM_RULES: Rules = {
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

/** How many times the straight line a route may be. */
const MAX_DETOUR = 1.6;

/**
 * Trains prefer a high-speed line over a slightly shorter ordinary one. The map engine uses the
 * same factor: engine/src/routing/track_cost.blood.
 */
const HIGH_SPEED_COST = 0.9;

const BELGIAN_ID_PREFIX = '0088';

/** The index of a name is the `kind` in the map. */
const BORDER_KIND_NAMES = ['country', 'province', 'Brussels region'];

interface Route { lengthM: number; highSpeedM: number }

/** A route from the start to some place, or one step of it. */
interface CostedRoute extends Route { cost: number }

interface Step extends CostedRoute { toPlaceNumber: number }

/**
 * The best route for an ordinary train between two stations: Dijkstra over tracks and links,
 * without restricted tracks. Lengths are real metres and include the links.
 */
export function findRoute(
  map: MapInput,
  fromStationNumber: number,
  toStationNumber: number,
): Route | undefined {
  // A place is a node or a station. The stations are numbered after the nodes.
  const placeCount = map.nodeCount + map.stations.length;
  const placeNumberOf = (stationNumber: number) => map.nodeCount + stationNumber;
  const stepsFrom: Step[][] = Array.from({ length: placeCount }, () => []);

  const connect = (
    firstPlaceNumber: number,
    secondPlaceNumber: number,
    lengthM: number,
    isHighSpeed: boolean,
  ) => {
    const step = {
      cost: lengthM * (isHighSpeed ? HIGH_SPEED_COST : 1),
      lengthM,
      highSpeedM: isHighSpeed ? lengthM : 0,
    };

    stepsFrom[firstPlaceNumber]!.push({ toPlaceNumber: secondPlaceNumber, ...step });
    stepsFrom[secondPlaceNumber]!.push({ toPlaceNumber: firstPlaceNumber, ...step });
  };

  map.edges.forEach((edge) => {
    if (hasFlag(edge, RESTRICTED)) return;
    connect(edge.fromNodeNumber, edge.toNodeNumber, edge.lengthM, hasFlag(edge, HIGH_SPEED));
  });

  map.links.forEach(({ stationNumber, nodeNumber, lengthM }) => {
    connect(placeNumberOf(stationNumber), nodeNumber, lengthM, false);
  });

  const targetPlaceNumber = placeNumberOf(toStationNumber);
  const start: CostedRoute = { cost: 0, lengthM: 0, highSpeedM: 0 };

  /** The best route so far to each place that is still to be visited. */
  const openRoutes = new Map([[placeNumberOf(fromStationNumber), start]]);
  const visitedPlaceNumbers = new Set<number>();

  while (openRoutes.size) {
    // Only a few hundred places are open at once, so looking through all of them is fast enough.
    const [placeNumber, route] = [...openRoutes].reduce((cheapest, candidate) => (
      candidate[1].cost < cheapest[1].cost ? candidate : cheapest
    ));

    if (placeNumber === targetPlaceNumber) {
      return { lengthM: route.lengthM, highSpeedM: route.highSpeedM };
    }

    openRoutes.delete(placeNumber);
    visitedPlaceNumbers.add(placeNumber);

    stepsFrom[placeNumber]!.forEach((step) => {
      if (visitedPlaceNumbers.has(step.toPlaceNumber)) return;

      const cost = route.cost + step.cost;
      const knownCost = openRoutes.get(step.toPlaceNumber)?.cost ?? Infinity;
      if (cost >= knownCost) return;

      openRoutes.set(step.toPlaceNumber, {
        cost,
        lengthM: route.lengthM + step.lengthM,
        highSpeedM: route.highSpeedM + step.highSpeedM,
      });
    });
  }

  return undefined;
}

interface Findings {
  /** Empty for a good map. */
  problems: string[];
  /** Worth printing, also for a good map. */
  report: string[];
}

const createEmptyFindings = (): Findings => ({ problems: [], report: [] });

/** map.bin rounds to 32-bit floats. */
const isSameNumber = (inMap: number, inMeta: number) => Math.fround(inMap) === Math.fround(inMeta);

function checkStations(map: MapInput, meta: MapMeta, rules: Rules): Findings {
  const { problems, report } = createEmptyFindings();
  const linkedStationNumbers = new Set(map.links.map(({ stationNumber }) => stationNumber));
  const exceptionsWithoutStation = new Set(Object.keys(rules.expectedUnlinked));

  meta.stations.forEach(({
    id, name, lon, lat, onMap, rank,
  }, stationNumber) => {
    const label = `${name} (${id})`;
    const station = map.stations[stationNumber]!;
    const hasLink = linkedStationNumbers.has(stationNumber);
    const reasonForNoTrack = rules.expectedUnlinked[id];
    exceptionsWithoutStation.delete(id);

    if (!isSameNumber(station.position[0], lon) || !isSameNumber(station.position[1], lat)) {
      problems.push(`${label} is at another place in map.bin`);
    }

    if (!isSameNumber(station.rank, rank)) problems.push(`${label} has another rank in map.bin`);

    if (onMap !== hasLink || hasFlag(station, ON_MAP) !== hasLink) {
      problems.push(`${label}: map flag, onMap and links do not agree`);
    }

    if (reasonForNoTrack && hasLink) {
      problems.push(`${label} is listed as having no track, but has a link`);
    } else if (reasonForNoTrack) {
      report.push(`No track: ${label}, ${reasonForNoTrack}`);
    } else if (!hasLink && id.startsWith(BELGIAN_ID_PREFIX)) {
      problems.push(`${label} has no track within reach`);
    }
  });

  exceptionsWithoutStation.forEach((id) => {
    problems.push(`${id} is listed as having no track, but is not a station`);
  });

  return { problems, report };
}

const inKilometres = (metres: number) => `${(metres / 1000).toFixed(1)} km`;

function checkRoutes(map: MapInput, meta: MapMeta, rules: Rules): Findings {
  const { problems, report } = createEmptyFindings();
  const stationNumberOf = (id: string) => meta.stations.findIndex((station) => station.id === id);

  rules.routes.forEach(({ from: fromId, to: toId, highSpeed: mustUseHighSpeed }) => {
    const fromStationNumber = stationNumberOf(fromId);
    const toStationNumber = stationNumberOf(toId);

    if (fromStationNumber < 0 || toStationNumber < 0) {
      problems.push(`Route to check: no station ${fromStationNumber < 0 ? fromId : toId}`);

      return;
    }

    const label = `${meta.stations[fromStationNumber]!.name}–${meta.stations[toStationNumber]!.name}`;
    const route = findRoute(map, fromStationNumber, toStationNumber);

    if (!route) {
      problems.push(`${label}: no path`);

      return;
    }

    const straightLineM = distanceInMetres(
      map.stations[fromStationNumber]!.position,
      map.stations[toStationNumber]!.position,
    );

    const detour = route.lengthM / straightLineM;
    report.push(`${label}: ${inKilometres(route.lengthM)}, ${detour.toFixed(2)} x straight line, ${inKilometres(route.highSpeedM)} high-speed`);

    if (detour > MAX_DETOUR) {
      problems.push(`${label}: ${detour.toFixed(2)} x the straight line, more than ${MAX_DETOUR}`);
    }

    if (mustUseHighSpeed && !route.highSpeedM) problems.push(`${label}: no high-speed track used`);
  });

  return { problems, report };
}

const isClosed = ({ points }: Border) => String(points[0]) === String(points.at(-1));

function checkBorders(map: MapInput): Findings {
  const { problems, report } = createEmptyFindings();

  BORDER_KIND_NAMES.forEach((name, kind) => {
    const borders = map.borders.filter((border) => border.kind === kind);
    if (!borders.length) problems.push(`No ${name} border`);

    // Province borders only separate two provinces, so those are open lines.
    const mustBeClosed = name !== 'province';
    if (mustBeClosed && !borders.every(isClosed)) problems.push(`A ${name} border is not closed`);
  });

  return { problems, report };
}

/** Checks the map: whether its two files belong together, and whether it looks like Belgium. */
export function validate(map: MapInput, meta: MapMeta, rules: Rules): Findings {
  const lengthProblems = (['stations', 'towns'] as const)
    .filter((listName) => map[listName].length !== meta[listName].length)
    .map((listName) => `map.bin has ${map[listName].length} ${listName}, map-meta.json ${meta[listName].length}`);

  // The rest would only confuse.
  if (map.stations.length !== meta.stations.length) return { problems: lengthProblems, report: [] };

  const findings = [
    checkStations(map, meta, rules),
    checkRoutes(map, meta, rules),
    checkBorders(map),
  ];

  return {
    problems: [...lengthProblems, ...findings.flatMap(({ problems }) => problems)],
    report: findings.flatMap(({ report }) => report),
  };
}
