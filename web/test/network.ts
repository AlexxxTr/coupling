// Runs before every test file: no test reaches the network. Undici's MockAgent answers the
// requests, and a request without a prepared answer, or a prepared answer without a request, fails
// the test.
// data/test/network.ts does the same for the map data.
import {
  MockAgent, mockErrors, setGlobalDispatcher, type Dispatcher,
} from 'undici';
import { afterEach } from 'vitest';

let currentAgent: MockAgent;
let unexpectedRequests: string[];

/** Prepares answers and knows which requests were made. Every test gets a new one. */
export function mockAgent(): MockAgent {
  return currentAgent;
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

startWithoutAnswers();

afterEach(async () => {
  const finishedAgent = currentAgent;
  const refused = unexpectedRequests;
  startWithoutAnswers();

  try {
    if (refused.length > 0) {
      throw new Error(`This test made requests that it has no answer for:\n${refused.join('\n')}`);
    }

    finishedAgent.assertNoPendingInterceptors();
  } finally {
    await finishedAgent.close();
  }
});
