import { describe, expect, it, vi } from 'vitest';
import { uid } from '../src/lib/util';

describe('uid', () => {
  it('returns valid unique uuids', () => {
    const ids = new Set(Array.from({ length: 500 }, () => uid()));
    expect(ids.size).toBe(500);
    for (const id of ids)
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('falls back when crypto.randomUUID is unavailable (insecure LAN origin)', () => {
    const original = globalThis.crypto;
    vi.stubGlobal('crypto', { randomUUID: undefined });
    try {
      const id = uid();
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-/);
      expect(uid()).not.toBe(id);
    } finally {
      vi.stubGlobal('crypto', original);
    }
  });
});
