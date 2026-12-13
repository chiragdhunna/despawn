import UTIF from 'utif';
import type { TiffCommand, TiffReply } from './tiff-channel.js';
import { tiffPages, TiffError, type TiffPage } from './tiff-plan.js';

declare const self: {
  onmessage: (event: MessageEvent<{ id: number; command: TiffCommand }>) => void;
  postMessage: (frame: { id: number; reply: TiffReply }, transfer?: Transferable[]) => void;
};

let file: ArrayBuffer | null = null;
let pages: TiffPage[] = [];

self.onmessage = ({ data: { id, command } }) => {
  try {
    if (command.type === 'open') {
      pages = tiffPages(new Uint8Array(command.bytes), command.maxPages);
      file = command.bytes;
      self.postMessage({ id, reply: { type: 'ready', count: pages.length } });
      return;
    }
    const page = pages[command.index];
    if (file === null || page === undefined) throw new TiffError('CORRUPT');
    // UTIF annotates the directory with mutable decoded data. Reuse only the checked tags.
    const directory = { ...page.tags } as Parameters<typeof UTIF.decodeImage>[1];
    UTIF.decodeImage(file, directory);
    const rgba = UTIF.toRGBA8(directory);
    if (rgba.byteLength !== page.width * page.height * 4) throw new TiffError('CORRUPT');
    const pixels =
      rgba.buffer instanceof ArrayBuffer &&
      rgba.byteOffset === 0 &&
      rgba.byteLength === rgba.buffer.byteLength
        ? rgba.buffer
        : new Uint8Array(rgba).buffer;
    self.postMessage(
      {
        id,
        reply: {
          type: 'image',
          width: page.width,
          height: page.height,
          orientation: page.orientation,
          pixels,
        },
      },
      [pixels],
    );
  } catch (error) {
    self.postMessage({
      id,
      reply: { type: 'error', code: error instanceof TiffError ? error.code : 'CORRUPT' },
    });
  }
};
