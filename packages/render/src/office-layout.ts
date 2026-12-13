import { officeParts, OfficeError } from './office-archive.js';
import { attribute, readXml, type Element } from './office-xml.js';
import { paginateLines, tableLines, wrapText } from './text-layout.js';

const PACKAGE_TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';
const PACKAGE_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const WORD_MAIN =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
const SHEET_MAIN = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
const MAX_COLUMNS = 64;
const MAX_ROWS = 3000;
const MAX_CELL_CHARS = 4096;
const PRINT_COLUMNS = 8;

export interface OfficePrint {
  readonly type: 'docx' | 'xlsx';
  readonly pages: string[][];
}

function family(element: Element, name: 'wordprocessingml' | 'spreadsheetml'): boolean {
  return (
    element.uri === `http://schemas.openxmlformats.org/${name}/2006/main` ||
    element.uri === `http://purl.oclc.org/ooxml/${name}/main`
  );
}

function relation(value: string, target: string): boolean {
  return (
    value === `http://schemas.openxmlformats.org/officeDocument/2006/relationships/${target}` ||
    value === `http://purl.oclc.org/ooxml/officeDocument/relationships/${target}`
  );
}

function mandatory(parts: Record<string, Uint8Array>, name: string): Uint8Array {
  const part = parts[name];
  if (part === undefined) throw new OfficeError('CORRUPT');
  return part;
}

function convert(lines: Iterable<string>, remaining: number): string[][] {
  const result = paginateLines(lines, remaining);
  if (result.type === 'too-many-pages') throw new OfficeError('TOO_MANY_PAGES');
  if (result.type !== 'pages') throw new OfficeError('UNSUPPORTED');
  return result.pages;
}

function wordDocuments(parts: Record<string, Uint8Array>, maxPages: number): OfficePrint {
  const hidden = new Set(['vanish', 'webHidden', 'specVanish']);
  const excluded = new Set(['del', 'moveFrom', 'drawing', 'pict', 'object', 'altChunk']);
  const testHidden = (element: Element): void => {
    if (family(element, 'wordprocessingml') && hidden.has(element.local)) {
      throw new OfficeError('UNSUPPORTED');
    }
  };
  if (parts['word/styles.xml'] !== undefined)
    readXml(parts['word/styles.xml'], { start: testHidden });

  const lines: string[] = [];
  let paragraph: string[] | null = null;
  let capture = false;
  let skip = 0;
  readXml(mandatory(parts, 'word/document.xml'), {
    start: (element) => {
      if (skip > 0 || (family(element, 'wordprocessingml') && excluded.has(element.local))) {
        skip++;
        return;
      }
      if (!family(element, 'wordprocessingml')) return;
      testHidden(element);
      if (element.local === 'p') paragraph = [];
      if (element.local === 't') capture = true;
      if (element.local === 'tab') paragraph?.push('\t');
      if (element.local === 'br' || element.local === 'cr') paragraph?.push('\n');
    },
    end: (element) => {
      if (skip > 0) {
        skip--;
        return;
      }
      if (!family(element, 'wordprocessingml')) return;
      if (element.local === 't') capture = false;
      if (element.local === 'p' && paragraph !== null) {
        for (const line of paragraph.join('').split('\n')) lines.push(...wrapText(line));
        paragraph = null;
      }
    },
    text: (value) => {
      if (capture && skip === 0) paragraph?.push(value);
    },
  });
  if (!lines.some((line) => line.trim() !== '')) throw new OfficeError('UNSUPPORTED');
  return { type: 'docx', pages: convert(lines, maxPages) };
}

function sharedStrings(part: Uint8Array | undefined): string[] {
  if (part === undefined) return [];
  const values: string[] = [];
  let current = '';
  let capture = false;
  let phonetic = false;
  readXml(part, {
    start: (element) => {
      if (!family(element, 'spreadsheetml')) return;
      if (element.local === 'si') current = '';
      if (element.local === 'rPh') phonetic = true;
      if (element.local === 't') capture = !phonetic;
    },
    text: (value) => {
      if (capture) {
        if (current.length + value.length > MAX_CELL_CHARS) throw new OfficeError('UNSUPPORTED');
        current += value;
      }
    },
    end: (element) => {
      if (!family(element, 'spreadsheetml')) return;
      if (element.local === 't') capture = false;
      if (element.local === 'rPh') phonetic = false;
      if (element.local === 'si') values.push(current);
    },
  });
  return values;
}

function column(reference: string | undefined, fallback: number): number {
  if (reference === undefined) return fallback;
  const letters = /^([A-Z]{1,3})[1-9]\d*$/.exec(reference)?.[1];
  if (letters === undefined) throw new OfficeError('CORRUPT');
  return (
    Array.from(letters).reduce((result, letter) => result * 26 + letter.charCodeAt(0) - 64, 0) - 1
  );
}

function isHidden(value: string | undefined): boolean {
  return value === '1' || value === 'true';
}

function sheetRows(bytes: Uint8Array, strings: readonly string[]): string[][] {
  const rows: string[][] = [];
  const hiddenColumns = new Set<number>();
  let cells: string[] | null = null;
  let cell: { column: number; type: string; value: string } | null = null;
  let capture = false;
  let nextColumn = 0;
  readXml(bytes, {
    start: (element) => {
      if (!family(element, 'spreadsheetml')) return;
      if (element.local === 'col' && isHidden(attribute(element, 'hidden'))) {
        const min = Number(attribute(element, 'min'));
        const max = Number(attribute(element, 'max'));
        if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max < min) {
          throw new OfficeError('CORRUPT');
        }
        for (let i = min - 1; i < Math.min(max, MAX_COLUMNS); i++) hiddenColumns.add(i);
      }
      if (element.local === 'row') {
        cells = isHidden(attribute(element, 'hidden')) ? null : [];
        nextColumn = 0;
      }
      if (element.local === 'c' && cells !== null) {
        const index = column(attribute(element, 'r'), nextColumn);
        if (index >= MAX_COLUMNS) throw new OfficeError('UNSUPPORTED');
        nextColumn = index + 1;
        cell = { column: index, type: attribute(element, 't') ?? '', value: '' };
      }
      if (cell !== null) {
        capture ||= element.local === 'v' || (element.local === 't' && cell.type === 'inlineStr');
      }
    },
    text: (value) => {
      if (capture && cell !== null) {
        if (cell.value.length + value.length > MAX_CELL_CHARS) throw new OfficeError('UNSUPPORTED');
        cell.value += value;
      }
    },
    end: (element) => {
      if (!family(element, 'spreadsheetml')) return;
      if (element.local === 'v' || element.local === 't') capture = false;
      if (element.local === 'c' && cell !== null && cells !== null) {
        const { column: index, type, value } = cell;
        cells[index] =
          type === 's'
            ? (strings[Number(value)] ?? '')
            : type === 'b'
              ? value === '1'
                ? 'TRUE'
                : 'FALSE'
              : value;
        cell = null;
      }
      if (element.local === 'row' && cells !== null) {
        if (rows.length >= MAX_ROWS) throw new OfficeError('UNSUPPORTED');
        rows.push(cells);
        cells = null;
      }
    },
  });
  return rows.map((row) =>
    Array.from(row, (value) => value ?? '').filter((_, index) => !hiddenColumns.has(index)),
  );
}

function* worksheet(name: string, rows: string[][]): Iterable<string> {
  const width = Math.max(1, ...rows.map((row) => row.length));
  for (let start = 0; start < width; start += PRINT_COLUMNS) {
    yield* wrapText(name);
    if (width > PRINT_COLUMNS) yield `[${start + 1}–${Math.min(width, start + PRINT_COLUMNS)}]`;
    yield '';
    const count = Math.min(PRINT_COLUMNS, width - start);
    yield* tableLines(
      rows.map((row) => Array.from({ length: count }, (_, index) => row[start + index] ?? '')),
    );
  }
}

function workbooks(parts: Record<string, Uint8Array>, maxPages: number): OfficePrint {
  if (parts['xl/styles.xml'] !== undefined) {
    readXml(parts['xl/styles.xml'], {
      start: (element) => {
        if (
          family(element, 'spreadsheetml') &&
          element.local === 'numFmt' &&
          attribute(element, 'formatCode')?.replace(/\s/gu, '').includes(';;;')
        ) {
          throw new OfficeError('UNSUPPORTED');
        }
      },
    });
  }

  const relationships = new Map<string, string>();
  readXml(mandatory(parts, 'xl/_rels/workbook.xml.rels'), {
    start: (element) => {
      if (
        element.uri !== PACKAGE_RELS ||
        element.local !== 'Relationship' ||
        !relation(attribute(element, 'Type') ?? '', 'worksheet')
      )
        return;
      const id = attribute(element, 'Id');
      const target = attribute(element, 'Target');
      if (
        id === undefined ||
        target === undefined ||
        attribute(element, 'TargetMode') === 'External'
      )
        return;
      const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
      if (/^xl\/worksheets\/[A-Za-z0-9_.-]+\.xml$/.test(path)) relationships.set(id, path);
    },
  });

  const strings = sharedStrings(parts['xl/sharedStrings.xml']);
  const pages: string[][] = [];
  readXml(mandatory(parts, 'xl/workbook.xml'), {
    start: (element) => {
      if (
        !family(element, 'spreadsheetml') ||
        element.local !== 'sheet' ||
        (attribute(element, 'state') ?? 'visible') !== 'visible'
      )
        return;
      const id = Object.values(element.attributes).find(
        (attr) =>
          attr.local === 'id' &&
          (attr.uri === 'http://schemas.openxmlformats.org/officeDocument/2006/relationships' ||
            attr.uri === 'http://purl.oclc.org/ooxml/officeDocument/relationships'),
      )?.value;
      const path = id === undefined ? undefined : relationships.get(id);
      if (path === undefined) throw new OfficeError('UNSUPPORTED');
      const sheet = worksheet(
        attribute(element, 'name') ?? '',
        sheetRows(mandatory(parts, path), strings),
      );
      pages.push(...convert(sheet, maxPages - pages.length));
    },
  });
  if (pages.length === 0) throw new OfficeError('UNSUPPORTED');
  return { type: 'xlsx', pages };
}

/** Converts a narrow OOXML subset to on-device printable text and tables. */
export function renderOffice(bytes: Uint8Array, maxPages: number): OfficePrint {
  const parts = officeParts(bytes);
  const types = parts['[Content_Types].xml'];
  if (types === undefined) throw new OfficeError('UNSUPPORTED');
  const formats = new Set<'docx' | 'xlsx'>();
  readXml(types, {
    start: (element) => {
      if (element.uri !== PACKAGE_TYPES || element.local !== 'Override') return;
      const name = attribute(element, 'PartName');
      const type = attribute(element, 'ContentType');
      if (name === '/word/document.xml' && type === WORD_MAIN) formats.add('docx');
      if (name === '/xl/workbook.xml' && type === SHEET_MAIN) formats.add('xlsx');
    },
  });
  if (formats.size !== 1) throw new OfficeError('UNSUPPORTED');
  return formats.has('docx') ? wordDocuments(parts, maxPages) : workbooks(parts, maxPages);
}
