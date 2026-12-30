import { test, expect } from '@playwright/test';
import { mockEditorApi } from './mock-api';

/**
 * Proves the library return navigation end-to-end: open a PDF from inside a
 * folder, press the editor back button, land back in that folder (not root).
 * The return context must travel in the navigation URL (?from=), not only in
 * sessionStorage.
 */

const FOLDERS = [
  { id: 10, name: 'Invoices', parentId: null, createdAt: '', updatedAt: '' },
  { id: 11, name: '2026', parentId: 10, createdAt: '', updatedAt: '' }
];

const DOCS = [
  { id: 1, title: 'Doc In Folder', fileName: 'a.pdf', size: 100, folderId: 10, tags: [], createdAt: '', updatedAt: '2026-01-02T00:00:00Z' },
  { id: 2, title: 'Doc Unfiled', fileName: 'b.pdf', size: 100, folderId: null, tags: [], createdAt: '', updatedAt: '2026-01-01T00:00:00Z' }
];

async function mockLibraryApi(page: import('@playwright/test').Page): Promise<void> {
  await page.route('**/api/folders', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FOLDERS) })
  );
  await page.route('**/api/tags', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  );
  // Document list (browse mode passes ?folderId=...) — registered after
  // mockEditorApi so these win for the list URLs.
  const list = (route: import('@playwright/test').Route) => {
    const u = new URL(route.request().url());
    const f = u.searchParams.get('folderId');
    const docs = f === null
      ? DOCS
      : f === 'unfiled'
        ? DOCS.filter((d) => d.folderId === null)
        : DOCS.filter((d) => d.folderId === Number(f));
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(docs) });
  };
  await page.route('**/api/documents?*', list);
  await page.route('**/api/documents', list);
}

test.describe('library return navigation', () => {
  test('back from a PDF opened in a folder returns to that folder', async ({ page }) => {
    await mockEditorApi(page, { docId: 1 });
    await mockLibraryApi(page);

    await page.goto('/');
    // root browse level: the Invoices folder card is visible
    await page.waitForSelector('.folder-card', { timeout: 15000 });

    // enter the folder
    await page.click('.folder-card:has-text("Invoices")');
    await expect(page).toHaveURL(/folder=10/);
    // the folder's document is listed
    await page.waitForSelector('.doc-card:has-text("Doc In Folder")');

    // open the PDF — the return context must be in the navigation URL
    await page.click('.doc-card:has-text("Doc In Folder")');
    await expect(page).toHaveURL(/\/editor\/1\?from=/);
    const editorUrl = page.url();
    expect(decodeURIComponent(editorUrl)).toContain('folder=10');

    // wait for the editor to load, then press back
    await page.waitForSelector('.page', { timeout: 15000 });
    await page.click('[title="Back to library"]');

    // back in the folder, not at the root
    await expect(page).toHaveURL(/folder=10/);
    await page.waitForSelector('.doc-card:has-text("Doc In Folder")');
  });
});
