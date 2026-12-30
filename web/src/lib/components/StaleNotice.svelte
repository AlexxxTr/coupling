<script lang="ts">
  import { formatDate, toBrussels } from '#lib/time.ts';

  interface Props {
    reason: string;
    fetchedAtUnix: number;
    /** The date in Belgium: information from another day is shown with its date. */
    today: string;
  }

  let { reason, fetchedAtUnix, today }: Props = $props();

  const fetchedAt = $derived(toBrussels(fetchedAtUnix));
  const otherDay = $derived(fetchedAt.date === today ? '' : ` on ${formatDate(fetchedAt.date)}`);
</script>

<p>{reason} This is the information from {fetchedAt.time}{otherDay}.</p>

<style>
  p {
    padding: 0.6rem 0.75rem;
    border: 1px solid var(--warning-line);
    border-radius: var(--radius);
    background: var(--warning-soft);
    color: var(--warning);
  }
</style>
