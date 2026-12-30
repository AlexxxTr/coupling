// Paints the engine's draw list on a canvas. The commands are in the plan's "Shared contracts".
import type { LineLook, Theme } from './theme.ts';

const LINE = 1;
const CIRCLE = 2;
const LABEL = 3;
const DASHED_LINE = 4;

const COUNTRY_BORDER = 0;

/**
 * Lines that look the same are painted together, about this many words at a time: both one by one
 * and all at once take a third longer. With an outline they must stay together, or the outline of
 * the next part would cover the end of the last one.
 */
const PATH_WORDS = 1000;
const HALO = 3;
const DASH = [8, 6];

/** Adds the line at `at` to the path and returns where the next command is. */
function trace(ctx: CanvasRenderingContext2D, list: Float32Array, at: number): number {
  const end = at + 3 + 2 * list[at + 2]!;
  for (let i = at + 3; i < end; i += 2) {
    if (i === at + 3) ctx.moveTo(list[i]!, list[i + 1]!);
    else ctx.lineTo(list[i]!, list[i + 1]!);
  }
  return end;
}

function strokePath(
  ctx: CanvasRenderingContext2D,
  { colour, width, outline }: LineLook,
  dashed: boolean,
) {
  // Round ends close the small gaps in routes. On thin lines they don't show, but do take time.
  ctx.lineCap = dashed || width < 2 ? 'butt' : 'round';
  if (outline) {
    if (dashed) {
      // Half a pixel longer at both ends, so the outline goes around each dash.
      ctx.setLineDash([DASH[0]! + 1, DASH[1]! - 1]);
      ctx.lineDashOffset = 0.5;
    }
    ctx.strokeStyle = outline;
    ctx.lineWidth = width + 1;
    ctx.stroke();
    ctx.lineDashOffset = 0;
  }
  if (dashed) ctx.setLineDash(DASH);
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.stroke();
  if (dashed) ctx.setLineDash([]);
}

/**
 * The draw list only has lines, but the engine always gives the country's border in whole, closed
 * rings, so they can be filled. A ring inside another one is a piece of another country.
 */
function fillLand(ctx: CanvasRenderingContext2D, list: Float32Array, land: string) {
  ctx.beginPath();
  for (let at = 0; at < list.length;) {
    const command = list[at]!;
    if (command === LINE || command === DASHED_LINE) {
      const end = at + 3 + 2 * list[at + 2]!;
      const closed = list[at + 3] === list[end - 2] && list[at + 4] === list[end - 1];
      if (command === LINE && list[at + 1] === COUNTRY_BORDER && closed) trace(ctx, list, at);
      at = end;
    } else {
      at += 5;
    }
  }
  ctx.fillStyle = land;
  ctx.fill('evenodd');
}

/** Paints one frame in CSS pixels: the caller scales the canvas for sharp screens. */
export function paint(
  ctx: CanvasRenderingContext2D,
  list: Float32Array,
  labels: string[],
  theme: Theme,
) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.restore();

  fillLand(ctx, list, theme.land);

  ctx.lineJoin = 'round';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  for (let at = 0; at < list.length;) {
    const command = list[at]!;
    const style = list[at + 1]!;
    if (command === LINE || command === DASHED_LINE) {
      const look = theme.lines[style];
      const pathEnd = look?.outline ? Infinity : at + PATH_WORDS;
      ctx.beginPath();
      while (list[at] === command && list[at + 1] === style && at < pathEnd) {
        at = trace(ctx, list, at);
      }
      if (look) strokePath(ctx, look, command === DASHED_LINE);
    } else if (command === CIRCLE) {
      const look = theme.dots[style];
      if (look) {
        ctx.beginPath();
        ctx.arc(list[at + 2]!, list[at + 3]!, list[at + 4]!, 0, 2 * Math.PI);
        ctx.fillStyle = look.fill;
        ctx.fill();
        ctx.strokeStyle = look.stroke;
        ctx.lineWidth = look.width;
        ctx.stroke();
      }
      at += 5;
    } else if (command === LABEL) {
      const look = theme.labels[style];
      const text = labels[list[at + 2]!];
      if (look && text) {
        const [x, y] = [list[at + 3]!, list[at + 4]!];
        ctx.font = look.font;
        ctx.strokeStyle = look.halo;
        ctx.lineWidth = HALO;
        ctx.strokeText(text, x, y);
        ctx.fillStyle = look.colour;
        ctx.fillText(text, x, y);
      }
      at += 5;
    } else throw new Error(`Unknown command ${command} in the draw list`);
  }
}

/** Measures names in the font they are painted in. Only in the browser. */
export function labelMeasurer(theme: Theme): (text: string, style: number) => number {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) throw new Error('This browser has no 2D canvas');
  return (text, style) => {
    ctx.font = theme.labels[style]!.font;
    return ctx.measureText(text).width;
  };
}
