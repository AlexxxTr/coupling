<script lang="ts">
  import BreakableName from '#lib/components/BreakableName.svelte';
  import Moment from '#lib/components/Moment.svelte';
  import bookingUrl from '#lib/booking.ts';
  import { changesBefore, type Change } from '#lib/journeys.ts';
  import { trainUrl } from '#lib/links.ts';
  import { JOURNEY_COLOURS } from '#lib/palette.ts';
  import { formatDuration } from '#lib/time.ts';
  import type { Journey, Leg } from '#lib/types.ts';

  interface Props {
    journey: Journey;
    /** Its index in the list. Gives the number and the colour. */
    index: number;
    /** The date that was asked for. Times on another day say so. */
    date: string;
    /** The mouse comes over the card, or leaves it. */
    onhover: (isHovered: boolean) => void;
    /** The focus comes into the card, or leaves it. */
    onfocus: (hasFocus: boolean) => void;
  }

  let {
    journey, index, date, onhover, onfocus,
  }: Props = $props();

  const firstLeg = $derived(journey.legs[0]!);
  const lastLeg = $derived(journey.legs.at(-1)!);
  const hasCancelledTrain = $derived(journey.legs.some((leg) => leg.cancelled));
  const changesByLeg = $derived(changesBefore(journey.legs));

  function describeChanges({ changes: changeCount, legs }: Journey): string {
    const hasWalk = legs.some((leg) => leg.type === 'WALK');
    const suffix = hasWalk ? ', with a walk' : '';
    if (changeCount === 0) return `No changes${suffix}`;
    if (changeCount === 1) return `1 change${suffix}`;

    return `${changeCount} changes${suffix}`;
  }

  const stopsBetween = (leg: Leg) => leg.stops.slice(1, -1);
</script>

{#snippet changeBefore({
  station, plannedMin, waitMin, atRisk,
}: Change)}
  <p class="change">
    Change at <BreakableName text={station.name} />{#if waitMin !== null && !atRisk}, {
      formatDuration(waitMin)}
      {#if waitMin !== plannedMin}(planned {formatDuration(plannedMin)}){/if}
    {/if}
    {#if atRisk && waitMin !== null}
      <br /><strong>Connection at risk</strong>: {
        waitMin === 0 ? 'no time left' : `${formatDuration(-waitMin)} too late`}
    {/if}
  </p>
{/snippet}

{#snippet stationCall(
  name: string,
  unix: number,
  delayMin: number,
  platform: string | null,
  isCancelled: boolean,
)}
  <div class="call">
    <span>
      <Moment {unix} {delayMin} {isCancelled} {date} />
      <BreakableName text={name} />
    </span>
    {#if platform && !isCancelled}<span class="platform">Platform {platform}</span>{/if}
  </div>
{/snippet}

<!-- Only makes the journey stand out on the map, so there is nothing to announce. On a touch screen
     a tap counts as the mouse coming over it. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  onmouseenter={() => onhover(true)}
  onmouseleave={() => onhover(false)}
  onfocusin={() => onfocus(true)}
  onfocusout={() => onfocus(false)}
>
  <h2>
    <span class="number">
      <span class="visually-hidden">Journey</span>
      {index + 1}
      <span class="swatch" style:background-color={JOURNEY_COLOURS[index]}></span>
    </span>
    <span class="departure">
      <Moment
        unix={journey.departure}
        delayMin={firstLeg.departureDelayMin}
        isCancelled={firstLeg.cancelled}
        {date}
      />
    </span>
    –
    <span>
      <Moment
        unix={journey.arrival}
        delayMin={lastLeg.arrivalDelayMin}
        isCancelled={lastLeg.cancelled}
        {date}
      />
    </span>
  </h2>
  <p class="summary">{formatDuration(journey.durationMin)} · {describeChanges(journey)}</p>
  {#if hasCancelledTrain}
    <p class="notice"><strong>A train in this journey is cancelled.</strong></p>
  {/if}

  <ol role="list">
    {#each journey.legs as leg, i (i)}
      <li>
        {#if changesByLeg[i]}{@render changeBefore(changesByLeg[i])}{/if}

        {#if leg.type === 'WALK'}
          <p>
            Walk to <BreakableName text={leg.to.name} />, {
              formatDuration(Math.round((leg.arrival - leg.departure) / 60))}
          </p>
        {:else}
          {@render stationCall(
            leg.from.name,
            leg.departure,
            leg.departureDelayMin,
            leg.departurePlatform,
            leg.cancelled,
          )}
          <div class="ride">
            <a href={trainUrl(leg.trainId, leg.departure)}>{leg.trainName}</a>
            <span>towards <BreakableName text={leg.direction} /></span>
            {#if leg.cancelled}<strong>Cancelled</strong>{/if}
            {#if stopsBetween(leg).length}
              <details>
                <summary>
                  {stopsBetween(leg).length === 1 ? '1 stop' : `${stopsBetween(leg).length} stops`} in between
                </summary>
                <ul>
                  {#each stopsBetween(leg) as stop, stopIndex (stopIndex)}
                    <li><BreakableName text={stop.name} /></li>
                  {/each}
                </ul>
              </details>
            {/if}
          </div>
          {@render stationCall(
            leg.to.name,
            leg.arrival,
            leg.arrivalDelayMin,
            leg.arrivalPlatform,
            leg.cancelled,
          )}
        {/if}
      </li>
    {/each}
  </ol>

  <p>
    <a href={bookingUrl(journey)} target="_blank" rel="noopener noreferrer"
    >Book at NMBS<span class="visually-hidden"> (opens in a new tab)</span></a
    >
  </p>
</div>

<style>
  h2 {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: 0.4rem;
  }

  .number {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    margin-right: 0.35rem;
  }

  /* The outline keeps the light colours visible. */
  .swatch {
    width: 1.5rem;
    height: 0.8rem;
    border: 2px solid var(--ink);
    border-radius: 4px;
  }

  .summary,
  ol {
    color: var(--ink-soft);
    font-size: 0.9rem;
  }

  .notice,
  strong {
    color: var(--warning);
  }

  ol,
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  ol {
    margin: 0.6rem 0;
  }

  .call {
    display: flex;
    justify-content: space-between;
    gap: 0.75rem;
    color: var(--ink);
    overflow-wrap: anywhere;
  }

  .platform {
    flex: none;
    color: var(--ink-soft);
  }

  .ride {
    margin: 0.15rem 0 0.15rem 0.3rem;
    padding: 0.2rem 0 0.2rem 0.75rem;
    border-left: 2px solid var(--line);
  }

  .change {
    margin: 0.5rem 0;
    padding: 0.4rem 0.6rem;
    border-radius: var(--radius);
    background: var(--surface-soft);
  }

  summary {
    padding: 0.25rem 0;
    cursor: pointer;
  }

  ul {
    padding-left: 1rem;
  }
</style>
