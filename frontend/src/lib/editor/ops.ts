import type { PageView } from '$lib/pdf/pdf';
import { applyUndo, recordCreate, recordDelete } from '$lib/history';
import { uid } from '$lib/util';
import { selectionQuads, wordQuadAt, lineQuadAt, type PdfPoint } from '$lib/pdf/geometry';
import { hitTestOp } from './hitTest';
import { taperWidths } from './smoothing';
import { prefs } from '$lib/prefs.svelte';
import type { AnnotationOp, HighlightData, StrokeData, TextData } from '$lib/types';
import type { EditorStore } from './store.svelte';

/** All annotations of one page (indexed lookup via store.opsByPage). */
export const pageOps = (store: EditorStore, n: number): AnnotationOp[] =>
  store.opsByPage.get(n) ?? [];

/** Send the in-progress stroke; returns the full op (used for undo history). */
export function sendStroke(store: EditorStore, drawing = store.drawing): AnnotationOp | null {
  if (!drawing || drawing.kind !== 'pen' || !store.strokeId) return null;
  const data: StrokeData = {
    points: drawing.points.map((p) => [...p] as [number, number]),
    color: prefs.pen.color,
    width: prefs.pen.width,
    widths: taperWidths(drawing.widths, prefs.pen.taper)
  };
  const op: AnnotationOp = {
    id: store.strokeId,
    docId: store.docId,
    kind: 'stroke',
    page: drawing.page,
    data,
    updatedAt: new Date().toISOString()
  };
  store.int.sync?.sendOp(op);
  return op;
}

/** Create + send a highlight op from quads; returns the op (undo + multi-click replacement). */
export function sendHighlight(
  store: EditorStore,
  pv: PageView,
  quads: number[][]
): AnnotationOp | null {
  if (!quads.length) return null;
  const data: HighlightData = { quads, color: store.hlColor };
  const op: AnnotationOp = {
    id: uid(),
    docId: store.docId,
    kind: 'highlight',
    page: pv.num,
    data,
    updatedAt: new Date().toISOString()
  };
  store.int.sync?.sendOp(op);
  store.history = recordCreate(store.history, op);
  return op;
}

/** Commit the text-note draft as an op. */
export function submitTextDraft(store: EditorStore): void {
  const draft = store.textDraft;
  if (!draft) return;
  const value = draft.value.trim();
  if (value) {
    const data: TextData = {
      x: draft.x,
      y: draft.y,
      text: value,
      color: store.textColor,
      size: 12
    };
    const op: AnnotationOp = {
      id: uid(),
      docId: store.docId,
      kind: 'text',
      page: draft.page,
      data,
      updatedAt: new Date().toISOString()
    };
    store.int.sync?.sendOp(op);
    store.history = recordCreate(store.history, op);
  }
  store.textDraft = null;
}

export function deleteSelected(store: EditorStore): void {
  if (!store.selected) return;
  const op = store.ops.get(store.selected);
  if (op) store.history = recordDelete(store.history, op);
  store.int.sync?.sendDelete(store.selected);
  store.selected = null;
}

export function undo(store: EditorStore): void {
  const { stack, action } = applyUndo(store.history);
  store.history = stack;
  if (!action) return;
  if (action.type === 'delete') store.int.sync?.sendDelete(action.id);
  else store.int.sync?.sendOp(action.op);
  store.selected = null;
}

/** Manual click counting (PointerEvent.detail is unreliable for touch/pen). */
export function registerClick(store: EditorStore, p: PdfPoint): 'single' | 'double' | 'triple' {
  const now = Date.now();
  const int = store.int;
  if (
    int.lastClickPos &&
    now - int.lastClickAt < 450 &&
    Math.hypot(p.x - int.lastClickPos.x, p.y - int.lastClickPos.y) < 8
  ) {
    int.clickCount++;
  } else {
    int.clickCount = 1;
  }
  int.lastClickAt = now;
  int.lastClickPos = p;
  return int.clickCount >= 3 ? 'triple' : int.clickCount === 2 ? 'double' : 'single';
}

/** Delete the previous multi-click highlight if it is at the same spot. */
export function replaceMultiClick(store: EditorStore, p: PdfPoint): void {
  const mc = store.multiClickOp;
  if (mc && Math.hypot(mc.x - p.x, mc.y - p.y) < 8) {
    store.int.sync?.sendDelete(mc.id);
    store.history = store.history.filter((h) => !(h.kind === 'create' && h.op.id === mc.id));
    store.multiClickOp = null;
  }
}

/** Highlight quads for the in-progress selection gesture (live preview). */
export function liveSelectionQuads(
  store: EditorStore,
  pv: PageView,
  d: Extract<import('./types').Drawing, { kind: 'highlight' }>
): number[][] {
  const dist = Math.hypot(d.caret.x - d.anchor.x, d.caret.y - d.anchor.y);
  if (dist < 3) return [];
  return selectionQuads(pv.textItems, d.anchor, d.caret);
}

/** Quads for a double/triple click at a point (word / line). */
export function clickQuad(
  store: EditorStore,
  pv: PageView,
  p: PdfPoint,
  click: string
): number[] | null {
  return click === 'double' ? wordQuadAt(pv.textItems, p) : lineQuadAt(pv.textItems, p);
}

/** Eraser: delete every annotation on the page hit by point p (undoable, synced).
 *  The hit radius is the user's eraser size pref, so the eraser scales like the pen. */
export function eraseAt(store: EditorStore, pv: PageView, p: PdfPoint): void {
  const tol = prefs.eraserSize;
  for (const op of pageOps(store, pv.num)) {
    if (!store.ops.has(op.id)) continue;
    if (hitTestOp(op, p, tol)) {
      store.history = recordDelete(store.history, op);
      store.int.sync?.sendDelete(op.id);
      if (store.selected === op.id) store.selected = null;
    }
  }
}
