// A stand-in for iRail that answers from the fixtures. Started by playwright.config.ts.
// It keeps no state: a station that is "down" is always down, so tests can run in any order.
// The site caches answers, so don't make one URL behave in two ways: use another station.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

/** Path and the parameters that matter → a fixture, or a fixture with a status, or just a status. */
const ANSWERS: Record<string, string | number | [status: number, fixture: string]> = {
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
	// Brussels-South/Brussels-Midi
	'liveboard?id=BE.NMBS.008814001&arrdep=departure': 'liveboard-ghent-departures.json',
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
	// To Frankfurt. Made by hand: the real iRail doesn't know it.
	'vehicle?id=BE.NMBS.ICE15': 'edited-vehicle-ice15.json',
	// A train that iRail lists at stations but has no details of
	'vehicle?id=BE.NMBS.EUR9423': [404, 'error-404-unknown-vehicle.json'],
	// iRail is down
	'vehicle?id=BE.NMBS.IC1': 503
};

const fixture = (name: string) =>
	readFileSync(new URL(`../test/fixtures/${name}`, import.meta.url), 'utf8');

/** The first entry with this path whose parameters are all in the request. */
function findAnswer(url: URL) {
	const path = url.pathname.replaceAll('/', '');
	return Object.entries(ANSWERS).find(([key]) => {
		const [keyPath, params] = key.split('?');
		return (
			keyPath === path &&
			[...new URLSearchParams(params)].every(([name, value]) => url.searchParams.get(name) === value)
		);
	})?.[1];
}

const server = createServer((request, response) => {
	const url = new URL(request.url!, 'http://stub');
	if (url.pathname === '/ready') return void response.end('ready');

	const answer = findAnswer(url);
	if (answer === undefined) console.error(`irail-stub: no answer for ${request.url}`);
	const [status, body] =
		typeof answer === 'string'
			? [200, fixture(answer)]
			: Array.isArray(answer)
				? [answer[0], fixture(answer[1])]
				: [answer ?? 501, '<h1>Not JSON</h1>'];
	response.writeHead(status, {
		'content-type': body.startsWith('<') ? 'text/html' : 'application/json'
	});
	response.end(body);
});

server.listen(Number(process.env.PORT), '127.0.0.1');
