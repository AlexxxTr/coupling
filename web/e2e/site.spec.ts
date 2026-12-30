// What the server sends besides the pages themselves.
import { expect, test } from '@playwright/test';
import oneByOne from '../test/one-by-one.ts';

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
};

test('robots.txt keeps robots away from every page that asks iRail', async ({ request }) => {
  const response = await request.get('/robots.txt');

  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('text/plain');

  expect((await response.text()).trim().split('\n')).toEqual([
    'User-agent: *',
    'Disallow: /journey',
    'Disallow: /train/',
    'Disallow: /station/',
    'Disallow: /search',
  ]);
});

test('every kind of answer from our own code has the security headers', async ({ request }) => {
  const answers = [
    ['/', 200],
    ['/station/008892007', 200],
    ['/station/008892007/__data.json', 200],
    ['/search?q=gent', 200],
    ['/health', 200],
    ['/train/ic508', 308],
    ['/train/IC508?date=banana', 400],
    ['/train/EUR9423?date=2026-12-31', 404],
    ['/nothing-here', 404],
    ['/station/008821006', 503],
  ] as const;

  await oneByOne(answers, async ([path, status]) => {
    const response = await request.get(path, { maxRedirects: 0 });

    expect(response.status(), path).toBe(status);
    expect(response.headers(), path).toMatchObject(SECURITY_HEADERS);
  });
});

test('the page links to an icon that exists', async ({ page, request }) => {
  await page.goto('/station/008892007');

  const iconUrl = await page.locator('link[rel="icon"]').evaluate((link: HTMLLinkElement) => link.href);
  const response = await request.get(iconUrl);

  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('image/svg+xml');
});
