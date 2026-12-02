import { test, expect } from '@playwright/test';

const PROD_URL = 'https://expense-splitter.332321.xyz/';

test.describe('local/preview smoke', () => {
  test.skip(
    (process.env.E2E_BASE_URL || PROD_URL).replace(/\/$/, '') === PROD_URL.replace(/\/$/, ''),
    'Local smoke skips the production URL; set E2E_BASE_URL to a preview/local URL.'
  );

  test('loads the create form', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Splitter' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create group', exact: true })).toBeVisible();
    await expect(page.getByLabel('Group name')).toBeVisible();
  });
});
