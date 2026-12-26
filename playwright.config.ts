import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests against the production build.
 *
 * `npm run test:e2e` builds the app, serves it with `vite preview`, and drives
 * it in Chromium at desktop and phone sizes. Set CHROMIUM_PATH to use a
 * browser that is already installed instead of Playwright's own download.
 */
const executablePath = process.env.CHROMIUM_PATH;
const launchOptions = executablePath
  ? { launchOptions: { executablePath, args: ['--no-sandbox', '--headless=new'] } }
  : {};

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL: 'http://localhost:4173', timezoneId: 'Europe/Helsinki' },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, ...launchOptions },
    },
    { name: 'phone', use: { ...devices['Pixel 7'], ...launchOptions } },
  ],
  webServer: {
    command: 'npm run build && npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
