import { test, expect } from '@playwright/test';

/**
 * FULL-STACK reproduction test — no API mocks.
 * Requires the real backend running on :8080 (dev mode, seeded DB) and the
 * real frontend build on :4173 with API_URL=http://localhost:8080:
 *   cd backend && DATA_DIR=/tmp/docos-repro PORT=8080 go run main.go
 *   cd frontend && npm run build && PORT=4173 API_URL=http://localhost:8080 node build/index.js
 *   FULLSTACK=1 npx playwright test e2e/fullstack-repro.spec.ts --project=chromium
 *
 * Doc 7 in the seeded dev DB has 26 annotations. This test asserts the whole
 * chain: DB -> REST/WS snapshot -> store.ops -> rendered SVG shapes.
 */
const FULLSTACK = process.env.FULLSTACK === '1';
test.skip(
  !FULLSTACK,
  'set FULLSTACK=1 with real backend (:8080) and frontend (API_URL=http://localhost:8080) running'
);
test.describe('full-stack annotation loading (no mocks)', () => {
  test('seeded annotations render on page open and survive reload', async ({ page }) => {
    const wsFrames: string[] = [];
    page.on('websocket', (ws) => {
      ws.on('framereceived', (frame) => wsFrames.push(String(frame.payload)));
    });
    page.on('pageerror', (err) => console.log('PAGE EXCEPTION:', err.message));

    // Dev-mode login: sets the documentos_auth cookie on localhost, redirects.
    await page.goto('http://localhost:8080/auth/login?return_to=/editor/7');
    await page.goto('http://localhost:4173/editor/7');

    await page.waitForSelector('.page', { timeout: 20000 });
    await page.waitForTimeout(4000); // let snapshot arrive + render

    // Did the server send a snapshot, and what did it contain?
    const snapshot = wsFrames.find((f) => f.includes('"snapshot"'));
    console.log('snapshot frame:', snapshot ? snapshot.slice(0, 400) : 'NONE RECEIVED');
    const errorFrame = wsFrames.find((f) => f.includes('"error"'));
    if (errorFrame) console.log('error frame:', errorFrame);

    // REST cross-check: same data via the REST endpoint
    const rest = await page.evaluate(async () => {
      const res = await fetch('http://localhost:8080/api/documents/7/annotations', {
        credentials: 'include'
      });
      const body = await res.json();
      return { status: res.status, count: Array.isArray(body) ? body.length : -1 };
    });
    console.log('REST annotations:', JSON.stringify(rest));

    const shapes = await page.locator('.overlay .shape').count();
    console.log('rendered annotation shapes:', shapes);

    expect(rest.status).toBe(200);
    expect(rest.count).toBeGreaterThan(0);
    expect(shapes).toBeGreaterThan(0);

    // Reload: annotations must still render (the user's exact complaint)
    await page.reload();
    await page.waitForSelector('.page', { timeout: 20000 });
    await page.waitForTimeout(4000);
    const shapesAfterReload = await page.locator('.overlay .shape').count();
    console.log('shapes after reload:', shapesAfterReload);
    expect(shapesAfterReload).toBeGreaterThan(0);
  });
});
