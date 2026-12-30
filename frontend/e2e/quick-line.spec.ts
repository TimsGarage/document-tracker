import { test, expect } from '@playwright/test';
import { mockEditorApi } from './mock-api';

test('quick flick reaches the release point with round caps', async ({ page }) => {
  await mockEditorApi(page);
  await page.goto('/editor/1');
  await page.waitForSelector('.page', { timeout: 15000 });
  const box = await page.locator('.page').first().boundingBox();
  if (!box) throw new Error('no page box');
  const x = box.x + 100;
  const y = box.y + 100;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 250, y + 80, { steps: 2 });
  const overlay = page.locator('.page').first().locator('.overlay');
  const live = overlay.locator('path:not(.shape)');
  const liveD = await live.getAttribute('d');
  // Live preview is a polyline since the main-thread freeze fix (was a
  // curved outline); it must still be drawn with round caps.
  expect(liveD).toMatch(/^M/);
  expect(liveD).toContain('L');
  expect(liveD).not.toContain('NaN');
  expect(await live.getAttribute('stroke-linecap')).toBe('round');
  await page.mouse.up();
  const saved = overlay.locator('path.shape');
  await expect(saved).toHaveCount(1);
  const d = await saved.getAttribute('d');
  expect(d).toContain('Q');
  expect(d).toContain('A');
  expect(d).toMatch(/Z$/);
  expect(d).not.toContain('NaN');
  const bounds = await saved.boundingBox();
  if (!bounds) throw new Error('no saved path bounds');
  expect(bounds.x).toBeGreaterThan(x - 5);
  expect(bounds.x).toBeLessThan(x + 5);
  expect(bounds.x + bounds.width).toBeGreaterThan(x + 245);
  expect(bounds.x + bounds.width).toBeLessThan(x + 260);
  expect(bounds.y + bounds.height).toBeGreaterThan(y + 75);
});
