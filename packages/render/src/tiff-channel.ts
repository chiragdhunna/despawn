import type { TiffFailure } from './tiff-plan.js';

export type TiffCommand =
  | { readonly type: 'open'; readonly bytes: ArrayBuffer; readonly maxPages: number }
  | { readonly type: 'render'; readonly index: number };

export type TiffReply =
  | { readonly type: 'ready'; readonly count: number }
  | {
      readonly type: 'image';
      readonly width: number;
      readonly height: number;
      readonly orientation: number;
      readonly pixels: ArrayBuffer;
    }
  | { readonly type: 'error'; readonly code: TiffFailure };
