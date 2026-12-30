<script lang="ts">
  import BreakableName from '#lib/components/BreakableName.svelte';
  import { trainUrl } from '#lib/links.ts';
  import { formatTime } from '#lib/time.ts';
  import type { BoardEntry } from '#lib/types.ts';

  interface Props {
    entries: BoardEntry[];
    kind: 'departures' | 'arrivals';
    /** Read out as the table's name. */
    caption: string;
  }

  let { entries, kind, caption }: Props = $props();

  /** Entries with a key that survives a refresh, and is unique even if iRail repeats itself. */
  const rows = $derived.by(() => {
    const countsByTrainKey: Record<string, number> = {};

    return entries.map((entry) => {
      const trainKey = `${entry.trainId} ${entry.time}`;
      const countBefore = countsByTrainKey[trainKey] ?? 0;
      countsByTrainKey[trainKey] = countBefore + 1;

      return { entry, key: `${trainKey} ${countBefore}` };
    });
  });
</script>

{#snippet struckIfCancelled(text: string, isCancelled: boolean)}
  {#if isCancelled}<s><BreakableName {text} /></s>{:else}<BreakableName {text} />{/if}
{/snippet}

<table>
  <caption class="visually-hidden">{caption}</caption>
  <thead>
    <tr>
      <th scope="col">Time</th>
      <th scope="col">{kind === 'arrivals' ? 'Origin' : 'Destination'}</th>
      <th scope="col">Train</th>
      <th scope="col">Platform</th>
      <th scope="col">Delay</th>
    </tr>
  </thead>
  <tbody>
    {#each rows as { entry, key } (key)}
      <tr class={{ cancelled: entry.cancelled }}>
        <td class="time">{@render struckIfCancelled(formatTime(entry.time), entry.cancelled)}</td>
        <td class="other">{@render struckIfCancelled(entry.other.name, entry.cancelled)}</td>
        <td class="train">
          {#if entry.trainId}
            <a href={trainUrl(entry.trainId, entry.time)}
            >{@render struckIfCancelled(entry.trainName, entry.cancelled)}</a>
          {:else}
            {@render struckIfCancelled(entry.trainName, entry.cancelled)}
          {/if}
        </td>
        <td class="platform">
          {@render struckIfCancelled(entry.platform ?? '', entry.cancelled && !!entry.platform)}
        </td>
        <td class="delay">
          {#if entry.cancelled}
            <strong>Cancelled</strong>
          {:else if entry.delayMin > 0}
            <strong>+{entry.delayMin} min</strong>
          {:else}
            On time
          {/if}
        </td>
      </tr>
    {/each}
  </tbody>
</table>

<style>
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.9rem;
  }

  th,
  td {
    padding: 0.6rem 0.5rem 0.6rem 0;
    text-align: left;
    vertical-align: baseline;
    border-bottom: 1px solid var(--line);
  }

  th {
    padding-block: 0.4rem;
    color: var(--ink-soft);
    font-size: 0.8rem;
    font-weight: 600;
  }

  th:last-child,
  td:last-child {
    padding-right: 0;
  }

  .time {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .other {
    overflow-wrap: anywhere;
  }

  .train,
  .delay {
    white-space: nowrap;
  }

  /* A larger target for fingers, without making the row higher. */
  .train a {
    display: inline-block;
    margin-block: -0.6rem;
    padding-block: 0.6rem;
  }

  .delay {
    color: var(--ink-soft);
  }

  .delay strong {
    color: var(--warning);
  }

  .cancelled td {
    color: var(--ink-soft);
  }

  @media (max-width: 374px) {
    table {
      font-size: 0.8rem;
    }

    th {
      font-size: 0.7rem;
    }

    th,
    td {
      padding-right: 0.3rem;
    }
  }
</style>
