import { describe, expect, it } from 'vitest';
import { cloneable } from '../src/lib/offline/db';

/**
 * Regression tests for the login-loop bug: Svelte 5 `$state` wraps assigned
 * objects in deep reactive proxies, and putting a proxy into IndexedDB throws
 * "Failed to execute 'put' on 'IDBObjectStore': #<Object> could not be cloned".
 * `cloneable` must defuse proxies at any depth while preserving natively
 * cloneable built-ins (Blobs for PDF caching, typed arrays, Dates).
 */

// Simulate a Svelte-style deep reactive proxy (get trap over a target).
function deepProxy<T extends object>(target: T): T {
  if (target === null || typeof target !== 'object') return target;
  if (Array.isArray(target)) {
    return new Proxy(target, {
      get(t, k, r) {
        const v = Reflect.get(t, k, r);
        return v !== null && typeof v === 'object' ? deepProxy(v) : v;
      }
    }) as T;
  }
  return new Proxy(target, {
    get(t, k, r) {
      const v = Reflect.get(t, k, r);
      return v !== null && typeof v === 'object' ? deepProxy(v) : v;
    },
    ownKeys(t) {
      return Reflect.ownKeys(t);
    },
    getOwnPropertyDescriptor(t, k) {
      return Reflect.getOwnPropertyDescriptor(t, k);
    }
  }) as T;
}

describe('cloneable', () => {
  it('passes primitives through', () => {
    expect(cloneable(42)).toBe(42);
    expect(cloneable('x')).toBe('x');
    expect(cloneable(null)).toBeNull();
    expect(cloneable(undefined)).toBeUndefined();
  });

  it('defuses a top-level proxy (the auth.session bug)', () => {
    const proxied = deepProxy({ sub: 'user-1', preferred_username: 'tim' });
    const out = cloneable(proxied) as Record<string, unknown>;
    expect(out).toEqual({ sub: 'user-1', preferred_username: 'tim' });
    // Must be a plain object now — structuredClone must not throw
    expect(() => structuredClone(out)).not.toThrow();
    expect(structuredClone(out)).toEqual({ sub: 'user-1', preferred_username: 'tim' });
  });

  it('defuses nested proxies (annotation ops from a $state Map)', () => {
    const op = deepProxy({
      id: 'op-1',
      docId: 1,
      kind: 'stroke',
      page: 2,
      data: {
        points: [
          [1, 2],
          [3, 4]
        ],
        color: '#8b25eb',
        widths: [1, 2]
      }
    });
    const out = cloneable(op);
    expect(() => structuredClone(out)).not.toThrow();
    expect(structuredClone(out)).toEqual({
      id: 'op-1',
      docId: 1,
      kind: 'stroke',
      page: 2,
      data: {
        points: [
          [1, 2],
          [3, 4]
        ],
        color: '#8b25eb',
        widths: [1, 2]
      }
    });
  });

  it('preserves Blobs (PDF cache) by reference', () => {
    const blob = new Blob(['pdf-bytes'], { type: 'application/pdf' });
    const out = cloneable({ docId: 7, blob, cachedAt: 123 }) as { blob: Blob };
    expect(out.blob).toBe(blob);
    expect(() => structuredClone(out)).not.toThrow();
  });

  it('preserves ArrayBuffers and typed arrays', () => {
    const buf = new ArrayBuffer(8);
    const view = new Uint8Array(buf);
    const out = cloneable({ buf, view }) as { buf: ArrayBuffer; view: Uint8Array };
    expect(out.buf).toBe(buf);
    expect(out.view).toBe(view);
  });

  it('preserves Dates', () => {
    const d = new Date('2026-01-01T00:00:00Z');
    expect(cloneable({ at: d })).toEqual({ at: d });
  });

  it('drops functions and undefined values (not cloneable anyway)', () => {
    const out = cloneable({ a: 1, fn: () => 1, b: undefined }) as Record<string, unknown>;
    expect(out).toEqual({ a: 1 });
    expect(() => structuredClone(out)).not.toThrow();
  });

  it('handles circular references without hanging', () => {
    const a: Record<string, unknown> = { name: 'a' };
    a.self = a;
    const out = cloneable(a) as Record<string, unknown>;
    expect(out.name).toBe('a');
    expect(out.self).toBe(out);
  });

  it('does not mutate the input', () => {
    const input = { nested: { x: 1 } };
    const out = cloneable(input) as typeof input;
    expect(out).not.toBe(input);
    expect(out.nested).not.toBe(input.nested);
    expect(out).toEqual(input);
  });
});
