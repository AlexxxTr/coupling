<script lang="ts">
	import { formatTime, shift } from '#lib/time.ts';
	import type { BoardEntry } from '#lib/types.ts';

	interface Props {
		entries: BoardEntry[];
		show: 'departures' | 'arrivals';
		/** Read out as the table's name. */
		caption: string;
	}
	let { entries, show, caption }: Props = $props();

	/** Entries with a key that survives a refresh, and is unique even if iRail repeats itself. */
	const rows = $derived.by(() => {
		const seen = new Map<string, number>();
		return entries.map((entry) => {
			const train = `${entry.trainId} ${entry.time}`;
			const count = seen.get(train) ?? 0;
			seen.set(train, count + 1);
			return { entry, key: `${train} ${count}` };
		});
	});

	const trainUrl = ({ trainId, time }: BoardEntry) =>
		`/train/${encodeURIComponent(trainId)}?date=${shift(time, 0).date}`;
</script>

{#snippet struck(text: string, cancelled: boolean)}
	{#if cancelled}<s>{@render breakable(text)}</s>{:else}{@render breakable(text)}{/if}
{/snippet}

<!-- "Schaarbeek/Schaerbeek" may go on two lines, but only after the slash if possible. -->
{#snippet breakable(text: string)}
	{#each text.split('/') as part, i (i)}{#if i > 0}/<wbr />{/if}{part}{/each}
{/snippet}

<table>
	<caption class="visually-hidden">{caption}</caption>
	<thead>
		<tr>
			<th scope="col">Time</th>
			<th scope="col">{show === 'arrivals' ? 'Origin' : 'Destination'}</th>
			<th scope="col">Train</th>
			<th scope="col">Platform</th>
			<th scope="col">Delay</th>
		</tr>
	</thead>
	<tbody>
		{#each rows as { entry, key } (key)}
			<tr class={{ cancelled: entry.cancelled }}>
				<td class="time">{@render struck(formatTime(entry.time), entry.cancelled)}</td>
				<td class="other">{@render struck(entry.other.name, entry.cancelled)}</td>
				<td class="train">
					{#if entry.trainId}
						<a href={trainUrl(entry)}>{@render struck(entry.trainName, entry.cancelled)}</a>
					{:else}
						{@render struck(entry.trainName, entry.cancelled)}
					{/if}
				</td>
				<td class="platform">{@render struck(entry.platform ?? '', entry.cancelled && !!entry.platform)}</td>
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
