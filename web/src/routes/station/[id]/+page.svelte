<script lang="ts">
  import Board from '#lib/components/Board.svelte';
  import RefreshBar from '#lib/components/RefreshBar.svelte';
  import { stationLayers } from '#lib/map/highlight.ts';
  import { showOnMap } from '#lib/map/shown.svelte.ts';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const showsArrivals = $derived(data.tab === 'arrivals');
  const heading = $derived(showsArrivals ? 'Arrivals' : 'Departures');
  const title = $derived(`${heading} ${showsArrivals ? 'at' : 'from'} ${data.station.name}`);

  showOnMap(() => ({
    subject: `station ${data.station.id}`,
    layers: stationLayers(data.station.id),
  }));
</script>

<svelte:head>
  <title>{title} – Coupling</title>
</svelte:head>

<h1>{data.station.name}</h1>

{#if data.problem !== 'unknown'}
  <!-- Changing tab keeps the focus and the scroll position. -->
  <nav aria-label="Departures or arrivals" data-sveltekit-reset="false">
    <a href="/station/{data.station.id}" aria-current={showsArrivals ? undefined : 'page'}>Departures</a>
    <a
      href="/station/{data.station.id}?show=arrivals"
      aria-current={showsArrivals ? 'page' : undefined}
    >Arrivals</a>
  </nav>
{/if}

<RefreshBar
  dependency="coupling:board"
  fetched={data.board}
  updatedLabel={heading}
  nothingFoundText={data.problem === 'unknown' ? 'There is no train information for this station.' : undefined}
>
  {#if showsArrivals}<input type="hidden" name="show" value="arrivals" />{/if}
</RefreshBar>

{#if data.board?.data.length}
  <Board entries={data.board.data} kind={data.tab} caption={title} />
{:else if data.board}
  <p class="message">No {data.tab} listed right now.</p>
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

  .message {
    margin-top: 1rem;
  }
</style>
