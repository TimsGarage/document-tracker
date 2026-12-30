import { test, expect } from '@playwright/test';

/**
 * Thumbnail loading must be silent: no console errors for cards without a
 * preview (the backend answers 204), self-heal generates + uploads one, and
 * the request must go to the API base (absolute URL), not the page origin.
 */

test.describe('library thumbnails', () => {
  test('missing preview self-heals without console errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));

    let thumbStored = false;
    const thumbRequests: string[] = [];

    await page.route('**/auth/me', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
        authenticated: true, user: { sub: 'u', preferred_username: 't' }, csrfToken: 'c' }
      )})
    );
    await page.route('**/api/preferences', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":null}' })
    );
    await page.route('**/api/folders', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    );
    await page.route('**/api/tags', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
    );
    await page.route('**/api/documents?*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
        { id: 1, title: 'No Preview Doc', fileName: 'a.pdf', size: 100, folderId: null, tags: [], createdAt: '', updatedAt: '2026-01-01T00:00:00Z' }
      ]) })
    );
    await page.route('**/api/documents', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
        { id: 1, title: 'No Preview Doc', fileName: 'a.pdf', size: 100, folderId: null, tags: [], createdAt: '', updatedAt: '2026-01-01T00:00:00Z' }
      ]) })
    );

    // Thumbnail: 204 until a preview is uploaded, then serve a real PNG.
    await page.route('**/api/documents/1/thumb*', async (route) => {
      const req = route.request();
      thumbRequests.push(`${req.method()} ${req.url()}`);
      if (req.method() === 'POST') {
        thumbStored = true;
        return route.fulfill({ status: 204 });
      }
      if (!thumbStored) return route.fulfill({ status: 204 });
      const png = await route.fetch({ url: 'http://localhost:4173/favicon.png' });
      return route.fulfill({ response: png });
    });

    // The self-heal downloads the PDF from the API base and renders page 1.
    await page.route('**/api/files/1', async (route) => {
      const res = await route.fetch({ url: 'http://localhost:4173/test-5page.pdf' });
      return route.fulfill({ response: res });
    });

    await page.goto('/');
    await page.waitForSelector('.doc-card', { timeout: 15000 });

    // Self-heal ran: PDF fetched, thumbnail uploaded, then displayed.
    await expect(page.locator('.doc-card img.thumb')).toBeVisible({ timeout: 30000 });
    expect(thumbRequests.some((r) => r.startsWith('POST'))).toBe(true);

    // Every thumb request went to the API base (same origin here), never a
    // relative URL that would hit the wrong host in split-host deployments.
    for (const r of thumbRequests) expect(r).toContain('/api/documents/1/thumb');

    // No console errors — a direct <img> on a 204 would log one per card.
    const thumbErrors = errors.filter((e) => e.includes('thumb') || e.includes('Failed to load resource'));
    expect(thumbErrors).toEqual([]);
  });
});
