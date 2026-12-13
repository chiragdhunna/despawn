export type MaskKind = 'black' | 'blur';

export interface MaskRegion {
  readonly kind: MaskKind;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

type Point = readonly [number, number];

/** Maps two points to a rectangle in source-page coordinates between zero and one. */
export function maskRegion(kind: MaskKind, a: Point, b: Point): MaskRegion | null {
  if (![...a, ...b].every(Number.isFinite)) return null;
  const clamp = (value: number): number => Math.min(1, Math.max(0, value));
  const left = clamp(Math.min(a[0], b[0]));
  const top = clamp(Math.min(a[1], b[1]));
  const right = clamp(Math.max(a[0], b[0]));
  const bottom = clamp(Math.max(a[1], b[1]));
  return left === right || top === bottom ? null : { kind, left, top, right, bottom };
}

function blurRegion(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  const coarse = document.createElement('canvas');
  const scale = Math.min(1, 12 / Math.max(width, height));
  coarse.width = Math.max(1, Math.round(width * scale));
  coarse.height = Math.max(1, Math.round(height * scale));
  try {
    const sample = coarse.getContext('2d');
    if (sample === null) throw new Error('Canvas unavailable');
    sample.imageSmoothingQuality = 'high';
    sample.drawImage(canvas, x, y, width, height, 0, 0, coarse.width, coarse.height);
    context.clearRect(x, y, width, height);
    context.imageSmoothingEnabled = true;
    context.drawImage(coarse, x, y, width, height);
  } finally {
    coarse.width = coarse.height = 0;
  }
}

/** Replaces covered source pixels before layout, watermarking, or encoding. */
export function applyMasks(canvas: HTMLCanvasElement, masks: readonly MaskRegion[]): void {
  if (masks.length === 0) return;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('Canvas unavailable');
  context.save();
  try {
    context.resetTransform();
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'source-over';
    // A blur must never soften an overlapping opaque mask.
    const ordered = [
      ...masks.filter((mask) => mask.kind === 'blur'),
      ...masks.filter((mask) => mask.kind === 'black'),
    ];
    for (const mask of ordered) {
      const x = Math.floor(mask.left * canvas.width);
      const y = Math.floor(mask.top * canvas.height);
      const width = Math.ceil(mask.right * canvas.width) - x;
      const height = Math.ceil(mask.bottom * canvas.height) - y;
      if (mask.kind === 'black') {
        context.fillStyle = '#000';
        context.fillRect(x, y, width, height);
      } else {
        blurRegion(canvas, context, x, y, width, height);
      }
    }
  } finally {
    context.restore();
  }
}
