import { existsSync } from 'node:fs';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

const ENGINE = 'static/map/engine.wasm';

/**
 * The map engine is built from engine/, not kept in git. Without it the site would only say that
 * the map is broken.
 */
const needsEngine = {
  name: 'needs-engine',
  buildStart() {
    if (existsSync(new URL(ENGINE, import.meta.url))) return;
    throw new Error(`web/${ENGINE} is missing. Build it with engine/build.sh, see "Developing" in README.md.`);
  },
};

export default defineConfig({
  plugins: [
    needsEngine,
    sveltekit({
      compilerOptions: { runes: true },
      adapter: adapter(),
    }),
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    setupFiles: ['test/network.ts'],
  },
});
