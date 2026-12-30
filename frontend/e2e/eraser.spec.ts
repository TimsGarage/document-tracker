import { test, expect } from '@playwright/test';
import { mockEditorApi } from './mock-api';

test.describe('eraser tool', () => {
  test('shows size presets when active and a preview circle that scales with them', async ({
    page
  }) => {
    await mockEditorApi(page);
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });
    await page.waitForTimeout(500);

    // select the eraser tool
    await page.locator('button[title^="Eraser"]').click();

    // contextual eraser size presets appear in the toolbar
    const presets = page.locator('.floating-toolbar .width-preset');
    await expect(presets).toHaveCount(4);

    // move the mouse over the page -> preview circle appears
    const box = await page.locator('.page').first().boundingBox();
    if (!box) throw new Error('no page box');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const circle = page.locator('.eraser-cursor').first();
    await expect(circle).toBeVisible();

    // default size (6pt) -> some diameter; pick the largest preset -> bigger circle
    const before = await circle.evaluate((el) => (el as HTMLElement).style.width);
    await presets.nth(3).click(); // 24pt
    await page.mouse.move(box.x + box.width / 2 + 5, box.y + box.height / 2 + 5);
    const after = await circle.evaluate((el) => (el as HTMLElement).style.width);
    expect(parseFloat(after)).toBeGreaterThan(parseFloat(before));

    // switching to pen hides the eraser presets and shows color swatches
    await page.locator('button[title="Pen (freehand)"]').click();
    await expect(page.locator('.floating-toolbar .width-preset')).toHaveCount(0);
    await expect(page.locator('.floating-toolbar .swatch')).toHaveCount(4);
    await expect(page.locator('.eraser-cursor')).toHaveCount(0);
  });

  test('pen width presets live in the settings popover', async ({ page }) => {
    await mockEditorApi(page);
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });

    // no width presets in the toolbar row for the pen (they moved to the popover)
    await expect(page.locator('.floating-toolbar .width-preset')).toHaveCount(0);

    await page.locator('button[title="Pen settings"]').click();
    const pop = page.locator('.settings-pop');
    await expect(pop).toBeVisible();
    await expect(pop.locator('.width-preset')).toHaveCount(4);
    await expect(pop.locator('.tip-btn')).toHaveCount(3);

    // picking a width updates the pref and the readout
    await pop.locator('.width-preset').nth(2).click();
    await expect(pop.locator('.row-value').first()).toContainText('2pt');
  });
});
