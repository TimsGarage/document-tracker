/**
 * Pen smoothing + width shaping (pure, unit-tested).
 *
 * - one-euro-style low-pass filter for jittery Apple Pencil input
 * - pressure/velocity-based per-point width
 * - soft taper at stroke ends
 */

export interface SmoothState {
  x: number;
  y: number;
  fx: number;
  fy: number;
  t: number;
}

export const smoothInit = (p: [number, number], now: number): SmoothState => ({
  x: p[0],
  y: p[1],
  fx: p[0],
  fy: p[1],
  t: now
});

/**
 * Advance the filter one sample. `amount` 0..1 controls smoothing strength
 * (0 = raw, 1 = very smooth/slow). Returns the smoothed point.
 */
export function smoothStep(
  s: SmoothState,
  p: [number, number],
  now: number,
  amount: number
): [number, number] {
  const dt = Math.max(1, now - s.t) / 1000; // seconds
  // larger tau = more smoothing; amount 0 -> tau 0 (raw passthrough), 1 -> tau 0.12s
  const tau = amount * 0.12;
  const baseAlpha = tau <= 0 ? 1 : 1 / (1 + tau / dt);
  // A low-pass filter must not make a fast flick lag far behind the stylus.
  // Only large jumps get a responsiveness boost; ordinary samples retain the
  // requested smoothing strength (and small jitter remains filtered).
  const distance = Math.hypot(p[0] - s.fx, p[1] - s.fy);
  const boost = Math.max(0, Math.min(1, (distance - 24) / 24));
  const alpha = Math.max(baseAlpha, boost);
  s.fx += alpha * (p[0] - s.fx);
  s.fy += alpha * (p[1] - s.fy);
  s.x = p[0];
  s.y = p[1];
  s.t = now;
  return [s.fx, s.fy];
}

export const MIN_W = 0.3;
export const MAX_W = 6;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/**
 * Per-point width from base width, pen pressure (0..1, undefined for mouse)
 * and pointer speed (PDF pts/s — fast strokes get thinner).
 */
/** Pen tip character — modulates how width responds to speed and pressure. */
export type PenTip = 'fountain' | 'ballpoint' | 'brush';

export function pointWidth(
  base: number,
  pressure: number | undefined,
  speed: number,
  usePressure: boolean,
  tip: PenTip = 'ballpoint'
): number {
  let w = base;
  if (tip === 'fountain') {
    // expressive: strong velocity thinning, wide pressure swing
    w *= clamp(1.8 - speed / 1200, 0.35, 1.5);
    if (usePressure && pressure !== undefined && pressure > 0) w *= 0.4 + pressure * 1.2;
  } else if (tip === 'brush') {
    // broad base, mild speed effect, heavy pressure influence
    w *= 1.4 * clamp(1.3 - speed / 2500, 0.7, 1.2);
    if (usePressure && pressure !== undefined && pressure > 0) w *= 0.3 + pressure * 1.6;
  } else {
    // ballpoint: velocity thinning: fast -> up to 60% thinner
    w *= clamp(1.6 - speed / 1500, 0.4, 1.4);
    if (usePressure && pressure !== undefined && pressure > 0) {
      w *= 0.5 + pressure; // light touch -> half width, full press -> full
    }
  }
  return clamp(w, MIN_W, MAX_W);
}

/**
 * Soft endings: ramp the first/last `n` widths from `minFrac` up to full.
 * Returns a new array; no-op when off.
 */
export function taperWidths(widths: number[], on: boolean, n = 6, minFrac = 0.25): number[] {
  if (!on || widths.length <= 2) return widths;
  const out = widths.slice();
  const m = Math.min(n, Math.floor(out.length / 2));
  for (let i = 0; i < m; i++) {
    const f = minFrac + ((1 - minFrac) * (i + 1)) / m;
    out[i] *= f;
    out[out.length - 1 - i] *= f;
  }
  return out;
}
