// Checks the guard in network.ts. Its complaint comes after the test itself, so these tests must
// fail.
import { fetch } from 'undici';
import { describe, expect, test } from 'vitest';
import mockAgent from './network.ts';

const ADDRESS = 'https://api.irail.be/v1/stations/';

/** Code that hides every error, as the real code may do. */
const hideError = (request: Promise<unknown>) => request.catch(() => 'failed');

describe('a test fails when', () => {
  test.fails('it makes a request without a prepared answer', async () => {
    await hideError(fetch(ADDRESS));
  });

  test.fails('it calls the built-in fetch', async () => {
    await hideError(globalThis.fetch(ADDRESS));
  });

  test.fails('nobody asks for its prepared answer', () => {
    mockAgent().get('https://api.irail.be').intercept({ path: '/v1/stations/' }).reply(200, '{}');
  });
});

test('the test after a failed one starts clean', async () => {
  mockAgent().get('https://api.irail.be').intercept({ path: '/v1/stations/' }).reply(200, '{}');

  const response = await fetch(ADDRESS);

  expect(response.status).toBe(200);
});
