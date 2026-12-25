import { anchorContentPoint, clampZoom, scrollForAnchor } from '$lib/gestures';
import * as api from '$lib/api';
import type { EditorStore } from './store.svelte';

// ---------- zoom ----------

/** Keep client point (cx, cy) over the same content point while scale changes s0 -> s1. */
function reanchorScroll(store: EditorStore, cx: number, cy: number, s0: number, s1: number): void {
  const el = store.scrollEl;
  if (!el) return;
  const R = el.getBoundingClientRect();
  const fx = cx - R.left;
  const fy = cy - R.top;
  el.scrollLeft = scrollForAnchor(anchorContentPoint(el.scrollLeft, fx, s0), fx, s1);
  el.scrollTop = scrollForAnchor(anchorContentPoint(el.scrollTop, fy, s0), fy, s1);
}

/** Header zoom buttons: keep the viewport center stable. */
export function zoomBy(store: EditorStore, delta: number): void {
  const z1 = clampZoom(store.zoom + delta);
  const el = store.scrollEl;
  if (el) {
    const R = el.getBoundingClientRect();
    reanchorScroll(store, R.left + R.width / 2, R.top + R.height / 2, store.cssScale, z1 / store.renderedZoom);
  }
  store.zoom = z1;
}

// ---------- page jump / tracking ----------

export function onScroll(store: EditorStore): void {
  const int = store.int;
  if (int.scrollRaf || !store.scrollEl) return;
  int.scrollRaf = true;
  requestAnimationFrame(() => {
    int.scrollRaf = false;
    const el = store.scrollEl;
    if (!el) return;
    store.scrollTick++; // reactive scroll signal for deriveds (culling etc.)
    // If a previous restore attempt failed (viewRestored still false) and the
    // user is now scrolling, the DOM is clearly ready — enable saves so the
    // position isn't lost. But never do this mid-restore: applyViewState's
    // own scrollTop assignments fire scroll events too.
    if (!int.viewRestored && !int.restoring) int.viewRestored = true;
    if (int.scrollingUntil > Date.now()) int.scrollingUntil = Date.now() + 250; // keep window wide while a jump scrolls
    // While the pinch preview is active the wrapper is sized content*cssScale,
    // so scrollTop is in scaled px — but pageTops/topOf are unscaled content
    // px. Normalize, otherwise currentPage is off by the factor cssScale and
    // the mounted window lands on the wrong pages (blank viewport on zoom).
    const s = store.cssScale || 1;
    const scrollContent = el.scrollTop / s;
    int.lastScroll = { top: el.scrollTop, left: el.scrollLeft };
    const top = scrollContent + 100;
    // DOM-free page tracking: pageTops are prefix sums of page heights, so this
    // works even though only pages near the viewport are mounted. While a pinch
    // is active, currentPage is frozen: letting it change would shift the
    // spacer/window layout mid-gesture, which reads as heavy flicker.
    if (Date.now() >= int.zoomingUntil) {
      let cur = 1;
      const n = store.pageTops.length;
      for (let i = 0; i < n; i++) {
        if (store.topOf(i + 1) <= top) cur = i + 1;
        else break;
      }
      store.currentPage = cur;
    }
    // prune cached page bitmaps far outside the render window (huge PDFs)
    if (int.bitmap.size > 24) {
      for (const k of int.bitmap.keys()) if (Math.abs(k - store.currentPage) > 12) int.bitmap.delete(k);
    }
    schedulePersistView(store);
  });
}

export function gotoPage(store: EditorStore): void {
  const total = Math.max(1, store.pages.length);
  const n = Math.min(Math.max(1, Math.round(Number(store.pageInput)) || 1), total);
  store.pageInput = n;
  store.currentPage = n;
  const top = store.topOf(n);
  store.int.scrollingUntil = Date.now() + 1000; // widen render window during the jump
  if (store.scrollEl) {
    // topOf is in content px; during a pinch preview scrollTop is scaled.
    // long jumps go instantly — a long smooth animation keeps overriding
    // scrollTop and makes one-finger pan feel dead on iOS
    const s = store.cssScale || 1;
    const dist = Math.abs(store.scrollEl.scrollTop - (top - 24) * s);
    const behavior = dist > store.scrollEl.clientHeight * 3 ? 'auto' : 'smooth';
    store.scrollEl.scrollTo({ top: (top - 24) * s, behavior });
  }
}

// ---------- floating toolbar position (draggable, persisted) ----------

export function toggleTbMode(store: EditorStore): void {
  store.tbMode = store.tbMode === 'left' ? 'top' : 'left';
}

export function onGripDown(store: EditorStore, e: PointerEvent): void {
  e.preventDefault();
  store.tbDragging = true;
  if (store.tbMode !== 'custom') {
    store.tbX = e.clientX;
    store.tbY = e.clientY;
  }
  const offX = e.clientX - store.tbX;
  const offY = e.clientY - store.tbY;
  const move = (ev: PointerEvent) => {
    store.tbMode = 'custom';
    store.tbX = Math.min(Math.max(0, ev.clientX - offX), window.innerWidth - 60);
    store.tbY = Math.min(Math.max(0, ev.clientY - offY), window.innerHeight - 60);
  };
  const up = () => {
    store.tbDragging = false;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

export function loadToolbarPos(store: EditorStore): void {
  try {
    const saved = JSON.parse(localStorage.getItem('documentos.toolbar') ?? 'null');
    if (saved) {
      store.tbMode = saved.mode === 'left' || saved.mode === 'custom' ? saved.mode : 'top';
      store.tbX = Number(saved.x) || 0;
      store.tbY = Number(saved.y) || 0;
    }
  } catch {
    /* ignore */
  }
}

export function persistToolbarPos(store: EditorStore): void {
  try {
    localStorage.setItem(
      'documentos.toolbar',
      JSON.stringify({ mode: store.tbMode, x: store.tbX, y: store.tbY })
    );
  } catch {
    /* private mode */
  }
}

// ---------- per-document reading position, persisted server-side ----------
// Stored per user+document on the backend, so the position transfers across
// devices: save the deepest scroll reached in a session, apply it on open.
// Positions are never broadcast over the WS, so two devices in a live session
// can scroll independently.

export interface SavedView {
  scrollTop: number;
  scrollLeft: number;
  zoom: number;
}

/**
 * Build the position payload to save: the CURRENT scroll offset. The backend
 * is last-writer-wins, so the last device to save (idle save or on leave)
 * determines where reopening lands — scrolling back up persists too.
 */
export function positionPayload(
  el: { scrollTop: number; scrollLeft: number },
  zoom: number
): SavedView {
  return {
    scrollTop: Math.max(0, el.scrollTop),
    scrollLeft: Math.max(0, el.scrollLeft),
    zoom: clampZoom(zoom)
  };
}

/** Fetch the saved position for this document (null when never saved). */
export async function loadViewState(store: EditorStore): Promise<SavedView | null> {
  try {
    const p = await api.getDocPosition(store.docId);
    if (!p || !(p.zoom > 0)) return null;
    return {
      scrollTop: Math.max(0, p.scrollTop),
      scrollLeft: Math.max(0, p.scrollLeft),
      zoom: clampZoom(p.zoom)
    };
  } catch {
    return null; // 404 when never saved, or network error: start at the top
  }
}

/** Save the current position to the server (last writer wins). Fire-and-forget.
 *  Falls back to the last observed offset when the scroll element is already
 *  unbound (teardown on SPA navigation).
 *
 *  No-ops until viewRestored is true — a pagehide/visibilitychange save during
 *  the restore window would read a clamped scrollTop (0) and clobber the
 *  server's stored position. */
export function persistViewState(store: EditorStore, keepalive = false): void {
  if (!store.int.viewRestored) return;
  const el = store.scrollEl;
  // a detached element (teardown) reads scrollTop 0 — prefer the tracked
  // lastScroll unless the element is still in the document
  const live = el && el.isConnected ? { scrollTop: el.scrollTop, scrollLeft: el.scrollLeft } : { scrollTop: store.int.lastScroll.top, scrollLeft: store.int.lastScroll.left };
  const pos = positionPayload(live, store.zoom);
  void api.saveDocPosition(store.docId, pos, { keepalive }).catch(() => {});
}

/**
 * Idle-based persist: called on scroll/zoom, but only writes to the server
 * once the view has rested at the same position for a few seconds. During a
 * live session this keeps the stored position at the latest device's current
 * position, so a device joining later resumes near it — without spamming the
 * server on every scroll frame.
 */
export const VIEW_SAVE_IDLE_MS = 3000;

export function schedulePersistView(store: EditorStore): void {
  // never save before the restored view has been applied — the mount-time idle
  // save would otherwise overwrite the stored position with 0
  if (!store.int.viewRestored) return;
  clearTimeout(store.int.viewSaveTimer);
  store.int.viewSaveTimer = setTimeout(() => persistViewState(store), VIEW_SAVE_IDLE_MS);
}

/**
 * Restore the saved scroll offset. Returns a promise that resolves true when
 * the offset actually stuck, false on timeout. The wrapper height is a derived
 * value, so the first frames after mount can still clamp scrollTop to 0 — we
 * wait for the scroll container to have enough scrollHeight before assigning,
 * then retry until the offset sticks (or ~5s passes).
 *
 * Sets viewRestored atomically with clearing `restoring` — no microtask gap
 * where a scroll event could auto-enable saves on a failed restore.
 */
export function applyViewState(store: EditorStore, saved: SavedView): Promise<boolean> {
  return new Promise((resolve) => {
    const deadline = Date.now() + 5000;
    store.int.scrollingUntil = deadline; // wide render window while restoring
    store.int.restoring = true;
    const finish = (ok: boolean) => {
      // Set viewRestored BEFORE clearing restoring — otherwise a scroll event
      // firing between the two sees restoring=false + viewRestored=false and
      // wrongly auto-enables saves on a failed restore.
      store.int.viewRestored = ok;
      store.int.restoring = false;
      resolve(ok);
    };
    const tryApply = () => {
      const el = store.scrollEl;
      if (!el) {
        if (Date.now() < deadline) requestAnimationFrame(tryApply);
        else finish(false);
        return;
      }
      // Don't attempt the assignment until the container can actually scroll
      // to the target — assigning early clamps to 0 and the retry loop may
      // never recover if the layout settles after the deadline.
      const maxScroll = el.scrollHeight - el.clientHeight;
      if (maxScroll < saved.scrollTop - 1) {
        if (Date.now() < deadline) requestAnimationFrame(tryApply);
        else finish(false);
        return;
      }
      el.scrollTop = saved.scrollTop;
      el.scrollLeft = saved.scrollLeft;
      if (Math.abs(el.scrollTop - saved.scrollTop) <= 1) {
        finish(true);
      } else if (Date.now() < deadline) {
        requestAnimationFrame(tryApply);
      } else {
        finish(false);
      }
    };
    requestAnimationFrame(() => requestAnimationFrame(tryApply));
  });
}
