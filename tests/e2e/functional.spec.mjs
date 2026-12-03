import { test, expect } from '@playwright/test';
import { addExpense, cleanupGroup, createGroup, uniqueGroupName } from './helpers.mjs';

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
      await page.locator('#add-expense').click();
      await expect(page.locator('#expense-panel')).toBeVisible();
      await expect(page.locator('#add-payer')).toBeHidden();
      await page.locator('#expense-cancel').click();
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
