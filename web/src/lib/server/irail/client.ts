import { fetch } from 'undici';
import type { Fetched } from '../../types.ts';
import NotFoundError from './not-found-error.ts';
import UnavailableError from './unavailable-error.ts';

const USER_AGENT = 'Coupling/0.1 (https://github.com/AlexxxTr/coupling; alexander.truyaert@outlook.com)';
const TIMEOUT_MS = 8000;

const MAX_REQUESTS_PER_WINDOW = 3;
// iRail counts per second. The extra 50 ms absorb timer rounding and an uneven network.
const WINDOW_MS = 1050;

const MAX_WAIT_MS = 5000;
const MAX_CACHE_ENTRIES = 500;
const RETRY_AFTER_MS = 30_000;

/** How long an answer can be used, by age. */
export interface CacheTimes {
  /** Until this age, an answer is used without asking iRail again. */
  maxAgeSeconds: number;
  /** Until this age, an answer is still used when iRail fails. */
  maxStaleAgeSeconds: number;
  /** Until this age, "not found" is used without asking iRail again. */
  maxNotFoundAgeSeconds: number;
}

export interface Client {
  /** Gets and parses JSON, from the cache when that is allowed. */
  get<T>(url: string, times: CacheTimes, parse: (body: unknown) => T): Promise<Fetched<T>>;
}

// Ages and waits (…Ms) use performance.now(): the wall clock can be set back or forward.
interface Answer {
  data: unknown;
  /** Unix seconds, only to show. */
  fetchedAtUnix: number;
  receivedAtMs: number;
}

/** What we know about one URL. */
interface CacheEntry {
  /** The last good answer. "Not found" doesn't remove it: it still helps in a later outage. */
  answer?: Answer | undefined;
  /** Set when iRail's last word was "not found". */
  notFound?: { error: NotFoundError; receivedAtMs: number };
  /** When the last refresh failed, if it did. */
  failedAtMs?: number;
}

const isYoungerThan = (seconds: number, { receivedAtMs }: { receivedAtMs: number }) => (
  performance.now() - receivedAtMs < seconds * 1000
);

function toFetched(answer: Answer, isStale: boolean): Fetched<unknown> {
  return { data: answer.data, fetchedAt: answer.fetchedAtUnix, stale: isStale };
}

/**
 * Lets callers through in order, at most MAX_REQUESTS_PER_WINDOW in any window of WINDOW_MS.
 * It looks at when callers really went through, so a late timer can't cause a burst.
 */
function createLimiter(): () => Promise<void> {
  interface Caller {
    waitingSinceMs: number;
    letThrough: () => void;
    refuse: (error: Error) => void;
  }

  const waitingCallers: Caller[] = [];
  let recentStartsMs: number[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Refuses who waited too long, lets through who may go, and comes back for the others. */
  function advance() {
    clearTimeout(timer);
    const nowMs = performance.now();
    recentStartsMs = recentStartsMs.filter((startMs) => nowMs - startMs < WINDOW_MS);

    while (waitingCallers[0] && nowMs - waitingCallers[0].waitingSinceMs > MAX_WAIT_MS) {
      waitingCallers.shift()!.refuse(new UnavailableError('Too many requests are waiting for iRail'));
    }

    while (waitingCallers[0] && recentStartsMs.length < MAX_REQUESTS_PER_WINDOW) {
      recentStartsMs.push(nowMs);
      waitingCallers.shift()!.letThrough();
    }

    const firstCaller = waitingCallers[0];

    if (firstCaller) {
      const untilFreeMs = recentStartsMs[0]! + WINDOW_MS - nowMs;
      const untilTooLateMs = firstCaller.waitingSinceMs + MAX_WAIT_MS + 1 - nowMs;
      timer = setTimeout(advance, Math.min(untilFreeMs, untilTooLateMs));
    }
  }

  return () => new Promise((letThrough, refuse) => {
    waitingCallers.push({ waitingSinceMs: performance.now(), letThrough, refuse });
    advance();
  });
}

/** Every client has its own cache and rate limit. */
export function createClient(): Client {
  const waitForTurn = createLimiter();
  const cache = new Map<string, CacheEntry>(); // oldest answer or "not found" first
  const pendingRequests = new Map<string, Promise<Fetched<unknown>>>();

  async function request(url: string): Promise<unknown> {
    await waitForTurn();

    const aborter = new AbortController();
    const timer = setTimeout(() => aborter.abort(new Error('timeout')), TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: aborter.signal,
      });

      if (response.ok) return await response.json();

      await response.body?.cancel();

      if (response.status === 400 || response.status === 404) {
        throw new NotFoundError(`iRail answered ${response.status} for ${url}`);
      }

      throw new UnavailableError(`iRail answered ${response.status} for ${url}`);
    } finally {
      clearTimeout(timer);
    }
  }

  function remember(url: string, entry: CacheEntry) {
    cache.delete(url); // so that it moves to the end
    cache.set(url, entry);

    const [oldestUrl] = cache.keys();
    if (cache.size > MAX_CACHE_ENTRIES) cache.delete(oldestUrl!);
  }

  async function refresh(
    url: string,
    { maxStaleAgeSeconds }: CacheTimes,
    parse: (body: unknown) => unknown,
  ): Promise<Fetched<unknown>> {
    try {
      const data = parse(await request(url));

      const answer = {
        data,
        fetchedAtUnix: Math.floor(Date.now() / 1000),
        receivedAtMs: performance.now(),
      };

      remember(url, { answer });

      return toFetched(answer, false);
    } catch (error) {
      const oldEntry = cache.get(url);
      const oldAnswer = oldEntry?.answer;

      if (error instanceof NotFoundError) {
        remember(url, { answer: oldAnswer, notFound: { error, receivedAtMs: performance.now() } });
        throw error;
      }

      if (oldAnswer && isYoungerThan(maxStaleAgeSeconds, oldAnswer)) {
        oldEntry.failedAtMs = performance.now();

        return toFetched(oldAnswer, true);
      }

      if (error instanceof UnavailableError) throw error;
      throw new UnavailableError(`iRail request failed for ${url}`, { cause: error });
    }
  }

  return {
    get<T>(url: string, times: CacheTimes, parse: (body: unknown) => T) {
      const { answer, notFound, failedAtMs } = cache.get(url) ?? {};

      if (notFound && isYoungerThan(times.maxNotFoundAgeSeconds, notFound)) {
        return Promise.reject(notFound.error);
      }

      if (answer && isYoungerThan(times.maxAgeSeconds, answer)) {
        return Promise.resolve(toFetched(answer, false) as Fetched<T>);
      }

      // During an outage, don't make every page view wait for a request that will likely fail.
      const hasJustFailed = failedAtMs !== undefined
        && performance.now() - failedAtMs < RETRY_AFTER_MS;

      if (hasJustFailed && answer && isYoungerThan(times.maxStaleAgeSeconds, answer)) {
        return Promise.resolve(toFetched(answer, true) as Fetched<T>);
      }

      let pendingRequest = pendingRequests.get(url);

      if (!pendingRequest) {
        pendingRequest = refresh(url, times, parse).finally(() => pendingRequests.delete(url));
        pendingRequests.set(url, pendingRequest);
      }

      return pendingRequest as Promise<Fetched<T>>;
    },
  };
}
