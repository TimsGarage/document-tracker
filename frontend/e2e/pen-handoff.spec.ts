import { test, expect } from '@playwright/test';
import { mockEditorApi } from './mock-api';

test('pen preview hands off to one saved stroke without an intermediate op', async ({ page }) => {
  await mockEditorApi(page);
  await page.goto('/editor/1');
  await page.waitForSelector('.page', { timeout: 15000 });
  const box = await page.locator('.page').first().boundingBox();
  if (!box) throw new Error('no page box');
  const x = box.x + box.width * 0.35;
  const y = box.y + box.height * 0.35;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 80, y + 35, { steps: 12 });
  await page.waitForTimeout(150);

  const overlay = page.locator('.page').first().locator('.overlay');
  await expect(overlay.locator('path.shape')).toHaveCount(0);
  await expect(overlay.locator('path:not(.shape)')).toHaveCount(1);
  const livePath = await overlay.locator('path:not(.shape)').getAttribute('d');
  // Live preview is a cheap polyline since the main-thread freeze fix
  // (samples are buffered per animation frame; the curved outline is only
  // computed for the saved op). It must still track the stroke.
  expect(livePath).toMatch(/^M/);
  expect(livePath).toContain('L');
  expect(livePath).not.toContain('NaN');

  await page.mouse.up();
  await expect(overlay.locator('path.shape')).toHaveCount(1);
  await expect(overlay.locator('path:not(.shape)')).toHaveCount(0);
  const savedPath = overlay.locator('path.shape');
  expect(await savedPath.getAttribute('d')).toContain('Q');
  const length = await savedPath.evaluate((el) => (el as SVGPathElement).getTotalLength());
  expect(length).toBeGreaterThan(0);
});
