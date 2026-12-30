import { test, expect } from '@playwright/test';
import { mockEditorApi } from './mock-api';

test.describe('theme switch', () => {
  test('toggle switches data-theme and mirrors to localStorage', async ({ page }) => {
    await mockEditorApi(page);
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });

    // default: dark
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    const toggle = page.locator('.theme-toggle').first();
    await toggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    expect(await page.evaluate(() => localStorage.getItem('documentos.theme'))).toBe('light');

    await toggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(await page.evaluate(() => localStorage.getItem('documentos.theme'))).toBe('dark');
  });

  test('theme survives reload (localStorage mirror applied before paint)', async ({ page }) => {
    await mockEditorApi(page);
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });

    await page.locator('.theme-toggle').first().click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    await page.reload();
    await page.waitForSelector('.page', { timeout: 15000 });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });

  test('theme choice is saved to server preferences (per-user, cross-device)', async ({ page }) => {
    await mockEditorApi(page);
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });

    const putPromise = page.waitForRequest(
      (req) => req.url().includes('/api/preferences') && req.method() === 'PUT',
      { timeout: 5000 }
    );
    await page.locator('.theme-toggle').first().click();
    const put = await putPromise;
    const body = put.postDataJSON();
    expect(body.data.theme).toBe('light');
    expect(body.data.pen).toBeDefined(); // pen prefs ride along in the same payload
  });

  test('server-saved light theme is applied on load', async ({ page }) => {
    // simulate a user whose server prefs say light (e.g. set on another device)
    await page.addInitScript(() => localStorage.removeItem('documentos.theme'));
    await mockEditorApi(page);
    await page.route('**/api/preferences', (route) => {
      if (route.request().method() === 'GET') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              theme: 'light',
              pen: {
                width: 1,
                color: '#8b25eb',
                smoothing: 0.5,
                pressure: true,
                taper: true,
                tip: 'ballpoint'
              }
            }
          })
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });
    await page.goto('/editor/1');
    await page.waitForSelector('.page', { timeout: 15000 });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });
});
