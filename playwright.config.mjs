import { chromium, defineConfig, devices } from '@playwright/test';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Use the VM's cached browsers when the worktree has no local Playwright install, and a system
// Chromium when Playwright's pinned revision is absent. Never download a browser just to list or
// run these tests. PLAYWRIGHT_BROWSERS_PATH still wins when a caller sets it.
if (!process.env.PLAYWRIGHT_BROWSERS_PATH) {
  for (const candidate of ['/home/builder/.cache/ms-playwright', '/home/cawax/.cache/ms-playwright']) {
    if (existsSync(candidate)) {
      process.env.PLAYWRIGHT_BROWSERS_PATH = candidate;
      break;
    }
  }
}

/** A Chromium that exists, or undefined to let Playwright use its own pinned build. */
function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;

  // The pinned build first: if it is present, do not second-guess Playwright.
  try {
    const pinned = chromium.executablePath();
    if (pinned && existsSync(pinned)) return undefined;
  } catch {
    /* no pinned build; fall through */
  }

  // A cached full Chromium is better than the system package: the system Chromium in this
  // environment cannot save blob downloads, which the export round-trip needs.
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (root && existsSync(root)) {
    for (const directory of readdirSync(root).filter((name) => name.startsWith('chromium-'))) {
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome']) {
        const path = join(root, directory, sub);
        if (existsSync(path)) return path;
      }
    }
  }

  for (const path of ['/usr/bin/chromium-browser', '/usr/bin/chromium', '/snap/bin/chromium']) {
    if (existsSync(path)) return path;
  }
  return undefined;
}

const executablePath = findChromium();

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
    launchOptions: executablePath ? { executablePath, args: ['--no-sandbox'] } : {},
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
