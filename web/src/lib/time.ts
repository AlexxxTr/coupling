/** A Belgian calendar date (YYYY-MM-DD) and clock time (HH:mm). */
export interface BrusselsTime {
	date: string;
	time: string;
}

const formatter = new Intl.DateTimeFormat('en-GB', {
	timeZone: 'Europe/Brussels',
	hourCycle: 'h23',
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
	hour: '2-digit',
	minute: '2-digit'
});

function toBrussels(unix: number): BrusselsTime {
	const parts = Object.fromEntries(
		formatter.formatToParts(unix * 1000).map(({ type, value }) => [type, value])
	);
	return {
		date: `${parts.year}-${parts.month}-${parts.day}`,
		time: `${parts.hour}:${parts.minute}`
	};
}

/** '2026-12-31' becomes '311226'. */
export function toIrailDate(date: string): string {
	return date.slice(8, 10) + date.slice(5, 7) + date.slice(2, 4);
}

/** '09:05' becomes '0905'. iRail reads it as Belgian time. */
export function toIrailTime(time: string): string {
	return time.replace(':', '');
}

/** Unix seconds as Belgian clock time, 'HH:mm'. */
export function formatTime(unix: number): string {
	return toBrussels(unix).time;
}

export function brusselsNow(): BrusselsTime {
	return toBrussels(Date.now() / 1000);
}

/** The Belgian date and time a number of minutes after (or before) a moment. */
export function shift(unix: number, minutes: number): BrusselsTime {
	return toBrussels(unix + minutes * 60);
}
