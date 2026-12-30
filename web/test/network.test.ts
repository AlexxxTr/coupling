// Checks the guard in network.ts. Its complaint comes after the test itself, so these tests must
// fail.
import { fetch } from 'undici';
import { describe, expect, it } from 'vitest';
import { mockAgent } from './network.ts';

const ADDRESS = 'https://api.irail.be/v1/stations/';

/** Code that hides every error, as the real code may do. */
const hideError = (request: Promise<unknown>) => request.catch(() => 'failed');

describe('a test fails when', () => {
  it.fails('it makes a request without a prepared answer', async () => {
    await hideError(fetch(ADDRESS));
  });

  it.fails('it calls the built-in fetch', async () => {
    await hideError(globalThis.fetch(ADDRESS));
  });

  it.fails('nobody asks for its prepared answer', () => {
    mockAgent().get('https://api.irail.be').intercept({ path: '/v1/stations/' }).reply(200, '{}');
  });
});

it('starts clean after a test that failed', async () => {
  mockAgent().get('https://api.irail.be').intercept({ path: '/v1/stations/' }).reply(200, '{}');

  const response = await fetch(ADDRESS);

  expect(response.status).toBe(200);
});
