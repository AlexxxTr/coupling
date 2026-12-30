import type { Fetched } from '../../types.ts';

const USER_AGENT = 'Coupling/0.1 (https://github.com/AlexxxTr/coupling; alexander.truyaert@outlook.com)';
const TIMEOUT_MS = 8000;
const MAX_PER_SECOND = 3;
const MAX_WAIT_MS = 5000;
const MAX_CACHE_ENTRIES = 500;

/** iRail says that what we asked for does not exist. */
export class NotFoundError extends Error {
	override name = 'NotFoundError';
}

/** iRail is down, slow, too busy or gives nonsense, and there is no old data to show. */
export class UnavailableError extends Error {
	override name = 'UnavailableError';
}

export interface Client {
	/** Gets and parses JSON, from the cache when it is less than `ttl` seconds old. */
	get<T>(url: string, ttl: number, parse: (body: unknown) => T): Promise<Fetched<T>>;
}

interface CacheEntry {
	data: unknown;
	receivedAt: number;
}

/** `now` gives milliseconds since 1970. Every client has its own cache and rate limit. */
export function createClient({
	fetch = globalThis.fetch,
	now = Date.now
}: { fetch?: typeof globalThis.fetch; now?: () => number } = {}): Client {
	const waitForTurn = createLimiter(now);
	const cache = new Map<string, CacheEntry>(); // oldest answer first
	const inFlight = new Map<string, Promise<Fetched<unknown>>>();

	async function request(url: string): Promise<unknown> {
		await waitForTurn();
		const abort = new AbortController();
		const timer = setTimeout(() => abort.abort(new Error('timeout')), TIMEOUT_MS);
		try {
			const response = await fetch(url, {
				headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
				signal: abort.signal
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

	async function refresh(url: string, parse: (body: unknown) => unknown): Promise<Fetched<unknown>> {
		try {
			const data = parse(await request(url));
			const entry = { data, receivedAt: now() };
			cache.delete(url); // so that it moves to the end
			cache.set(url, entry);
			if (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
			return toFetched(entry, false);
		} catch (error) {
			if (error instanceof NotFoundError) throw error;
			const old = cache.get(url);
			if (old) return toFetched(old, true);
			if (error instanceof UnavailableError) throw error;
			throw new UnavailableError(`iRail request failed for ${url}`, { cause: error });
		}
	}

	return {
		get<T>(url: string, ttl: number, parse: (body: unknown) => T) {
			const cached = cache.get(url);
			if (cached && now() - cached.receivedAt < ttl * 1000) {
				return Promise.resolve(toFetched(cached, false) as Fetched<T>);
			}
			let pending = inFlight.get(url);
			if (!pending) {
				pending = refresh(url, parse).finally(() => inFlight.delete(url));
				inFlight.set(url, pending);
			}
			return pending as Promise<Fetched<T>>;
		}
	};
}

function toFetched(entry: CacheEntry, stale: boolean): Fetched<unknown> {
	return { data: entry.data, fetchedAt: Math.floor(entry.receivedAt / 1000), stale };
}

/**
 * Lets callers through in order, at most MAX_PER_SECOND in any window of one second.
 * It looks at when callers really went through, so a late timer can't cause a burst.
 */
function createLimiter(now: () => number): () => Promise<void> {
	let starts: number[] = [];
	const queue: { since: number; go: () => void; fail: (error: Error) => void }[] = [];
	let timer: ReturnType<typeof setTimeout> | undefined;

	function advance() {
		clearTimeout(timer);
		const time = now();
		// A start in the future means that the system clock was set back.
		starts = starts.filter((start) => start <= time && time - start < 1000);
		while (queue[0] && time - queue[0].since > MAX_WAIT_MS) {
			queue.shift()!.fail(new UnavailableError('Too many requests are waiting for iRail'));
		}
		while (queue[0] && starts.length < MAX_PER_SECOND) {
			starts.push(time);
			queue.shift()!.go();
		}
		if (queue[0]) {
			const untilFree = starts[0]! + 1000 - time;
			const untilTooLate = queue[0].since + MAX_WAIT_MS + 1 - time;
			timer = setTimeout(advance, Math.min(untilFree, untilTooLate));
		}
	}

	return () =>
		new Promise((go, fail) => {
			queue.push({ since: now(), go, fail });
			advance();
		});
}
