import { describe, expect, it } from 'vitest';
import { tiffPages } from './tiff-plan.js';

function grayscaleTiff(width = 4, height = 4, next = 0) {
  const bytes = new Uint8Array(256);
  const view = new DataView(bytes.buffer);
  const u16 = (offset: number, value: number) => view.setUint16(offset, value, true);
  const u32 = (offset: number, value: number) => view.setUint32(offset, value, true);
  const tags = [
    [256, width],
    [257, height],
    [258, 8],
    [259, 1],
    [262, 1],
    [273, 240],
    [277, 1],
    [278, 4],
    [279, 16],
  ] as const;
  u16(0, 0x4949);
  u16(2, 42);
  u32(4, 8);
  u16(8, tags.length);
  tags.forEach(([tag, value], index) => {
    const offset = 10 + index * 12;
    u16(offset, tag);
    u16(offset + 2, 4);
    u32(offset + 4, 1);
    u32(offset + 8, value);
  });
  u32(10 + tags.length * 12, next);
  return bytes;
}

describe('TIFF validation before decoding', () => {
  it('reads dimensions and strips from a classic little-endian TIFF', () => {
    expect(tiffPages(grayscaleTiff(), 50)).toMatchObject([{ width: 4, height: 4, orientation: 1 }]);
  });

  it('rejects oversized rasters, invalid strips, and cyclic or excessive page chains', () => {
    expect(() => tiffPages(grayscaleTiff(6000, 6000), 50)).toThrow('UNSUPPORTED');
    expect(() => tiffPages(grayscaleTiff(4, 5), 50)).toThrow('CORRUPT');
    expect(() => tiffPages(grayscaleTiff().subarray(0, 245), 50)).toThrow('CORRUPT');
    expect(() => tiffPages(grayscaleTiff(4, 4, 8), 50)).toThrow('CORRUPT');
    expect(() => tiffPages(grayscaleTiff(4, 4, 8), 1)).toThrow('TOO_MANY_PAGES');
  });
});
