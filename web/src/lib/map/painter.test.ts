import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { JOURNEY_COLOURS, TRAIN_RED } from '#lib/palette.ts';
import { paint } from './painter.ts';
import { createTheme } from './theme.ts';

const css = readFileSync(new URL('../../app.css', import.meta.url), 'utf8');
const theme = createTheme((name) => css.match(new RegExp(`${name}: ([^;]+);`))?.[1] ?? '');

// Commands of the draw list. Their numbers and the styles are in the plan's "Shared contracts".

type Coordinates = [x: number, y: number];

const line = (style: number, ...points: Coordinates[]) => (
  [1, style, points.length, ...points.flat()]
);

const circle = (style: number, [x, y]: Coordinates, radius: number) => [2, style, x, y, radius];

const label = (style: number, labelIndex: number, [x, y]: Coordinates) => (
  [3, style, labelIndex, x, y]
);

const dashedLine = (style: number, ...points: Coordinates[]) => (
  [4, style, points.length, ...points.flat()]
);

/**
 * Paints on a canvas that writes down what is done, with the colours and widths at that moment.
 * Gives a text for each call, such as 'moveTo 0 0'.
 */
function recordCalls(commands: number[][], labels: string[] = []): string[] {
  const drawList = new Float32Array(commands.flat());
  const calls: string[] = [];
  const state: Record<string, unknown> = { canvas: { width: 100, height: 50 } };

  /** The colours and widths that this method uses. */
  const lookOf = (method: string) => {
    if (['fill', 'fillRect', 'fillText'].includes(method)) return [state.fillStyle];
    if (['stroke', 'strokeText'].includes(method)) return [state.strokeStyle, state.lineWidth];

    return [];
  };

  const context = new Proxy(state, {
    get: (_, property: string) => {
      if (property in state) return state[property];

      return (...values: unknown[]) => {
        calls.push([property, ...values.flat(), ...lookOf(property)].join(' '));
      };
    },
  });

  paint(context as unknown as CanvasRenderingContext2D, drawList, labels, theme);

  return calls;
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
  const calls = recordCalls([line(16, [0, 0], [9, 9])]);
  const strokes = calls.filter((call) => call.startsWith('stroke'));

  expect(strokes).toEqual([`stroke ${theme.lines[16]!.outline} 4`, `stroke ${JOURNEY_COLOURS[5]} 3`]);
});

it('paints an outline before all lines of its journey, however many there are', () => {
  const lines = Array.from({ length: 500 }, () => line(11, [0, 0], [9, 9]));
  const strokes = recordCalls(lines).filter((call) => call.startsWith('stroke'));

  expect(strokes).toHaveLength(2);
});

it('only dashed lines are dashed', () => {
  const calls = recordCalls([dashedLine(10, [0, 0], [9, 9]), line(10, [0, 0], [9, 9])]);
  const dashAndStrokeCalls = calls.filter((call) => /^(setLineDash|stroke)/.test(call));

  expect(dashAndStrokeCalls).toEqual(['setLineDash 8 6', `stroke ${TRAIN_RED} 4`, 'setLineDash', `stroke ${TRAIN_RED} 4`]);
});

it('fills the country only when its outline is closed', () => {
  const fillCall = `fill evenodd ${theme.land}`;

  const filledPath = (command: number[]) => {
    const calls = recordCalls([command]);
    return calls.slice(calls.indexOf('beginPath') + 1, calls.indexOf(fillCall));
  };

  const closedBorder = line(0, [0, 0], [9, 0], [9, 9], [0, 0]);
  const openBorder = line(0, [0, 0], [9, 0], [9, 9]);

  expect(filledPath(closedBorder)).toEqual(['moveTo 0 0', 'lineTo 9 0', 'lineTo 9 9', 'lineTo 0 0']);
  expect(filledPath(openBorder)).toEqual([]);
});

it('writes the name that belongs to the label, on a halo', () => {
  const calls = recordCalls([label(6, 1, [20, 30])], ['Ghent', 'Lier']);

  expect(calls.filter((call) => call.includes('Text'))).toEqual([
    `strokeText Lier 20 30 ${theme.labels[6]!.halo} 3`,
    `fillText Lier 20 30 ${theme.labels[6]!.colour}`,
  ]);
});

it('goes on after a style it does not know', () => {
  const calls = recordCalls([line(77, [0, 0], [9, 9]), circle(4, [5, 5], 2)]);

  expect(calls).toContain('arc 5 5 2 0 6.283185307179586');
});
