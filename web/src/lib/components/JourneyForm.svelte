<!--
  @component
  Sends /journey?from=&to=&date=&time=&by= (by: departure or arrival) as a plain GET form.

  `from` and `to` are a station id when a station was chosen from the suggestions, and otherwise
  (always so without JavaScript) the text in the field. Date and time are Belgian.

  The props are what the form starts with. What the visitor changes comes back with the browser's
  Back button and after a reload; the rest is then as the props say, so an old time doesn't return.
  With `followsAddress`, nothing comes back: after every navigation the form is as the props say.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { JourneySearch, StationField } from '#lib/types.ts';
  import { snapshot } from '$app/navigation';
  import StationSearch from './StationSearch.svelte';

  interface Entries {
    from: StationField;
    to: StationField;
    by: JourneySearch['by'];
    date: string;
    time: string;
  }

  interface Props extends Partial<Entries> {
    date: string;
    time: string;
    /** For a page whose address is a search: the form always shows that search. */
    followsAddress?: boolean;
  }

  let {
    from, to, by = 'departure', date, time, followsAddress = false,
  }: Props = $props();

  const EMPTY_FIELD: StationField = { text: '', chosen: null };

  const entriesFromProps = (): Entries => ({
    from: from ?? EMPTY_FIELD, to: to ?? EMPTY_FIELD, by, date, time,
  });

  /** What the form started with, to see what the visitor changed. */
  let startEntries = untrack(entriesFromProps);
  let entries = $state<Entries>(untrack(entriesFromProps));

  /** Only what the visitor changed, as far as it must be kept. */
  function changedEntries(): Partial<Entries> {
    if (followsAddress) return {};

    const currentEntries = $state.snapshot(entries);

    const isChanged = (fieldName: string) => {
      const field = fieldName as keyof Entries;
      return JSON.stringify(currentEntries[field]) !== JSON.stringify(startEntries[field]);
    };

    return Object.fromEntries(
      Object.entries(currentEntries).filter(([fieldName]) => isChanged(fieldName)),
    );
  }

  function startAgain(keptEntries: Partial<Entries>) {
    startEntries = entriesFromProps();
    entries = { ...startEntries, ...keptEntries };
  }

  snapshot<Partial<Entries>>({
    id: 'journey-form',
    capture: changedEntries,
    restore: startAgain,
    // After a navigation to a new page in the history that also has this form.
    reset: () => startAgain(changedEntries()),
  });
</script>

<!-- Without JavaScript, `autocomplete` stops the browser from putting old values back itself. -->
<form action="/journey" autocomplete={followsAddress ? 'off' : undefined}>
  <StationSearch
    label="From"
    name="from"
    bind:text={entries.from.text}
    bind:chosen={entries.from.chosen}
    required
  />
  <StationSearch
    label="To"
    name="to"
    bind:text={entries.to.text}
    bind:chosen={entries.to.chosen}
    required
  />

  <fieldset>
    <legend class="visually-hidden">Date and time are for</legend>
    <label>
      <input type="radio" name="by" value="departure" bind:group={entries.by} /> Depart at
    </label>
    <label>
      <input type="radio" name="by" value="arrival" bind:group={entries.by} /> Arrive by
    </label>
  </fieldset>

  <div class="when">
    <label>Date <input type="date" name="date" bind:value={entries.date} required /></label>
    <label>Time <input type="time" name="time" bind:value={entries.time} required /></label>
  </div>

  <button>Find journeys</button>
</form>

<style>
  form {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.9rem;
  }

  fieldset {
    display: flex;
    gap: 1.5rem;
    margin: 0;
    padding: 0;
    border: 0;
  }

  fieldset label {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2rem;
  }

  .when {
    display: grid;
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    gap: 0.75rem;
  }

  .when label {
    font-weight: 600;
    font-size: 0.9rem;
  }

  .when input {
    margin-top: 0.25rem;
    font-weight: 400;
    font-size: 1rem;
  }
</style>
