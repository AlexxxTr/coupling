import { createServer, type AddressInfo } from 'node:net';
import { defineConfig, devices } from '@playwright/test';

function freePort(): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);

    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(String(port)));
    });
  });
}

// Playwright also loads this file in its workers, which inherit the ports through the environment.
process.env.E2E_STUB_PORT ??= await freePort();
process.env.E2E_SITE_PORT ??= await freePort();
const stubPort = process.env.E2E_STUB_PORT;
const sitePort = process.env.E2E_SITE_PORT;
const stubUrl = `http://127.0.0.1:${stubPort}`;
const siteUrl = `http://127.0.0.1:${sitePort}`;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: siteUrl,
    // Neither the browser nor the server is on Belgian time.
    timezoneId: 'America/New_York',
    trace: 'retain-on-failure',
  },
  webServer: [
    { command: 'node e2e/irail-stub.ts', url: `${stubUrl}/ready`, env: { PORT: stubPort } },
    {
      command: 'node build',
      url: siteUrl,
      env: {
        HOST: '127.0.0.1', PORT: sitePort, ORIGIN: siteUrl, IRAIL_BASE_URL: stubUrl, TZ: 'UTC',
      },
    },
  ],
});
