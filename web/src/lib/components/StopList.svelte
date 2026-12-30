<script lang="ts">
	import BreakableName from '#lib/components/BreakableName.svelte';
	import { travelDates } from '#lib/stops.ts';
	import { addDays, formatDate, formatTime, shift } from '#lib/time.ts';
	import type { TrainStop } from '#lib/types.ts';

	interface Props {
		stops: TrainStop[];
		/** Ids of stations that have no page here, so they are not links. */
		withoutPage?: string[];
	}
	let { stops, withoutPage = [] }: Props = $props();

	const startDate = $derived(travelDates(stops)?.first);

	/** Nothing on the day the train starts, so that 00:12 can't be mistaken for that morning. */
	function dayNote(time: number): string {
		const { date } = shift(time, 0);
		if (!startDate || date === startDate) return '';
		return date === addDays(startDate, 1) ? 'next day' : formatDate(date);
	}
</script>

{#snippet moment(label: string, time: number | null, delayMin: number, cancelled: boolean)}
	{#if time === null}
		<!-- The train does call here, but only to let people on or off. -->
		{label} <strong>cancelled</strong>
	{:else}
		{label}
		{#if cancelled}<s class="time">{formatTime(time)}</s>{:else}<span class="time">{formatTime(time)}</span>{/if}
		{#if dayNote(time)}<span class="day">{dayNote(time)}</span>{/if}
		{#if delayMin > 0 && !cancelled}<strong>+{delayMin} min</strong>{/if}
	{/if}
{/snippet}

{#snippet name({ station, cancelled }: TrainStop)}
	{#if cancelled}<s><BreakableName text={station.name} /></s>{:else}<BreakableName text={station.name} />{/if}
{/snippet}

<!-- The role is for Safari, which stops calling it a list when it has no numbers. -->
<ol role="list">
	<!-- By position: a train can call twice at the same station. -->
	{#each stops as stop, i (i)}
		<li class={{ cancelled: stop.cancelled }}>
			<div class="station">
				{#if withoutPage.includes(stop.station.id)}
					<span>{@render name(stop)}</span>
				{:else}
					<a href="/station/{encodeURIComponent(stop.station.id)}">{@render name(stop)}</a>
				{/if}
			</div>
			<div class="side">
				{#if stop.cancelled}
					<strong>Cancelled</strong>
				{:else if stop.platform}
					Platform {stop.platform}
				{/if}
			</div>
			{#if i > 0}
				<div class="arrival">{@render moment('Arrival', stop.arrival, stop.arrivalDelayMin, stop.cancelled)}</div>
			{/if}
			{#if i < stops.length - 1}
				<div class="departure">
					{@render moment('Departure', stop.departure, stop.departureDelayMin, stop.cancelled)}
				</div>
			{/if}
		</li>
	{/each}
</ol>

<style>
	ol {
		margin: 0.75rem 0 0;
		padding: 0;
		border-top: 1px solid var(--line);
		list-style: none;
	}

	li {
		display: grid;
		grid-template-columns: 1fr 1fr;
		column-gap: 0.75rem;
		padding: 0.6rem 0;
		border-bottom: 1px solid var(--line);
		color: var(--ink-soft);
		font-size: 0.9rem;
	}

	.station {
		grid-column: 1 / -1;
		grid-row: 1;
		/* Room for the platform on the same line. */
		padding-right: 6rem;
		overflow-wrap: anywhere;
		font-size: 1rem;
		font-weight: 600;
	}

	/* A larger target for fingers, without making the row higher. */
	.station a {
		display: inline-block;
		margin-block: -0.6rem;
		padding-block: 0.6rem;
	}

	.side {
		grid-column: 2;
		grid-row: 1;
		justify-self: end;
		white-space: nowrap;
	}

	.arrival {
		grid-column: 1;
	}

	/* Also in the second column when there is no arrival, so that the times line up. */
	.departure {
		grid-column: 2;
	}

	.time {
		font-variant-numeric: tabular-nums;
	}

	span.time {
		color: var(--ink);
		font-weight: 600;
	}

	.time,
	.day,
	strong {
		white-space: nowrap;
	}

	strong {
		color: var(--warning);
	}

	.cancelled a {
		color: var(--ink-soft);
	}
</style>
