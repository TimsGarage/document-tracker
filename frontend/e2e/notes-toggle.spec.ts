import { test, expect } from '@playwright/test';
import { mockEditorApi } from './mock-api';

test.describe('notes toggle', () => {
  test('note toggle buttons are visible on touch devices (iPad)', async ({ page }, testInfo) => {
    // Only meaningful on coarse-pointer projects (iPad)
    if (testInfo.project.name !== 'ipad') test.skip();

    await mockEditorApi(page);
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });
    await page.waitForTimeout(1000);

    const toggle = page.locator('.note-toggle.left').first();
    await expect(toggle).toBeVisible();

    // On coarse pointers, opacity must be 1 (not hover-dependent)
    const opacity = await toggle.evaluate((el) => getComputedStyle(el).opacity);
    expect(opacity).toBe('1');

    // Stitch margin controls retain a 44px touch target.
    const box = await toggle.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
  });

  test('tapping note toggle opens the left notes strip', async ({ page }) => {
    await mockEditorApi(page);
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });
    await page.waitForTimeout(1000);

    const toggle = page.locator('.note-toggle.left').first();
    await toggle.tap();

    // The left note strip should appear
    const strip = page.locator('.note-strip.left').first();
    await expect(strip).toBeVisible({ timeout: 3000 });
  });

  test('tapping note toggle again closes the strip', async ({ page }) => {
    await mockEditorApi(page);
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });
    await page.waitForTimeout(1000);

    const toggle = page.locator('.note-toggle.left').first();
    await toggle.tap();
    await expect(page.locator('.note-strip.left').first()).toBeVisible({ timeout: 3000 });

    await toggle.tap();
    await expect(page.locator('.note-strip.left').first()).not.toBeVisible({ timeout: 3000 });
  });

  test('tapping right note toggle opens the right strip', async ({ page }) => {
    await mockEditorApi(page);
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });
    await page.waitForTimeout(1000);

    const toggle = page.locator('.note-toggle.right').first();
    await toggle.tap();

    const strip = page.locator('.note-strip.right').first();
    await expect(strip).toBeVisible({ timeout: 3000 });
  });

  test('note toggle tap does not trigger drawing or panning', async ({ page }) => {
    await mockEditorApi(page);
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });
    await page.waitForTimeout(1000);

    // Record scroll position before tap
    const scrollBefore = await page.evaluate(() => {
      const el = document.querySelector('.canvas-scroll') as HTMLElement;
      return el?.scrollTop ?? 0;
    });

    const toggle = page.locator('.note-toggle.left').first();
    await toggle.tap();
    await page.waitForTimeout(500);

    // Scroll should not have changed (tap was not interpreted as a pan)
    const scrollAfter = await page.evaluate(() => {
      const el = document.querySelector('.canvas-scroll') as HTMLElement;
      return el?.scrollTop ?? 0;
    });
    expect(Math.abs(scrollAfter - scrollBefore)).toBeLessThan(50);

    // Strip should be open
    await expect(page.locator('.note-strip.left').first()).toBeVisible({ timeout: 3000 });
  });

  test('keyboard activation (Enter) toggles notes strip', async ({ page }) => {
    await mockEditorApi(page);
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });
    await page.waitForTimeout(1000);

    const toggle = page.locator('.note-toggle.left').first();
    await toggle.focus();
    await page.keyboard.press('Enter');

    await expect(page.locator('.note-strip.left').first()).toBeVisible({ timeout: 3000 });

    await page.keyboard.press('Enter');
    await expect(page.locator('.note-strip.left').first()).not.toBeVisible({ timeout: 3000 });
  });

  test('right-click does not toggle notes strip', async ({ page }) => {
    await mockEditorApi(page);
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });
    await page.waitForTimeout(1000);

    const toggle = page.locator('.note-toggle.left').first();
    await toggle.click({ button: 'right' });
    await page.waitForTimeout(300);

    await expect(page.locator('.note-strip.left').first()).not.toBeVisible();
  });
});
