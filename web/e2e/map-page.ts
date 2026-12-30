// What the tests of the map share: they look at its picture, as there is nothing else to see.
import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { pixelsAcross, worldAt, type View } from '../src/lib/map/view.ts';
import type { StationMeta } from '../src/lib/types.ts';

export const map = (page: Page) => page.getByRole('application');

/** The picture itself, to see whether it changed. */
export const takePicture = (page: Page) => (
  map(page).evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
);

/** Waits until two pictures, some frames apart, are the same, and gives that picture. */
export async function waitForSettledPicture(page: Page) {
  let lastPicture = '';

  await expect
    .poll(async () => {
      const previousPicture = lastPicture;
      lastPicture = await takePicture(page);

      return lastPicture === previousPicture;
    }, { intervals: [100] })
    .toBe(true);

  return lastPicture;
}

/** Opens a page and waits until the map is drawn. */
export async function openWithMap(page: Page, url = '/') {
  await page.goto(url);
  await expect(map(page)).toBeVisible();
  await waitForSettledPicture(page);
}

/** For each column of CSS pixels, from the left: how many of its pixels have this colour. */
export const countByColumn = (
  page: Page,
  colour: string,
) => map(page).evaluate((canvas: HTMLCanvasElement, hex) => {
  const wantedChannels = [1, 3, 5].map((startIndex) => (
    parseInt(hex.slice(startIndex, startIndex + 2), 16)
  ));

  const { data, width } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  const pixelRatio = width / canvas.clientWidth;
  const counts = Array<number>(canvas.clientWidth).fill(0);

  // Four numbers per pixel: red, green, blue and alpha.
  for (let i = 0; i < data.length; i += 4) {
    const hasColour = wantedChannels
      .every((wanted, channel) => Math.abs(data[i + channel]! - wanted) <= 2);

    if (hasColour) {
      const x = (i / 4) % width;
      counts[Math.floor(x / pixelRatio)]! += 1;
    }
  }

  return counts;
}, colour);

/** How many pixels of the map have this colour. */
export const countPixels = async (page: Page, colour: string) => {
  const counts = await countByColumn(page, colour);
  return counts.reduce((sum, count) => sum + count, 0);
};

const metaFile = readFileSync(new URL('../static/map/map-meta.json', import.meta.url), 'utf8');
const { stations }: { stations: StationMeta[] } = JSON.parse(metaFile);

/** Where a station is in the world. */
export function placeOf(stationId: string) {
  const { lon, lat } = stations.find((station) => station.id === stationId)!;
  return worldAt(lon, lat);
}

/** Where a station is on the page when the map shows this view. */
export async function pointOf(page: Page, view: View, stationId: string) {
  const box = (await map(page).boundingBox())!;
  const place = placeOf(stationId);
  const worldWidth = pixelsAcross(view.zoom);

  return {
    x: box.x + box.width / 2 + (place.x - view.cx) * worldWidth,
    y: box.y + box.height / 2 + (place.y - view.cy) * worldWidth,
  };
}

/** The view with one station in the middle, as on its own page. */
export function stationPageView(stationId: string): View {
  const { x, y } = placeOf(stationId);
  return { cx: x, cy: y, zoom: 12 };
}
