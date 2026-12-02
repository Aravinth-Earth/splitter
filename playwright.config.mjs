import { defineConfig, devices } from '@playwright/test';
import { existsSync } from 'node:fs';

// Use the VM's cached browsers when the worktree has no local Playwright install.
// Do not download browsers unless necessary.
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && existsSync('/home/builder/.cache/ms-playwright')) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = '/home/builder/.cache/ms-playwright';
}

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  retries: 0,
  workers: 1,
  fullyParallel: false,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL || 'https://expense-splitter.332321.xyz/',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
