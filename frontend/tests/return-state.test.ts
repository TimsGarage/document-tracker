import { describe, expect, it, beforeEach, vi } from 'vitest';
import {
  saveLibraryUrl,
  loadLibraryUrl,
  saveViewScroll,
  loadViewScroll,
  viewKey
} from '../src/lib/library/returnState';

// Minimal in-memory sessionStorage stub (node test env has none).
function stubSessionStorage(): void {
  let data: Record<string, string> = {};
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => { data[k] = String(v); },
    removeItem: (k: string) => { delete data[k]; },
    clear: () => { data = {}; }
  });
}

beforeEach(() => {
  vi.unstubAllGlobals();
  stubSessionStorage();
});

describe('library return URL (per-session)', () => {
  it('round-trips the library URL with folder query', () => {
    saveLibraryUrl('/?folder=42&tag=7');
    expect(loadLibraryUrl()).toBe('/?folder=42&tag=7');
  });

  it('returns null when nothing was stored', () => {
    expect(loadLibraryUrl()).toBeNull();
  });

  it('rejects protocol-relative and absolute URLs (open-redirect guard)', () => {
    saveLibraryUrl('//evil.example/phish');
    expect(loadLibraryUrl()).toBeNull();
    saveLibraryUrl('https://evil.example/phish');
    expect(loadLibraryUrl()).toBeNull();
  });

  it('accepts the root path', () => {
    saveLibraryUrl('/');
    expect(loadLibraryUrl()).toBe('/');
  });
});

describe('viewKey', () => {
  it('distinguishes root, folders, unfiled, tags and search', () => {
    expect(viewKey(null, null, '')).toBe('root|-|');
    expect(viewKey(42, null, '')).toBe('42|-|');
    expect(viewKey('unfiled', null, '')).toBe('unfiled|-|');
    expect(viewKey(null, 7, '')).toBe('root|7|');
    expect(viewKey(3, null, '  invoice ')).toBe('3|-|invoice');
  });
});

describe('per-view scroll memory', () => {
  it('round-trips scroll offsets per view key', () => {
    saveViewScroll('root|-|', 120);
    saveViewScroll('42|-|', 870);
    expect(loadViewScroll('root|-|')).toBe(120);
    expect(loadViewScroll('42|-|')).toBe(870);
    expect(loadViewScroll('99|-|')).toBe(0);
  });

  it('clamps negative and non-finite values', () => {
    saveViewScroll('root|-|', -50);
    expect(loadViewScroll('root|-|')).toBe(0);
  });

  it('tolerates corrupt stored JSON', () => {
    sessionStorage.setItem('documentos.library.scroll', '{not json');
    expect(loadViewScroll('root|-|')).toBe(0);
    expect(() => saveViewScroll('root|-|', 10)).not.toThrow();
  });
});

describe('storage that throws (Safari private mode)', () => {
  it('does not throw and returns defaults', () => {
    // Node 26 ships a working built-in sessionStorage global, so "no storage"
    // can't be simulated by unstubbing — simulate denied access instead.
    vi.stubGlobal('sessionStorage', {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); }
    });
    expect(() => saveLibraryUrl('/?folder=1')).not.toThrow();
    expect(loadLibraryUrl()).toBeNull();
    expect(() => saveViewScroll('k', 5)).not.toThrow();
    expect(loadViewScroll('k')).toBe(0);
  });
});
