export const VERSION = '0.0.0';
export { PAPER_MM, CARD_MM, mmToPx, paperPx, type PaperSize } from './paper.js';
export { mountPrintLayer, type PrintLayer } from './print.js';
export { applyMasks, maskRegion, type MaskKind, type MaskRegion } from './mask.js';
export {
  computePlacements,
  findContentBox,
  type LayoutKind,
  type Placement,
  type SheetSize,
  type SourceSize,
} from './layout.js';
export {
  PURPOSES,
  buildWatermarkText,
  tileGeometry,
  type StampStyle,
  type WatermarkText,
} from './watermark.js';
export {
  applyMode,
  applyTone,
  composeSheet,
  drawWatermark,
  encodeCanvas,
  toneTable,
  trimSource,
  type ColorMode,
  type ComposeOptions,
  type SourceImage,
} from './draw.js';
