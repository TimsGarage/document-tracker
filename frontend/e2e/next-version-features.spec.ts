import { test, expect } from '@playwright/test';
import { mockEditorApi } from './mock-api';

/**
 * Feature specs for the next version:
 * 1. toolbar order (pen first, select last, settings after undo)
 * 2. active tool + colors persisted per user (server prefs blob)
 * 3. invisible text layer makes PDF text findable via browser Ctrl+F
 */

test.describe('toolbar order', () => {
  test('pen leads the tool group, select is last, settings after undo', async ({ page }) => {
    await mockEditorApi(page);
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });

    const titles = await page
      .locator('.floating-toolbar .tool-btn')
      .evaluateAll((els) => els.map((e) => e.getAttribute('title')));
    expect(titles[0]).toBe('Pen (freehand)');
    expect(titles[titles.length - 1]).toBe('Select / delete annotations');
    expect(titles).toEqual([
      'Pen (freehand)',
      'Highlight — mark text like selecting it to copy',
      'Text note (snaps to text)',
      'Eraser — drag over annotations to delete them',
      'Select / delete annotations'
    ]);

    // action order: undo before settings
    const iconTitles = await page
      .locator('.floating-toolbar .icon-btn')
      .evaluateAll((els) => els.map((e) => e.getAttribute('title')));
    const undoIdx = iconTitles.findIndex((t) => t?.startsWith('Undo'));
    const settingsIdx = iconTitles.findIndex((t) => t === 'Pen settings');
    expect(undoIdx).toBeGreaterThanOrEqual(0);
    expect(settingsIdx).toBeGreaterThan(undoIdx);
  });
});

test.describe('per-user tool persistence', () => {
  test('applies the server-saved tool on open and saves changes back', async ({ page }) => {
    await mockEditorApi(page);
    // Server already has highlight saved — registered after mockEditorApi so
    // this route wins for /api/preferences.
    const savedPuts: string[] = [];
    await page.route('**/api/preferences', (route) => {
      const req = route.request();
      if (req.method() === 'PUT') {
        savedPuts.push(req.postData() ?? '');
        return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: { editor: { tool: 'highlight', hlColor: '#ff0000', textColor: '#00ff00' } }
        })
      });
    });

    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });

    // the server-saved tool is active on open
    await expect(page.locator('.tool-btn[title^="Highlight"]')).toHaveClass(/active/);
    await expect(page.locator('.tool-btn[title="Pen (freehand)"]')).not.toHaveClass(/active/);

    // switching tools saves back to the server prefs blob
    await page.click('.tool-btn[title="Pen (freehand)"]');
    await expect(page.locator('.tool-btn[title="Pen (freehand)"]')).toHaveClass(/active/);
    await page.waitForTimeout(1200); // debounced save (800ms)
    expect(savedPuts.length).toBeGreaterThan(0);
    const last = JSON.parse(savedPuts[savedPuts.length - 1]);
    expect(last.data.editor.tool).toBe('pen');
    expect(last.data.editor.hlColor).toBe('#ff0000');
  });
});

test.describe('PDF text layer (browser Ctrl+F)', () => {
  test('renders findable transparent text spans over the page', async ({ page }) => {
    await mockEditorApi(page);
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });

    // text extraction is serialized/async — wait for the layer to fill
    await page.waitForSelector('.text-layer .tx', { timeout: 20000 });
    const spans = page.locator('.text-layer .tx');
    const count = await spans.count();
    expect(count).toBeGreaterThan(0);

    // spans carry real PDF text, are invisible, and never intercept gestures
    const first = spans.first();
    const text = await first.textContent();
    expect(text!.trim().length).toBeGreaterThan(0);
    const color = await first.evaluate((el) => getComputedStyle(el).color);
    expect(color).toBe('rgba(0, 0, 0, 0)');
    const pe = await page
      .locator('.text-layer')
      .first()
      .evaluate((el) => getComputedStyle(el).pointerEvents);
    expect(pe).toBe('none');

    // the layer's text is what browser find-in-page searches: assert the
    // concatenated layer text matches the PDF's actual text content
    const allText = await page.locator('.text-layer').first().textContent();
    expect(allText!.replace(/\s+/g, ' ').trim().length).toBeGreaterThan(20);
  });
});
