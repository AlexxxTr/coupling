<!--
	@component
	Sends /journey?from=&to=&date=&time=&by= (by: departure or arrival) as a plain GET form.

	`from` and `to` are a station id when a station was chosen from the suggestions, and otherwise
	(always so without JavaScript) the text in the field. Date and time are Belgian.

	The props are what the form starts with. What the visitor changes comes back with the browser's
	Back button and after a reload; the rest is then as the props say, so an old time doesn't return.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { snapshot } from '$app/navigation';
	import type { JourneySearch, StationField } from '#lib/types.ts';
	import StationSearch from './StationSearch.svelte';

	interface Entries {
		from: StationField;
		to: StationField;
		by: JourneySearch['by'];
		date: string;
		time: string;
	}
	interface Props extends Partial<Entries> {
		date: string;
		time: string;
		/** Take over the new props at every navigation, instead of keeping what the visitor filled in. */
		followsAddress?: boolean;
	}
	let { from, to, by = 'departure', date, time, followsAddress = false }: Props = $props();

	const nothing: StationField = { text: '', chosen: null };
	const fromProps = (): Entries => ({ from: from ?? nothing, to: to ?? nothing, by, date, time });

	let start = untrack(fromProps);
	let entries = $state<Entries>(untrack(fromProps));

	/** Only what the visitor changed. */
	function changes(): Partial<Entries> {
		const now = $state.snapshot(entries);
		const isChanged = (name: string) =>
			JSON.stringify(now[name as keyof Entries]) !== JSON.stringify(start[name as keyof Entries]);
		return Object.fromEntries(Object.entries(now).filter(([name]) => isChanged(name)));
	}

	function startAgain(kept: Partial<Entries>) {
		start = fromProps();
		entries = { ...start, ...kept };
	}

	snapshot<Partial<Entries>>({
		id: 'journey-form',
		capture: changes,
		restore: startAgain,
		// After a navigation to a new page in the history that also has this form.
		reset: () => startAgain(followsAddress ? {} : changes())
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
