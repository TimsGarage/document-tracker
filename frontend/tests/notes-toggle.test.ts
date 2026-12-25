import { describe, expect, it } from 'vitest';
import { EditorStore } from '../src/lib/editor/store.svelte';

/**
 * toggleNotes is a pure state machine on noteSides. We call it via the
 * prototype with a minimal fake `this` — the full EditorStore can't be
 * instantiated in vitest ($state runes need the Svelte compiler).
 */
function makeStore(): { noteSides: Record<number, 'left' | 'right' | 'both'> } {
  return { noteSides: {} };
}

const toggle = EditorStore.prototype.toggleNotes;

describe('toggleNotes', () => {
  it('opens left strip on first toggle', () => {
    const s = makeStore();
    toggle.call(s, 3, 'left');
    expect(s.noteSides[3]).toBe('left');
  });

  it('opens right strip on first toggle', () => {
    const s = makeStore();
    toggle.call(s, 3, 'right');
    expect(s.noteSides[3]).toBe('right');
  });

  it('closes when toggling the same side twice', () => {
    const s = makeStore();
    toggle.call(s, 3, 'left');
    toggle.call(s, 3, 'left');
    expect(s.noteSides[3]).toBeUndefined();
  });

  it('opens both when toggling the other side while one is open', () => {
    const s = makeStore();
    toggle.call(s, 3, 'left');
    toggle.call(s, 3, 'right');
    expect(s.noteSides[3]).toBe('both');
  });

  it('from both, toggling left leaves right open', () => {
    const s = makeStore();
    toggle.call(s, 3, 'left');
    toggle.call(s, 3, 'right'); // both
    toggle.call(s, 3, 'left');
    expect(s.noteSides[3]).toBe('right');
  });

  it('from both, toggling right leaves left open', () => {
    const s = makeStore();
    toggle.call(s, 3, 'left');
    toggle.call(s, 3, 'right'); // both
    toggle.call(s, 3, 'right');
    expect(s.noteSides[3]).toBe('left');
  });

  it('tracks sides independently per page', () => {
    const s = makeStore();
    toggle.call(s, 1, 'left');
    toggle.call(s, 2, 'right');
    expect(s.noteSides[1]).toBe('left');
    expect(s.noteSides[2]).toBe('right');
  });
});
