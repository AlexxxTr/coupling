import { describe, expect, test } from 'vitest';
import meta from '../../../static/map/map-meta.json';
import { searchStations, stationById } from './stations.ts';

const names = (query: string, limit?: number) => (
  searchStations(query, limit).map(({ name }) => name)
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
    expect(names('liege')[0]).toBe('Liège-Guillemins');
  });

  test('"luik" finds Liège-Guillemins', () => {
    expect(names('luik')[0]).toBe('Liège-Guillemins');
  });

  test('"gent sint" finds Gent-Sint-Pieters', () => {
    // iRail's English name, which is the one we show.
    expect(names('gent sint')).toEqual(['Ghent-Sint-Pieters']);
  });

  test('names starting with the query come first', () => {
    const starts = searchStations('saint', 50).map(({ name, altNames }) => [name, ...altNames].some((text) => text.startsWith('Saint')));
    expect(starts).toContain(true);
    expect(starts).toContain(false);
    expect(starts).toEqual([...starts].sort((a, b) => Number(b) - Number(a)));
  });

  test('names in other languages count as much as the name we show', () => {
    // Bergen is the Dutch name of Mons, which is busier than any station called Berg….
    expect(names('berg')[0]).toBe('Mons');
  });

  test.each([
    ['gent', ['Ghent-Sint-Pieters', 'Ghent-Dampoort', 'Gentbrugge']],
    ['liege', ['Liège-Guillemins', 'Liège-Carré', 'Liège-Saint-Lambert']],
    ['luik', ['Liège-Guillemins', 'Liège-Carré', 'Liège-Saint-Lambert']],
  ])('%j gives the busiest first, then by name', (query, expected) => {
    expect(names(query)).toEqual(expected);
  });

  test.each(['antwerp', 'antwerpen', 'anvers'])('%j gives Antwerp-Central first', (query) => {
    expect(names(query).slice(0, 2)).toEqual(['Antwerp-Central', 'Antwerp-Berchem']);
  });

  test.each(['Gentbrugge', 'Mons', 'Halle', 'Aalst'])('the exact name %j comes first', (name) => {
    expect(names(name)[0]).toBe(name);
    expect(names(name.toLowerCase())[0]).toBe(name);
  });

  test.each(['', '   ', '-', "'./"])('an empty query (%j) gives []', (query) => {
    expect(searchStations(query)).toEqual([]);
  });

  test.each(['brussels', 'brussel', 'bruxelles', 'BRÜSSEL'])('%j gives the big Brussels stations first', (query) => {
    expect(names(query).slice(0, 3)).toEqual([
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
    expect(names(query)[0]).toBe(name);
  });

  test('words match from their start only', () => {
    expect(names('uillemins')).toEqual([]);
    expect(names('liege xyz')).toEqual([]);
  });

  test('every full name finds its own station first', () => {
    expect(meta.stations).toHaveLength(715);
    meta.stations.forEach(({ id, name, altNames }) => {
      [name, ...altNames].forEach((text) => {
        expect(searchStations(text, 1)[0]?.id, text).toBe(id);
      });
    });
  });

  test('gives 8 stations unless told otherwise, each once', () => {
    expect(searchStations('b')).toHaveLength(8);
    expect(searchStations('b', 3)).toHaveLength(3);
    const all = searchStations('b', 1000).map(({ id }) => id);
    expect(new Set(all).size).toBe(all.length);
  });

  test('a very long query is cut, not searched in full', () => {
    expect(names(`liege guillemins${' '.repeat(200)}xyz`)[0]).toBe('Liège-Guillemins');
  });
});
