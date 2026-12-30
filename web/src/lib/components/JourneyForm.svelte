<!--
	@component
	Sends /journey?from=&to=&date=&time=&by= (by: departure or arrival) as a plain GET form.

	`from` and `to` are a station id when a station was chosen from the suggestions, and otherwise
	(always so without JavaScript) the text as typed. So /journey has to try `stationById(value)`
	first and then `searchStations(value, 1)`. Date and time are Belgian.

	The props are only what the form starts with: what the visitor fills in is never replaced, and
	comes back with the browser's Back button.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { snapshot } from '$app/navigation';
	import type { StationRef } from '#lib/types.ts';
	import StationSearch from './StationSearch.svelte';

	interface Entries {
		from: { text: string; chosen: StationRef | null };
		to: { text: string; chosen: StationRef | null };
		by: 'departure' | 'arrival';
		date: string;
		time: string;
	}

	let { date, time }: { date: string; time: string } = $props();

	let entries = $state<Entries>(
		untrack(() => ({
			from: { text: '', chosen: null },
			to: { text: '', chosen: null },
			by: 'departure',
			date,
			time
		}))
	);

	snapshot<Entries>({
		id: 'journey-form',
		capture: () => $state.snapshot(entries),
		restore: (value) => (entries = value)
	});
</script>

<form action="/journey">
	<StationSearch label="From" name="from" bind:text={entries.from.text} bind:chosen={entries.from.chosen} required />
	<StationSearch label="To" name="to" bind:text={entries.to.text} bind:chosen={entries.to.chosen} required />
	<fieldset>
		<legend class="visually-hidden">Date and time are for</legend>
		<label><input type="radio" name="by" value="departure" bind:group={entries.by} /> Depart at</label>
		<label><input type="radio" name="by" value="arrival" bind:group={entries.by} /> Arrive by</label>
	</fieldset>
	<div class="when">
		<label>Date <input type="date" name="date" bind:value={entries.date} required /></label>
		<label>Time <input type="time" name="time" bind:value={entries.time} required /></label>
	</div>
	<button>Find journeys</button>
</form>

<style>
	form {
		display: grid;
		gap: 0.9rem;
	}

	fieldset {
		display: flex;
		gap: 1.5rem;
		margin: 0;
		padding: 0;
		border: 0;
	}

	fieldset label {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 2rem;
	}

	.when {
		display: grid;
		grid-template-columns: 3fr 2fr;
		gap: 0.75rem;
	}

	.when label {
		font-weight: 600;
		font-size: 0.9rem;
	}

	.when input {
		margin-top: 0.25rem;
		font-weight: 400;
		font-size: 1rem;
	}
</style>
