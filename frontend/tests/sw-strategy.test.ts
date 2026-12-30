import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Regression guard for a real incident: the service worker served the app
// shell cache-first under a hardcoded cache name, so returning clients kept
// running the previous deployment's JS indefinitely — a deployed bug fix
// never reached the browser and the user kept seeing the old error.
// These checks pin the network-first strategy and the versioned cache name.
describe('service worker caching strategy', () => {
  const sw = readFileSync(join(__dirname, '../static/sw.js'), 'utf8');

  it('uses a versioned cache name (not the stale documentos-v1)', () => {
    expect(sw).toMatch(/const CACHE = 'documentos-v\d+'/);
    expect(sw).not.toContain("documentos-v1'");
  });

  it('is network-first for navigations and the app shell', () => {
    // The generic GET branch must pass fetch() straight to respondWith
    // (network-first); the cache is only consulted in the .catch() fallback.
    const marker = 'e.respondWith(\n      fetch(e.request)';
    expect(sw).toContain(marker);
    const generic = sw.slice(sw.indexOf(marker));
    expect(generic.indexOf('caches.match(e.request)')).toBeGreaterThan(generic.indexOf('.catch('));
  });

  it('keeps cache-first only for content-hashed immutable assets', () => {
    expect(sw).toContain('/_app/immutable/');
    const immutable = sw.slice(sw.indexOf('isImmutable'));
    expect(immutable.indexOf('caches.match(e.request)')).toBeLessThan(
      immutable.indexOf('fetch(e.request)')
    );
  });

  it('still bypasses the cache for API and auth requests', () => {
    expect(sw).toContain("url.pathname.startsWith('/api/')");
    expect(sw).toContain("url.pathname.startsWith('/auth/')");
  });

  it('activates immediately and purges old caches', () => {
    expect(sw).toContain('self.skipWaiting()');
    expect(sw).toContain('self.clients.claim()');
    expect(sw).toContain('caches.delete(k)');
  });
});
