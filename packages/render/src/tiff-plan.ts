const MAX_PIXELS = 12_000_000;
const MAX_SIDE = 6000;
const MAX_TAGS = 256;
const KNOWN_TAGS = new Set([
  256, 257, 258, 259, 262, 266, 273, 274, 277, 278, 279, 284, 292, 293, 317, 320, 338, 339,
]);

export type TiffFailure = 'CORRUPT' | 'UNSUPPORTED' | 'TOO_MANY_PAGES';
export class TiffError extends Error {
  constructor(readonly code: TiffFailure) {
    super(code);
  }
}

export interface TiffPage {
  readonly tags: Record<string, number[]>;
  readonly width: number;
  readonly height: number;
  readonly orientation: number;
}

function page(tags: Record<string, number[]>, length: number): TiffPage {
  const value = (tag: number, fallback: number): number => tags[`t${tag}`]?.[0] ?? fallback;
  const width = value(256, 0);
  const height = value(257, 0);
  if (width === 0 || height === 0) throw new TiffError('CORRUPT');
  if (Math.max(width, height) > MAX_SIDE || width * height > MAX_PIXELS) {
    throw new TiffError('UNSUPPORTED');
  }
  const compression = value(259, 1);
  const photo = value(262, -1);
  const channels = value(277, 1);
  const bits = tags.t258 ?? [1];
  const orientation = value(274, 1);
  const bytesPerRow = Math.ceil((bits.reduce((sum, bit) => sum + bit, 0) * width) / 8);
  const rowsPerStrip = Math.min(value(278, height), height);
  const stripOffsets = tags.t273;
  const stripSizes = tags.t279;
  if (
    ![1, 3, 4, 5, 32773].includes(compression) ||
    ![0, 1, 2, 3].includes(photo) ||
    bits.length !== channels ||
    !bits.every((bit) => [1, 4, 8].includes(bit)) ||
    (photo === 2
      ? ![3, 4].includes(channels) || !bits.every((bit) => bit === 8)
      : channels !== 1) ||
    (photo === 3 && tags.t320?.length !== 3 * 2 ** (bits[0] ?? 0)) ||
    ([3, 4].includes(compression) && (photo > 1 || bits[0] !== 1)) ||
    value(284, 1) !== 1 ||
    !(tags.t339 ?? [1]).every((format) => format === 1) ||
    ![1, 2].includes(value(317, 1)) ||
    orientation < 1 ||
    orientation > 8 ||
    stripOffsets === undefined ||
    stripSizes === undefined
  ) {
    throw new TiffError('UNSUPPORTED');
  }
  if (
    rowsPerStrip < 1 ||
    stripSizes.length !== stripOffsets.length ||
    stripOffsets.length !== Math.ceil(height / rowsPerStrip)
  ) {
    throw new TiffError('CORRUPT');
  }
  stripOffsets.forEach((offset, index) => {
    const size = stripSizes[index] ?? 0;
    const rows = Math.min(rowsPerStrip, height - index * rowsPerStrip);
    if (
      offset < 8 ||
      size === 0 ||
      offset + size > length ||
      (compression === 1 && size < rows * bytesPerRow)
    ) {
      throw new TiffError('CORRUPT');
    }
  });
  return { tags, width, height, orientation };
}

/** Reads only classic TIFF image directories and validates pixel and strip bounds before decoding. */
export function tiffPages(bytes: Uint8Array, maxPages: number): TiffPage[] {
  if (bytes.length < 8) throw new TiffError('CORRUPT');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const order = view.getUint16(0);
  const littleEndian = order === 0x4949;
  const u16 = (offset: number) => view.getUint16(offset, littleEndian);
  const u32 = (offset: number) => view.getUint32(offset, littleEndian);
  if ((!littleEndian && order !== 0x4d4d) || u16(2) !== 42) throw new TiffError('UNSUPPORTED');

  const pages: TiffPage[] = [];
  const visited = new Set<number>();
  for (let offset = u32(4); offset !== 0;) {
    if (pages.length === maxPages) throw new TiffError('TOO_MANY_PAGES');
    if (offset < 8 || offset + 2 > bytes.length || visited.has(offset)) {
      throw new TiffError('CORRUPT');
    }
    visited.add(offset);
    const count = u16(offset);
    const next = offset + 2 + count * 12;
    if (count > MAX_TAGS || next + 4 > bytes.length) throw new TiffError('CORRUPT');
    const tags: Record<string, number[]> = {};
    for (let entry = offset + 2; entry < next; entry += 12) {
      const tag = u16(entry);
      if (!KNOWN_TAGS.has(tag)) continue;
      const type = u16(entry + 2);
      const elements = u32(entry + 4);
      const stride = type === 3 ? 2 : type === 4 ? 4 : 0;
      const size = stride * elements;
      const start = size <= 4 ? entry + 8 : u32(entry + 8);
      const key = `t${tag}`;
      const limit = tag === 273 || tag === 279 ? MAX_SIDE : tag === 320 ? 768 : 4;
      if (
        stride === 0 ||
        elements === 0 ||
        elements > limit ||
        start + size > bytes.length ||
        tags[key] !== undefined
      ) {
        throw new TiffError('CORRUPT');
      }
      const read = stride === 2 ? u16 : u32;
      tags[key] = Array.from({ length: elements }, (_, index) => read(start + index * stride));
    }
    pages.push(page(tags, bytes.length));
    offset = u32(next);
  }
  if (pages.length === 0) throw new TiffError('CORRUPT');
  return pages;
}
