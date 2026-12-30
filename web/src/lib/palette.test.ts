import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { JOURNEY_COLOURS, TRAIN_RED } from './palette.ts';

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const value = parseInt(hex.slice(i, i + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

test('the journeys have the six Okabe–Ito colours, without its red-orange', () => {
  expect(JOURNEY_COLOURS).toEqual(['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#56B4E9', '#F0E442']);
});

test('the red of a train stands out on the map', () => {
  const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8');
  const map = css.match(/--map: (#\w{6})/)![1]!;
  expect((luminance(map) + 0.05) / (luminance(TRAIN_RED) + 0.05)).toBeGreaterThan(3);
});
