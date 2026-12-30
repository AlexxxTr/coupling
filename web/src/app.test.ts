import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('links load no data before the click, because iRail requests are scarce', () => {
  const html = readFileSync(new URL('./app.html', import.meta.url), 'utf8');

  expect(html).toMatch(/<body[^>]* data-sveltekit-preload-data="false"/);
});
