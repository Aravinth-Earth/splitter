import { test, expect } from '@playwright/test';
import {
  addExpense,
  approveGuest,
  cleanupGroup,
  createGroup,
  joinGroupAsGuest,
  uniqueGroupName
} from './helpers.mjs';

const PROD_URL = 'https://expense-splitter.332321.xyz/';

test.describe('ledger tools', () => {
  test.skip(
    (process.env.E2E_BASE_URL || PROD_URL).replace(/\/$/, '') === PROD_URL.replace(/\/$/, ''),
    'Functional checks run against a local or preview URL; set E2E_BASE_URL.'
  );

  test('more than one payer is not offered to a one-person group', async ({ page, request, baseURL }) => {
    const code = await createGroup(page, {
      name: uniqueGroupName('One payer'),
      displayName: 'Asha'
    });

    try {
      await expect(page.locator('#record-payment')).toBeHidden();
      await page.locator('#add-expense').click();
      await expect(page.locator('#expense-panel')).toBeVisible();
      await expect(page.locator('#add-payer')).toBeHidden();
      await page.locator('#expense-cancel').click();
    } finally {
      await cleanupGroup({ page, request, baseURL, code, cleanupState: {} });
    }
  });

  test('the end-group confirmation closes on Escape and returns focus', async ({
    page,
    request,
    baseURL
  }) => {
    const code = await createGroup(page, {
      name: uniqueGroupName('Lifecycle escape'),
      displayName: 'Asha'
    });

    try {
      await page.locator('#end-group').click();
      await expect(page.locator('#lifecycle-confirm')).toBeVisible();
      await page.keyboard.press('Shift+Tab');
      await expect(page.locator('#lifecycle-confirm-button')).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(page.locator('#lifecycle-cancel')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.locator('#lifecycle-confirm')).toBeHidden();
      await expect(page.locator('#end-group')).toBeFocused();
    } finally {
      await cleanupGroup({ page, request, baseURL, code, cleanupState: {} });
    }
  });

  test('a toast does not follow you to the next screen', async ({ page, request, baseURL }) => {
    const code = await createGroup(page, {
      name: uniqueGroupName('Toast reset'),
      displayName: 'Asha'
    });

    try {
      await page.locator('#copy-code').click();
      await expect(page.locator('#toast')).toBeVisible();
      await page.locator('#end-group').click();
      await page.locator('#lifecycle-confirm-button').click();
      await expect(page.locator('#create-panel')).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('#toast')).toBeHidden();
    } finally {
      await cleanupGroup({ page, request, baseURL, code, cleanupState: {} });
    }
  });

  test('a settlement queued offline flushes when the connection returns', async ({
    page,
    browser,
    request,
    baseURL
  }) => {
    const groupName = uniqueGroupName('Offline settle');
    const code = await createGroup(page, { name: groupName, displayName: 'Asha' });
    const guestContext = await browser.newContext();
    const guest = await guestContext.newPage();

    try {
      await joinGroupAsGuest(guest, { code, displayName: 'Balan' });
      await approveGuest(page, 'Balan');
      await expect(guest.locator('#group-name-display')).toHaveText(groupName, { timeout: 20_000 });

      await addExpense(page, { description: 'Dinner', amount: '100.00' });
      await expect(page.locator('#ledger-list')).toContainText('Dinner');
      await expect(page.locator('#toast')).toHaveText('Expense added.');
      await page.locator('#record-payment').click();
      await expect(page.locator('#toast')).toBeHidden();
      await page.locator('#settle-cancel').click();

      await page.context().setOffline(true);
      await expect(page.locator('#connection')).toBeVisible({ timeout: 15_000 });

      await page.locator('#record-payment').click();
      await page.locator('#settlement-panel').getByLabel('From').selectOption({ label: 'Balan' });
      await page.locator('#settlement-panel').getByLabel('To').selectOption({ label: 'Asha' });
      await page.locator('#settle-amount').fill('50.00');
      await page.locator('#settle-save').click();

      await expect(page.locator('#settlement-panel')).toBeHidden({ timeout: 10_000 });
      await expect(page.locator('#toast')).toHaveText('Waiting to sync.');
      const outbox = await page.evaluate(() => localStorage.getItem('splitter:outbox'));
      const itemCount = Object.values(JSON.parse(outbox ?? '{}')).reduce(
        (sum, row) => sum + (Array.isArray(row?.items) ? row.items.length : 0),
        0
      );
      expect(itemCount, 'the offline settlement is in the outbox').toBeGreaterThan(0);

      await page.context().setOffline(false);
      await expect(page.locator('#payment-list')).toContainText('50.00', { timeout: 25_000 });
      await expect(guest.locator('#payment-list')).toContainText('50.00', { timeout: 25_000 });
    } finally {
      await guestContext.close().catch(() => {});
      await page.context().setOffline(false).catch(() => {});
      await cleanupGroup({ page, request, baseURL, code, cleanupState: {} });
    }
  });

  test('the import confirmation takes focus and Escape cancels it', async ({ page, request, baseURL }) => {
    const code = await createGroup(page, {
      name: uniqueGroupName('Import focus'),
      displayName: 'Asha'
    });

    try {
      await addExpense(page, { description: 'Dinner', amount: '100.00' });

      const downloadPromise = page.waitForEvent('download');
      await page.locator('#export-json').click();
      const download = await downloadPromise;
      const file = test.info().outputPath('roundtrip.json');
      await download.saveAs(file);

      await page.setInputFiles('#import-file', file);
      await expect(page.locator('#import-confirm')).toBeVisible();
      await expect(page.locator('#import-confirm-button')).toBeFocused();

      await page.keyboard.press('Escape');
      await expect(page.locator('#import-confirm')).toBeHidden();
      await expect(page.locator('#import-json')).toBeFocused();
    } finally {
      await cleanupGroup({ page, request, baseURL, code, cleanupState: {} });
    }
  });

  test('search filters, an empty result is explicit, and sort is stable', async ({ page, request, baseURL }) => {
    const code = await createGroup(page, {
      name: uniqueGroupName('Ledger tools'),
      displayName: 'Asha'
    });

    try {
      await addExpense(page, { description: 'Dinner', amount: '100.00' });
      await expect(page.locator('#toast')).toHaveText('Expense added.');
      await addExpense(page, { description: 'Cab', amount: '50.00' });
      await expect(page.locator('#ledger-list')).toContainText('Dinner');
      await expect(page.locator('#ledger-list')).toContainText('Cab');

      await page.locator('#ledger-search').fill('cab');
      await expect(page.locator('#ledger-list')).toContainText('Cab');
      await expect(page.locator('#ledger-list')).not.toContainText('Dinner');

      await page.locator('#ledger-search').fill('zzz');
      await expect(page.locator('#ledger-list .expense-row')).toHaveCount(0);
      await expect(page.locator('#ledger-count')).toHaveText('No matches.');

      await page.locator('#ledger-search').fill('');
      await page.locator('#ledger-sort').selectOption('oldest');
      await expect(page.locator('#ledger-list .expense-row h3').first()).toHaveText('Dinner');
      await page.locator('#ledger-sort').selectOption('newest');
      await expect(page.locator('#ledger-list .expense-row h3').first()).toHaveText('Cab');
    } finally {
      await cleanupGroup({ page, request, baseURL, code, cleanupState: {} });
    }
  });
});
