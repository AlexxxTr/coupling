// What the tests of the map share: they look at its picture, as there is nothing else to see.
import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { worldAt, type View } from '../src/lib/map/view.ts';

export const map = (page: Page) => page.getByRole('application');

/** The picture itself, to see whether it changed. */
export const picture = (page: Page) => (
  map(page).evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL())
);

/** Waits until two pictures, some frames apart, are the same. */
export async function settled(page: Page) {
  let last = '';
  await expect
    .poll(async () => {
      const before = last;
      last = await picture(page);
      return last === before;
    }, { intervals: [100] })
    .toBe(true);
  return last;
}

/** Opens a page and waits until the map is drawn. */
export async function open(page: Page, url = '/') {
  await page.goto(url);
  await expect(map(page)).toBeVisible();
  await settled(page);
}

/** For each column of CSS pixels, from the left: how many of its pixels have this colour. */
export const columnsWith = (
  page: Page,
  colour: string,
) => map(page).evaluate((canvas: HTMLCanvasElement, hex) => {
  const wanted = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const { data, width } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  const columns = Array<number>(canvas.clientWidth).fill(0);
  for (let i = 0; i < data.length; i += 4) {
    if (wanted.every((value, c) => Math.abs(data[i + c]! - value) <= 2)) {
      columns[Math.floor(((i / 4) % width) / (width / canvas.clientWidth))]! += 1;
    }
  }
  return columns;
}, colour);

export const amountOf = async (page: Page, colour: string) => {
  const columns = await columnsWith(page, colour);
  return columns.reduce((sum, count) => sum + count, 0);
};

interface Place { id: string; lon: number; lat: number }
const { stations } = JSON.parse(readFileSync(new URL('../static/map/map-meta.json', import.meta.url), 'utf8')) as { stations: Place[] };

export function placeOf(id: string) {
  const { lon, lat } = stations.find((station) => station.id === id)!;
  return worldAt(lon, lat);
}

/** Where a station is on the page when the map shows this view. */
export async function pointOf(page: Page, view: View, id: string) {
  const box = (await map(page).boundingBox())!;
  const place = placeOf(id);
  const across = 256 * 2 ** view.zoom;
  return {
    x: box.x + box.width / 2 + (place.x - view.cx) * across,
    y: box.y + box.height / 2 + (place.y - view.cy) * across,
  };
}

/** The view with one station in the middle, as on its own page. */
export function closeTo(id: string): View {
  const { x, y } = placeOf(id);
  return { cx: x, cy: y, zoom: 12 };
}
