import { describe, expect, test } from 'vitest';
import meta from '../../../static/map/map-meta.json';
import { searchStations, stationById } from './stations.ts';

const namesFound = (query: string) => (
  searchStations(query).map(({ name }) => name)
);

describe('stationById', () => {
  test('finds a station', () => {
    expect(stationById('008892007')?.name).toBe('Ghent-Sint-Pieters');
  });

  test('takes ids as they are, also the short one', () => {
    expect(stationById('8814217')?.name).toBe('Braine-Alliance');
    expect(stationById('008814217')).toBeNull();
  });

  test.each(['000000000', '', 'constructor', '__proto__'])('%j is not a station', (id) => {
    expect(stationById(id)).toBeNull();
  });
});

describe('searchStations', () => {
  test('"liege" finds Liège-Guillemins', () => {
    expect(namesFound('liege')[0]).toBe('Liège-Guillemins');
  });

  test('"luik" finds Liège-Guillemins', () => {
    expect(namesFound('luik')[0]).toBe('Liège-Guillemins');
  });

  test('"gent sint" finds Gent-Sint-Pieters', () => {
    // iRail's English name, which is the one we show.
    expect(namesFound('gent sint')).toEqual(['Ghent-Sint-Pieters']);
  });

  test('names starting with the query come first', () => {
    const startsWithQueryByResult = searchStations('saint', 50).map(({ name, altNames }) => (
      [name, ...altNames].some((anyName) => anyName.startsWith('Saint'))
    ));

    const trueFirst = startsWithQueryByResult
      .toSorted((first, second) => Number(second) - Number(first));

    expect(startsWithQueryByResult).toContain(true);
    expect(startsWithQueryByResult).toContain(false);
    expect(startsWithQueryByResult).toEqual(trueFirst);
  });

  test('names in other languages count as much as the name we show', () => {
    // Bergen is the Dutch name of Mons, which is busier than any station called Berg….
    expect(namesFound('berg')[0]).toBe('Mons');
  });

  test.each([
    ['gent', ['Ghent-Sint-Pieters', 'Ghent-Dampoort', 'Gentbrugge']],
    ['liege', ['Liège-Guillemins', 'Liège-Carré', 'Liège-Saint-Lambert']],
    ['luik', ['Liège-Guillemins', 'Liège-Carré', 'Liège-Saint-Lambert']],
  ])('%j gives the busiest first, then by name', (query, expected) => {
    expect(namesFound(query)).toEqual(expected);
  });

  test.each(['antwerp', 'antwerpen', 'anvers'])('%j gives Antwerp-Central first', (query) => {
    expect(namesFound(query).slice(0, 2)).toEqual(['Antwerp-Central', 'Antwerp-Berchem']);
  });

  test.each(['Gentbrugge', 'Mons', 'Halle', 'Aalst'])('the exact name %j comes first', (name) => {
    expect(namesFound(name)[0]).toBe(name);
    expect(namesFound(name.toLowerCase())[0]).toBe(name);
  });

  test.each(['', '   ', '-', "'./"])('an empty query (%j) gives []', (query) => {
    expect(searchStations(query)).toEqual([]);
  });

  test.each(['brussels', 'brussel', 'bruxelles', 'BRÜSSEL'])('%j gives the big Brussels stations first', (query) => {
    expect(namesFound(query).slice(0, 3)).toEqual([
      'Brussels-South/Brussels-Midi',
      'Brussels-North',
      'Brussels-Central',
    ]);
  });

  test.each([
    ['LIÈGE guillemins', 'Liège-Guillemins'],
    ['guillemins liege', 'Liège-Guillemins'],
    ['liege-guil', 'Liège-Guillemins'],
    ['brussel zuid', 'Brussels-South/Brussels-Midi'],
    ['midi brussels', 'Brussels-South/Brussels-Midi'],
    ["braine l'alleud", "Braine-l'Alleud"],
    ['braine l’alleud', "Braine-l'Alleud"],
    ['braine lalleud', "Braine-l'Alleud"],
    ['braine alleud', "Braine-l'Alleud"],
    ['s hertogenbosch', "'s Hertogenbosch"],
    ['hertogenbosch', "'s Hertogenbosch"],
    ['st genesius', 'St.-Genesius-Rode/rhode-St.-Genese'],
    ['mouscron moeskroen', 'Moeskroen / Mouscron'],
    ['sintpieters', 'Ghent-Sint-Pieters'],
    ['luik guillemins', 'Liège-Guillemins'],
  ])('%j finds %s first', (query, name) => {
    expect(namesFound(query)[0]).toBe(name);
  });

  test('words match from their start only', () => {
    expect(namesFound('uillemins')).toEqual([]);
    expect(namesFound('liege xyz')).toEqual([]);
  });

  test('every full name finds its own station first', () => {
    expect(meta.stations).toHaveLength(715);

    meta.stations.forEach(({ id, name, altNames }) => {
      [name, ...altNames].forEach((anyName) => {
        expect(searchStations(anyName, 1)[0]?.id, anyName).toBe(id);
      });
    });
  });

  test('gives 8 stations unless told otherwise, each once', () => {
    expect(searchStations('b')).toHaveLength(8);
    expect(searchStations('b', 3)).toHaveLength(3);

    const allIds = searchStations('b', 1000).map(({ id }) => id);

    expect(new Set(allIds).size).toBe(allIds.length);
  });

  test('a very long query is cut, not searched in full', () => {
    expect(namesFound(`liege guillemins${' '.repeat(200)}xyz`)[0]).toBe('Liège-Guillemins');
  });
});
