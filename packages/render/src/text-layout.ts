export const TEXT_COLUMNS = 86;
export const TEXT_LINES_PER_PAGE = 56;
const MAX_TABLE_COLUMNS = 16;

export type TextLayout =
  | { readonly type: 'pages'; readonly pages: string[][] }
  | { readonly type: 'unsupported' | 'too-many-pages' };

/** Recognizes printable UTF-8 without treating a truncated probe as a full document. */
export function readText(bytes: Uint8Array, partial = false): string | null {
  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: partial });
  } catch {
    return null;
  }
  for (let i = 0; i < decoded.length; i++) {
    const code = decoded.charCodeAt(i);
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || (code >= 127 && code <= 159)) {
      return null;
    }
  }
  return decoded;
}

/** Wraps literal text at fixed-width print columns. */
export function wrapText(text: string, width = TEXT_COLUMNS): string[] {
  const characters = Array.from(text.replaceAll('\t', '    '));
  const lines: string[] = [];
  for (let start = 0; start < characters.length; start += width) {
    lines.push(characters.slice(start, start + width).join(''));
  }
  return lines.length === 0 ? [''] : lines;
}

/** Reads quoted fields and requires consistent columns before treating content as a table. */
function table(text: string, delimiter: string): string[][] | null {
  if (!text.includes(delimiter) || !text.includes('\n')) return null;
  const rows: string[][] = [];
  let row: string[] = [];
  let start = 0;
  let field = '';
  let quoted = false;
  let justClosed = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') continue;
      field += text.slice(start, i);
      if (text[i + 1] === '"') {
        field += '"';
        start = i + 2;
        i++;
      } else {
        quoted = false;
        justClosed = true;
      }
      continue;
    }
    if (char === delimiter || char === '\n') {
      row.push(justClosed ? field : text.slice(start, i));
      if (row.length > MAX_TABLE_COLUMNS) return null;
      if (char === '\n') {
        if (row.length !== (rows[0]?.length ?? row.length)) return null;
        rows.push(row);
        row = [];
      }
      field = '';
      start = i + 1;
      justClosed = false;
    } else if (char === '"' && i === start && !justClosed) {
      quoted = true;
      start++;
    } else if (justClosed || char === '"') {
      return null;
    }
  }
  if (quoted) return null;
  row.push(justClosed ? field : text.slice(start));
  if (row.length !== (rows[0]?.length ?? row.length)) return null;
  rows.push(row);
  return rows.length >= 2 && row.length >= 2 ? rows : null;
}

/** Renders cells in aligned, wrapped columns. */
export function* tableLines(rows: readonly (readonly string[])[]): Iterable<string> {
  const count = rows[0]?.length ?? 1;
  const width = Math.floor((TEXT_COLUMNS - (count - 1) * 3) / count);
  for (const row of rows) {
    const cells = row.map((cell) => cell.split('\n').flatMap((part) => wrapText(part, width)));
    const height = Math.max(...cells.map((cell) => cell.length));
    for (let y = 0; y < height; y++) {
      yield cells
        .map((cell) => (cell[y] ?? '').padEnd(width))
        .join(' | ')
        .trimEnd();
    }
  }
}

function* lines(text: string): Iterable<string> {
  const rows = table(text, '\t') ?? table(text, ',');
  if (rows !== null) yield* tableLines(rows);
  else for (const line of text.split('\n')) yield* wrapText(line);
}

/** Groups prewrapped rows into at most the requested number of printable pages. */
export function paginateLines(rows: Iterable<string>, maxPages: number): TextLayout {
  const pages: string[][] = [];
  let page: string[] = [];
  for (const line of rows) {
    if (pages.length === maxPages) return { type: 'too-many-pages' };
    page.push(line);
    if (page.length === TEXT_LINES_PER_PAGE) {
      pages.push(page);
      page = [];
    }
  }
  if (page.length > 0) pages.push(page);
  return { type: 'pages', pages };
}

/** Paginates literal text or a delimited table into bounded monochrome print lines. */
export function prepareText(bytes: Uint8Array, maxPages: number): TextLayout {
  const decoded = readText(bytes);
  if (decoded === null || decoded.trim() === '') return { type: 'unsupported' };
  return paginateLines(lines(decoded.replace(/\r\n?/g, '\n').trimEnd()), maxPages);
}
