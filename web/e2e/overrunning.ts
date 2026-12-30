import type { Page } from '@playwright/test';

/**
 * Names what runs into the panel's right padding, by tag and by name or text. The page itself
 * doesn't scroll sideways for that yet.
 */
const describeOverrunningElements = (page: Page) => page.evaluate(() => {
  const panel = document.querySelector('.panel')!;
  const paddingRight = parseFloat(getComputedStyle(panel).paddingRight);
  const contentEnd = panel.getBoundingClientRect().right - paddingRight;

  return [...panel.querySelectorAll('input, button, a, table, form, li, h1, h2, p')]
    .filter((element) => element.getBoundingClientRect().right > contentEnd + 0.5)
    .map((element) => `${element.tagName} ${element.getAttribute('name') ?? element.textContent}`);
});

export default describeOverrunningElements;
