export type FileType =
  | 'pdf'
  | 'png'
  | 'jpeg'
  | 'gif'
  | 'webp'
  | 'bmp'
  | 'svg'
  | 'avif'
  | 'heic'
  | 'heif'
  | 'tiff'
  | 'text'
  | 'zip'
  | 'docx'
  | 'xlsx'
  | 'unknown';

function starts(b: Uint8Array, sig: readonly number[], at = 0): boolean {
  return sig.every((v, i) => b[at + i] === v);
}

function stillImageBrand(head: Uint8Array): 'avif' | 'heic' | 'heif' | null {
  if (head.length < 16 || !starts(head, [0x66, 0x74, 0x79, 0x70], 4)) return null;
  const size = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(0);
  if (size < 16) return null;
  const word = (offset: number) => String.fromCharCode(...head.subarray(offset, offset + 4));
  const brands = new Set([word(8)]);
  for (let offset = 16; offset + 4 <= Math.min(size, head.length); offset += 4) {
    brands.add(word(offset));
  }
  if (brands.has('avif') || brands.has('avis')) return 'avif';
  if (
    ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs'].some((brand) =>
      brands.has(brand),
    )
  ) {
    return 'heic';
  }
  return brands.has('mif1') || brands.has('msf1') ? 'heif' : null;
}

/** Detects the type from file contents, never from the file name. */
export function sniff(head: Uint8Array): FileType {
  if (starts(head, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf'; // %PDF-
  if (starts(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (starts(head, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (starts(head, [0x47, 0x49, 0x46, 0x38])) return 'gif';
  if (starts(head, [0x52, 0x49, 0x46, 0x46]) && starts(head, [0x57, 0x45, 0x42, 0x50], 8))
    return 'webp';
  if (starts(head, [0x42, 0x4d])) return 'bmp';
  if (starts(head, [0x49, 0x49, 42, 0]) || starts(head, [0x4d, 0x4d, 0, 42])) return 'tiff';
  if (starts(head, [0x50, 0x4b, 0x03, 0x04])) return 'zip';
  const still = stillImageBrand(head);
  if (still !== null) return still;
  const text = new TextDecoder('utf-8').decode(head.subarray(0, 512)).trimStart().toLowerCase();
  if (text.indexOf('<svg') === 0 || (text.indexOf('<?xml') === 0 && text.indexOf('<svg') > 0))
    return 'svg';
  return 'unknown';
}

/** Pdf may have up to 1024 bytes of junk before the header; accept that like most readers do. */
export function sniffLoose(head: Uint8Array): FileType {
  const t = sniff(head);
  if (t !== 'unknown') return t;
  const s = new TextDecoder('latin1').decode(head.subarray(0, 1024));
  return s.indexOf('%PDF-') >= 0 ? 'pdf' : 'unknown';
}
