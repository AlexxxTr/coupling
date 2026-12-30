import type { Page } from '@playwright/test';

/** What runs into the panel's right padding. The page itself doesn't scroll sideways for that yet. */
export const overrunning = (page: Page) =>
	page.evaluate(() => {
		const panel = document.querySelector('.panel')!;
		const end = panel.getBoundingClientRect().right - parseFloat(getComputedStyle(panel).paddingRight);
		return [...panel.querySelectorAll('input, button, a, table, form, li, h1, h2, p')]
			.filter((element) => element.getBoundingClientRect().right > end + 0.5)
			.map((element) => `${element.tagName} ${element.getAttribute('name') ?? element.textContent}`);
	});
