<script lang="ts">
	import '../app.css';
	import { untrack, type Snippet } from 'svelte';
	import { afterNavigate, goto } from '$app/navigation';
	import { navigating, page } from '$app/state';
	import StationSearch from '#lib/components/StationSearch.svelte';

	let { children }: { children: Snippet } = $props();

	const query = () => page.url.searchParams.get('q') ?? '';
	let text = $state(untrack(query));

	afterNavigate(({ type }) => {
		// On 'enter' the visitor may already have typed something.
		if (type !== 'enter') text = query();
	});
</script>

<a class="skip" href="#content">Skip to content</a>

<!-- The map comes here (client only). -->
<div id="map-slot"></div>

<div class="panel">
	{#if navigating.to}<div class="progress"></div>{/if}
	<div class="visually-hidden" role="status">{navigating.to ? 'Loading' : ''}</div>

	<header>
		<a class="brand" href="/">Coupling</a>
		<form action="/" role="search">
			<StationSearch
				label="Find a station"
				name="q"
				bind:text
				onchoose={({ id }) => goto(`/station/${id}`)}
			/>
			<button>Search</button>
		</form>
	</header>

	<main id="content" tabindex="-1">{@render children()}</main>

	<footer>
		Train data from <a href="https://irail.be">iRail</a>. Map data ©
		<a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors.
	</footer>
</div>

<style>
	/*
	 * The page itself scrolls and the map stays put behind it. So on a narrow screen the panel is a
	 * sheet that slides over the map by normal scrolling: no JavaScript and no nested scroll area.
	 */
	#map-slot {
		position: fixed;
		inset: 0 var(--panel-width) 0 0;
		background: var(--map);
	}

	.panel {
		position: relative;
		display: flex;
		flex-direction: column;
		width: var(--panel-width);
		min-height: 100vh;
		min-height: 100svh;
		margin-left: auto;
		padding: 1.25rem;
		background: var(--surface);
		box-shadow: var(--shadow);
	}

	header {
		margin-bottom: 1.5rem;
	}

	.brand {
		display: inline-block;
		margin-bottom: 0.75rem;
		color: var(--ink);
		font-size: 1.15rem;
		font-weight: 700;
		text-decoration: none;
	}

	form {
		display: grid;
		grid-template-columns: 1fr auto;
		align-items: end;
		gap: 0.5rem;
	}

	main {
		flex: 1;
	}

	main:focus {
		outline: none;
	}

	footer {
		margin-top: 2rem;
		padding-top: 0.75rem;
		border-top: 1px solid var(--line);
		color: var(--ink-soft);
		font-size: 0.85rem;
	}

	.skip {
		position: fixed;
		z-index: 20;
		top: 0.5rem;
		left: 0.5rem;
		padding: 0.6rem 1rem;
		border-radius: var(--radius);
		background: var(--surface);
		box-shadow: var(--shadow);
	}

	.skip:not(:focus) {
		transform: translateY(-200%);
	}

	.progress {
		position: fixed;
		z-index: 15;
		top: 0;
		right: 0;
		width: var(--panel-width);
		height: 3px;
		background: var(--accent);
		transform-origin: left;
		/* Starts late, so that fast pages don't flash. */
		animation: progress 8s 0.2s ease-out both;
	}

	@keyframes progress {
		from {
			transform: scaleX(0);
		}
		to {
			transform: scaleX(0.95);
		}
	}

	@media (max-width: 767px) {
		#map-slot {
			right: 0;
		}

		.panel {
			width: 100%;
			margin-top: var(--map-peek);
			padding: 1rem;
			border-radius: 16px 16px 0 0;
		}

		.progress {
			width: 100%;
		}
	}
</style>
