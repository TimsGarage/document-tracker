import { test, expect } from '@playwright/test';
import { mockEditorApi } from './mock-api';

test.describe('toolbar dock toggle', () => {
  test('dock button cycles top -> left -> bottom -> top with an icon at every stop', async ({
    page
  }) => {
    await mockEditorApi(page);
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });

    // starts docked top: button offers "dock left" and shows a real icon
    const dockLeft = page.locator('button[title="Dock toolbar left-middle"]');
    await expect(dockLeft).toBeVisible();
    await expect(dockLeft.locator('svg.app-icon')).toHaveCount(1);

    await dockLeft.click();

    // now docked left: the next stop is the bottom dock
    const dockBottom = page.locator('button[title="Dock toolbar bottom-center"]');
    await expect(dockBottom).toBeVisible();
    await expect(dockBottom.locator('svg.app-icon')).toHaveCount(1);

    const anchor = page.locator('.tb-anchor');
    await expect(anchor).toHaveClass(/pos-left/);

    // in left-dock mode icons and swatches must be horizontally centered,
    // not stuck to the left edge of stretched column children
    const toolBtn = page.locator('.floating-toolbar .tool-btn').first();
    const btnBox = await toolBtn.boundingBox();
    const iconBox = await toolBtn.locator('svg').boundingBox();
    if (!btnBox || !iconBox) throw new Error('missing boxes');
    const btnCenter = btnBox.x + btnBox.width / 2;
    const iconCenter = iconBox.x + iconBox.width / 2;
    expect(Math.abs(btnCenter - iconCenter)).toBeLessThan(4);

    const swatch = page.locator('.floating-toolbar .swatch').first();
    if (await swatch.count()) {
      const group = page.locator('.floating-toolbar .tool-group').first();
      const groupBox = await group.boundingBox();
      const swBox = await swatch.boundingBox();
      if (groupBox && swBox) {
        const gCenter = groupBox.x + groupBox.width / 2;
        const sCenter = swBox.x + swBox.width / 2;
        expect(Math.abs(gCenter - sCenter)).toBeLessThan(4);
      }
    }

    // left -> bottom
    await dockBottom.click();
    const dockTop = page.locator('button[title="Dock toolbar top-center"]');
    await expect(dockTop).toBeVisible();
    await expect(dockTop.locator('svg.app-icon')).toHaveCount(1);
    await expect(anchor).toHaveClass(/pos-bottom/);

    // bottom -> top
    await dockTop.click();
    await expect(anchor).toHaveClass(/pos-top/);
    await expect(page.locator('button[title="Dock toolbar left-middle"]')).toBeVisible();
  });

  test('top dock stays below the header', async ({ page }) => {
    await mockEditorApi(page);
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });

    const header = await page.locator('.app-header').boundingBox();
    const toolbar = await page.locator('.tb-anchor.pos-top').boundingBox();
    if (!header || !toolbar) throw new Error('missing header or toolbar geometry');
    console.log('header/toolbar geometry', { header, toolbar });
    expect(toolbar.y).toBeGreaterThanOrEqual(header.y + header.height);
  });

  test('toolbar position is saved per user and restored', async ({ page }) => {
    let savedToolbar = { mode: 'top', x: 0, y: 0 };
    await mockEditorApi(page);
    await page.route('**/api/preferences', async (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { toolbar: savedToolbar } })
        });
      }
      const body = route.request().postDataJSON();
      savedToolbar = body.data.toolbar;
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });
    await page.locator('button[title="Dock toolbar left-middle"]').click();
    await expect(page.locator('.tb-anchor')).toHaveClass(/pos-left/);
    await expect.poll(() => savedToolbar.mode).toBe('left');
    await page.evaluate(() => localStorage.removeItem('documentos.toolbar'));
    await page.reload();
    await page.waitForSelector('.page', { timeout: 15000 });
    await expect(page.locator('.tb-anchor')).toHaveClass(/pos-left/);
  });
});
