import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  persistViewState,
  schedulePersistView,
  applyViewState,
  onScroll,
  VIEW_SAVE_IDLE_MS
} from '../src/lib/editor/view';
import * as api from '../src/lib/api';
import type { EditorStore } from '../src/lib/editor/store.svelte';

/**
 * Guards for the last-writer-wins reading-position behavior:
 *  - the CURRENT scroll offset is saved (scrolling back up persists too)
 *  - a detached scroll element (SPA teardown) must not save 0 — fall back to
 *    the tracked lastScroll
 *  - no save may fire before the restored view was applied (mount-time idle
 *    save would clobber the stored position with 0)
 *  - restore waits for scrollHeight, retries until the offset sticks, and
 *    returns a promise resolving to whether it succeeded
 *  - after a failed restore, the first genuine user scroll enables saves
 *    (but restore-induced scroll events do not)
 */

function fakeStore(over: Partial<EditorStore> = {}): EditorStore {
  return {
    docId: 8,
    zoom: 1.4,
    scrollEl: undefined,
    currentPage: 1,
    pageTops: [0],
    pages: [{ num: 1, height: 1000 }],
    scrollTick: 0,
    int: {
      lastScroll: { top: 0, left: 0 },
      viewRestored: true,
      restoring: false,
      scrollingUntil: 0,
      zoomingUntil: 0,
      scrollRaf: false,
      viewSaveTimer: undefined,
      bitmap: new Map()
    },
    topOf: (n: number) => (n - 1) * 1000,
    ...over
  } as unknown as EditorStore;
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock = vi
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify({ scrollTop: 0, scrollLeft: 0, zoom: 1 }), { status: 200 })
    );
  vi.stubGlobal('fetch', fetchMock);
  api.__setApiBase('http://api.test');
  api.setRequestCsrfProvider(() => 'csrf');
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

  it('does NOT save when viewRestored is false (pagehide during restore window)', async () => {
    const el = { isConnected: true, scrollTop: 0, scrollLeft: 0 } as unknown as HTMLElement;
    const store = fakeStore({ scrollEl: el });
    store.int.viewRestored = false; // restore still in progress
    persistViewState(store, true); // pagehide save
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).not.toHaveBeenCalled(); // must not clobber server with 0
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
  function setupRaf() {
    const rafQueue: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    return rafQueue;
  }

  function makeScrollEl(initialScrollHeight: number, clientHeight = 100) {
    let scrollHeight = initialScrollHeight;
    let top = 0;
    const el = {
      isConnected: true,
      clientHeight,
      get scrollHeight() {
        return scrollHeight;
      },
      get scrollTop() {
        return top;
      },
      set scrollTop(v: number) {
        top = Math.max(0, Math.min(v, scrollHeight - clientHeight));
      },
      scrollLeft: 0
    } as unknown as HTMLElement;
    return {
      el,
      setScrollHeight: (h: number) => {
        scrollHeight = h;
      },
      getTop: () => top
    };
  }

  it('resolves true when the offset sticks on the first try', async () => {
    const rafQueue = setupRaf();
    const { el, getTop } = makeScrollEl(100000);
    const store = fakeStore({ scrollEl: el });
    store.int.viewRestored = false;

    const promise = applyViewState(store, { scrollTop: 5000, scrollLeft: 0, zoom: 1 });
    expect(store.int.restoring).toBe(true);

    // flush double rAF
    while (rafQueue.length) rafQueue.shift()!(performance.now());

    const result = await promise;
    expect(result).toBe(true);
    expect(getTop()).toBe(5000);
    expect(store.int.restoring).toBe(false);
    expect(store.int.viewRestored).toBe(true); // set atomically by applyViewState
  });

  it('waits for scrollHeight before assigning — does not clamp to 0', async () => {
    const rafQueue = setupRaf();
    const { el, setScrollHeight, getTop } = makeScrollEl(100); // too short: maxScroll=0
    const store = fakeStore({ scrollEl: el });
    store.int.viewRestored = false;

    const promise = applyViewState(store, { scrollTop: 5000, scrollLeft: 0, zoom: 1 });

    // first frames: layout not ready, should NOT assign scrollTop
    for (let i = 0; i < 3 && rafQueue.length; i++) {
      rafQueue.shift()!(performance.now());
    }
    expect(getTop()).toBe(0); // not clamped-assigned yet

    // layout commits
    setScrollHeight(100000);
    while (rafQueue.length) rafQueue.shift()!(performance.now());

    const result = await promise;
    expect(result).toBe(true);
    expect(getTop()).toBe(5000);
  });

  it('resolves false on timeout when scrollHeight never grows', async () => {
    const rafQueue = setupRaf();
    const { el } = makeScrollEl(100); // never grows
    const store = fakeStore({ scrollEl: el });
    store.int.viewRestored = false;

    const promise = applyViewState(store, { scrollTop: 5000, scrollLeft: 0, zoom: 1 });

    // flush rAF until deadline passes (5s = 5000ms, ~300 frames at 60fps)
    let frames = 0;
    while (rafQueue.length && frames < 400) {
      rafQueue.shift()!(performance.now() + frames * 16);
      frames++;
      // advance fake timers so Date.now() moves past the deadline
      vi.advanceTimersByTime(16);
    }

    const result = await promise;
    expect(result).toBe(false);
    expect(store.int.restoring).toBe(false);
    expect(store.int.viewRestored).toBe(false); // failed restore keeps saves blocked
  });

  it('resolves false when scrollEl is never bound', async () => {
    const rafQueue = setupRaf();
    const store = fakeStore({ scrollEl: undefined });
    store.int.viewRestored = false;

    const promise = applyViewState(store, { scrollTop: 5000, scrollLeft: 0, zoom: 1 });

    let frames = 0;
    while (rafQueue.length && frames < 400) {
      rafQueue.shift()!(performance.now() + frames * 16);
      frames++;
      vi.advanceTimersByTime(16);
    }

    const result = await promise;
    expect(result).toBe(false);
  });
});

describe('onScroll — auto-enable saves after failed restore', () => {
  function setupRaf() {
    const rafQueue: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    return rafQueue;
  }

  it('enables viewRestored on user scroll when restore previously failed', () => {
    const rafQueue = setupRaf();
    const el = {
      isConnected: true,
      scrollTop: 500,
      scrollLeft: 0,
      clientHeight: 100
    } as unknown as HTMLElement;
    const store = fakeStore({ scrollEl: el });
    store.int.viewRestored = false;
    store.int.restoring = false; // restore already finished (failed)

    onScroll(store);
    while (rafQueue.length) rafQueue.shift()!(performance.now());

    expect(store.int.viewRestored).toBe(true);
  });

  it('does NOT enable viewRestored during an active restore', () => {
    const rafQueue = setupRaf();
    const el = {
      isConnected: true,
      scrollTop: 500,
      scrollLeft: 0,
      clientHeight: 100
    } as unknown as HTMLElement;
    const store = fakeStore({ scrollEl: el });
    store.int.viewRestored = false;
    store.int.restoring = true; // applyViewState is mid-flight

    onScroll(store);
    while (rafQueue.length) rafQueue.shift()!(performance.now());

    expect(store.int.viewRestored).toBe(false); // still blocked
  });
});
