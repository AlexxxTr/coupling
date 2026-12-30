// Runs before every test file: no test reaches the network. Undici's MockAgent answers the
// requests, and a request without a prepared answer, or a prepared answer without a request, fails
// the test.
// data/test/network.ts does the same for the map data.
import { setImmediate as nextTurn } from 'node:timers/promises';
import {
  MockAgent, mockErrors, setGlobalDispatcher, type Dispatcher,
} from 'undici';
import { afterAll, afterEach } from 'vitest';

let currentAgent: MockAgent;
let unexpectedRequests: string[];

/** Prepares answers and knows which requests were made. Every test gets a new one. */
export function mockAgent(): MockAgent {
  return currentAgent;
}

/**
 * What went wrong since the test started, or since this was last called. Whoever takes it keeps it
 * from failing the test: only network.test.ts does that.
 */
export function takeUnexpectedRequests(): string[] {
  const takenRequests = unexpectedRequests;
  unexpectedRequests = [];

  return takenRequests;
}

/** Does the same as `handler`. For an interceptor that wants to change only a part of it. */
export const copyOf = (handler: Dispatcher.DispatchHandler): Dispatcher.DispatchHandler => ({
  onRequestStart: (controller, context) => handler.onRequestStart?.(controller, context),
  onResponseStart: (controller, statusCode, headers, statusMessage) => {
    handler.onResponseStart?.(controller, statusCode, headers, statusMessage);
  },
  onResponseData: (controller, chunk) => handler.onResponseData?.(controller, chunk),
  onResponseEnd: (controller, trailers) => handler.onResponseEnd?.(controller, trailers),
  onResponseError: (controller, error) => handler.onResponseError?.(controller, error),
});

/** The code under test may catch the error of a refused request, so it's also written down here. */
const rememberRefusals: Dispatcher.DispatcherComposeInterceptor = (
  dispatch,
) => (options, handler) => dispatch(options, {
  ...copyOf(handler),
  onResponseError(controller, error) {
    if (error instanceof mockErrors.MockNotMatchedError) {
      unexpectedRequests.push(`${options.method} ${options.origin}${options.path}\n  ${error.message}`);
    }

    handler.onResponseError?.(controller, error);
  },
});

function startWithoutAnswers(): void {
  unexpectedRequests = [];
  currentAgent = new MockAgent({ enableCallHistory: true });
  currentAgent.disableNetConnect();
  setGlobalDispatcher(currentAgent.compose(rememberRefusals));
}

globalThis.fetch = async (input) => {
  const url = input instanceof Request ? input.url : input;
  const problem = `The built-in fetch was called for ${url}. Use the one from undici, which tests can answer.`;

  unexpectedRequests.push(problem);
  throw new Error(problem);
};

function failOnUnexpectedRequests(problem: string): void {
  const requests = takeUnexpectedRequests();
  if (requests.length > 0) throw new Error(`${problem}:\n${requests.join('\n')}`);
}

startWithoutAnswers();

afterEach(async () => {
  const finishedAgent = currentAgent;

  try {
    failOnUnexpectedRequests('This test made requests that it has no answer for');
    finishedAgent.assertNoPendingInterceptors();
  } finally {
    startWithoutAnswers();
    await finishedAgent.close();
  }
});

// Runs after the hooks of the test file itself.
afterAll(async () => {
  // A request that was only just made has not been refused yet.
  await nextTurn();

  failOnUnexpectedRequests('Requests were made after the last test of this file');
});
