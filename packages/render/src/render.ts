import { sniffLoose, type FileType } from './sniff.js';
import { readText, TEXT_COLUMNS, TEXT_LINES_PER_PAGE, type TextLayout } from './text-layout.js';
import { TiffError } from './tiff-plan.js';
import { openTiff } from './tiff-source.js';
import type { OfficePrint } from './office-layout.js';

export type RenderErrorCode =
  | 'UNSUPPORTED'
  | 'PASSWORD_REQUIRED'
  | 'PASSWORD_INCORRECT'
  | 'TOO_LARGE'
  | 'TEXT_TOO_LARGE'
  | 'OFFICE_TOO_LARGE'
  | 'TOO_MANY_PAGES'
  | 'CORRUPT';

export class RenderError extends Error {
  readonly code: RenderErrorCode;
  constructor(code: RenderErrorCode) {
    super(code);
    this.name = 'RenderError';
    this.code = code;
    Object.setPrototypeOf(this, RenderError.prototype);
  }
}

export interface RenderedPage {
  readonly canvas: HTMLCanvasElement;
  readonly width: number;
  readonly height: number;
}

export interface Source {
  readonly type: FileType;
  readonly pageCount: number;
  /** Images render at natural size within limits. PDFs and text honor the requested DPI. */
  renderPage(index: number, dpi?: number): Promise<RenderedPage>;
  destroy(): void;
}

export const MAX_FILE_BYTES = 60 * 1024 * 1024;
export const MAX_SOURCE_PAGES = 50;
const MAX_SIDE = 6000;
const MAX_AREA = 24_000_000;
const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_OFFICE_BYTES = 16 * 1024 * 1024;
const DOCUMENT_TIMEOUT_MS = 60_000;

function canvasOf(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function fitSize(w: number, h: number): { w: number; h: number } {
  const s = Math.min(1, MAX_SIDE / Math.max(w, h), Math.sqrt(MAX_AREA / (w * h)));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

async function openImage(file: Blob, type: FileType): Promise<Source> {
  const mime = type === 'svg' ? 'image/svg+xml' : `image/${type}`;
  const typed = new Blob([file], { type: mime });
  let decoded: { image: CanvasImageSource; width: number; height: number; destroy: () => void };
  try {
    const bitmap = await createImageBitmap(typed);
    decoded = {
      image: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      destroy: () => bitmap.close(),
    };
  } catch {
    if (type !== 'heic' && type !== 'heif') throw new RenderError('CORRUPT');
    const image = new Image();
    const url = URL.createObjectURL(typed);
    try {
      image.src = url;
      await image.decode();
      decoded = {
        image,
        width: image.naturalWidth,
        height: image.naturalHeight,
        destroy: () => image.removeAttribute('src'),
      };
    } catch {
      throw new RenderError('UNSUPPORTED');
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  return {
    type,
    pageCount: 1,
    renderPage: () => {
      const size = fitSize(decoded.width, decoded.height);
      const c = canvasOf(size.w, size.h);
      const ctx = c.getContext('2d');
      if (ctx === null) {
        return Promise.reject(new RenderError('CORRUPT'));
      }
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(decoded.image, 0, 0, size.w, size.h);
      return Promise.resolve({ canvas: c, width: size.w, height: size.h });
    },
    destroy: decoded.destroy,
  };
}

async function openText(file: Blob, dpi: number): Promise<Source> {
  if (file.size > MAX_TEXT_BYTES) throw new RenderError('TEXT_TOO_LARGE');
  const bytes = await file.arrayBuffer();
  const worker = new Worker(new URL('./text.worker.ts', import.meta.url), { type: 'module' });
  const result = await documentWorker<TextLayout>(worker, bytes);
  if (result.type !== 'pages') {
    throw new RenderError(result.type === 'too-many-pages' ? 'TOO_MANY_PAGES' : 'UNSUPPORTED');
  }
  return textSource('text', result.pages, dpi);
}

async function openOffice(file: Blob, dpi: number): Promise<Source> {
  if (file.size > MAX_OFFICE_BYTES) throw new RenderError('OFFICE_TOO_LARGE');
  const bytes = await file.arrayBuffer();
  const worker = new Worker(new URL('./office.worker.ts', import.meta.url), { type: 'module' });
  const result = await documentWorker<OfficePrint | { type: 'error'; code: RenderErrorCode }>(
    worker,
    bytes,
  );
  if (result.type === 'error') throw new RenderError(result.code);
  return textSource(result.type, result.pages, dpi);
}

function documentWorker<T>(worker: Worker, bytes: ArrayBuffer): Promise<T> {
  return new Promise((resolve, reject) => {
    const fail = (): void => {
      clearTimeout(timer);
      worker.terminate();
      reject(new RenderError('CORRUPT'));
    };
    const timer = setTimeout(fail, DOCUMENT_TIMEOUT_MS);
    worker.onerror = fail;
    worker.onmessageerror = fail;
    worker.onmessage = (event: MessageEvent<T>) => {
      clearTimeout(timer);
      worker.terminate();
      resolve(event.data);
    };
    try {
      worker.postMessage({ bytes, maxPages: MAX_SOURCE_PAGES }, [bytes]);
    } catch {
      fail();
    }
  });
}

function textSource(type: 'text' | 'docx' | 'xlsx', pages: string[][], dpi: number): Source {
  return {
    type,
    pageCount: pages.length,
    renderPage: async (index, override) => {
      const lines = pages[index];
      if (lines === undefined) throw new RenderError('CORRUPT');
      const scale = (override ?? dpi) / 72;
      const size = fitSize(595.28 * scale, 841.89 * scale);
      const canvas = canvasOf(size.w, size.h);
      const context = canvas.getContext('2d');
      if (context === null) throw new RenderError('CORRUPT');
      const margin = Math.round(size.w * 0.07);
      const width = size.w - 2 * margin;
      const step = (size.h - 2 * margin) / TEXT_LINES_PER_PAGE;
      context.fillStyle = '#fff';
      context.fillRect(0, 0, size.w, size.h);
      context.fillStyle = '#000';
      context.font = `${Math.max(1, Math.floor(width / (TEXT_COLUMNS * 0.61)))}px monospace`;
      context.textBaseline = 'top';
      lines.forEach((line, i) => context.fillText(line, margin, margin + step * i, width));
      return { canvas, width: size.w, height: size.h };
    },
    destroy: () => {
      pages.length = 0;
    },
  };
}

async function openPdf(file: Blob, dpi: number, password?: string): Promise<Source> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url,
  ).toString();
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({
    data,
    password,
    enableXfa: false,
    useSystemFonts: true,
    stopAtErrors: false,
  });
  let doc: Awaited<typeof task.promise>;
  try {
    doc = await task.promise;
  } catch (e) {
    await task.destroy().catch(() => undefined);
    if (typeof e === 'object' && e !== null && 'name' in e && e.name === 'PasswordException') {
      const code = 'code' in e ? e.code : undefined;
      throw new RenderError(code === 2 ? 'PASSWORD_INCORRECT' : 'PASSWORD_REQUIRED');
    }
    throw new RenderError('CORRUPT');
  }
  if (doc.numPages > MAX_SOURCE_PAGES) {
    void task.destroy();
    throw new RenderError('TOO_MANY_PAGES');
  }
  return {
    type: 'pdf',
    pageCount: doc.numPages,
    renderPage: async (index, dpiOverride) => {
      const useDpi = dpiOverride ?? dpi;
      const page = await doc.getPage(index + 1);
      const base = page.getViewport({ scale: useDpi / 72 });
      const size = fitSize(base.width, base.height);
      const viewport = page.getViewport({ scale: (useDpi / 72) * (size.w / base.width) });
      const canvas = canvasOf(Math.round(viewport.width), Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (ctx === null) {
        throw new RenderError('CORRUPT');
      }
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      page.cleanup();
      return { canvas, width: canvas.width, height: canvas.height };
    },
    destroy: () => void task.destroy(),
  };
}

/** Opens any supported file. Type comes from the bytes, not the name. */
export async function openSource(
  file: Blob,
  opts: { dpi?: number; password?: string } = {},
): Promise<Source> {
  if (file.size > MAX_FILE_BYTES) {
    throw new RenderError('TOO_LARGE');
  }
  const head = new Uint8Array(await file.slice(0, 1100).arrayBuffer());
  const type = sniffLoose(head);
  if (type === 'unknown') {
    const text = readText(head, head.byteLength < file.size);
    if (text === null || text.trim() === '') throw new RenderError('UNSUPPORTED');
    return openText(file, opts.dpi ?? 200);
  }
  if (type === 'pdf') {
    return openPdf(file, opts.dpi ?? 200, opts.password);
  }
  if (type === 'zip') {
    return openOffice(file, opts.dpi ?? 200);
  }
  if (type === 'tiff') {
    try {
      return await openTiff(file, MAX_SOURCE_PAGES);
    } catch (error) {
      throw new RenderError(error instanceof TiffError ? error.code : 'CORRUPT');
    }
  }
  return openImage(file, type);
}
