import { describe, expect, it } from 'vitest';
import { maskRegion } from './mask.js';

describe('source-page mask coordinates', () => {
  it('clips a reverse drag to the page and preserves its mask type', () => {
    expect(maskRegion('black', [1.04, 0.9], [0.2, -0.1])).toEqual({
      kind: 'black',
      left: 0.2,
      top: 0,
      right: 1,
      bottom: 0.9,
    });
  });

  it('ignores rectangles with no covered area and non-finite input', () => {
    expect(maskRegion('blur', [0.2, 0.3], [0.2, 0.8])).toBeNull();
    expect(maskRegion('blur', [-0.5, 0.3], [-0.2, 0.8])).toBeNull();
    expect(maskRegion('blur', [0.2, 0.3], [NaN, 0.8])).toBeNull();
  });
});
