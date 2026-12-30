import { createServer } from 'node:net';
import { defineConfig, devices } from '@playwright/test';

function freePort(): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(String(typeof address === 'object' && address?.port)));
    });
  });
}

// Playwright also loads this file in its workers, which inherit the ports through the environment.
process.env.E2E_STUB_PORT ??= await freePort();
process.env.E2E_SITE_PORT ??= await freePort();
const stubPort = process.env.E2E_STUB_PORT;
const sitePort = process.env.E2E_SITE_PORT;
const stub = `http://127.0.0.1:${stubPort}`;
const site = `http://127.0.0.1:${sitePort}`;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: site,
    // Neither the browser nor the server is on Belgian time.
    timezoneId: 'America/New_York',
    trace: 'retain-on-failure',
  },
  webServer: [
    { command: 'node e2e/irail-stub.ts', url: `${stub}/ready`, env: { PORT: stubPort } },
    {
      command: 'node build',
      url: site,
      env: {
        HOST: '127.0.0.1', PORT: sitePort, ORIGIN: site, IRAIL_BASE_URL: stub, TZ: 'UTC',
      },
    },
  ],
});
