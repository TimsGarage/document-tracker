import {
  anchorContentPoint,
  clampZoom,
  pinchScale,
  scrollForAnchor,
  TapDetector,
  TAP_MOVE_PX,
  TAP_MAX_MS
} from '$lib/gestures';
import { undo } from './ops';
import type { EditorStore } from './store.svelte';
import type { PointerTrack } from './types';

export const pDist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);
export const centroid = (pts: { x: number; y: number }[]) => ({
  x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
  y: pts.reduce((s, p) => s + p.y, 0) / pts.length
});

/** Pan the scroll container by a client-space delta. */
export function applyPan(store: EditorStore, cx: number, cy: number): void {
  const int = store.int;
  const el = store.scrollEl;
  if (int.panLast && el) {
    el.scrollTop -= cy - int.panLast.y;
    el.scrollLeft -= cx - int.panLast.x;
  }
  int.panLast = { x: cx, y: cy };
}

/** Second pointer went down: begin a two-finger pan/pinch gesture. */
export function startTwoFingerGesture(store: EditorStore, pts: PointerTrack[]): void {
  const int = store.int;
  store.drawing = null;
  store.strokeId = null;
  int.fingerPanId = null;
  int.panLast = centroid(pts);
  int.gestureStartDist = pDist(pts[0], pts[1]);
  int.gestureStartZoom = store.zoom;
  int.zoomAnchored = false;
  int.pinchAnchor = null;
}

/** Two-finger move: pinch-zoom past the threshold (anchored at the midpoint), else pan.
 *  Both pointers must have travelled at least a few px — otherwise a resting
 *  palm plus one scrolling finger would read as a pinch and zoom the page. */
export function moveTwoFinger(store: EditorStore, pts: PointerTrack[]): void {
  const int = store.int;
  const c = centroid(pts);
  const d = pDist(pts[0], pts[1]);
  const bothMoved =
    pts.length >= 2 &&
    pts.every((p) => Math.hypot(p.x - p.startX, p.y - p.startY) >= 6);
  const scale = bothMoved ? pinchScale(int.gestureStartDist, d) : null;
  if (scale !== null) {
    int.zoomingUntil = Date.now() + 400; // freeze the render window mid-pinch
    if (!int.zoomAnchored) {
      int.gestureStartDist = d;
      int.gestureStartZoom = store.zoom;
      int.zoomAnchored = true;
      const el = store.scrollEl;
      if (el) {
        const R = el.getBoundingClientRect();
        const s0 = store.cssScale;
        int.pinchAnchor = {
          x: anchorContentPoint(el.scrollLeft, c.x - R.left, s0),
          y: anchorContentPoint(el.scrollTop, c.y - R.top, s0)
        };
      }
    }
    const z1 = clampZoom(int.gestureStartZoom * (d / int.gestureStartDist));
    // keep the pinch midpoint under the fingers while the layout scale changes
    const el = store.scrollEl;
    if (el && int.pinchAnchor) {
      const R = el.getBoundingClientRect();
      const s1 = z1 / store.renderedZoom;
      el.scrollLeft = scrollForAnchor(int.pinchAnchor.x, c.x - R.left, s1);
      el.scrollTop = scrollForAnchor(int.pinchAnchor.y, c.y - R.top, s1);
    }
    store.zoom = z1;
  } else {
    applyPan(store, c.x, c.y); // pure two-finger scroll before the pinch threshold
  }
}

/** Pointer lifted: detect two-finger double-tap (undo) and clean up. */
export function endPointer(store: EditorStore, e: PointerEvent, tapDetector: TapDetector): void {
  const int = store.int;
  const wasTwo = int.activePointers.size === 2;
  const track = int.activePointers.get(e.pointerId);
  int.activePointers.delete(e.pointerId);
  int.erasing = false; // button released: stop erasing
  if (int.fingerPanId === e.pointerId) int.fingerPanId = null;
  if (wasTwo && track) {
    const other = [...int.activePointers.values()][0];
    const startAt = Math.min(track.startAt, other?.startAt ?? track.startAt);
    const still =
      Math.hypot(track.x - track.startX, track.y - track.startY) < TAP_MOVE_PX &&
      (!other || Math.hypot(other.x - other.startX, other.y - other.startY) < TAP_MOVE_PX);
    if (still && Date.now() - startAt < TAP_MAX_MS && tapDetector.tap()) undo(store);
  }
  if (int.activePointers.size < 2) int.panLast = null;
}
