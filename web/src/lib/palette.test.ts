import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { JOURNEY_COLOURS, TRAIN_RED } from './palette.ts';

/** How light a #rrggbb colour is, from 0 to 1, as WCAG defines it. */
function luminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map((startIndex) => {
    const share = parseInt(hex.slice(startIndex, startIndex + 2), 16) / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
}

test('the journeys have the six Okabe–Ito colours, without its red-orange', () => {
  expect(JOURNEY_COLOURS).toEqual(['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#56B4E9', '#F0E442']);
});

test('the red of a train stands out on the map', () => {
  const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8');
  const mapColour = css.match(/--map: (#\w{6})/)![1]!;
  const contrast = (luminance(mapColour) + 0.05) / (luminance(TRAIN_RED) + 0.05);

  expect(contrast).toBeGreaterThan(3);
});
