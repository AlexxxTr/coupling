import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { JOURNEY_COLOURS, TRAIN_RED } from '#lib/palette.ts';
import { paint } from './painter.ts';
import { createTheme } from './theme.ts';

const css = readFileSync(new URL('../../app.css', import.meta.url), 'utf8');
const theme = createTheme((name) => css.match(new RegExp(`${name}: ([^;]+);`))?.[1] ?? '');

/** A canvas that writes down what is done, with the colours and widths at that moment. */
function record(list: number[], labels: string[] = []) {
  const done: string[] = [];
  const state: Record<string, unknown> = { canvas: { width: 100, height: 50 } };
  /** The colours and widths that this command uses. */
  const lookOf = (command: string) => {
    if (['fill', 'fillRect', 'fillText'].includes(command)) return [state.fillStyle];
    if (['stroke', 'strokeText'].includes(command)) return [state.strokeStyle, state.lineWidth];
    return [];
  };
  const context = new Proxy(state, {
    get: (_, name: string) => {
      if (name in state) return state[name];
      return (...values: unknown[]) => {
        done.push([name, ...values.flat(), ...lookOf(name)].join(' '));
      };
    },
  });
  paint(context as unknown as CanvasRenderingContext2D, new Float32Array(list), labels, theme);
  return done;
}

it('every style of the engine has a look, with every colour filled in', () => {
  expect(Object.keys(theme.lines).map(Number)).toEqual(
    [0, 1, 2, 3, 10, 11, 12, 13, 14, 15, 16, 30, 31, 32, 33, 34, 35, 36],
  );
  expect(Object.keys(theme.dots).map(Number)).toEqual([4, 7, 8]);
  expect(Object.keys(theme.labels).map(Number)).toEqual([5, 6]);
  expect(JSON.stringify(theme)).not.toMatch(/""|NaN|undefined/);
  expect(theme.lines[10]!.colour).toBe(TRAIN_RED);
  expect(JOURNEY_COLOURS.map((_, i) => theme.lines[11 + i]!.colour)).toEqual(JOURNEY_COLOURS);
});

it('paints a journey on top of its dark outline', () => {
  const strokes = record([1, 16, 2, 0, 0, 9, 9]).filter((call) => call.startsWith('stroke'));
  expect(strokes).toEqual([`stroke ${theme.lines[16]!.outline} 4`, `stroke ${JOURNEY_COLOURS[5]} 3`]);
});

it('paints an outline before all lines of its journey, however many there are', () => {
  const lines = Array.from({ length: 500 }, () => [1, 11, 2, 0, 0, 9, 9]).flat();
  expect(record(lines).filter((call) => call.startsWith('stroke'))).toHaveLength(2);
});

it('only dashed lines are dashed', () => {
  const calls = record([4, 10, 2, 0, 0, 9, 9, 1, 10, 2, 0, 0, 9, 9]);
  const dashes = calls.filter((call) => /^(setLineDash|stroke)/.test(call));
  expect(dashes).toEqual(['setLineDash 8 6', `stroke ${TRAIN_RED} 4`, 'setLineDash', `stroke ${TRAIN_RED} 4`]);
});

it('fills the country only when its outline is closed', () => {
  const land = `fill evenodd ${theme.land}`;
  const shape = (list: number[]) => {
    const calls = record(list);
    return calls.slice(calls.indexOf('beginPath') + 1, calls.indexOf(land));
  };
  expect(shape([1, 0, 4, 0, 0, 9, 0, 9, 9, 0, 0])).toEqual(['moveTo 0 0', 'lineTo 9 0', 'lineTo 9 9', 'lineTo 0 0']);
  expect(shape([1, 0, 3, 0, 0, 9, 0, 9, 9])).toEqual([]);
});

it('writes the name that belongs to the label, on a halo', () => {
  const calls = record([3, 6, 1, 20, 30], ['Ghent', 'Lier']);
  expect(calls.filter((call) => call.includes('Text'))).toEqual([
    `strokeText Lier 20 30 ${theme.labels[6]!.halo} 3`,
    `fillText Lier 20 30 ${theme.labels[6]!.colour}`,
  ]);
});

it('goes on after a style it does not know', () => {
  expect(record([1, 77, 2, 0, 0, 9, 9, 2, 4, 5, 5, 2])).toContain('arc 5 5 2 0 6.283185307179586');
});
