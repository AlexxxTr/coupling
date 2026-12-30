<!--
  @component
  A time as scheduled, with a note if it's on another day than `date`, and its delay.
-->
<script lang="ts">
  import { dayNote, formatTime } from '#lib/time.ts';

  interface Props {
    time: number;
    delayMin: number;
    cancelled: boolean;
    date?: string;
  }
  let {
    time, delayMin, cancelled, date,
  }: Props = $props();

  const day = $derived(date ? dayNote(time, date) : '');
</script>

{#if cancelled}<s class="time">{formatTime(time)}</s>{:else}<span class="time">{
  formatTime(time)}</span>{/if}
{#if day}<span class="day">{day}</span>{/if}
{#if delayMin > 0 && !cancelled}<strong>+{delayMin} min</strong>{/if}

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
