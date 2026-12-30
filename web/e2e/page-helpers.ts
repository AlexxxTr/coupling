// What the tests of the pages share.
import type { Page, Response } from '@playwright/test';

/** Event handlers only work once Svelte has taken over the server's HTML. */
export async function openWhenReady(page: Page, url: string): Promise<Response> {
  const response = await page.goto(url);
  await page.waitForLoadState('networkidle');

  return response!;
}

/** Counts, from now on, how often the page asks the site for new data. Returns how to read that. */
export function countDataRequests(page: Page): () => number {
  let requestCount = 0;

  page.on('request', (request) => {
    if (request.url().includes('__data.json')) requestCount += 1;
  });

  return () => requestCount;
}

/** Something that waits, such as an answer, and how to let it go on. */
export function createGate(): { opened: Promise<void>; open: () => void } {
  let open = () => {};

  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });

  return { opened, open: () => open() };
}

/** Hides or shows the browser's tab, as far as the page can tell. */
export async function setVisibility(page: Page, visibility: 'visible' | 'hidden') {
  await page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { value, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, visibility);
}
