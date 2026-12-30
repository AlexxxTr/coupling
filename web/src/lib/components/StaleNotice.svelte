<script lang="ts">
  import { formatTime } from '#lib/time.ts';

  let { reason, fetchedAt }: { reason: string; fetchedAt: number } = $props();
</script>

<p>{reason} This is the information from {formatTime(fetchedAt)}.</p>

<style>
  p {
    padding: 0.6rem 0.75rem;
    border: 1px solid var(--warning-line);
    border-radius: var(--radius);
    background: var(--warning-soft);
    color: var(--warning);
  }
</style>
