<script lang="ts">
  import { formatTime } from '#lib/time.ts';

  let { reason, fetchedAtUnix }: { reason: string; fetchedAtUnix: number } = $props();
</script>

<p>{reason} This is the information from {formatTime(fetchedAtUnix)}.</p>

<style>
  p {
    padding: 0.6rem 0.75rem;
    border: 1px solid var(--warning-line);
    border-radius: var(--radius);
    background: var(--warning-soft);
    color: var(--warning);
  }
</style>
