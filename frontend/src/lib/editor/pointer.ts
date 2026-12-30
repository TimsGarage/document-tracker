import { isFinger, TapDetector } from '$lib/gestures';
import { charRectAt, selectionQuads, snapToText, type PdfPoint } from '$lib/pdf/geometry';
import type { PageView } from '$lib/pdf/pdf';
import { moveTwoFinger, startTwoFingerGesture, endPointer, applyPan } from './pinch';
import {
  registerClick,
  replaceMultiClick,
  sendHighlight,
  sendStroke,
  clickQuad,
  eraseAt
} from './ops';
import { smoothInit, smoothStep, pointWidth } from './smoothing';
import { prefs } from '$lib/prefs.svelte';
import { recordCreate } from '$lib/history';
import { uid } from '$lib/util';
import { toPdf, pdfToScreen } from './render';
import type { EditorStore } from './store.svelte';

const tapDetector = new TapDetector();

/** Resolve the page view under an event target (gestures are handled at the
 *  scroll-container level so page remounts mid-gesture can't break them). */
export function pvFromEvent(store: EditorStore, e: PointerEvent): PageView | null {
  const el = (e.target as HTMLElement | null)?.closest?.('[data-page]');
  if (!el) return null;
  const num = Number((el as HTMLElement).dataset.page);
  return store.pages[num - 1] ?? null;
}

export function onPointerDown(store: EditorStore, pv: PageView | null, e: PointerEvent): void {
  const int = store.int;
  int.activePointers.set(e.pointerId, {
    x: e.clientX,
    y: e.clientY,
    startX: e.clientX,
    startY: e.clientY,
    startAt: Date.now(),
    type: e.pointerType,
    pvNum: pv?.num ?? null
  });
  if (int.activePointers.size === 2) {
    startTwoFingerGesture(store, [...int.activePointers.values()]);
    return;
  }
  if (int.activePointers.size > 2) return;
  if (e.button !== 0) return;
  if (isFinger(e)) {
    // a finger always pans (one-finger scroll in every tool mode — the scroll
    // container has touch-action:none, so we drive scrollTop ourselves);
    // apple pen / mouse draw, erase, select
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    int.fingerPanId = e.pointerId;
    int.panLast = { x: e.clientX, y: e.clientY };
    // cancel an in-flight smooth page-jump, otherwise it keeps overriding
    // scrollTop and the pan feels dead until the jump finishes (direct
    // assignment — 'instant' scroll behavior isn't supported on older Safari)
    const el = store.scrollEl;
    if (el) {
      el.scrollTop = el.scrollTop;
      el.scrollLeft = el.scrollLeft;
    }
    return;
  }
  if (store.tool === 'select') return;
  if (!pv) return; // gesture started on a spacer, not a page
  (e.currentTarget as Element).setPointerCapture(e.pointerId);
  const [x, y] = toPdf(store, pv, e);
  if (store.tool === 'eraser') {
    int.erasing = true; // button is down: erase on this press and while dragging
    eraseAt(store, pv, { x, y });
    return;
  }
  if (store.tool === 'pen') {
    if (store.drawing) return; // one stroke at a time; a second pointer would corrupt the filter state
    if (!store.strokeId) store.strokeId = uid();
    const w = pointWidth(prefs.pen.width, e.pressure, 0, prefs.pen.pressure, prefs.pen.tip);
    store.drawing = {
      kind: 'pen',
      page: pv.num,
      points: [[x, y]],
      widths: [w],
      smooth: smoothInit([x, y], e.timeStamp)
    };
  } else if (store.tool === 'highlight') {
    store.drawing = {
      kind: 'highlight',
      page: pv.num,
      anchor: { x, y },
      caret: { x, y },
      click: registerClick(store, { x, y })
    };
  } else if (store.tool === 'text') {
    const snapped = snapToText(pv.textItems, { x, y });
    if (snapped) {
      const [sx, sy] = pdfToScreen(pv, snapped.x, snapped.y);
      store.textDraft = { page: pv.num, x: snapped.x, y: snapped.y, sx, sy, value: '' };
    }
  }
}

export function onPointerMove(store: EditorStore, pv: PageView | null, e: PointerEvent): void {
  const int = store.int;
  const track = int.activePointers.get(e.pointerId);
  if (track) {
    track.x = e.clientX;
    track.y = e.clientY;
    // after setPointerCapture the event target is the container — use the page
    // captured at pointerdown instead of re-deriving from the target
    if (track.pvNum != null) pv = store.pages[track.pvNum - 1] ?? null;
  }
  if (int.activePointers.size >= 2) {
    moveTwoFinger(store, [...int.activePointers.values()]);
    return;
  }
  if (int.fingerPanId === e.pointerId && track) {
    applyPan(store, track.x, track.y); // one-finger scroll
    return;
  }
  if (!pv) return;
  const pageEl = store.int.pageEls[pv.num];
  const rect = (pageEl ?? (e.currentTarget as HTMLElement)).getBoundingClientRect();
  const [x, y] = toPdf(store, pv, e, rect);
  if (store.tool === 'eraser' && int.erasing) {
    eraseAt(store, pv, { x, y }); // drag to erase continuously while held
    return;
  }
  const drawing = store.drawing;
  if (!drawing || drawing.page !== pv.num) {
    store.hover =
      store.tool === 'highlight' || store.tool === 'eraser' ? { page: pv.num, x, y } : null;
    return;
  }
  if (drawing.kind === 'pen') {
    // coalesced events: Apple Pencil delivers many samples per frame
    const events = e.getCoalescedEvents?.() ?? [e];
    for (const ev of events) {
      const [px, py] = toPdf(store, pv, ev as PointerEvent, rect);
      // speed from RAW points (smooth.x/y hold the last raw sample), not the filtered ones
      const dt = Math.max(1, ev.timeStamp - drawing.smooth.t);
      const speed = Math.hypot(px - drawing.smooth.x, py - drawing.smooth.y) / (dt / 1000);
      const pt =
        prefs.pen.smoothing > 0
          ? smoothStep(drawing.smooth, [px, py], ev.timeStamp, prefs.pen.smoothing)
          : [px, py];
      // Buffer samples and flush into reactive state at most once per animation
      // frame: mutating $state per sample made the live preview rebuild its
      // entire SVG path per sample — O(n²) per stroke, multi-second main-thread
      // freezes on long strokes (iPad).
      int.pendingPts.push(pt as [number, number]);
      int.pendingWs.push(
        pointWidth(prefs.pen.width, ev.pressure, speed, prefs.pen.pressure, prefs.pen.tip)
      );
    }
    scheduleSampleFlush(store);
  } else {
    drawing.caret = { x, y };
  }
}

/** Append buffered pen samples to the reactive drawing state. Called at most
 *  once per animation frame while drawing, and synchronously on pointerup
 *  before the stroke is handed off. */
export function flushPendingSamples(store: EditorStore): void {
  const int = store.int;
  if (int.flushRaf !== undefined) {
    cancelAnimationFrame(int.flushRaf);
    int.flushRaf = undefined;
  }
  const drawing = store.drawing;
  if (!drawing || drawing.kind !== 'pen' || int.pendingPts.length === 0) {
    int.pendingPts.length = 0;
    int.pendingWs.length = 0;
    return;
  }
  for (let i = 0; i < int.pendingPts.length; i++) {
    drawing.points.push(int.pendingPts[i]);
    drawing.widths.push(int.pendingWs[i]);
  }
  int.pendingPts.length = 0;
  int.pendingWs.length = 0;
}

function scheduleSampleFlush(store: EditorStore): void {
  const int = store.int;
  if (int.flushRaf !== undefined) return;
  int.flushRaf = requestAnimationFrame(() => {
    int.flushRaf = undefined;
    flushPendingSamples(store);
  });
}

export function onPointerUp(store: EditorStore, pv: PageView | null, e?: PointerEvent): void {
  const int = store.int;
  // pointerup can carry the final position — flush buffered samples first so
  // the handoff below sees the complete stroke
  flushPendingSamples(store);
  // with capture on the container the event target is the container — resolve
  // the page from the pointer's track recorded at pointerdown
  if (e) {
    const track = int.activePointers.get(e.pointerId);
    if (track?.pvNum != null) pv = store.pages[track.pvNum - 1] ?? null;
  }
  const drawing = store.drawing;
  if (!pv || !drawing || drawing.page !== pv.num) return;
  if (drawing.kind === 'pen') {
    if (e) {
      // pointerup can be the only event that carries the final position. Flush
      // it as a raw endpoint so the filter cannot leave a fast flick short.
      const pageEl = store.int.pageEls[pv.num];
      const rect = (pageEl ?? (e.currentTarget as HTMLElement)).getBoundingClientRect();
      const [x, y] = toPdf(store, pv, e, rect);
      const lastRaw = drawing.smooth;
      const last = drawing.points[drawing.points.length - 1];
      const sameRaw = Math.hypot(x - lastRaw.x, y - lastRaw.y) < 0.001;
      const sameStored = Math.hypot(x - last[0], y - last[1]) < 0.001;
      if (!sameRaw || !sameStored) {
        const dt = Math.max(1, e.timeStamp - lastRaw.t);
        const speed = Math.hypot(x - lastRaw.x, y - lastRaw.y) / (dt / 1000);
        const w = pointWidth(prefs.pen.width, e.pressure, speed, prefs.pen.pressure, prefs.pen.tip);
        if (sameRaw) {
          drawing.points[drawing.points.length - 1] = [x, y];
          drawing.widths[drawing.widths.length - 1] = w;
        } else {
          drawing.points.push([x, y]);
          drawing.widths.push(w);
        }
      }
      lastRaw.x = x;
      lastRaw.y = y;
      lastRaw.fx = x;
      lastRaw.fy = y;
      lastRaw.t = e.timeStamp;
    }
    // Hand off in one direction only: remove the live preview before the
    // optimistic op enters store.ops, otherwise both render for a frame.
    store.drawing = null;
    const op = sendStroke(store, drawing);
    if (op) store.history = recordCreate(store.history, op);
    store.strokeId = null;
  } else {
    // character-level text selection on drag; clicks: 1 = nothing, 2 = word, 3 = line
    const { anchor, caret, click } = drawing;
    const dist = Math.hypot(caret.x - anchor.x, caret.y - anchor.y);
    if (dist >= 3) {
      int.clickCount = 0;
      int.lastClickPos = null;
      store.multiClickOp = null;
      sendHighlight(store, pv, selectionQuads(pv.textItems, anchor, caret));
    } else if (click === 'double' || click === 'triple') {
      replaceMultiClick(store, anchor);
      const q = clickQuad(store, pv, anchor, click);
      if (q) {
        const op = sendHighlight(store, pv, [q]);
        if (op) store.multiClickOp = { id: op.id, x: anchor.x, y: anchor.y };
      }
    }
  }
  store.drawing = null;
}

export function onPointerEnd(store: EditorStore, e: PointerEvent): void {
  endPointer(store, e, tapDetector);
}

export function cancelDrawing(store: EditorStore): void {
  const int = store.int;
  if (int.flushRaf !== undefined) {
    cancelAnimationFrame(int.flushRaf);
    int.flushRaf = undefined;
  }
  int.pendingPts.length = 0;
  int.pendingWs.length = 0;
  store.drawing = null;
  store.strokeId = null;
  int.fingerPanId = null;
}

/** Hover char rect for the indicator (null when not over text). */
export function hoverCharRect(pv: PageView, hover: { x: number; y: number } | null) {
  return hover ? charRectAt(pv.textItems, hover) : null;
}

export type { PdfPoint };
