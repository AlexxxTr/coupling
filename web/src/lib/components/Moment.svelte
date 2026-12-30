<!--
  @component
  A time as scheduled, with a note if it's on another day than `date`, and its delay.
-->
<script lang="ts">
  import { dayNote, formatTime } from '#lib/time.ts';

  interface Props {
    /** Unix seconds. */
    unix: number;
    delayMin: number;
    isCancelled: boolean;
    date?: string;
  }

  let {
    unix, delayMin, isCancelled, date,
  }: Props = $props();

  const otherDay = $derived(date ? dayNote(unix, date) : '');
</script>

{#if isCancelled}<s class="time">{formatTime(unix)}</s>{:else}<span class="time">{
  formatTime(unix)}</span>{/if}
{#if otherDay}<span class="day">{otherDay}</span>{/if}
{#if delayMin > 0 && !isCancelled}<strong>+{delayMin} min</strong>{/if}

<style>
  .time {
    font-variant-numeric: tabular-nums;
  }

  span.time {
    color: var(--ink);
    font-weight: 600;
  }

  .day {
    color: var(--ink-soft);
    font-weight: 400;
  }

  .time,
  .day,
  strong {
    white-space: nowrap;
  }

  strong {
    color: var(--warning);
  }
</style>
