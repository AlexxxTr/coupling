import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { open } from './map-page.ts';
import oneByOne from '../test/one-by-one.ts';

const GHENT = '/station/008892007';
const JOURNEYS = '/journey?from=008892007&to=008841004&date=2026-12-31&time=09%3A00&by=departure';

const pages: [name: string, url: string, content: string][] = [
  ['home', '/', 'form[action="/journey"]'],
  ['station', GHENT, 'main a[href^="/train/"]'],
  ['arrivals', `${GHENT}?show=arrivals`, 'main a[href^="/train/"]'],
  ['train', '/train/IC508?date=2026-12-30', 'main ol a[href^="/station/"]'],
  ['train with cancelled stops', '/train/IC509?date=2026-12-30', 'main ol li:has-text("Cancelled")'],
  ['journeys', JOURNEYS, 'main ol h2'],
  ['empty journey form', '/journey', 'form[action="/journey"]'],
  ['search results', '/?q=gent', 'main ul a'],
  ['station not found', '/station/000000000', 'h1:text("Station not found")'],
  ['train not found', '/train/EUR9423?date=2026-12-31', 'h2:text("No information")'],
  ['iRail unavailable', '/station/008821006', 'text=Train information is unavailable right now'],
];

/** Reports only what axe calls serious or critical, with the elements it is about. */
async function expectNoProblems(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const problems = violations
    .filter(({ impact }) => impact === 'serious' || impact === 'critical')
    .map(({ id, nodes }) => `${id}: ${nodes.map(({ target }) => target.join(' ')).join(', ')}`);
  expect(problems).toEqual([]);
}

([
  ['desktop', { width: 1280, height: 800 }],
  ['phone', { width: 390, height: 844 }],
] as const).forEach(([screen, viewport]) => {
  test.describe(`no accessibility problems on a ${screen}`, () => {
    test.use({ viewport });

    pages.forEach(([name, url, content]) => {
      test(name, async ({ page }) => {
        await open(page, url);
        await expect(page.locator(content).first()).toBeVisible();
        await expectNoProblems(page);
      });
    });

    test('journeys with everything open', async ({ page }) => {
      await open(page, JOURNEYS);
      await oneByOne(await page.locator('main summary').all(), async (summary) => {
        await summary.click();
      });
      await expectNoProblems(page);
    });

    test('suggestions', async ({ page }) => {
      await open(page, '/');
      await page.getByRole('combobox', { name: 'Find a station' }).fill('gent');
      await expect(page.getByRole('option').first()).toBeVisible();
      await page.keyboard.press('ArrowDown');
      await expectNoProblems(page);
    });
  });
});
