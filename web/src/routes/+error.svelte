<script lang="ts">
  import { page } from '$app/state';

  const unknownStation = $derived(page.status === 404 && page.route.id === '/station/[id]');
  const unknownTrain = $derived(page.status === 404 && page.route.id === '/train/[id]');
  const badDate = $derived(page.status === 400 && page.route.id === '/train/[id]');
  const badMoment = $derived(page.status === 400 && page.route.id === '/journey');
  const title = $derived.by(() => {
    if (unknownStation) return 'Station not found';
    if (unknownTrain) return 'Train not found';
    if (badDate) return 'Not a valid date';
    if (badMoment) return 'Not a valid date or time';
    return page.status === 404 ? 'Page not found' : 'Something went wrong';
  });
</script>

<svelte:head>
  <title>{title} – Coupling</title>
</svelte:head>

<h1>{title}</h1>
<p>
  {#if unknownStation}
    We don't know a station with this address. Search for it by name above, or
  {:else if unknownTrain}
    This can't be the number of a train. Search for a station above to see its trains, or
  {:else if badDate}
    The date in this address doesn't exist or can't be used. It should be the day the train starts,
    and look like 2026-12-31. Search for a station above to see its trains, or
  {:else if badMoment}
    The date or time in this address doesn't exist or can't be used. They should look like
    2026-12-31 and 09:05. To fill them in again,
  {:else if page.status === 404}
    There is nothing at this address. Search for a station above, or
  {:else}
    That is our mistake, not yours. Try again in a moment, or
  {/if}
  go to the <a href="/">home page</a>.
</p>

<style>
  p {
    margin-top: 0.75rem;
  }
</style>
