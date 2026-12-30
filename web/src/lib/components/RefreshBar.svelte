<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { afterNavigate, invalidate } from '$app/navigation';
	import StaleNotice from '#lib/components/StaleNotice.svelte';
	import { formatTime } from '#lib/time.ts';
	import type { Fetched } from '#lib/types.ts';

	const REFRESH_MS = 60_000;

	interface Props {
		/** What the page's `load` passed to `depends`. */
		dependency: `coupling:${string}`;
		/** What the page shows now, or null when iRail gave nothing. */
		fetched: Fetched<unknown> | null;
		/** The start of "… updated at 16:37". */
		what: string;
		/** Hidden inputs: the part of the address after the "?" that the button must keep. */
		children?: Snippet;
	}
	let { dependency, fetched, what, children }: Props = $props();

	/** Our own server could not be reached, so what we show is what we had. */
	let unreachable = $state(false);
	let refreshing = $state(false);
	let announcement = $state('');

	// Counted from the last attempt, not the last success: errors must not cause more requests.
	let lastAttempt = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let left = false;

	function schedule() {
		clearTimeout(timer);
		timer = setTimeout(refreshIfDue, Math.max(0, lastAttempt + REFRESH_MS - Date.now()));
	}

	function refreshIfDue() {
		if (document.visibilityState !== 'visible') return;
		if (Date.now() - lastAttempt < REFRESH_MS) schedule();
		else refresh();
	}

	function situation() {
		if (unreachable) return 'unreachable';
		if (!fetched) return 'unavailable';
		return fetched.stale ? 'stale' : 'fresh';
	}

	async function refresh({ byHand = false } = {}) {
		if (refreshing) return;
		refreshing = true;
		lastAttempt = Date.now();
		const before = situation();
		if (byHand) announcement = '';
		// When `invalidate` can't reach the server, SvelteKit replaces the whole page by the error page.
		// So first check with a request that costs the server nothing.
		const reachable = await isServerReachable();
		if (left) return;
		unreachable = !reachable;
		if (reachable) await invalidate(dependency);
		if (left) return;
		refreshing = false;
		schedule();
		// Every minute would be too much: by itself, only say it when something is different.
		if (byHand || situation() !== before) announcement = describe();
	}

	async function isServerReachable(): Promise<boolean> {
		try {
			const signal = AbortSignal.timeout(10_000);
			return (await fetch('/search?q=', { signal, cache: 'no-store' })).ok;
		} catch {
			return false;
		}
	}

	function describe(): string {
		if (unreachable) return 'No connection, the information is not refreshed';
		if (!fetched) return 'Train information is still unavailable';
		if (fetched.stale) return 'iRail is not answering, there is nothing newer';
		return `${what} updated at ${formatTime(fetched.fetchedAt)}`;
	}

	afterNavigate(() => {
		lastAttempt = Date.now();
		unreachable = false;
		announcement = '';
		schedule();
	});

	onMount(() => {
		document.addEventListener('visibilitychange', refreshIfDue);
		return () => {
			left = true;
			document.removeEventListener('visibilitychange', refreshIfDue);
			clearTimeout(timer);
		};
	});
</script>

<!-- Without JavaScript the button loads this same address again. -->
<form
	onsubmit={(event) => {
		event.preventDefault();
		refresh({ byHand: true });
	}}
>
	{@render children?.()}
	<span>{fetched ? `Updated ${formatTime(fetched.fetchedAt)}` : ''}</span>
	<button class="quiet" aria-disabled={refreshing}>Refresh</button>
</form>
<div class="visually-hidden" role="status">{announcement}</div>

{#if !fetched}
	<p class="message">Train information is unavailable right now. Try again in a minute.</p>
{:else if unreachable}
	<StaleNotice reason="Could not refresh." fetchedAt={fetched.fetchedAt} />
{:else if fetched.stale}
	<StaleNotice reason="iRail is not answering." fetchedAt={fetched.fetchedAt} />
{/if}

<style>
	form {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin: 0.75rem 0;
		color: var(--ink-soft);
		font-size: 0.9rem;
	}

	button[aria-disabled='true'] {
		opacity: 0.6;
	}

	.message {
		margin-top: 1rem;
	}
</style>
