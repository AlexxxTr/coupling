<script lang="ts">
  import { untrack } from 'svelte';
  import BreakableName from '#lib/components/BreakableName.svelte';
  import JourneyCard from '#lib/components/JourneyCard.svelte';
  import JourneyForm from '#lib/components/JourneyForm.svelte';
  import RefreshBar from '#lib/components/RefreshBar.svelte';
  import { earlierUrl, journeyUrl, laterUrl } from '#lib/journey-links.ts';
  import { journeyLayers } from '#lib/map/highlight.ts';
  import { showOnMap } from '#lib/map/shown.svelte.ts';
  import { formatDate, formatTime } from '#lib/time.ts';
  import type { Journey } from '#lib/types.ts';
  import { afterNavigate } from '$app/navigation';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();

  /** The order gives each journey its number and colour, here and on the map. */
  const journeys = $derived(data.journeys?.data ?? []);

  /** What iRail was asked for. Null if the form is not filled in well enough to ask anything. */
  const search = $derived.by(() => {
    const {
      from, to, date, time, by, problem,
    } = data;
    if (!from.chosen || !to.chosen || problem === 'same') return null;
    return {
      from: from.chosen.id, to: to.chosen.id, date, time, by,
    };
  });
  const title = $derived(search ? `${data.from.text} to ${data.to.text}` : 'Plan a journey');

  /** What to do about the form. */
  const advice = $derived.by(() => {
    if (data.problem === 'incomplete') return ['Choose a station to leave from and one to go to.'];
    if (data.problem === 'same') return ['Choose two different stations.'];
    if (data.problem !== 'unmatched') return [];
    return [{ label: 'From', ...data.from }, { label: 'To', ...data.to }]
      .filter(({ text, chosen }) => text && !chosen)
      .map(({ label, text }) => `${label}: no station found for “${text}”. Check the spelling, or try the first letters only.`);
  });

  let heading: HTMLElement;
  let announcement = $state('');
  let formOpen = $state(untrack(() => journeys.length === 0));

  function describe(): string {
    if (data.problem === 'none') return 'No journeys found';
    if (data.problem === 'unavailable') return 'Train information is unavailable right now';
    if (journeys.length === 0) return advice.join(' ');
    if (journeys.length === 1) return `1 journey, leaving at ${formatTime(journeys[0]!.departure)}`;
    const departures = journeys.map((journey) => journey.departure);
    const [first, last] = [Math.min(...departures), Math.max(...departures)].map(formatTime);
    return `${journeys.length} journeys, leaving between ${first} and ${last}`;
  }

  afterNavigate(({ type, from, to }) => {
    if (type === 'enter') return;
    announcement = describe();
    // Earlier and Later keep the focus and the scroll position, and leave the form as it is.
    const byOwnLink = type === 'link' && from?.route.id === to?.route.id;
    if (!byOwnLink || journeys.length === 0) formOpen = journeys.length === 0;
    if (byOwnLink && document.activeElement === document.body) heading.focus();
  });

  /**
   * A new journey in the same place is a new card, so that it doesn't start with its details open.
   */
  const keyOf = (journey: Journey, i: number) => {
    const trains = journey.legs.map((leg) => `${leg.trainId} ${leg.departure}`);
    return `${i} ${trains.join(' ')}`;
  };

  /**
   * The cards with the mouse and with the focus, by key: a card that is gone then doesn't count any
   * more.
   */
  let hovered = $state<string | null>(null);
  let focused = $state<string | null>(null);
  const emphasis = $derived.by(() => {
    const keys = journeys.map(keyOf);
    const found = [hovered, focused].map((key) => (key === null ? -1 : keys.indexOf(key)));
    return found.find((i) => i >= 0) ?? null;
  });

  const layers = $derived(journeyLayers(journeys));
  showOnMap(() => ({ place: search ? journeyUrl(search) : 'journey', layers, emphasis }));
</script>

<svelte:head>
  <title>{title} – Coupling</title>
</svelte:head>

{#snippet form()}
  <JourneyForm
    from={data.from}
    to={data.to}
    by={data.by}
    date={data.date}
    time={data.time}
    followsAddress
  />
{/snippet}

<h1 bind:this={heading} tabindex="-1"><BreakableName text={title} /></h1>
<div class="visually-hidden" role="status">{announcement}</div>

{#if search}
  <p class="when">
    {formatDate(data.date)}, {data.by === 'arrival' ? 'arriving by' : 'leaving from'}
    {data.time}
  </p>

  <details bind:open={formOpen}>
    <summary>Change this search</summary>
    {@render form()}
  </details>

  <!-- Only by hand: a list that changes by itself is hard to compare, and costs iRail a request
       each time. -->
  <RefreshBar
    dependency="coupling:journeys"
    fetched={data.journeys}
    what="Journeys"
    nothing={data.problem === 'none' ? 'No journeys found' : undefined}
    finalAfter={0}
  >
    {#each Object.entries(search) as [name, value] (name)}
      <input type="hidden" {name} {value} />
    {/each}
  </RefreshBar>

  {#if data.problem === 'none'}
    <p class="advice">Try another time or day, or a station nearby.</p>
  {:else if journeys.length}
    <nav aria-label="Earlier or later" data-sveltekit-reset="false">
      <a href={earlierUrl(journeys, search)}>Earlier</a>
      <a href={laterUrl(journeys, search)}>Later</a>
    </nav>
    <!-- The role is for Safari, which stops calling it a list when it has no numbers. -->
    <ol role="list">
      {#each journeys as journey, i (keyOf(journey, i))}
        <li>
          <JourneyCard
            {journey}
            index={i}
            date={data.date}
            onhover={(on) => {
              hovered = on ? keyOf(journey, i) : null;
            }}
            onfocus={(on) => {
              focused = on ? keyOf(journey, i) : null;
            }}
          />
        </li>
      {/each}
    </ol>
  {/if}
{:else}
  {#each advice as line (line)}
    <p class="advice">{line}</p>
  {/each}
  <div class="form">{@render form()}</div>
{/if}

<style>
  h1 {
    overflow-wrap: anywhere;
  }

  .when {
    margin-top: 0.25rem;
    color: var(--ink-soft);
  }

  .advice {
    margin-top: 0.75rem;
    overflow-wrap: anywhere;
  }

  .form {
    margin-top: 1rem;
  }

  details {
    margin-top: 0.5rem;
    border-block: 1px solid var(--line);
  }

  summary {
    padding-block: 0.6rem;
    border-radius: var(--radius);
    color: var(--accent);
    font-weight: 600;
    cursor: pointer;
  }

  summary:hover {
    background: var(--surface-soft);
  }

  details :global(form) {
    padding-block: 0.25rem 1rem;
  }

  nav {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.75rem;
  }

  nav a {
    padding: 0.6rem;
    border: 1px solid var(--accent);
    border-radius: var(--radius);
    font-weight: 600;
    text-align: center;
    text-decoration: none;
  }

  nav a:hover {
    background: var(--accent-soft);
  }

  ol {
    margin: 0.5rem 0 0;
    padding: 0;
    list-style: none;
  }

  li {
    padding: 1rem 0;
    border-bottom: 1px solid var(--line);
  }
</style>
