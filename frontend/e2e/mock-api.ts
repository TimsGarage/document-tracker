import { type Page, type Route } from '@playwright/test';

export interface MockPosition {
  scrollTop: number;
  scrollLeft: number;
  zoom: number;
}

export interface MockApi {
  savedPositions: MockPosition[];
  getPosition: MockPosition | null;
}

/**
 * Mock all backend API routes for the editor page. Returns a handle to inspect
 * saved positions and control the GET position response.
 */
export async function mockEditorApi(
  page: Page,
  opts: {
    docId?: number;
    initialPosition?: MockPosition | null;
    pdfPath?: string;
  } = {}
): Promise<MockApi> {
  const docId = opts.docId ?? 1;
  const pdfPath = opts.pdfPath ?? '/test-5page.pdf';
  const api: MockApi = {
    savedPositions: [],
    getPosition: opts.initialPosition ?? null
  };

  // Auth: /auth/me — return a fake CSRF token + user (shape expected by TapuBackendAuth)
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

  // Document metadata
  await page.route(`**/api/documents/${docId}`, (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: docId,
          title: 'Test Document',
          ownerId: 'test-user',
          pageCount: 5,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        })
      });
    }
    return route.continue();
  });

  // PDF file — serve the real test PDF from static
  await page.route(`**/api/files/${docId}`, async (route) => {
    const response = await route.fetch({ url: `http://localhost:4173${pdfPath}` });
    return route.fulfill({ response });
  });

  // Annotations — empty
  await page.route(`**/api/documents/${docId}/annotations`, (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([])
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([])
    });
  });

  // Position GET
  await page.route(`**/api/documents/${docId}/position`, (route) => {
    const method = route.request().method();
    if (method === 'GET') {
      if (api.getPosition) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            docId,
            ...api.getPosition,
            updatedAt: new Date().toISOString()
          })
        });
      }
      return route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'no saved position' })
      });
    }
    if (method === 'PUT') {
      const body = route.request().postDataJSON() as MockPosition;
      api.savedPositions.push(body);
      api.getPosition = body; // last-writer-wins, like the real backend
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ docId, ...body, updatedAt: new Date().toISOString() })
      });
    }
    return route.continue();
  });

  // Preferences
  await page.route('**/api/preferences', (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: null })
      });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });

  // WebSocket — block it (sync will show offline, which is fine for these tests)
  await page.route('**/api/ws**', (route) => route.abort());

  // Folders/tags (for the library sidebar, not needed but prevent errors)
  await page.route('**/api/folders', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  );
  await page.route('**/api/tags', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  );

  return api;
}
