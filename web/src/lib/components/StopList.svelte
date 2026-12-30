<script lang="ts">
  import BreakableName from '#lib/components/BreakableName.svelte';
  import Moment from '#lib/components/Moment.svelte';
  import { travelDates } from '#lib/stops.ts';
  import type { TrainStop } from '#lib/types.ts';

  interface Props {
    stops: TrainStop[];
    /** Ids of stations that have no page here, so they are not links. */
    stationIdsWithoutPage?: string[];
  }

  let { stops, stationIdsWithoutPage = [] }: Props = $props();

  const startDate = $derived(travelDates(stops)?.first);
</script>

{#snippet moment(label: string, unix: number | null, delayMin: number, isCancelled: boolean)}
  {#if unix === null}
    <!-- The train does call here, but only to let people on or off. -->
    {label} <strong>cancelled</strong>
  {:else}
    {label}
    <Moment {unix} {delayMin} {isCancelled} date={startDate} />
  {/if}
{/snippet}

{#snippet stationName({ station, cancelled }: TrainStop)}
  {#if cancelled}<s><BreakableName text={station.name} /></s>{:else}<BreakableName
    text={station.name}
  />{/if}
{/snippet}

<!-- The role is for Safari, which stops calling it a list when it has no numbers. -->
<ol role="list">
  <!-- By index: a train can call twice at the same station. -->
  {#each stops as stop, stopIndex (stopIndex)}
    <li class={{ cancelled: stop.cancelled }}>
      <div class="station">
        {#if stationIdsWithoutPage.includes(stop.station.id)}
          <span>{@render stationName(stop)}</span>
        {:else}
          <a href="/station/{encodeURIComponent(stop.station.id)}">{@render stationName(stop)}</a>
        {/if}
      </div>

      <div class="side">
        {#if stop.cancelled}
          <strong>Cancelled</strong>
        {:else if stop.platform}
          Platform {stop.platform}
        {/if}
      </div>

      {#if stopIndex > 0}
        <div class="arrival">
          {@render moment('Arrival', stop.arrival, stop.arrivalDelayMin, stop.cancelled)}
        </div>
      {/if}

      {#if stopIndex < stops.length - 1}
        <div class="departure">
          {@render moment('Departure', stop.departure, stop.departureDelayMin, stop.cancelled)}
        </div>
      {/if}
    </li>
  {/each}
</ol>

<style>
  ol {
    margin: 0.75rem 0 0;
    padding: 0;
    border-top: 1px solid var(--line);
    list-style: none;
  }

  li {
    display: grid;
    grid-template-columns: 1fr 1fr;
    column-gap: 0.75rem;
    padding: 0.6rem 0;
    border-bottom: 1px solid var(--line);
    color: var(--ink-soft);
    font-size: 0.9rem;
  }

  .station {
    grid-column: 1 / -1;
    grid-row: 1;
    /* Room for the platform on the same line. */
    padding-right: 6rem;
    overflow-wrap: anywhere;
    font-size: 1rem;
    font-weight: 600;
  }

  /* A larger target for fingers, without making the row higher. */
  .station a {
    display: inline-block;
    margin-block: -0.6rem;
    padding-block: 0.6rem;
  }

  .side {
    grid-column: 2;
    grid-row: 1;
    justify-self: end;
    white-space: nowrap;
  }

  .arrival {
    grid-column: 1;
  }

  /* Also in the second column when there is no arrival, so that the times line up. */
  .departure {
    grid-column: 2;
  }

  strong {
    color: var(--warning);
    white-space: nowrap;
  }

  .cancelled a {
    color: var(--ink-soft);
  }
</style>
