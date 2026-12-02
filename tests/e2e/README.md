# E2E tests (Playwright)

## Scope

Playwright end-to-end tests for Splitter v2. The harness uses `@playwright/test` with Chromium only.

## Config

Defined in `playwright.config.mjs`:

- `testDir`: `tests/e2e`
- `baseURL`: `process.env.E2E_BASE_URL || 'https://expense-splitter.332321.xyz/'`
- `timeout`: 60s
- `retries`: 0
- `workers`: 1
- `trace`: `on-first-retry`
- `screenshot`: `only-on-failure`
- `video`: `off`
- Project: `chromium` (`Desktop Chrome` device settings)

If `PLAYWRIGHT_BROWSERS_PATH` is not set and `/home/builder/.cache/ms-playwright` exists, the config uses that cache to avoid unnecessary browser downloads.

## Running

Validate the test list (does not require browsers):

```bash
npx playwright test --list
```

Local/preview smoke (skips when base URL is production default):

```bash
E2E_BASE_URL=https://<preview-or-local-url>/ npm run test:e2e
```

Production (explicit only):

```bash
npm run test:e2e:prod
```

`test:e2e:prod` sets `E2E_ALLOW_PROD=1` and runs `tests/e2e/prod.spec.mjs`. Production tests should be run **once per deploy, not in a loop**, because each group consumes a Registry slot until ended.

## Production cleanup protocol

The production spec is quota-safe:

1. Creates **exactly one unique test group** per run. It never touches existing groups.
2. Aborts immediately if group creation returns `429` or the slot-cap/limit response. It does not retry and does not create a second group.
3. Exercises the real UI: create group, join/approve a second browser context, add expense, assert ledger/balances, record settlement, assert live sync, export JSON.
4. Cleanup runs in `finally`:
   - Organizer ends the test group through the real UI.
   - The group id is derived from the group code in Node using the same normalization/hash as the app (`public/crypto.js`, `groupIdFromCode`).
   - The test asserts `GET /api/room?room=<groupId>` returns `404` after cleanup.
5. If UI cleanup fails, the test may attempt the operator `/api/destroy` route **only** when `process.env.OPERATOR_TOKEN` is set. The token is never logged.
6. The test never logs the group code or group id. If cleanup cannot be proven, the test fails loudly.

## Files

- `playwright.config.mjs` - Playwright config
- `tests/e2e/helpers.mjs` - centralized accessible selectors and cleanup helpers
- `tests/e2e/prod.spec.mjs` - production quota-safe flow (`@prod`)
- `tests/e2e/local.spec.mjs` - optional local/preview smoke
