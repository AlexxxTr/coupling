// How each style number of the engine looks. The numbers are in the plan's "Shared contracts".
import { JOURNEY_COLOURS, TRAIN_RED } from '#lib/palette.ts';

export interface LineLook { colour: string; widthPx: number; outline?: string }
export interface DotLook { fill: string; stroke: string; widthPx: number }
export interface LabelLook { font: string; colour: string; halo: string }

export interface Theme {
  /** Abroad and the sea. */
  background: string;
  land: string;
  lines: Record<number, LineLook>;
  dots: Record<number, DotLook>;
  labels: Record<number, LabelLook>;
}

// The engine's style numbers.
export const COUNTRY_BORDER_STYLE = 0;
const PROVINCE_BORDER_STYLE = 1;
const RAIL_STYLE = 2;
const HIGH_SPEED_RAIL_STYLE = 3;
const STATION_DOT_STYLE = 4;
export const TOWN_LABEL_STYLE = 5;
export const STATION_LABEL_STYLE = 6;
const CHANGE_RING_STYLE = 7;
const ROUTE_STOP_STYLE = 8;
export const TRAIN_STYLE = 10;
export const FIRST_JOURNEY_STYLE = 11;

/** Added to a route's style when another route is emphasised. */
const FADED_STYLE_OFFSET = 20;

/** How much of the land's colour goes into a faded route. */
const FADED_SHARE = 0.7;

/** Mixes two #rrggbb colours: with share 0 it is all `from`, with 1 all `to`. */
function mixColours(from: string, to: string, share: number): string {
  /** Red, green or blue, by where its two digits start. */
  const mixChannel = (startIndex: number) => {
    const fromValue = parseInt(from.slice(startIndex, startIndex + 2), 16);
    const toValue = parseInt(to.slice(startIndex, startIndex + 2), 16);
    const mixedValue = Math.round(fromValue + (toValue - fromValue) * share);

    return mixedValue.toString(16).padStart(2, '0');
  };

  return `#${mixChannel(1)}${mixChannel(3)}${mixChannel(5)}`;
}

/** `readCssVariable` gives the value of a CSS variable from app.css, where the colours are. */
export function createTheme(readCssVariable: (name: string) => string): Theme {
  const land = readCssVariable('--map-land');
  const ink = readCssVariable('--ink');
  const surface = readCssVariable('--surface');
  // The labels may be at most 14 px high: the engine keeps that much room for them.
  const fontFamily = readCssVariable('--font');

  const lines: Theme['lines'] = {
    [COUNTRY_BORDER_STYLE]: { colour: readCssVariable('--map-border'), widthPx: 1.5 },
    [PROVINCE_BORDER_STYLE]: { colour: readCssVariable('--map-province'), widthPx: 1 },
    [RAIL_STYLE]: { colour: readCssVariable('--map-rail'), widthPx: 1.25 },
    [HIGH_SPEED_RAIL_STYLE]: { colour: readCssVariable('--map-rail-fast'), widthPx: 1.75 },
  };

  const routes: Record<number, LineLook> = { [TRAIN_STYLE]: { colour: TRAIN_RED, widthPx: 4 } };

  JOURNEY_COLOURS.forEach((colour, i) => {
    // Journeys on the same track are 4 px apart, so with its outline a line may be 4 px wide.
    routes[FIRST_JOURNEY_STYLE + i] = { colour, widthPx: 3, outline: ink };
  });

  Object.entries(routes).forEach(([style, { colour, widthPx, outline }]) => {
    lines[Number(style)] = { colour, widthPx, outline };

    // Not transparent: the outline would show through.
    lines[Number(style) + FADED_STYLE_OFFSET] = {
      colour: mixColours(colour, land, FADED_SHARE),
      widthPx,
      outline: outline && mixColours(outline, land, FADED_SHARE),
    };
  });

  return {
    background: readCssVariable('--map'),
    land,
    lines,
    dots: {
      [STATION_DOT_STYLE]: { fill: readCssVariable('--map-station'), stroke: surface, widthPx: 1 },
      [CHANGE_RING_STYLE]: { fill: surface, stroke: ink, widthPx: 2 },
      [ROUTE_STOP_STYLE]: { fill: surface, stroke: ink, widthPx: 1.5 },
    },
    labels: {
      [TOWN_LABEL_STYLE]: {
        font: `600 12px ${fontFamily}`,
        colour: readCssVariable('--map-town'),
        halo: land,
      },
      [STATION_LABEL_STYLE]: {
        font: `500 11px ${fontFamily}`,
        colour: readCssVariable('--accent-strong'),
        halo: land,
      },
    },
  };
}

/** The theme with the page's own colours. Only in the browser. */
export function readTheme(): Theme {
  const rootStyle = getComputedStyle(document.documentElement);
  return createTheme((name) => rootStyle.getPropertyValue(name).trim());
}
