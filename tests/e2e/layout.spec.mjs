import { test, expect } from '@playwright/test';
import { cleanupGroup, createGroup, uniqueGroupName } from './helpers.mjs';

const PROD_URL = 'https://expense-splitter.332321.xyz/';

test.describe('sheet layout', () => {
  test.skip(
    (process.env.E2E_BASE_URL || PROD_URL).replace(/\/$/, '') === PROD_URL.replace(/\/$/, ''),
    'Layout checks run against a local or preview URL; set E2E_BASE_URL.'
  );

  for (const [width, height] of [
    [1280, 900],
    [1024, 768],
    [768, 900],
    [648, 573],
    [390, 844]
  ]) {
    test(`the expense sheet stays inside ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/');

      // No group is needed: the sheet is a fixed dialog and the layout is the subject.
      await page.evaluate(() => {
        document.getElementById('expense-panel').hidden = false;
      });

      const box = await page.locator('#expense-panel').boundingBox();
      expect(box).toBeTruthy();
      expect(box.x, 'left edge').toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, 'right edge').toBeLessThanOrEqual(width + 1);
      expect(box.y, 'top edge').toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, 'bottom edge').toBeLessThanOrEqual(height + 1);
    });
  }

  test('text links meet the 24px target floor', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    const small = await page.evaluate(() =>
      [...document.querySelectorAll('a[href]')]
        .filter((link) => {
          const style = getComputedStyle(link);
          const rect = link.getBoundingClientRect();
          return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
        })
        .map((link) => ({
          text: link.textContent.trim().slice(0, 40),
          height: link.getBoundingClientRect().height
        }))
        .filter((link) => link.height < 24)
    );

    expect(small, JSON.stringify(small)).toEqual([]);
    expect(
      await page.evaluate(() => getComputedStyle(document.getElementById('toast')).pointerEvents),
      'a status toast never takes a tap'
    ).toBe('none');
  });

  test('a sheet locks the page and reopens at the top', async ({ page, request, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const code = await createGroup(page, {
      name: uniqueGroupName('Layout lock'),
      displayName: 'Asha'
    });

    try {
      await page.locator('#add-expense').click();
      await expect(page.locator('#expense-panel')).toBeVisible();
      expect(
        await page.evaluate(() => getComputedStyle(document.body).overflow),
        'the page behind a sheet does not scroll'
      ).toBe('hidden');

      await page.evaluate(() => {
        document.getElementById('expense-panel').scrollTop = 200;
      });
      await page.locator('#expense-cancel').click();
      expect(await page.evaluate(() => getComputedStyle(document.body).overflow)).not.toBe('hidden');

      await page.locator('#add-expense').click();
      expect(
        await page.evaluate(() => document.getElementById('expense-panel').scrollTop),
        'a reopened sheet starts at its first field'
      ).toBe(0);
      await page.locator('#expense-cancel').click();
    } finally {
      await cleanupGroup({ page, request, baseURL, code, cleanupState: {} });
    }
  });
});
