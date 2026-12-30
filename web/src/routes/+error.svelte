<script lang="ts">
  import { page } from '$app/state';

  const isUnknownStation = $derived(page.status === 404 && page.route.id === '/station/[id]');
  const isUnknownTrain = $derived(page.status === 404 && page.route.id === '/train/[id]');
  const isBadDate = $derived(page.status === 400 && page.route.id === '/train/[id]');
  const isBadMoment = $derived(page.status === 400 && page.route.id === '/journey');

  const title = $derived.by(() => {
    if (isUnknownStation) return 'Station not found';
    if (isUnknownTrain) return 'Train not found';
    if (isBadDate) return 'Not a valid date';
    if (isBadMoment) return 'Not a valid date or time';
    return page.status === 404 ? 'Page not found' : 'Something went wrong';
  });
</script>

<svelte:head>
  <title>{title} – Coupling</title>
</svelte:head>

<h1>{title}</h1>
<p>
  {#if isUnknownStation}
    We don't know a station with this address. Search for it by name above, or
  {:else if isUnknownTrain}
    This can't be the number of a train. Search for a station above to see its trains, or
  {:else if isBadDate}
    The date in this address doesn't exist or can't be used. It should be the day the train starts,
    and look like 2026-12-31. Search for a station above to see its trains, or
  {:else if isBadMoment}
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
