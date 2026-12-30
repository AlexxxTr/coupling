// Checks the guard in network.ts.
import { fetch } from 'undici';
import { describe, expect, test } from 'vitest';
import mockAgent, { takeUnexpectedRequests } from './network.ts';

const ADDRESS = 'https://api.irail.be/v1/stations/';

const prepareAnswer = () => {
  mockAgent().get('https://api.irail.be').intercept({ path: '/v1/stations/' }).reply(200, '{}');
};

/** Code that hides every error, as the real code may do. */
const hideError = (request: Promise<unknown>) => request.catch(() => 'failed');

// The complaint comes after the test itself, so these tests must fail. Why they fail is checked
// further on.
describe('a test fails when', () => {
  test.fails('it makes a request without a prepared answer', async () => {
    await hideError(fetch(ADDRESS));
  });

  test.fails('it calls the built-in fetch', async () => {
    await hideError(globalThis.fetch(ADDRESS));
  });

  test.fails('nobody asks for its prepared answer', () => {
    prepareAnswer();
  });
});

test('the test after a failed one starts clean', async () => {
  prepareAnswer();

  const response = await fetch(ADDRESS);

  expect(response.status).toBe(200);
});

test('says which request had no answer', async () => {
  await hideError(fetch(ADDRESS));

  expect(takeUnexpectedRequests()).toEqual([expect.stringContaining(`GET ${ADDRESS}`)]);
});

test('refuses the built-in fetch and says what to use, even when there is an answer', async () => {
  prepareAnswer();

  const problem = `The built-in fetch was called for ${ADDRESS}. Use the one from undici`;
  await expect(globalThis.fetch(ADDRESS)).rejects.toThrow(problem);
  expect(takeUnexpectedRequests()).toEqual([expect.stringContaining(problem)]);

  // The answer is still there for the right one.
  expect((await fetch(ADDRESS)).status).toBe(200);
});
