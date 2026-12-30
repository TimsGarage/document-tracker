import { type Page } from '@playwright/test';

export interface MockFolder {
  id: number;
  name: string;
  parentId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface MockDoc {
  id: number;
  title: string;
  fileName: string;
  size: number;
  folderId: number | null;
  tags: unknown[];
  createdAt: string;
  updatedAt: string;
}

/**
 * Mock the library-page API routes (auth, preferences, folders, tags,
 * document list). Register AFTER mockEditorApi when a test needs both:
 * Playwright gives precedence to the last registered route.
 * The document list honors ?folderId= like the real backend (browse mode).
 */
export async function mockLibraryApi(
  page: Page,
  opts: { folders?: MockFolder[]; docs?: MockDoc[] } = {}
): Promise<void> {
  const folders = opts.folders ?? [];
  const docs = opts.docs ?? [];

  await page.route('**/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        authenticated: true,
        user: { sub: 'test-user', preferred_username: 'test' },
        csrfToken: 'test-csrf'
      })
    })
  );
  await page.route('**/api/preferences', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":null}' })
  );
  await page.route('**/api/folders', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(folders) })
  );
  await page.route('**/api/tags', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  );
  const list = (route: import('@playwright/test').Route) => {
    const u = new URL(route.request().url());
    const f = u.searchParams.get('folderId');
    const filtered =
      f === null
        ? docs
        : f === 'unfiled'
          ? docs.filter((d) => d.folderId === null)
          : docs.filter((d) => d.folderId === Number(f));
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(filtered)
    });
  };
  await page.route('**/api/documents?*', list);
  await page.route('**/api/documents', list);
}
