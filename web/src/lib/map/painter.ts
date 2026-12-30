// Paints the engine's draw list on a canvas. The commands are in the plan's "Shared contracts".
import { COUNTRY_BORDER_STYLE, type LineLook, type Theme } from './theme.ts';

const LINE = 1;
const CIRCLE = 2;
const LABEL = 3;
const DASHED_LINE = 4;

/** A line starts with its command, its style and its number of points. */
const LINE_HEADER_WORDS = 3;
const CIRCLE_WORDS = 5;
const LABEL_WORDS = 5;

/**
 * Lines that look the same are painted together, about this many words at a time: both one by one
 * and all at once take a third longer. With an outline they must stay together, or the outline of
 * the next part would cover the end of the last one.
 */
const PATH_WORDS = 1000;
const HALO_WIDTH = 3;
const DASH_LENGTH = 8;
const GAP_LENGTH = 6;

// In the functions below, `start` is the index in the draw list where a command starts.

/** Where the command after this line starts. */
const lineEnd = (drawList: Float32Array, start: number) => (
  start + LINE_HEADER_WORDS + 2 * drawList[start + 2]!
);

/** Adds a line to the path and returns where the next command starts. */
function traceLine(ctx: CanvasRenderingContext2D, drawList: Float32Array, start: number): number {
  const firstPoint = start + LINE_HEADER_WORDS;
  const end = lineEnd(drawList, start);

  for (let i = firstPoint; i < end; i += 2) {
    if (i === firstPoint) ctx.moveTo(drawList[i]!, drawList[i + 1]!);
    else ctx.lineTo(drawList[i]!, drawList[i + 1]!);
  }

  return end;
}

function strokePath(
  ctx: CanvasRenderingContext2D,
  { colour, width, outline }: LineLook,
  isDashed: boolean,
) {
  // Round ends close the small gaps in routes. On thin lines they don't show, but do take time.
  ctx.lineCap = isDashed || width < 2 ? 'butt' : 'round';

  if (outline) {
    if (isDashed) {
      // Half a pixel longer at both ends, so the outline goes around each dash.
      ctx.setLineDash([DASH_LENGTH + 1, GAP_LENGTH - 1]);
      ctx.lineDashOffset = 0.5;
    }

    ctx.strokeStyle = outline;
    ctx.lineWidth = width + 1;
    ctx.stroke();
    ctx.lineDashOffset = 0;
  }

  if (isDashed) ctx.setLineDash([DASH_LENGTH, GAP_LENGTH]);
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.stroke();
  if (isDashed) ctx.setLineDash([]);
}

/** Whether the line that starts here is a border of the country that ends where it begins. */
function isCountryRing(drawList: Float32Array, start: number): boolean {
  if (drawList[start] !== LINE || drawList[start + 1] !== COUNTRY_BORDER_STYLE) return false;

  const firstPoint = start + LINE_HEADER_WORDS;
  const lastPoint = lineEnd(drawList, start) - 2;

  return drawList[firstPoint] === drawList[lastPoint]
    && drawList[firstPoint + 1] === drawList[lastPoint + 1];
}

/**
 * The draw list only has lines, but the engine always gives the country's border in whole, closed
 * rings, so they can be filled. A ring inside another one is a piece of another country.
 */
function fillLand(ctx: CanvasRenderingContext2D, drawList: Float32Array, landColour: string) {
  ctx.beginPath();

  for (let start = 0; start < drawList.length;) {
    const command = drawList[start]!;

    if (command === LINE || command === DASHED_LINE) {
      if (isCountryRing(drawList, start)) traceLine(ctx, drawList, start);
      start = lineEnd(drawList, start);
    } else {
      start += command === CIRCLE ? CIRCLE_WORDS : LABEL_WORDS;
    }
  }

  ctx.fillStyle = landColour;
  ctx.fill('evenodd');
}

/**
 * Paints a line and the ones after it that look the same. Returns where the next command starts.
 */
function paintLines(
  ctx: CanvasRenderingContext2D,
  drawList: Float32Array,
  firstStart: number,
  theme: Theme,
): number {
  const command = drawList[firstStart]!;
  const style = drawList[firstStart + 1]!;
  const look = theme.lines[style];
  const maxStart = look?.outline ? Infinity : firstStart + PATH_WORDS;
  let start = firstStart;

  ctx.beginPath();

  while (drawList[start] === command && drawList[start + 1] === style && start < maxStart) {
    start = traceLine(ctx, drawList, start);
  }

  if (look) strokePath(ctx, look, command === DASHED_LINE);

  return start;
}

function paintCircle(
  ctx: CanvasRenderingContext2D,
  drawList: Float32Array,
  start: number,
  theme: Theme,
) {
  const look = theme.dots[drawList[start + 1]!];
  if (!look) return;

  const x = drawList[start + 2]!;
  const y = drawList[start + 3]!;
  const radius = drawList[start + 4]!;

  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  ctx.fillStyle = look.fill;
  ctx.fill();
  ctx.strokeStyle = look.stroke;
  ctx.lineWidth = look.width;
  ctx.stroke();
}

function paintLabel(
  ctx: CanvasRenderingContext2D,
  drawList: Float32Array,
  start: number,
  labels: string[],
  theme: Theme,
) {
  const look = theme.labels[drawList[start + 1]!];
  const text = labels[drawList[start + 2]!];
  if (!look || !text) return;

  const x = drawList[start + 3]!;
  const y = drawList[start + 4]!;

  ctx.font = look.font;
  ctx.strokeStyle = look.halo;
  ctx.lineWidth = HALO_WIDTH;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = look.colour;
  ctx.fillText(text, x, y);
}

/** Paints one frame in CSS pixels: the caller scales the canvas for sharp screens. */
export function paint(
  ctx: CanvasRenderingContext2D,
  drawList: Float32Array,
  labels: string[],
  theme: Theme,
) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = theme.background;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.restore();

  fillLand(ctx, drawList, theme.land);

  ctx.lineJoin = 'round';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  for (let start = 0; start < drawList.length;) {
    const command = drawList[start]!;

    if (command === LINE || command === DASHED_LINE) {
      start = paintLines(ctx, drawList, start, theme);
    } else if (command === CIRCLE) {
      paintCircle(ctx, drawList, start, theme);
      start += CIRCLE_WORDS;
    } else if (command === LABEL) {
      paintLabel(ctx, drawList, start, labels, theme);
      start += LABEL_WORDS;
    } else {
      throw new Error(`Unknown command ${command} in the draw list`);
    }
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
