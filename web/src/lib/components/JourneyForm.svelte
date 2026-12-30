<!--
	@component
	Sends /journey?from=&to=&date=&time=&by= (by: departure or arrival) as a plain GET form.

	`from` and `to` are a station id when a station was chosen from the suggestions, and otherwise
	(always so without JavaScript) the text as typed. So /journey has to try `stationById(value)`
	first and then `searchStations(value, 1)`. Date and time are Belgian.
-->
<script lang="ts">
	import StationSearch from './StationSearch.svelte';

	let { date, time }: { date: string; time: string } = $props();
</script>

<form action="/journey">
	<StationSearch label="From" name="from" required />
	<StationSearch label="To" name="to" required />
	<fieldset>
		<legend class="visually-hidden">Date and time are for</legend>
		<label><input type="radio" name="by" value="departure" checked /> Depart at</label>
		<label><input type="radio" name="by" value="arrival" /> Arrive by</label>
	</fieldset>
	<div class="when">
		<label>Date <input type="date" name="date" value={date} required /></label>
		<label>Time <input type="time" name="time" value={time} required /></label>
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
