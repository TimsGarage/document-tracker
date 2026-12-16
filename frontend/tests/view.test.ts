import { describe, expect, it } from 'vitest';
import { positionPayload } from '../src/lib/editor/view';
import { ZOOM_MAX, ZOOM_MIN } from '../src/lib/gestures';

describe('positionPayload', () => {
  it('uses the current scroll when it is deeper than the session max', () => {
    expect(positionPayload({ scrollTop: 800, scrollLeft: 20 }, 1.5, 500)).toEqual({
      scrollTop: 800,
      scrollLeft: 20,
      zoom: 1.5
    });
  });

  it('keeps the deepest scroll when the user scrolled back up', () => {
    expect(positionPayload({ scrollTop: 100, scrollLeft: 0 }, 2, 3000)).toEqual({
      scrollTop: 3000,
      scrollLeft: 0,
      zoom: 2
    });
  });

  it('sanitizes offsets and clamps zoom', () => {
    expect(positionPayload({ scrollTop: -5, scrollLeft: -10 }, 99, 0)).toEqual({
      scrollTop: 0,
      scrollLeft: 0,
      zoom: ZOOM_MAX
    });
    expect(positionPayload({ scrollTop: 0, scrollLeft: 0 }, 0.01, 0).zoom).toBe(ZOOM_MIN);
  });
});
