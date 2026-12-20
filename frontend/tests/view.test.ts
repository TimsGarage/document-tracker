import { describe, expect, it } from 'vitest';
import { positionPayload } from '../src/lib/editor/view';
import { ZOOM_MAX, ZOOM_MIN } from '../src/lib/gestures';

describe('positionPayload', () => {
  it('saves the CURRENT scroll (last writer wins — scrolling back up persists too)', () => {
    expect(positionPayload({ scrollTop: 100, scrollLeft: 0 }, 2)).toEqual({
      scrollTop: 100,
      scrollLeft: 0,
      zoom: 2
    });
    expect(positionPayload({ scrollTop: 3000, scrollLeft: 5 }, 1.5)).toEqual({
      scrollTop: 3000,
      scrollLeft: 5,
      zoom: 1.5
    });
  });

  it('sanitizes offsets and clamps zoom', () => {
    expect(positionPayload({ scrollTop: -5, scrollLeft: -10 }, 99)).toEqual({
      scrollTop: 0,
      scrollLeft: 0,
      zoom: ZOOM_MAX
    });
    expect(positionPayload({ scrollTop: 0, scrollLeft: 0 }, 0.01).zoom).toBe(ZOOM_MIN);
  });
});
