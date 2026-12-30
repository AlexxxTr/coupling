<script lang="ts">
  import BreakableName from '#lib/components/BreakableName.svelte';
  import RefreshBar from '#lib/components/RefreshBar.svelte';
  import StopList from '#lib/components/StopList.svelte';
  import { trainLayers } from '#lib/map/highlight.ts';
  import { showOnMap } from '#lib/map/shown.svelte.ts';
  import {
    endUnixWithDelay, endsOf, startsAfter, travelDates,
  } from '#lib/stops.ts';
  import { addDays, formatDate } from '#lib/time.ts';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  const stops = $derived(data.train?.data.stops ?? []);

  const title = $derived.by(() => {
    if (!data.train) return `Train ${data.id}`;

    const { first, last } = endsOf(stops);
    return `${data.train.data.name} — ${first.station.name} to ${last.station.name}`;
  });

  const isCancelled = $derived(stops.length > 0 && stops.every((stop) => stop.cancelled));

  const travelDays = $derived(travelDates(stops) ?? { first: data.date, last: data.date });
  const dayBefore = $derived(addDays(data.date, -1));

  /**
   * iRail's date is the day the train starts. Links from our own pages take care of that, but in an
   * address from elsewhere it may be the day the visitor boards, which can be a day later.
   */
  const mayBeDayTooLate = $derived(
    data.atUnix === null && travelDays.first === data.date && travelDays.last > travelDays.first,
  );

  /** The visitor chose a train that was already on its way, and iRail doesn't have that one. */
  const isNotTheChosenOne = $derived(data.atUnix !== null && startsAfter(stops, data.atUnix));

  showOnMap(() => ({
    subject: `train ${data.id} ${data.date}`,
    layers: data.train ? trainLayers(data.train.data) : [],
  }));
</script>

<svelte:head>
  <title>{title} – Coupling</title>
</svelte:head>

{#snippet dayBeforeLink()}
  <a href="/train/{data.id}?date={dayBefore}">{formatDate(dayBefore)}</a>
{/snippet}

<h1><BreakableName text={title} /></h1>
<p class="date">
  {#if data.train}
    Starts on {formatDate(travelDays.first)}
  {:else if data.atUnix === null}
    Start date: {formatDate(data.date)}
  {:else}
    <!-- The day at the station the visitor came from. The train may have started the day
         before. -->
    {formatDate(data.date)}
  {/if}
</p>

{#if isCancelled}<p class="notice"><strong>This train is cancelled.</strong></p>{/if}

{#if mayBeDayTooLate}
  <p>
    This train runs past midnight. For the one that started the day before, see
    {@render dayBeforeLink()}.
  </p>
{:else if isNotTheChosenOne}
  <p>This train starts later than the one you chose. iRail has no information about that one.</p>
{/if}

<RefreshBar
  dependency="coupling:train"
  fetched={data.train}
  updatedLabel="Train information"
  nothingFoundText={data.problem === 'unknown' ? 'No information for this train on this date' : undefined}
  finalAfterUnix={data.train ? endUnixWithDelay(stops) + 3600 : undefined}
>
  <input type="hidden" name="date" value={data.date} />
  <!-- Without a train we don't know yet if it is the right date. -->
  {#if !data.train && data.atUnix !== null}
    <input type="hidden" name="at" value={data.atUnix} />
  {/if}
</RefreshBar>

{#if data.problem === 'unknown'}
  <p>
    iRail, where our train information comes from, doesn't have details for every international
    train.
  </p>
  {#if data.atUnix === null}
    <p>
      The date is the day the train starts. If it started before midnight, try the day before:
      {@render dayBeforeLink()}.
    </p>
  {:else}
    <p>We looked for a train that starts on this day, and for one that started the day before.</p>
  {/if}
  <p>Or search for a station above, or go to the <a href="/">home page</a>.</p>
{:else if data.train}
  <StopList {stops} stationIdsWithoutPage={data.stationIdsWithoutPage} />
{/if}

<style>
  h1 {
    overflow-wrap: anywhere;
  }

  p {
    margin-top: 0.75rem;
  }

  .date {
    margin-top: 0.25rem;
    color: var(--ink-soft);
  }

  .notice {
    padding: 0.6rem 0.75rem;
    border: 1px solid var(--warning-line);
    border-radius: var(--radius);
    background: var(--warning-soft);
    color: var(--warning);
  }
</style>
