// How each style number of the engine looks. The numbers are in the plan's "Shared contracts".
import { JOURNEY_COLOURS, TRAIN_RED } from '#lib/palette.ts';

export interface LineLook { colour: string; width: number; outline?: string }
export interface DotLook { fill: string; stroke: string; width: number }
export interface LabelLook { font: string; colour: string; halo: string }
export interface Theme {
  /** Abroad and the sea. */
  background: string;
  land: string;
  lines: Record<number, LineLook>;
  dots: Record<number, DotLook>;
  labels: Record<number, LabelLook>;
}

export const TOWN_LABEL = 5;
export const STATION_LABEL = 6;

export const TRAIN = 10;
export const FIRST_JOURNEY = 11;
/** Added to a route's style when another route is emphasised. */
const FADED = 20;

/** Mixes two #rrggbb colours: 0 is all `a`, 1 is all `b`. */
function mix(a: string, b: string, share: number): string {
  const channel = (i: number) => {
    const [from, to] = [a, b].map((hex) => parseInt(hex.slice(i, i + 2), 16)) as [number, number];
    return Math.round(from + (to - from) * share).toString(16).padStart(2, '0');
  };
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

/** `variable` gives the value of a CSS variable from app.css, where the colours are. */
export function createTheme(variable: (name: string) => string): Theme {
  const land = variable('--map-land');
  const ink = variable('--ink');
  const surface = variable('--surface');
  // The labels may be at most 14 px high: the engine keeps that much room for them.
  const family = variable('--font');

  const lines: Theme['lines'] = {
    0: { colour: variable('--map-border'), width: 1.5 },
    1: { colour: variable('--map-province'), width: 1 },
    2: { colour: variable('--map-rail'), width: 1.25 },
    3: { colour: variable('--map-rail-fast'), width: 1.75 },
  };
  const routes: Record<number, LineLook> = { [TRAIN]: { colour: TRAIN_RED, width: 4 } };
  JOURNEY_COLOURS.forEach((colour, i) => {
    // Journeys on the same track are 4 px apart, so with its outline a line may be 4 px wide.
    routes[FIRST_JOURNEY + i] = { colour, width: 3, outline: ink };
  });
  for (const [style, { colour, width, outline }] of Object.entries(routes)) {
    lines[Number(style)] = { colour, width, outline };
    // Not transparent: the outline would show through.
    lines[Number(style) + FADED] = {
      colour: mix(colour, land, 0.7),
      width,
      outline: outline && mix(outline, land, 0.7),
    };
  }

  return {
    background: variable('--map'),
    land,
    lines,
    dots: {
      4: { fill: variable('--map-station'), stroke: surface, width: 1 },
      7: { fill: surface, stroke: ink, width: 2 },
      8: { fill: surface, stroke: ink, width: 1.5 },
    },
    labels: {
      [TOWN_LABEL]: { font: `600 12px ${family}`, colour: variable('--map-town'), halo: land },
      [STATION_LABEL]: { font: `500 11px ${family}`, colour: variable('--accent-strong'), halo: land },
    },
  };
}

/** The theme with the page's own colours. Only in the browser. */
export function readTheme(): Theme {
  const style = getComputedStyle(document.documentElement);
  return createTheme((name) => style.getPropertyValue(name).trim());
}
