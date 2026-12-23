import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.E2E_PORT ?? 5180);
const baseURL = `http://localhost:${port}`;
// 방·마을 e2e(lobby.spec)가 붙는 실제 서버. DB는 임시 경로라 저장소를 건드리지 않는다
const serverPort = Number(process.env.E2E_SERVER_PORT ?? 2571);
const serverURL = `http://localhost:${serverPort}`;

const phoneLandscape = {
  viewport: { width: 844, height: 390 },
  hasTouch: true,
  isMobile: true,
};

export default defineConfig({
  testDir: './e2e',
  outputDir: './node_modules/.e2e-results',
  reporter: 'list',
  // 3D 화면 여러 개를 동시에 그리면 걷기가 제시간에 못 닿아 흔들린다
  workers: 2,
  use: { baseURL, trace: 'retain-on-failure', headless: true },
  projects: [
    {
      name: 'chromium-phone',
      use: {
        ...devices['Desktop Chrome'],
        ...phoneLandscape,
        launchOptions: { args: ['--mute-audio'] },
      },
    },
    { name: 'webkit-phone', use: { ...devices['Desktop Safari'], ...phoneLandscape } },
  ],
  webServer: [
    {
      command: `pnpm exec vite --port ${port} --strictPort`,
      url: baseURL,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { VITE_SERVER_URL: serverURL, VITE_CACHE_DIR: `node_modules/.vite-e2e-${port}` },
    },
    {
      command: 'pnpm --filter @psv/server exec tsx src/index.ts',
      url: `${serverURL}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        PORT: String(serverPort),
        DB_PATH: join(tmpdir(), `psv-e2e-${serverPort}`, 'e2e.sqlite'),
      },
    },
  ],
});
