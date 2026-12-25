import { test, expect } from '@playwright/test';
import { mockEditorApi } from './mock-api';

test('settings popover in left-dock mode stays inside the viewport', async ({ page }) => {
  await mockEditorApi(page);
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('/editor/1');
  await page.waitForSelector('.page', { timeout: 15000 });

  // dock the toolbar to the left
  await page.locator('button[title="Dock toolbar left-middle"]').click();
  await expect(page.locator('.tb-anchor')).toHaveClass(/pos-left/);

  // open pen settings
  await page.locator('button[title="Pen settings"]').click();
  const pop = page.locator('.settings-pop');
  await expect(pop).toBeVisible();

  const box = await pop.boundingBox();
  console.log('popover box:', JSON.stringify(box), 'viewport: 768x1024');
  if (!box) throw new Error('no box');
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(768);
  expect(box.y + box.height).toBeLessThanOrEqual(1024);
});
