import meta from '../../../static/map/map-meta.json';
import type { StationMeta } from '../types.ts';

const MAX_QUERY_LENGTH = 100;

const stations: StationMeta[] = meta.stations;
const byId = new Map(stations.map((station) => [station.id, station]));

/** A name as the texts that a query word can start: from each of its words to the end. */
type Searchable = string[];

const index = stations.map((station) => ({
  station,
  names: [station.name, ...station.altNames].map(toSearchable),
}));

/** Ids are compared as they are: most have 9 digits, but not all. */
export function stationById(id: string): StationMeta | null {
  return byId.get(id) ?? null;
}

/**
 * The stations that have every word of the query at the start of a word, in any language.
 * Case, accents and punctuation don't matter. A full name comes first, then names that start
 * with the query, then the rest; within those, the busiest first.
 */
export function searchStations(q: string, limit = 8): StationMeta[] {
  const words = toWords(q.slice(0, MAX_QUERY_LENGTH));
  if (words.length === 0) return [];
  const whole = words.join('');

  return index
    .map(({ station, names }) => ({ station, group: matchGroup(names, words, whole) }))
    .filter(({ group }) => group !== NO_MATCH)
    .sort(
      (a, b) => a.group - b.group
        || b.station.rank - a.station.rank
        || a.station.name.localeCompare(b.station.name, 'en'),
    )
    .slice(0, limit)
    .map(({ station }) => station);
}

const NO_MATCH = 3;

/** Lower is better. */
function matchGroup(names: Searchable[], words: string[], whole: string): number {
  if (names.some(([full]) => full === whole)) return 0;
  if (names.some(([full]) => full!.startsWith(whole))) return 1;
  const texts = names.flat();
  if (words.every((word) => texts.some((text) => text.startsWith(word)))) return 2;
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
