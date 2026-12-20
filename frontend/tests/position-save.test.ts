import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { persistViewState, schedulePersistView, applyViewState, VIEW_SAVE_IDLE_MS } from '../src/lib/editor/view';
import * as api from '../src/lib/api';
import type { EditorStore } from '../src/lib/editor/store.svelte';

/**
 * Guards for the last-writer-wins reading-position behavior:
 *  - the CURRENT scroll offset is saved (scrolling back up persists too)
 *  - a detached scroll element (SPA teardown) must not save 0 — fall back to
 *    the tracked lastScroll
 *  - no save may fire before the restored view was applied (mount-time idle
 *    save would clobber the stored position with 0)
 *  - restore retries until the offset sticks (no clamped-to-0 restore)
 */

function fakeStore(over: Partial<EditorStore> = {}): EditorStore {
  return {
    docId: 8,
    zoom: 1.4,
    scrollEl: undefined,
    int: { lastScroll: { top: 0, left: 0 }, viewRestored: true, scrollingUntil: 0, viewSaveTimer: undefined },
    ...over
  } as unknown as EditorStore;
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ scrollTop: 0, scrollLeft: 0, zoom: 1 }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  api.__setApiBase('http://api.test');
  api.__setCsrfProvider(() => 'csrf');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  api.__setApiBase(null);
});

describe('persistViewState', () => {
  it('saves the live scrollTop while the element is connected', async () => {
    const el = { isConnected: true, scrollTop: 23480, scrollLeft: 0 } as unknown as HTMLElement;
    const store = fakeStore({ scrollEl: el });
    persistViewState(store);
    await vi.advanceTimersByTimeAsync(0);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.scrollTop).toBe(23480);
  });

  it('falls back to lastScroll when the element is detached (teardown reads 0)', async () => {
    const el = { isConnected: false, scrollTop: 0, scrollLeft: 0 } as unknown as HTMLElement;
    const store = fakeStore({ scrollEl: el });
    store.int.lastScroll = { top: 23480, left: 0 };
    persistViewState(store);
    await vi.advanceTimersByTimeAsync(0);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.scrollTop).toBe(23480); // NOT 0
  });

  it('uses lastScroll when the binding is already nulled', async () => {
    const store = fakeStore({ scrollEl: undefined });
    store.int.lastScroll = { top: 900, left: 5 };
    persistViewState(store);
    await vi.advanceTimersByTimeAsync(0);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({ scrollTop: 900, scrollLeft: 5 });
  });
});

describe('schedulePersistView', () => {
  it('does NOT schedule a save before the restored view was applied', () => {
    const store = fakeStore();
    store.int.viewRestored = false;
    schedulePersistView(store);
    vi.advanceTimersByTime(VIEW_SAVE_IDLE_MS + 1000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('saves after the idle delay once the view is restored', async () => {
    const el = { isConnected: true, scrollTop: 500, scrollLeft: 0 } as unknown as HTMLElement;
    const store = fakeStore({ scrollEl: el });
    store.int.viewRestored = true;
    schedulePersistView(store);
    vi.advanceTimersByTime(VIEW_SAVE_IDLE_MS + 10);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.scrollTop).toBe(500);
  });
});

describe('applyViewState', () => {
  it('retries until the offset sticks (clamped first frame must not win)', () => {
    const rafQueue: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    let scrollHeight = 100; // layout not ready: clamps scrollTop to 0
    // emulate clamp-on-assign semantics of a scroll container
    let top = 0;
    const el2 = {
      isConnected: true,
      clientHeight: 100,
      get scrollTop() { return top; },
      set scrollTop(v: number) { top = Math.max(0, Math.min(v, scrollHeight - 100)); },
      scrollLeft: 0
    } as unknown as HTMLElement;
    const store = fakeStore({ scrollEl: el2 });
    applyViewState(store, { scrollTop: 5000, scrollLeft: 0, zoom: 1 });
    // flush the double rAF + retries; layout becomes ready after first frames
    for (let i = 0; i < 5 && rafQueue.length; i++) {
      const cb = rafQueue.shift()!;
      if (i === 2) scrollHeight = 100000; // layout commits
      cb(performance.now());
    }
    expect(top).toBe(5000);
  });
});
