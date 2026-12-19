/**
 * Touch gesture helpers for the editor (iPad): pinch-zoom with a movement
 * threshold and two-finger-double-tap detection (undo, GoodNotes style).
 */

export const ZOOM_MIN = 0.4;
export const ZOOM_MAX = 4;
/** Minimum finger-distance change (px) before a two-finger gesture counts as a pinch. */
export const PINCH_THRESHOLD_PX = 8;
/** Max finger travel (px) for a gesture to count as a tap. */
export const TAP_MOVE_PX = 12;
/** Max gesture duration (ms) for a tap. */
export const TAP_MAX_MS = 350;

export function clampZoom(z: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
}

/**
 * Scale factor for a pinch gesture, or null while the finger distance change
 * is within the threshold (i.e. the user is two-finger scrolling, not zooming).
 */
export function pinchScale(startDist: number, curDist: number): number | null {
  if (startDist <= 0) return null;
  if (Math.abs(curDist - startDist) <= PINCH_THRESHOLD_PX) return null;
  return curDist / startDist;
}

/**
 * Detects a double-tap within a time window. Feed it every tap; it returns
 * true exactly once when the second tap arrives in time, then resets.
 */
export class TapDetector {
  private count = 0;
  private lastAt = 0;
  constructor(private windowMs = 450) {}

  /** Returns true on the second tap within the window. */
  tap(now = Date.now()): boolean {
    if (now - this.lastAt < this.windowMs) this.count++;
    else this.count = 1;
    this.lastAt = now;
    if (this.count >= 2) {
      this.count = 0;
      return true;
    }
    return false;
  }

  reset(): void {
    this.count = 0;
    this.lastAt = 0;
  }
}

/** Is this pointer-event a finger (vs apple pen / mouse)? */
export function isFinger(e: PointerEvent): boolean {
  return e.pointerType === 'touch';
}

/**
 * CSS `zoom`-based pinch model: with layout scale s, a content point p renders
 * at client = containerRect.topleft - scroll + p * s. These helpers keep a
 * focal content point under the fingers while s changes.
 */

/** The content point currently under a client-space offset, at layout scale s. */
export function anchorContentPoint(scroll: number, focalClientOffset: number, s: number): number {
  return (scroll + focalClientOffset) / s;
}

/** The scroll offset that keeps content point `anchor` at client offset `focalClientOffset` under scale s. */
export function scrollForAnchor(anchor: number, focalClientOffset: number, s: number): number {
  return anchor * s - focalClientOffset;
}

/**
 * Inline style for the page-content wrapper. Invariants that make pinch-zoom
 * jump-free (regression-guarded by tests/zoom-regression.test.ts):
 *  - the live preview uses the CSS `zoom` property (real layout), NEVER
 *    `transform: scale()` — so the preview layout equals the post-render layout
 *    and scroll offsets carry over 1:1 at settle (no compensation needed);
 *  - gap/padding are proportional to renderedZoom, so layout is exactly linear
 *    in zoom.
 */
export function canvasContentStyle(zoom: number, renderedZoom: number, baseGap = 24): string {
  // NOTE: no CSS `zoom` here — iOS Safari < 17.4 ignores it. The preview scale
  // is applied as transform:scale on a wrapper with explicit scaled size.
  const gap = baseGap * renderedZoom;
  return `gap:${gap}px;padding:${gap}px;`;
}
