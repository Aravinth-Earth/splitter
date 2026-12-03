import { test, expect } from '@playwright/test';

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
});
