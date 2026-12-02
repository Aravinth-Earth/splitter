import { test, expect } from '@playwright/test';
import {
  addExpense,
  approveGuest,
  cleanupGroup,
  createGroup,
  joinGroupAsGuest,
  recordSettlement,
  sel,
  uniqueGroupName,
} from './helpers.mjs';

test.describe('production @prod', () => {
  test.skip(
    !process.env.E2E_ALLOW_PROD,
    'Production tests only run via test:e2e:prod (set E2E_ALLOW_PROD=1).'
  );

  test('create, collaborate, settle, export, and clean up one group', async ({ browser, baseURL, request }) => {
    test.setTimeout(60_000);

    const cleanupState = {};
    let code;
    let organizer;
    let guest;

    try {
      const context = await browser.newContext();
      organizer = await context.newPage();

      // 1) Create exactly one unique test group. Abort on 429/slot cap.
      const groupName = uniqueGroupName('PW');
      code = await createGroup(organizer, {
        name: groupName,
        displayName: 'Organizer',
        currency: 'INR',
      });

      // 2) Open a second browser context, join with the code, approve as organizer.
      // Done before expense so the split/balances include both members.
      const guestContext = await browser.newContext();
      guest = await guestContext.newPage();
      await joinGroupAsGuest(guest, { code, displayName: 'Guest' });
      await approveGuest(organizer, 'Guest');
      await expect(sel.group.header(guest)).toBeVisible({ timeout: 20_000 });
      await expect(sel.group.name(guest)).toHaveText(groupName, { timeout: 20_000 });

      // 3) Add one expense and assert the ledger and balances.
      await addExpense(organizer, {
        description: 'Test expense',
        amount: '100.00',
      });
      await expect(sel.ledger.list(organizer)).toContainText('Test expense', { timeout: 15_000 });
      await expect(sel.balances.balanceList(organizer)).toBeVisible();
      await expect(sel.balances.transferList(organizer)).toBeVisible();

      // 4) Record one settlement through the real UI.
      await recordSettlement(organizer, {
        from: 'Guest',
        to: 'Organizer',
        amount: '50.00',
      });
      await expect(organizer.locator('#payment-list')).toContainText('50.00', { timeout: 15_000 });

      // 5) Assert live sync on the second context.
      await expect(sel.ledger.list(guest)).toContainText('Test expense', { timeout: 20_000 });
      await expect(guest.locator('#payment-list')).toContainText('50.00', { timeout: 20_000 });

      // 6) Export JSON.
      const downloadPromise = organizer.waitForEvent('download', { timeout: 15_000 });
      await sel.group.exportJson(organizer).click();
      const download = await downloadPromise;
      const suggested = download.suggestedFilename();
      expect(suggested).toMatch(/\.json$/);
      const path = await download.path();
      expect(path).toBeTruthy();
    } finally {
      // Cleanup: organizer ends the test group through the real UI.
      // Derive group id from code using the same normalization/hash as the app.
      // Assert /api/room?room=<groupId> returns 404 after cleanup.
      if (code) {
        await cleanupGroup({
          page: organizer,
          request,
          baseURL: baseURL || 'https://expense-splitter.332321.xyz/',
          code,
          cleanupState,
        });
      } else {
        // No group was created; nothing to clean up.
      }
      // Close contexts/pages best-effort.
      try { await guest?.context().close(); } catch { /* ignore */ }
      try { await organizer?.context().close(); } catch { /* ignore */ }
    }
  });
});
