// A stand-in for iRail that answers from the fixtures. Started by playwright.config.ts.
// It keeps no state: a station that is "down" is always down, so tests can run in any order.
// The site caches answers, so don't make one URL behave in two ways: use another station.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

/** The name of a fixture, or a status with a fixture, or just a status. */
type Answer = string | number | [status: number, fixtureName: string];

/** By path and the parameters that matter. */
const ANSWERS: Record<string, Answer> = {
  // Ghent-Sint-Pieters
  'liveboard?id=BE.NMBS.008892007&arrdep=departure': 'liveboard-ghent-departures.json',
  'liveboard?id=BE.NMBS.008892007&arrdep=arrival': 'liveboard-ghent-arrivals.json',
  // Ghent-Dampoort: a cancelled train, an early one, a late one and an unknown platform
  'liveboard?id=BE.NMBS.008893120&arrdep=departure':
    'edited-liveboard-cancelled-early-unknown-platform.json',
  // Agde: no trains
  'liveboard?id=BE.NMBS.008778127&arrdep=departure': 'liveboard-empty.json',
  // Liège-Guillemins, where the keyboard search ends up
  'liveboard?id=BE.NMBS.008841004&arrdep=departure': 'liveboard-ghent-departures.json',
  // Brussels-South/Brussels-Midi, just after midnight on 31 December
  'liveboard?id=BE.NMBS.008814001&arrdep=departure':
    'edited-liveboard-brussels-south-departures-after-midnight.json',
  'liveboard?id=BE.NMBS.008814001&arrdep=arrival':
    'edited-liveboard-brussels-south-arrivals-after-midnight.json',
  // Braine-Alliance: iRail doesn't know it
  'liveboard?id=BE.NMBS.8814217&arrdep=departure': [400, 'error-400-unknown-station.json'],
  // Antwerp-Central: iRail is down
  'liveboard?id=BE.NMBS.008821006&arrdep=departure': 503,

  'vehicle?id=BE.NMBS.IC508': 'vehicle-ic508.json',
  'vehicle?id=BE.NMBS.P8972': 'vehicle-p8972.json',
  // Late nearly everywhere, from the Netherlands
  'vehicle?id=BE.NMBS.EC9246': 'vehicle-ec9246.json',
  // IC 508 again, now with cancelled stops
  'vehicle?id=BE.NMBS.IC509': 'edited-vehicle-cancelled-stops.json',
  // And now completely cancelled
  'vehicle?id=BE.NMBS.IC510': 'edited-vehicle-cancelled.json',
  // To Frankfurt. Made by hand: the real iRail doesn't know it.
  'vehicle?id=BE.NMBS.ICE15': 'edited-vehicle-ice15.json',
  // Night trains. iRail's date is the day the train starts, so here the date matters.
  'vehicle?id=BE.NMBS.IC522&date=301226': 'edited-vehicle-ic522-starts-2309-on-30-december.json',
  'vehicle?id=BE.NMBS.IC522&date=311226': 'edited-vehicle-ic522-starts-2309-on-31-december.json',
  'vehicle?id=BE.NMBS.IC560&date=311226': 'edited-vehicle-ic560-starts-0010-on-31-december.json',
  'vehicle?id=BE.NMBS.IC561&date=311226': 'edited-vehicle-ic561-starts-0420-on-31-december.json',
  // IC 522 again, but iRail doesn't know the one of the day before
  'vehicle?id=BE.NMBS.IC523&date=301226': [404, 'error-404-unknown-vehicle.json'],
  'vehicle?id=BE.NMBS.IC523&date=311226': 'edited-vehicle-ic522-starts-2309-on-31-december.json',
  // IC 522 again, but iRail is down when asked for the day before
  'vehicle?id=BE.NMBS.IC524&date=301226': 503,
  'vehicle?id=BE.NMBS.IC524&date=311226': 'edited-vehicle-ic522-starts-2309-on-31-december.json',
  // A train that iRail lists at stations but has no details of
  'vehicle?id=BE.NMBS.EUR9423': [404, 'error-404-unknown-vehicle.json'],
  // iRail is down
  'vehicle?id=BE.NMBS.IC1': 503,

  // Ghent-Sint-Pieters to Liège-Guillemins on 31 December: 8 journeys each time, two per hour
  'connections?from=BE.NMBS.008892007&to=BE.NMBS.008841004&date=311226&time=0900&timesel=departure':
    'edited-connections-ghent-liege-from-0900.json',
  'connections?from=BE.NMBS.008892007&to=BE.NMBS.008841004&date=311226&time=1142&timesel=departure':
    'edited-connections-ghent-liege-from-1142.json',
  'connections?from=BE.NMBS.008892007&to=BE.NMBS.008841004&date=311226&time=1058&timesel=arrival':
    'edited-connections-ghent-liege-until-1058.json',
  // Over midnight
  'connections?from=BE.NMBS.008892007&to=BE.NMBS.008841004&date=311226&time=2330&timesel=departure':
    'edited-connections-night.json',
  // Nothing after the night train
  'connections?from=BE.NMBS.008892007&to=BE.NMBS.008841004&date=311226&time=2342&timesel=departure':
    'edited-connections-none.json',
  // Any other time: 2 journeys on 31 December
  'connections?from=BE.NMBS.008892007&to=BE.NMBS.008841004': 'connections-ghent-liege.json',
  // From Brugge: the first train is too late for the second
  'connections?from=BE.NMBS.008891009&to=BE.NMBS.008841004': 'edited-connections-missed-change.json',
  // From Ghent-Dampoort: a cancelled train
  'connections?from=BE.NMBS.008893120&to=BE.NMBS.008841004': 'edited-connections-cancelled-leg.json',
  // From Oostende: the last part on foot
  'connections?from=BE.NMBS.008891702&to=BE.NMBS.008841004': 'edited-connections-walking-leg.json',
  // To Agde: no journeys
  'connections?to=BE.NMBS.008778127': 'edited-connections-none.json',
  // To Braine-Alliance: iRail doesn't know it
  'connections?to=BE.NMBS.8814217': [400, 'error-400-unknown-station.json'],
  // To Antwerp-Central: iRail is down
  'connections?to=BE.NMBS.008821006': 503,
};

const readFixture = (fileName: string) => (
  readFileSync(new URL(`../test/fixtures/${fileName}`, import.meta.url), 'utf8')
);

/** The first answer with this path whose parameters are all in the request. */
function findAnswer(url: URL): Answer | undefined {
  const requestedPath = url.pathname.replaceAll('/', '');

  const entry = Object.entries(ANSWERS).find(([question]) => {
    const [path, query] = question.split('?');
    const parameters = [...new URLSearchParams(query)];

    const hasAllParameters = parameters.every(([name, value]) => (
      url.searchParams.get(name) === value
    ));

    return path === requestedPath && hasAllParameters;
  });

  return entry?.[1];
}

/**
 * The status and the body of an answer. Without one, or with just a status, the body isn't JSON.
 */
function contentOf(answer: Answer | undefined): [status: number, body: string] {
  if (typeof answer === 'string') return [200, readFixture(answer)];
  if (Array.isArray(answer)) return [answer[0], readFixture(answer[1])];

  return [answer ?? 501, '<h1>Not JSON</h1>'];
}

const server = createServer((request, response) => {
  const url = new URL(request.url!, 'http://stub');

  if (url.pathname === '/ready') {
    response.end('ready');

    return;
  }

  const answer = findAnswer(url);
  if (answer === undefined) process.stderr.write(`irail-stub: no answer for ${request.url}\n`);

  const [status, body] = contentOf(answer);
  const contentType = body.startsWith('<') ? 'text/html' : 'application/json';
  response.writeHead(status, { 'content-type': contentType });
  response.end(body);
});

server.listen(Number(process.env.PORT), '127.0.0.1');
