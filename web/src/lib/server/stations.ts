import meta from '../../../static/map/map-meta.json';
import type { StationMeta } from '../types.ts';

const MAX_QUERY_LENGTH = 100;

const stations: StationMeta[] = meta.stations;
const stationsById = new Map(stations.map((station) => [station.id, station]));

/** A name as the texts that a query word can start: from each of its words to the end. */
type SearchableName = string[];

function toWords(text: string): string[] {
  const plainText = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll('œ', 'oe')
    .replaceAll('ß', 'ss');

  return plainText.match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** "Braine-l'Alleud" becomes brainelalleud, lalleud, alleud, so that "lalleud" is found too. */
function toSearchableName(name: string): SearchableName {
  const words = toWords(name);
  return words.map((_, i) => words.slice(i).join(''));
}

const searchableStations = stations.map((station) => ({
  station,
  searchableNames: [station.name, ...station.altNames].map(toSearchableName),
}));

/** Ids are compared as they are: most have 9 digits, but not all. */
export function stationById(id: string): StationMeta | null {
  return stationsById.get(id) ?? null;
}

// How well a station fits a query. Lower is better.
const FULL_NAME = 0;
const START_OF_NAME = 1;
const WORDS_IN_NAMES = 2;
const NO_MATCH = 3;

function matchTierOf(names: SearchableName[], queryWords: string[], joinedQuery: string): number {
  if (names.some(([fullName]) => fullName === joinedQuery)) return FULL_NAME;
  if (names.some(([fullName]) => fullName!.startsWith(joinedQuery))) return START_OF_NAME;

  const nameTails = names.flat();

  const hasEveryWord = queryWords.every((queryWord) => (
    nameTails.some((nameTail) => nameTail.startsWith(queryWord))
  ));

  return hasEveryWord ? WORDS_IN_NAMES : NO_MATCH;
}

interface Match { station: StationMeta; matchTier: number }

const bestFirst = (first: Match, second: Match) => (
  first.matchTier - second.matchTier
    || second.station.rank - first.station.rank
    || first.station.name.localeCompare(second.station.name, 'en')
);

/**
 * The stations that have every word of the query at the start of a word, in any language.
 * Case, accents and punctuation don't matter. A full name comes first, then names that start
 * with the query, then the rest; within those, the busiest first.
 */
export function searchStations(query: string, maxCount = 8): StationMeta[] {
  const queryWords = toWords(query.slice(0, MAX_QUERY_LENGTH));
  if (queryWords.length === 0) return [];

  const joinedQuery = queryWords.join('');

  const matches = searchableStations.map(({ station, searchableNames }): Match => ({
    station,
    matchTier: matchTierOf(searchableNames, queryWords, joinedQuery),
  }));

  return matches
    .filter(({ matchTier }) => matchTier !== NO_MATCH)
    .sort(bestFirst)
    .slice(0, maxCount)
    .map(({ station }) => station);
}
