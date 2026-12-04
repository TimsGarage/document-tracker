import { anchorContentPoint, clampZoom, scrollForAnchor } from '$lib/gestures';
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
    const top = el.scrollTop + 100;
    let cur = 1;
    const nums = Object.keys(int.pageEls).map(Number).sort((a, b) => a - b);
    for (const n of nums) {
      if (int.pageEls[n].offsetTop <= top) cur = n;
      else break;
    }
    store.currentPage = cur;
  });
}

export function gotoPage(store: EditorStore): void {
  const total = Math.max(1, store.pages.length);
  const n = Math.min(Math.max(1, Math.round(Number(store.pageInput)) || 1), total);
  store.pageInput = n;
  store.currentPage = n;
  const el = store.int.pageEls[n];
  if (el && store.scrollEl) store.scrollEl.scrollTo({ top: el.offsetTop - 24, behavior: 'smooth' });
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
