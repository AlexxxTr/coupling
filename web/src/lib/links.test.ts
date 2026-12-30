import { expect, test } from 'vitest';
import { readNightUnix, trainUrl } from './links.ts';

const toUnix = (iso: string) => Date.parse(iso) / 1000;

test('a train by day has only its date', () => {
  expect(trainUrl('IC508', toUnix('2026-12-31T08:42+01:00'))).toBe('/train/IC508?date=2026-12-31');
  expect(trainUrl('IC522', toUnix('2026-12-30T23:50+01:00'))).toBe('/train/IC522?date=2026-12-30');
});

test.each([
  ['2026-12-31T00:00+01:00', true],
  ['2026-12-31T04:59+01:00', true],
  ['2026-12-31T05:00+01:00', false],
  ['2026-07-15T04:59+02:00', true],
  ['2026-07-15T05:00+02:00', false],
])('at %s the moment is in the link: %s', (iso, isIncluded) => {
  const unix = toUnix(iso);
  const urlWithDate = `/train/IC522?date=${iso.slice(0, 10)}`;

  expect(trainUrl('IC522', unix)).toBe(isIncluded ? `${urlWithDate}&at=${unix}` : urlWithDate);
});

test('a strange id cannot break the link', () => {
  expect(trainUrl('A/B?c', toUnix('2026-12-31T12:00Z'))).toBe('/train/A%2FB%3Fc?date=2026-12-31');
});

test('reads back the moment of a link', () => {
  const unix = toUnix('2026-12-31T00:25+01:00');

  expect(readNightUnix(String(unix), '2026-12-31')).toBe(unix);
});

test.each([
  null, '', 'banana', '-1', '1e9', ' 1798673100', '1798673100.5', '9'.repeat(30),
  String(toUnix('2026-12-30T00:25+01:00')), // another day than the date
  String(toUnix('2026-12-31T12:00+01:00')), // not at night
])('ignores at=%s', (text) => {
  expect(readNightUnix(text, '2026-12-31')).toBeNull();
});
