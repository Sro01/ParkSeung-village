import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.E2E_PORT ?? 5180);
const baseURL = `http://localhost:${port}`;

const phoneLandscape = {
  viewport: { width: 844, height: 390 },
  hasTouch: true,
  isMobile: true,
};

export default defineConfig({
  testDir: './e2e',
  outputDir: './node_modules/.e2e-results',
  reporter: 'list',
  use: { baseURL, trace: 'retain-on-failure', headless: true },
  projects: [
    { name: 'chromium-phone', use: {
        ...devices['Desktop Chrome'],
        ...phoneLandscape,
        launchOptions: { args: ['--mute-audio'] },
      },
    },
    { name: 'webkit-phone', use: { ...devices['Desktop Safari'], ...phoneLandscape } },
  ],
  webServer: {
    command: `pnpm exec vite --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
