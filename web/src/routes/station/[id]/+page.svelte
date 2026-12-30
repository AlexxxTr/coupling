<script lang="ts">
	import { onMount } from 'svelte';
	import { afterNavigate, invalidate } from '$app/navigation';
	import Board from '#lib/components/Board.svelte';
	import StaleNotice from '#lib/components/StaleNotice.svelte';
	import { formatTime } from '#lib/time.ts';
	import type { PageProps } from './$types';

	const REFRESH_MS = 60_000;

	let { data }: PageProps = $props();

	const arrivals = $derived(data.show === 'arrivals');
	const heading = $derived(arrivals ? 'Arrivals' : 'Departures');
	const title = $derived(`${heading} ${arrivals ? 'at' : 'from'} ${data.station.name}`);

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
		if (document.visibilityState !== 'visible' || data.problem === 'unknown') return;
		if (Date.now() - lastAttempt < REFRESH_MS) schedule();
		else refresh();
	}

	const situation = () => (unreachable ? 'unreachable' : (data.problem ?? (data.board.stale ? 'stale' : 'fresh')));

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
		if (reachable) await invalidate('coupling:board');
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
		if (!data.board) return 'Train information is still unavailable';
		if (data.board.stale) return 'iRail is not answering, there is nothing newer';
		return `${heading} updated at ${formatTime(data.board.fetchedAt)}`;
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

<svelte:head>
	<title>{title} – Coupling</title>
</svelte:head>

<h1>{data.station.name}</h1>

{#if data.problem === 'unknown'}
	<p class="message">There is no train information for this station.</p>
{:else}
	<!-- Changing tab keeps the focus and the scroll position. -->
	<nav aria-label="Departures or arrivals" data-sveltekit-reset="false">
		<a href="/station/{data.station.id}" aria-current={arrivals ? undefined : 'page'}>Departures</a>
		<a href="/station/{data.station.id}?show=arrivals" aria-current={arrivals ? 'page' : undefined}>Arrivals</a>
	</nav>

	<!-- Without JavaScript the button loads this same address again. -->
	<form
		onsubmit={(event) => {
			event.preventDefault();
			refresh({ byHand: true });
		}}
	>
		{#if arrivals}<input type="hidden" name="show" value="arrivals" />{/if}
		<span>{data.board ? `Updated ${formatTime(data.board.fetchedAt)}` : ''}</span>
		<button class="quiet" aria-disabled={refreshing}>Refresh</button>
	</form>
	<div class="visually-hidden" role="status">{announcement}</div>

	{#if data.board}
		{#if unreachable}
			<StaleNotice reason="Could not refresh." fetchedAt={data.board.fetchedAt} />
		{:else if data.board.stale}
			<StaleNotice reason="iRail is not answering." fetchedAt={data.board.fetchedAt} />
		{/if}
		{#if data.board.data.length}
			<Board entries={data.board.data} show={data.show} caption={title} />
		{:else}
			<p class="message">No {data.show} listed right now.</p>
		{/if}
	{:else}
		<p class="message">Train information is unavailable right now. Try again in a minute.</p>
	{/if}
{/if}

<style>
	nav {
		display: grid;
		grid-template-columns: 1fr 1fr;
		margin-top: 1rem;
		border-bottom: 1px solid var(--line);
	}

	nav a {
		padding: 0.65rem;
		border-bottom: 3px solid transparent;
		color: var(--ink-soft);
		text-align: center;
		text-decoration: none;
	}

	nav a:hover {
		background: var(--surface-soft);
	}

	nav a[aria-current] {
		border-color: var(--accent);
		color: var(--accent);
		font-weight: 600;
	}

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
