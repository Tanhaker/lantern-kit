import { defineConfig } from '@playwright/test';

import { PORTS } from './browser/servers';

/**
 * Real-browser exploration for the offline-save-fix spec.
 * No sync server is started: `/api` requests fail fast through the Vite
 * proxy (nothing listens on 8787), which is the "no signal" baseline.
 * Named `*.spec.ts` so the root `vitest --run` (`**\/*.test.ts`) ignores it.
 */
const root = '../..';
const app = (name: 'shelter' | 'survey'): string => `@lantern-kit/app-${name}`;

const preview = (name: 'shelter' | 'survey', port: number, host: string) => ({
  command: `npm run build -w ${app(name)} && npm run preview -w ${app(name)} -- --host ${host} --port ${port} --strictPort`,
  url: `http://127.0.0.1:${port}`,
  cwd: root,
  reuseExistingServer: true,
  timeout: 240_000,
});

const dev = (name: 'shelter' | 'survey', port: number) => ({
  command: `npm run dev -w ${app(name)} -- --host 127.0.0.1 --port ${port} --strictPort`,
  url: `http://127.0.0.1:${port}`,
  cwd: root,
  reuseExistingServer: true,
  timeout: 120_000,
});

export default defineConfig({
  testDir: './browser',
  testMatch: '**/*.spec.ts',
  timeout: 90_000,
  expect: { timeout: 5_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { browserName: 'chromium', headless: true },
  webServer: [
    // Shelter preview binds all interfaces so the LAN address is reachable.
    preview('shelter', PORTS.shelterPreview, '0.0.0.0'),
    preview('survey', PORTS.surveyPreview, '127.0.0.1'),
    dev('shelter', PORTS.shelterDev),
    dev('survey', PORTS.surveyDev),
  ],
});
