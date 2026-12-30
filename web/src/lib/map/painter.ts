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
const HALO_WIDTH_PX = 3;
const DASH_LENGTH_PX = 8;
const GAP_LENGTH_PX = 6;

// In the functions below, a `startIndex` is where a command starts in the draw list.

/** Where the command after this line starts. */
const lineEndIndex = (drawList: Float32Array, startIndex: number) => (
  startIndex + LINE_HEADER_WORDS + 2 * drawList[startIndex + 2]!
);

/** Adds a line to the path and returns where the next command starts. */
function traceLine(
  context: CanvasRenderingContext2D,
  drawList: Float32Array,
  startIndex: number,
): number {
  const firstPointIndex = startIndex + LINE_HEADER_WORDS;
  const endIndex = lineEndIndex(drawList, startIndex);

  for (let i = firstPointIndex; i < endIndex; i += 2) {
    if (i === firstPointIndex) context.moveTo(drawList[i]!, drawList[i + 1]!);
    else context.lineTo(drawList[i]!, drawList[i + 1]!);
  }

  return endIndex;
}

function strokePath(
  context: CanvasRenderingContext2D,
  { colour, widthPx, outline }: LineLook,
  isDashed: boolean,
) {
  // Round ends close the small gaps in routes. On thin lines they don't show, but do take time.
  context.lineCap = isDashed || widthPx < 2 ? 'butt' : 'round';

  if (outline) {
    if (isDashed) {
      // Half a pixel longer at both ends, so the outline goes around each dash.
      context.setLineDash([DASH_LENGTH_PX + 1, GAP_LENGTH_PX - 1]);
      context.lineDashOffset = 0.5;
    }

    context.strokeStyle = outline;
    context.lineWidth = widthPx + 1;
    context.stroke();
    context.lineDashOffset = 0;
  }

  if (isDashed) context.setLineDash([DASH_LENGTH_PX, GAP_LENGTH_PX]);
  context.strokeStyle = colour;
  context.lineWidth = widthPx;
  context.stroke();
  if (isDashed) context.setLineDash([]);
}

/** Whether the line that starts here is a border of the country that ends where it begins. */
function isCountryRing(drawList: Float32Array, startIndex: number): boolean {
  const command = drawList[startIndex];
  const style = drawList[startIndex + 1];
  if (command !== LINE || style !== COUNTRY_BORDER_STYLE) return false;

  const firstPointIndex = startIndex + LINE_HEADER_WORDS;
  const lastPointIndex = lineEndIndex(drawList, startIndex) - 2;

  return drawList[firstPointIndex] === drawList[lastPointIndex]
    && drawList[firstPointIndex + 1] === drawList[lastPointIndex + 1];
}

/**
 * The draw list only has lines, but the engine always gives the country's border in whole, closed
 * rings, so they can be filled. A ring inside another one is a piece of another country.
 */
function fillLand(context: CanvasRenderingContext2D, drawList: Float32Array, landColour: string) {
  context.beginPath();

  for (let startIndex = 0; startIndex < drawList.length;) {
    const command = drawList[startIndex]!;

    if (command === LINE || command === DASHED_LINE) {
      if (isCountryRing(drawList, startIndex)) traceLine(context, drawList, startIndex);
      startIndex = lineEndIndex(drawList, startIndex);
    } else {
      startIndex += command === CIRCLE ? CIRCLE_WORDS : LABEL_WORDS;
    }
  }

  context.fillStyle = landColour;
  context.fill('evenodd');
}

/**
 * Paints a line and the ones after it that look the same. Returns where the next command starts.
 */
function paintLines(
  context: CanvasRenderingContext2D,
  drawList: Float32Array,
  firstStartIndex: number,
  theme: Theme,
): number {
  const command = drawList[firstStartIndex]!;
  const style = drawList[firstStartIndex + 1]!;
  const look = theme.lines[style];
  const maxStartIndex = look?.outline ? Infinity : firstStartIndex + PATH_WORDS;
  let startIndex = firstStartIndex;

  context.beginPath();

  while (
    drawList[startIndex] === command
    && drawList[startIndex + 1] === style
    && startIndex < maxStartIndex
  ) {
    startIndex = traceLine(context, drawList, startIndex);
  }

  if (look) strokePath(context, look, command === DASHED_LINE);

  return startIndex;
}

function paintCircle(
  context: CanvasRenderingContext2D,
  drawList: Float32Array,
  startIndex: number,
  theme: Theme,
) {
  const style = drawList[startIndex + 1]!;
  const look = theme.dots[style];
  if (!look) return;

  const x = drawList[startIndex + 2]!;
  const y = drawList[startIndex + 3]!;
  const radius = drawList[startIndex + 4]!;

  context.beginPath();
  context.arc(x, y, radius, 0, 2 * Math.PI);
  context.fillStyle = look.fill;
  context.fill();

  context.strokeStyle = look.stroke;
  context.lineWidth = look.widthPx;
  context.stroke();
}

function paintLabel(
  context: CanvasRenderingContext2D,
  drawList: Float32Array,
  startIndex: number,
  labels: string[],
  theme: Theme,
) {
  const style = drawList[startIndex + 1]!;
  const labelIndex = drawList[startIndex + 2]!;
  const look = theme.labels[style];
  const text = labels[labelIndex];
  if (!look || !text) return;

  const x = drawList[startIndex + 3]!;
  const y = drawList[startIndex + 4]!;

  context.font = look.font;
  context.strokeStyle = look.halo;
  context.lineWidth = HALO_WIDTH_PX;
  context.strokeText(text, x, y);

  context.fillStyle = look.colour;
  context.fillText(text, x, y);
}

/** Paints one frame in CSS pixels: the caller scales the canvas for sharp screens. */
export function paint(
  context: CanvasRenderingContext2D,
  drawList: Float32Array,
  labels: string[],
  theme: Theme,
) {
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = theme.background;
  context.fillRect(0, 0, context.canvas.width, context.canvas.height);
  context.restore();

  fillLand(context, drawList, theme.land);

  context.lineJoin = 'round';
  context.textAlign = 'center';
  context.textBaseline = 'alphabetic';

  for (let startIndex = 0; startIndex < drawList.length;) {
    const command = drawList[startIndex]!;

    if (command === LINE || command === DASHED_LINE) {
      startIndex = paintLines(context, drawList, startIndex, theme);
    } else if (command === CIRCLE) {
      paintCircle(context, drawList, startIndex, theme);
      startIndex += CIRCLE_WORDS;
    } else if (command === LABEL) {
      paintLabel(context, drawList, startIndex, labels, theme);
      startIndex += LABEL_WORDS;
    } else {
      throw new Error(`Unknown command ${command} in the draw list`);
    }
  }
}

/** Measures names in the font they are painted in. Only in the browser. */
export function labelMeasurer(theme: Theme): (text: string, style: number) => number {
  const context = document.createElement('canvas').getContext('2d');
  if (!context) throw new Error('This browser has no 2D canvas');

  return (text, style) => {
    context.font = theme.labels[style]!.font;

    return context.measureText(text).width;
  };
}
