import { expect } from '@playwright/test';
import { groupIdFromCode as deriveGroupId } from '../../public/crypto.js';

export { deriveGroupId };

// Centralized, accessible-first selectors. Keep UI coupling here so spec files
// survive layout/text churn in other lanes.
export const sel = {
  create: {
    name: (page) => page.locator('#create-panel').getByLabel('Group name'),
    currency: (page) => page.locator('#create-panel').getByLabel('Currency'),
    displayName: (page) => page.locator('#create-panel').getByLabel('Your name'),
    submit: (page) => page.getByRole('button', { name: 'Create group', exact: true }),
    formError: (page) => page.locator('#form-error'),
  },
  join: {
    show: (page) => page.getByRole('button', { name: 'Have a code? Join a group' }),
    code: (page) => page.locator('#join-panel').getByLabel('Group code'),
    name: (page) => page.locator('#join-panel').getByLabel('Your name'),
    submit: (page) => page.getByRole('button', { name: 'Ask to join', exact: true }),
    error: (page) => page.locator('#join-error'),
  },
  waiting: {
    panel: (page) => page.locator('#waiting-panel'),
    title: (page) => page.getByRole('heading', { name: 'Waiting for the organizer' }),
  },
  group: {
    header: (page) => page.locator('#group-header'),
    name: (page) => page.locator('#group-name-display'),
    code: (page) => page.locator('#group-code'),
    addExpense: (page) => page.getByRole('button', { name: 'Add expense', exact: true }),
    addFirstExpense: (page) => page.getByRole('button', { name: 'Add the first expense', exact: true }),
    recordPayment: (page) => page.getByRole('button', { name: 'Record a payment', exact: true }),
    exportJson: (page) => page.getByRole('button', { name: 'Export JSON', exact: true }),
    endGroup: (page) => page.getByRole('button', { name: 'End group…', exact: true }),
    leaveGroup: (page) => page.getByRole('button', { name: 'Leave group…', exact: true }),
  },
  lifecycle: {
    confirm: (page) => page.locator('#lifecycle-confirm'),
    confirmButton: (page) => page.locator('#lifecycle-confirm-button'),
    cancelButton: (page) => page.locator('#lifecycle-cancel'),
  },
  roster: {
    pending: (page) => page.locator('#roster-pending'),
    letIn: (page, name) => {
      const row = page.locator('#roster-pending li').filter({ hasText: name });
      return row.getByRole('button', { name: 'Let in', exact: true });
    },
  },
  expense: {
    panel: (page) => page.locator('#expense-panel'),
    description: (page) => page.locator('#expense-panel').getByLabel('Description'),
    amount: (page) => page.locator('#expense-panel').getByLabel(/^Amount/),
    payer: (page) => page.locator('#expense-panel').getByLabel('Paid by'),
    save: (page) => page.locator('#expense-save'),
    cancel: (page) => page.locator('#expense-cancel'),
  },
  settlement: {
    panel: (page) => page.locator('#settlement-panel'),
    from: (page) => page.locator('#settlement-panel').getByLabel('From'),
    to: (page) => page.locator('#settlement-panel').getByLabel('To'),
    amount: (page) => page.locator('#settlement-panel').getByLabel('Amount'),
    save: (page) => page.locator('#settle-save'),
    cancel: (page) => page.locator('#settle-cancel'),
  },
  ledger: {
    list: (page) => page.locator('#ledger-list'),
  },
  balances: {
    balanceList: (page) => page.locator('#balance-list'),
    transferList: (page) => page.locator('#transfer-list'),
  },
};

export function uniqueGroupName(prefix = 'E2E') {
  // Unique per run; never includes secrets. Random suffix avoids collisions.
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix} ${Date.now().toString(36)} ${rand}`;
}

export async function abortOnQuota(response) {
  if (response.status() !== 429) return;
  let body = '';
  try {
    body = await response.text();
  } catch {
    // ignore
  }
  const slotCap = /slot/i.test(body) || /limit/i.test(body) || body.includes('25');
  throw new Error(
    slotCap
      ? 'ABORT: group slot cap reached (429). Do not retry or create more groups.'
      : 'ABORT: create returned 429. Do not retry or create more groups.'
  );
}

export async function createGroup(page, { name, displayName, currency = 'INR' }) {
  await page.goto('/');
  await sel.create.name(page).fill(name);
  await sel.create.currency(page).selectOption(currency);
  await sel.create.displayName(page).fill(displayName);

  const createResponsePromise = page.waitForResponse(
    (resp) => resp.url().includes('/api/create') && resp.request().method() === 'POST',
    { timeout: 30_000 }
  );
  await sel.create.submit(page).click();
  const response = await createResponsePromise;
  await abortOnQuota(response);
  expect(response.ok(), 'group create should succeed').toBeTruthy();

  await expect(sel.group.header(page)).toBeVisible({ timeout: 30_000 });
  await expect(sel.group.name(page)).toHaveText(name);

  const codeText = (await sel.group.code(page).textContent()) || '';
  const code = codeText.replace(/\s+/g, '').trim();
  const bare = code.replace(/-/g, '');
  expect(bare).toMatch(/^[0-9A-HJKMNPQRSTVWXYZ]{16}$|^[0-9A-HJKMNPQRSTVWXYZ]{20}$/);
  return code;
}

export async function addExpense(page, { description, amount, payerName }) {
  // Use the visible add-expense action; empty-ledger has a separate CTA.
  const add = sel.group.addExpense(page);
  const addFirst = sel.group.addFirstExpense(page);
  if (await add.isVisible().catch(() => false)) {
    await add.click();
  } else {
    await addFirst.click();
  }
  await expect(sel.expense.panel(page)).toBeVisible();
  await sel.expense.description(page).fill(description);
  await sel.expense.amount(page).fill(amount);
  if (payerName) {
    await sel.expense.payer(page).selectOption({ label: payerName });
  }
  await sel.expense.save(page).click();
  await expect(sel.expense.panel(page)).toBeHidden({ timeout: 15_000 });
}

export async function recordSettlement(page, { from, to, amount }) {
  await sel.group.recordPayment(page).click();
  await expect(sel.settlement.panel(page)).toBeVisible();
  if (from) await sel.settlement.from(page).selectOption({ label: from });
  if (to) await sel.settlement.to(page).selectOption({ label: to });
  await sel.settlement.amount(page).fill(amount);
  await sel.settlement.save(page).click();
  await expect(sel.settlement.panel(page)).toBeHidden({ timeout: 15_000 });
}

export async function joinGroupAsGuest(guestPage, { code, displayName }) {
  await guestPage.goto('/');
  await sel.join.show(guestPage).click();
  await sel.join.code(guestPage).fill(code);
  await sel.join.name(guestPage).fill(displayName);
  await sel.join.submit(guestPage).click();
  await expect(sel.waiting.panel(guestPage)).toBeVisible({ timeout: 15_000 });
}

export async function approveGuest(organizerPage, guestName) {
  await expect(sel.roster.pending(organizerPage)).toContainText(guestName, { timeout: 15_000 });
  await sel.roster.letIn(organizerPage, guestName).click();
}

export async function endGroupViaUI(page) {
  // If a previous step already ended the group, there is nothing left to clean up.
  if (await sel.create.submit(page).isVisible().catch(() => false)) return;

  const endButton = sel.group.endGroup(page);
  if (!(await endButton.isVisible().catch(() => false))) {
    // A failed step may have left the page on another view. Reload once; the stored seat
    // resumes the group so the organizer can still end it through the real UI.
    await page.reload();
    await expect(sel.group.header(page)).toBeVisible({ timeout: 20_000 });
  }
  await expect(endButton).toBeVisible({ timeout: 10_000 });
  await endButton.click();
  await expect(sel.lifecycle.confirm(page)).toBeVisible();
  // The confirm button text is "End group" per app.js.
  await sel.lifecycle.confirmButton(page).click();
  // After ending, the app navigates back to create/landing state.
  await expect(sel.create.submit(page)).toBeVisible({ timeout: 20_000 });
}

export async function assertRoomGone(request, baseURL, groupId) {
  const url = new URL('/api/room', baseURL);
  url.searchParams.set('room', groupId);
  const response = await request.get(url.toString());
  expect(response.status(), 'room should be gone after cleanup').toBe(404);
}

/**
 * End the group from a fresh page in the same browser context.
 *
 * The organizer's seat lives in localStorage; only the code is tab-scoped. Writing the code back
 * into this new tab's sessionStorage before the page boots lets the stored seat resume the group,
 * so cleanup does not depend on the original page still being healthy. It never creates a member
 * or a second group.
 */
async function endGroupFromFreshPage(page, code, groupId) {
  const fresh = await page.context().newPage();
  try {
    await fresh.addInitScript(
      ({ id, value }) => {
        try {
          sessionStorage.setItem('splitter:codes', JSON.stringify({ [id]: value }));
        } catch {
          /* a storage that refuses still falls through to the operator path */
        }
      },
      { id: groupId, value: code }
    );
    await fresh.goto('/');
    await expect(sel.group.header(fresh)).toBeVisible({ timeout: 20_000 });
    await endGroupViaUI(fresh);
  } finally {
    await fresh.close().catch(() => {});
  }
}

export async function cleanupGroup({ page, request, baseURL, code, cleanupState }) {
  // Derive the id first: the fresh-page fallback and the room assertion both need it.
  let groupId;
  try {
    groupId = await deriveGroupId(code);
  } catch (err) {
    cleanupState.idError = err instanceof Error ? err.message : String(err);
  }

  // Attempt UI cleanup first. Never log code/groupId.
  try {
    if (page && !page.isClosed()) {
      // If a dialog/sheet is blocking, try to get back to group header.
      await endGroupViaUI(page);
      cleanupState.uiEnded = true;
    }
  } catch (err) {
    cleanupState.uiError = err instanceof Error ? err.message : String(err);
  }

  // The page may have crashed or navigated away. A fresh tab in the same context can still
  // resume the stored organizer seat from the code, without creating another group.
  if (!cleanupState.uiEnded && page && !page.isClosed() && groupId) {
    try {
      await endGroupFromFreshPage(page, code, groupId);
      cleanupState.uiEnded = true;
      cleanupState.freshPageEnded = true;
    } catch (err) {
      cleanupState.freshPageError = err instanceof Error ? err.message : String(err);
    }
  }

  if (groupId) {
    try {
      await assertRoomGone(request, baseURL, groupId);
      cleanupState.roomGone = true;
      return;
    } catch (err) {
      cleanupState.roomCheckError = err instanceof Error ? err.message : String(err);
    }

    // Optional operator fallback only if OPERATOR_TOKEN is set.
    const token = process.env.OPERATOR_TOKEN;
    if (token) {
      try {
        const destroyUrl = new URL('/api/destroy', baseURL);
        const resp = await request.post(destroyUrl.toString(), {
          headers: { authorization: `Bearer ${token}` },
          data: { groupId },
        });
        cleanupState.operatorDestroyStatus = resp.status();
        if (resp.ok()) {
          await assertRoomGone(request, baseURL, groupId);
          cleanupState.roomGone = true;
          return;
        }
      } catch (err) {
        cleanupState.operatorError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  // If cleanup cannot be proven, fail loudly without leaking secrets.
  const reasons = [];
  if (cleanupState.uiError) reasons.push(`ui cleanup failed: ${cleanupState.uiError}`);
  if (cleanupState.idError) reasons.push(`group id derivation failed: ${cleanupState.idError}`);
  if (cleanupState.roomCheckError) reasons.push(`room check failed: ${cleanupState.roomCheckError}`);
  if (cleanupState.operatorDestroyStatus !== undefined) {
    reasons.push(`operator destroy status: ${cleanupState.operatorDestroyStatus}`);
  }
  if (cleanupState.operatorError) reasons.push(`operator destroy failed: ${cleanupState.operatorError}`);
  throw new Error(
    `CLEANUP NOT PROVEN. A test group may still consume a Registry slot. ${reasons.join('; ')}`
  );
}
