import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against the real topology: the Worker (wrangler dev, port 8787)
 * serving the built app and the API from one origin. Start it first:
 *   npm run build -w @trek/web && npm run dev -w @trek/worker
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '*.spec.ts',
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.TREK_URL ?? 'http://127.0.0.1:8787',
    ...devices['Pixel 7'],
    viewport: { width: 360, height: 780 },
    // The phones in the tests keep Nepal time, as on the trek, whatever zone the machine running them is in.
    timezoneId: 'Asia/Kathmandu',
    serviceWorkers: 'allow',
    // A pretend microphone, so push-to-talk can be tested without a person speaking.
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
    trace: 'retain-on-failure',
  },
});
