<script lang="ts">
	import BreakableName from '#lib/components/BreakableName.svelte';
	import RefreshBar from '#lib/components/RefreshBar.svelte';
	import StopList from '#lib/components/StopList.svelte';
	import { travelDates } from '#lib/stops.ts';
	import { addDays, formatDate } from '#lib/time.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const stops = $derived(data.train?.data.stops ?? []);
	const title = $derived(
		data.train
			? `${data.train.data.name} — ${stops[0]!.station.name} to ${stops.at(-1)!.station.name}`
			: `Train ${data.id}`
	);
	const cancelled = $derived(stops.length > 0 && stops.every((stop) => stop.cancelled));

	const dates = $derived(travelDates(stops) ?? { first: data.date, last: data.date });
	const dayBefore = $derived(addDays(data.date, -1));
	/**
	 * After midnight a station links to its trains with the new date, also to those that left the
	 * evening before. For such a train iRail may give the next one, a day later.
	 */
	const maybeDayTooLate = $derived(dates.first === data.date && dates.last > dates.first);
</script>

<svelte:head>
	<title>{title} – Coupling</title>
</svelte:head>

{#snippet dayBeforeLink()}
	<a href="/train/{data.id}?date={dayBefore}">{formatDate(dayBefore)}</a>
{/snippet}

<h1><BreakableName text={title} /></h1>
<p class="date">{formatDate(dates.first)}</p>

{#if data.problem === 'unknown'}
	<h2>No information for this train on this date</h2>
	<p>iRail, where our train information comes from, doesn't have details for every international train.</p>
	<p>If the train left before midnight, try the day before: {@render dayBeforeLink()}.</p>
	<p>Or search for a station above, or go to the <a href="/">home page</a>.</p>
{:else}
	{#if cancelled}<p class="notice"><strong>This train is cancelled.</strong></p>{/if}
	{#if maybeDayTooLate}
		<p>This train runs past midnight. For the one that left the day before, see {@render dayBeforeLink()}.</p>
	{/if}

	<RefreshBar dependency="coupling:train" fetched={data.train} what="Train information">
		<input type="hidden" name="date" value={data.date} />
	</RefreshBar>

	{#if data.train}<StopList {stops} withoutPage={data.withoutPage} />{/if}
{/if}

<style>
	h1 {
		overflow-wrap: anywhere;
	}

	h2 {
		margin-top: 1rem;
	}

	p {
		margin-top: 0.75rem;
	}

	.date {
		margin-top: 0.25rem;
		color: var(--ink-soft);
	}

	.notice {
		padding: 0.6rem 0.75rem;
		border: 1px solid var(--warning-line);
		border-radius: var(--radius);
		background: var(--warning-soft);
		color: var(--warning);
	}
</style>
