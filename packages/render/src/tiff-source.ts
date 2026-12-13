import type { Source } from './render.js';
import type { TiffCommand, TiffReply } from './tiff-channel.js';
import { TiffError } from './tiff-plan.js';

const REQUEST_TIMEOUT_MS = 60_000;

class TiffWorker {
  private readonly worker = new Worker(new URL('./tiff.worker.ts', import.meta.url), {
    type: 'module',
  });
  private readonly pending = new Map<
    number,
    { done: (reply: TiffReply) => void; fail: () => void; timer: number }
  >();
  private closed = false;
  private sequence = 0;

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<{ id: number; reply: TiffReply }>) => {
      const request = this.pending.get(data.id);
      if (request === undefined) return;
      this.pending.delete(data.id);
      window.clearTimeout(request.timer);
      request.done(data.reply);
    };
    this.worker.onerror = () => this.destroy();
    this.worker.onmessageerror = () => this.destroy();
  }

  async request(command: TiffCommand, transfer: Transferable[] = []): Promise<TiffReply> {
    if (this.closed) throw new TiffError('CORRUPT');
    const reply = await new Promise<TiffReply>((resolve, reject) => {
      const id = ++this.sequence;
      this.pending.set(id, {
        done: resolve,
        fail: () => reject(new TiffError('CORRUPT')),
        timer: window.setTimeout(() => this.destroy(), REQUEST_TIMEOUT_MS),
      });
      try {
        this.worker.postMessage({ id, command }, transfer);
      } catch {
        this.destroy();
      }
    });
    if (reply.type === 'error') throw new TiffError(reply.code);
    return reply;
  }

  destroy(): void {
    this.closed = true;
    this.worker.terminate();
    for (const request of this.pending.values()) {
      window.clearTimeout(request.timer);
      request.fail();
    }
    this.pending.clear();
  }
}

function raster(reply: Extract<TiffReply, { type: 'image' }>): HTMLCanvasElement {
  const { width, height, orientation, pixels } = reply;
  const source = document.createElement('canvas');
  source.width = width;
  source.height = height;
  const original = source.getContext('2d');
  if (original === null) throw new TiffError('CORRUPT');
  original.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
  if (orientation === 1) return source;

  try {
    const out = document.createElement('canvas');
    out.width = orientation >= 5 ? height : width;
    out.height = orientation >= 5 ? width : height;
    const context = out.getContext('2d');
    const matrices = [
      [-1, 0, 0, 1, width, 0],
      [-1, 0, 0, -1, width, height],
      [1, 0, 0, -1, 0, height],
      [0, 1, 1, 0, 0, 0],
      [0, 1, -1, 0, height, 0],
      [0, -1, -1, 0, height, width],
      [0, -1, 1, 0, 0, width],
    ] as const;
    const matrix = matrices[orientation - 2];
    if (context === null || matrix === undefined) throw new TiffError('CORRUPT');
    const [a, b, c, d, e, f] = matrix;
    context.setTransform(a, b, c, d, e, f);
    context.drawImage(source, 0, 0);
    return out;
  } finally {
    source.width = source.height = 0;
  }
}

/** Opens a TIFF in a worker and decodes individual printable pages on demand. */
export async function openTiff(file: Blob, maxPages: number): Promise<Source> {
  const bytes = await file.arrayBuffer();
  const worker = new TiffWorker();
  try {
    const metadata = await worker.request({ type: 'open', bytes, maxPages }, [bytes]);
    if (metadata.type !== 'ready') throw new TiffError('CORRUPT');
    return {
      type: 'tiff',
      pageCount: metadata.count,
      renderPage: async (index) => {
        const frame = await worker.request({ type: 'render', index });
        if (frame.type !== 'image') throw new TiffError('CORRUPT');
        const canvas = raster(frame);
        return { canvas, width: canvas.width, height: canvas.height };
      },
      destroy: () => worker.destroy(),
    };
  } catch (error) {
    worker.destroy();
    throw error;
  }
}
