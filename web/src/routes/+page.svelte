<script lang="ts">
  import JourneyForm from '#lib/components/JourneyForm.svelte';
  import { showOnMap } from '#lib/map/shown.svelte.ts';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  showOnMap(() => ({ subject: 'home', layers: [], showsCountry: true }));
</script>

<svelte:head>
  <title>{data.query ? `Stations matching “${data.query}” – Coupling` : 'Coupling – Belgian trains on a map'}</title>
  <meta name="description" content="Belgian train stations, departures and journeys on a map." />
</svelte:head>

{#if data.query}
  <section>
    {#if data.foundStations.length}
      <h1>Stations matching “{data.query}”</h1>
      <ul>
        {#each data.foundStations as { id, name } (id)}
          <li><a href="/station/{id}">{name}</a></li>
        {/each}
      </ul>
    {:else}
      <h1>No stations found for “{data.query}”</h1>
      <p>Check the spelling, or try the first letters only.</p>
    {/if}
  </section>
{/if}

<svelte:element this={data.query ? 'h2' : 'h1'} class="title">Plan a journey</svelte:element>
<JourneyForm date={data.now.date} time={data.now.time} />

<style>
  section {
    margin-bottom: 2rem;
  }

  section h1 {
    overflow-wrap: anywhere;
  }

  section p {
    margin-top: 0.5rem;
  }

  ul {
    margin: 0.5rem 0 0;
    padding: 0;
    list-style: none;
  }

  li {
    border-bottom: 1px solid var(--line);
  }

  li a {
    display: block;
    padding: 0.6rem 0;
  }

  .title {
    margin-bottom: 1rem;
  }
</style>
