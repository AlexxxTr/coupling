import { expect, test, type Page } from '@playwright/test';

const IC508 = '/train/IC508?date=2026-12-31';
const LATE = '/train/EC9246?date=2026-12-30';
const PARTLY_CANCELLED = '/train/IC509?date=2026-12-31';
const UNKNOWN = '/train/EUR9423?date=2026-12-31';
const IRAIL_IS_DOWN = '/train/IC1?date=2026-12-31';

const main = (page: Page) => page.getByRole('main');
const stops = (page: Page) => main(page).locator('ol > li');
const stop = (page: Page, name: string) => stops(page).filter({ hasText: name });

/** Event handlers only work once Svelte has taken over the server's HTML. */
async function open(page: Page, url: string) {
	const response = await page.goto(url);
	await page.waitForLoadState('networkidle');
	return response!;
}

test.describe('without JavaScript', () => {
	test.use({ javaScriptEnabled: false });

	test('IC508 lists its stops in order as an <ol>', async ({ page }) => {
		const response = await page.goto(IC508);
		expect(response!.status()).toBe(200);
		expect(response!.headers()['cache-control']).toContain('no-store');
		await expect(page).toHaveTitle('IC 508 — Oostende to Eupen – Coupling');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('IC 508 — Oostende to Eupen');
		await expect(main(page)).toContainText('Thursday 31 December 2026');
		await expect(stops(page).getByRole('link')).toHaveText([
			'Oostende', 'Brugge', 'Ghent-Sint-Pieters', 'Brussels-South/Brussels-Midi', 'Brussels-Central',
			'Brussels-North', 'Leuven', 'Liège-Guillemins', 'Verviers-Central', 'Welkenraedt', 'Eupen'
		]);
		await expect(stops(page).first()).toContainText('Departure 08:42');
		await expect(stops(page).first()).not.toContainText('Arrival');
		await expect(stop(page, 'Brugge')).toContainText(/Arrival 08:55\s+Departure 08:58/);
		await expect(stops(page).last()).toContainText('Arrival 11:42');
		await expect(stops(page).last()).not.toContainText('Departure');
	});

	test('each stop links to its station', async ({ page }) => {
		await page.goto(IC508);
		await stops(page).getByRole('link', { name: 'Ghent-Sint-Pieters' }).click();
		await expect(page).toHaveURL('/station/008892007');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Ghent-Sint-Pieters');
	});

	test('a departure on the station page links to its train', async ({ page }) => {
		await page.goto('/station/008892007');
		await page.getByRole('link', { name: 'P 8972', exact: true }).click();
		await expect(page).toHaveURL('/train/P8972?date=2026-12-30');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(
			'P 8972 — Ghent-Sint-Pieters to Geraardsbergen'
		);
		await expect(stop(page, 'Denderleeuw')).toContainText('Platform 6');
	});

	test('the refresh button stays on the same train and date', async ({ page }) => {
		await page.goto(IC508);
		await page.getByRole('button', { name: 'Refresh' }).click();
		await expect(page).toHaveURL(IC508);
		await expect(stops(page)).toHaveCount(11);
	});

	for (const width of [320, 390]) {
		test(`nothing sticks out at ${width} px`, async ({ page }) => {
			await page.setViewportSize({ width, height: 700 });
			for (const url of [IC508, LATE, PARTLY_CANCELLED, UNKNOWN, IRAIL_IS_DOWN]) {
				await page.goto(url);
				expect(await page.evaluate(() => document.documentElement.scrollWidth), url).toBe(width);
			}
		});
	}
});

test('a delayed stop shows "+5 min"', async ({ page }) => {
	await page.goto(LATE);
	await expect(stop(page, 'Rotterdam CS')).toContainText('Departure 15:10 +5 min');
	// Arrival and departure each have their own delay.
	await expect(stop(page, 'Antwerp-Central')).toContainText(/Arrival 16:16\s+\+6 min\s+Departure 16:19\s+\+16 min/);
});

test('a cancelled stop is struck through and says "Cancelled"', async ({ page }) => {
	await page.goto(PARTLY_CANCELLED);
	const ghent = stop(page, 'Ghent-Sint-Pieters');
	await expect(ghent).toContainText('Cancelled');
	await expect(ghent.locator('s')).toHaveText(['Ghent-Sint-Pieters', '09:20', '09:26']);
	await expect(stop(page, 'Brugge')).not.toContainText('Cancelled');
	await expect(main(page)).not.toContainText('This train is cancelled');
});

test('a stop with only its departure cancelled keeps its arrival', async ({ page }) => {
	await page.goto(PARTLY_CANCELLED);
	const brussels = stop(page, 'Brussels-South');
	await expect(brussels).toContainText(/Arrival 09:53\s+Departure cancelled/);
	await expect(brussels.locator('s')).toHaveCount(0);
});

test('a train to Germany shows its foreign stops', async ({ page }) => {
	await page.goto('/train/ICE15?date=2026-12-31');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText(
		'ICE 15 — Brussels-South/Brussels-Midi to Frankfurt am Main Hbf'
	);
	await expect(stops(page).getByRole('link')).toHaveText([
		'Brussels-South/Brussels-Midi', 'Brussels-North', 'Liège-Guillemins', 'Aachen Hbf', 'Köln Hbf',
		'Frankfurt am Main Hbf'
	]);
});

test('a train without details is a friendly 404', async ({ page }) => {
	const response = await page.goto(UNKNOWN);
	expect(response!.status()).toBe(404);
	await expect(page).toHaveTitle('Train EUR9423 – Coupling');
	await expect(main(page)).toContainText('No information for this train on this date');
	await expect(main(page)).toContainText('Thursday 31 December 2026');
	await expect(main(page)).toContainText('international');
	await expect(main(page).getByRole('link', { name: 'home page' })).toHaveAttribute('href', '/');
	await expect(main(page).getByRole('link', { name: 'Wednesday 30 December 2026' })).toHaveAttribute(
		'href',
		'/train/EUR9423?date=2026-12-30'
	);
	await expect(page.getByRole('button', { name: 'Refresh' })).toHaveCount(0);
});

test('a train without details is also friendly after a click on a link', async ({ page }) => {
	await open(page, UNKNOWN);
	await main(page).getByRole('link', { name: 'Wednesday 30 December 2026' }).click();
	await expect(page).toHaveURL('/train/EUR9423?date=2026-12-30');
	await expect(main(page)).toContainText('No information for this train on this date');
	await expect(main(page)).toContainText('Tuesday 29 December 2026');
});

test('iRail down shows a message, not an error', async ({ page }) => {
	const response = await page.goto(IRAIL_IS_DOWN);
	expect(response!.status()).toBe(503);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Train IC1');
	await expect(main(page)).toContainText('Train information is unavailable right now');
	await expect(page.locator('body')).not.toContainText(/\bat .+:\d+:\d+|127\.0\.0\.1|Error/);
});

test('date=banana gives a 400 page', async ({ page }) => {
	for (const date of ['banana', '2026-02-30']) {
		const response = await page.goto(`/train/IC508?date=${date}`);
		expect(response!.status()).toBe(400);
		await expect(page).toHaveTitle('Not a valid date – Coupling');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Not a valid date');
		await expect(main(page).getByRole('link', { name: 'home page' })).toBeVisible();
	}
});

test('an impossible train number gives a 404 page', async ({ page }) => {
	const response = await page.goto('/train/IC-508');
	expect(response!.status()).toBe(404);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Train not found');
});

test('a train number in small letters goes to the real address', async ({ page }) => {
	await page.goto('/train/ic508?date=2026-12-31');
	await expect(page).toHaveURL(IC508);
	await expect(stops(page)).toHaveCount(11);
});

test('refreshes by hand and every 60 s, and keeps the list without a connection', async ({ page }) => {
	let requests = 0;
	page.on('request', (request) => {
		if (request.url().includes('__data.json')) requests++;
	});
	await page.clock.install();
	await open(page, IC508);
	const button = page.getByRole('button', { name: 'Refresh' });
	await button.focus();
	await page.keyboard.press('Enter');
	await expect(
		page.getByRole('status').filter({ hasText: /^Train information updated at \d\d:\d\d$/ })
	).toBeAttached();
	await expect(button).toBeFocused();
	expect(requests).toBe(1);
	await page.waitForLoadState('networkidle');
	await page.clock.runFor(61_000);
	await expect.poll(() => requests).toBe(2);
	await page.waitForLoadState('networkidle');
	await page.context().setOffline(true);
	await page.clock.runFor(61_000);
	await expect(page.getByText('Could not refresh')).toBeVisible();
	await expect(stops(page)).toHaveCount(11);
});

test('refreshes after arriving through a link too', async ({ page }) => {
	await page.clock.install();
	await open(page, '/station/008892007');
	await page.getByRole('link', { name: 'P 8972', exact: true }).click();
	await expect(stops(page)).toHaveCount(11);
	await page.waitForLoadState('networkidle');
	const refreshed = page.waitForRequest(/\/train\/P8972\/__data\.json/);
	await page.clock.runFor(61_000);
	await refreshed;
});
