import meta from '../../../static/map/map-meta.json';
import type { StationMeta } from '../types.ts';

const MAX_QUERY_LENGTH = 100;

// The busiest stations, by the rank in map.bin (map-meta.json has no rank). They go first when
// several stations match equally well: "liege" should give Guillemins, not Carré.
const BUSIEST = [
	'008814001', // Brussels-South
	'008812005', // Brussels-North
	'008813003', // Brussels-Central
	'008821006', // Antwerp-Central
	'008821121', // Antwerp-Berchem
	'008833001', // Leuven
	'008892007', // Ghent-Sint-Pieters
	'008822004', // Mechelen
	'008841004', // Liège-Guillemins
	'008872009', // Charleroi-Central
	'008811601', // Ottignies
	'008863008', // Namur
	'008895802', // Denderleeuw
	'008819406', // Brussels Airport
	'008811304', // Brussels-Luxembourg
	'008811916', // Brussels-Schuman
	'008814308', // Halle
	'008891009', // Brugge
	'008821600', // Lier
	'008896008', // Kortrijk
	'008831005', // Hasselt
	'008881000' // Mons
];

const stations: StationMeta[] = meta.stations;
const byId = new Map(stations.map((station) => [station.id, station]));

/** A name as the texts that a query word can start: from each of its words to the end. */
type Searchable = string[];

const index = stations.map((station) => {
	const position = BUSIEST.indexOf(station.id);
	return {
		station,
		name: toSearchable(station.name),
		altNames: station.altNames.map(toSearchable),
		busyness: position === -1 ? BUSIEST.length : position
	};
});

/** Ids are compared as they are: most have 9 digits, but not all. */
export function stationById(id: string): StationMeta | null {
	return byId.get(id) ?? null;
}

/**
 * The stations that have every word of the query at the start of a word, in any language.
 * Case, accents and punctuation don't matter.
 */
export function searchStations(q: string, limit = 8): StationMeta[] {
	const words = toWords(q.slice(0, MAX_QUERY_LENGTH));
	if (words.length === 0) return [];
	const whole = words.join('');

	return index
		.map((entry) => ({ ...entry, group: matchGroup(entry, words, whole) }))
		.filter(({ group }) => group !== NO_MATCH)
		.sort(
			(a, b) =>
				a.group - b.group ||
				a.busyness - b.busyness ||
				a.station.name.length - b.station.name.length
		)
		.slice(0, limit)
		.map(({ station }) => station);
}

const NO_MATCH = 6;

/** Lower is better. A match in the name we show beats one in another language. */
function matchGroup(
	{ name, altNames }: { name: Searchable; altNames: Searchable[] },
	words: string[],
	whole: string
): number {
	const matches = (texts: string[]) =>
		words.every((word) => texts.some((text) => text.startsWith(word)));

	if (name[0] === whole) return 0;
	if (name[0]!.startsWith(whole)) return 1;
	if (matches(name)) return 2;
	if (altNames.some(([full]) => full === whole)) return 3;
	if (altNames.some(([full]) => full!.startsWith(whole))) return 4;
	if (matches([name, ...altNames].flat())) return 5;
	return NO_MATCH;
}

/** "Braine-l'Alleud" becomes brainelalleud, lalleud, alleud, so that "lalleud" is found too. */
function toSearchable(name: string): Searchable {
	const words = toWords(name);
	return words.map((_, i) => words.slice(i).join(''));
}

function toWords(text: string): string[] {
	return (
		text
			.normalize('NFD')
			.replace(/\p{M}/gu, '')
			.toLowerCase()
			.replaceAll('œ', 'oe')
			.replaceAll('ß', 'ss')
			.match(/[\p{L}\p{N}]+/gu) ?? []
	);
}
