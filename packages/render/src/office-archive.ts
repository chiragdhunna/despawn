import { unzipSync } from 'fflate';

const MAX_PARTS = 1024;
const MAX_EXPANDED_BYTES = 4 * 1024 * 1024;

export class OfficeError extends Error {
  constructor(readonly code: 'UNSUPPORTED' | 'CORRUPT' | 'TOO_MANY_PAGES') {
    super(code);
  }
}

function included(name: string): boolean {
  return (
    [
      '[Content_Types].xml',
      'word/document.xml',
      'word/styles.xml',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/sharedStrings.xml',
      'xl/styles.xml',
    ].includes(name) || /^xl\/worksheets\/[A-Za-z0-9_.-]+\.xml$/.test(name)
  );
}

/** Extracts only known XML parts. File paths, declared lengths and archive structure are untrusted. */
export function officeParts(bytes: Uint8Array): Record<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  let ending = bytes.length - 22;
  while (ending >= Math.max(0, bytes.length - 65557)) {
    if (u32(ending) === 0x06054b50 && ending + 22 + u16(ending + 20) === bytes.length) {
      break;
    }
    ending--;
  }
  if (ending < Math.max(0, bytes.length - 65557)) throw new OfficeError('CORRUPT');
  const count = u16(ending + 10);
  const start = u32(ending + 16);
  const length = u32(ending + 12);
  if (
    u16(ending + 4) !== 0 ||
    u16(ending + 6) !== 0 ||
    u16(ending + 8) !== count ||
    count === 0 ||
    count > MAX_PARTS ||
    start + length !== ending ||
    (ending >= 20 && u32(ending - 20) === 0x07064b50)
  )
    throw new OfficeError('UNSUPPORTED');

  let expanded = 0;
  const sizes = new Map<string, number>();
  const parts = unzipSync(bytes, {
    filter: ({ name, size, originalSize, compression }) => {
      if (!included(name)) return false;
      expanded += originalSize;
      if (
        sizes.has(name) ||
        size > bytes.length ||
        originalSize < 1 ||
        expanded > MAX_EXPANDED_BYTES ||
        (compression !== 0 && compression !== 8) ||
        (compression === 0 && size !== originalSize)
      )
        throw new OfficeError('UNSUPPORTED');
      sizes.set(name, originalSize);
      return true;
    },
  });
  for (const [name, size] of sizes) {
    if (parts[name]?.length !== size) throw new OfficeError('CORRUPT');
  }
  return parts;
}
