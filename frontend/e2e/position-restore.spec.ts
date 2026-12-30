import { test, expect } from '@playwright/test';
import { mockEditorApi } from './mock-api';

test.describe('position restore', () => {
  test('restores saved scroll position on open', async ({ page }) => {
    const api = await mockEditorApi(page, {
      initialPosition: { scrollTop: 2000, scrollLeft: 0, zoom: 1.4 }
    });

    await page.goto('/editor/1');
    // wait for the document to load and restore to complete
    await page.waitForSelector('.page', { timeout: 15000 });
    // give applyViewState time to settle (double rAF + retries)
    await page.waitForTimeout(2000);

    const scrollTop = await page.evaluate(() => {
      const el = document.querySelector('.canvas-scroll') as HTMLElement;
      return el?.scrollTop ?? -1;
    });
    expect(scrollTop).toBeGreaterThan(1500);
  });

  test('saves position after scrolling and idle delay', async ({ page }) => {
    const api = await mockEditorApi(page);

    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });
    await page.waitForTimeout(1000);

    // scroll down programmatically
    await page.evaluate(() => {
      const el = document.querySelector('.canvas-scroll') as HTMLElement;
      el.scrollTop = 3000;
      el.dispatchEvent(new Event('scroll'));
    });

    // wait for the 3s idle save
    await page.waitForTimeout(4000);

    expect(api.savedPositions.length).toBeGreaterThan(0);
    const last = api.savedPositions[api.savedPositions.length - 1];
    expect(last.scrollTop).toBeGreaterThan(2500);
  });

  test('restore → scroll → reload restores the NEW position (regression: stale restore clobber)', async ({
    page
  }) => {
    // Simulates the user report: session 1 saves p30, session 2 opens at p30,
    // scrolls to p60, session 3 must open at p60 — not p30.
    const api = await mockEditorApi(page, {
      initialPosition: { scrollTop: 1000, scrollLeft: 0, zoom: 1.4 }
    });

    // Session 2: open (restores to 1000), scroll to 5000
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });
    await page.waitForTimeout(2000); // let restore settle

    const restoredTop = await page.evaluate(() => {
      const el = document.querySelector('.canvas-scroll') as HTMLElement;
      return el?.scrollTop ?? -1;
    });
    expect(restoredTop).toBeGreaterThan(800);

    // scroll to a new position
    await page.evaluate(() => {
      const el = document.querySelector('.canvas-scroll') as HTMLElement;
      el.scrollTop = 5000;
      el.dispatchEvent(new Event('scroll'));
    });

    // wait for idle save
    await page.waitForTimeout(4000);
    expect(api.savedPositions.length).toBeGreaterThan(0);
    const saved = api.savedPositions[api.savedPositions.length - 1];
    expect(saved.scrollTop).toBeGreaterThan(4000);

    // Session 3: reload — must restore to 5000, NOT 1000
    await page.reload();
    await page.waitForSelector('.page', { timeout: 15000 });
    await page.waitForTimeout(2000);

    const finalTop = await page.evaluate(() => {
      const el = document.querySelector('.canvas-scroll') as HTMLElement;
      return el?.scrollTop ?? -1;
    });
    expect(finalTop).toBeGreaterThan(4000);
  });

  test('failed restore does NOT clobber server position with 0', async ({ page }) => {
    // Save a good position on the server
    const api = await mockEditorApi(page, {
      initialPosition: { scrollTop: 3000, scrollLeft: 0, zoom: 1.4 }
    });

    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });

    // The restore may or may not succeed depending on timing, but the key
    // invariant: the idle save must NEVER write scrollTop=0 when a saved
    // position existed. Wait past the idle delay and check all saves.
    await page.waitForTimeout(5000);

    for (const pos of api.savedPositions) {
      expect(pos.scrollTop).toBeGreaterThan(0);
    }
  });
});
