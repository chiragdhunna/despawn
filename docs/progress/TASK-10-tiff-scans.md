# TASK-10: Import multi-page TIFF scans

## Summary

Despawn now reads classic TIFF images and multi-page scans in an owner-side worker. The worker validates directory, image, and strip bounds before decoding individual pages. Owners can preview, mask, reorder, and print TIFF pages with the existing controls. The TIFF decoder loads only when a TIFF is opened.

## Changes

- `packages/render/src/tiff-plan.ts` validates image directories, size limits, compression, and strip offsets.
- `packages/render/src/tiff.worker.ts`, `tiff-source.ts`, and `tiff-channel.ts` decode pages on demand and map TIFF orientation into the page raster.
- `packages/render/src/sniff.ts` and `render.ts` route recognized TIFF bytes to the decoder.
- `e2e/tiff.e2e.ts` verifies the order, pixels, and printed sheets from a two-page LZW file.
- `pnpm-lock.yaml` and `packages/render/package.json` pin the decoder and its types.
- `docs/FILE_SUPPORT.md` and `docs/STATUS.md` document supported variants and the fallback.

## Verification

- `corepack pnpm install --frozen-lockfile` confirmed the lockfile is up to date.
- `corepack pnpm lint`, `corepack pnpm format:check`, and `corepack pnpm typecheck` passed.
- `corepack pnpm test` passed 230 tests in 24 files.
- `corepack pnpm build` built both apps and both adapters. The lazy TIFF worker is 87.55 kB before gzip.
- `corepack pnpm check:viewer` passed at 12,063 bytes gzip, ES2018, with storage, inline code, and remote URL checks passing.
- `corepack pnpm e2e` passed 39 tests in eight files. Chromium decoded both LZW pages and printed two raster sheets.

## Dependencies added

| Name | Version | Licence | Approximate unpacked size | Reason |
|---|---|---|---|---|
| UTIF.js | 3.1.0 | MIT | 64 kB | Decodes TIFF scan compressions in an owner-only worker. |
| @types/utif | 3.0.6 | MIT | 7.6 kB | Type checks the decoder integration. |
| pako | 1.0.11 | MIT and Zlib | 788 kB | Transitive UTIF dependency. TIFF variants using its unbounded Deflate path are rejected before decoding. |

## Decisions made

- Supported classic strip-based TIFFs and bounded each decoded page to 12 megapixels.
- Kept image decoding off the owner UI thread, with a timeout and teardown when the file closes.

## Spec issues

none

## Noticed, not done

1. Tiled, high-bit-depth, JPEG-compressed, and Deflate-compressed TIFFs still use the Print to PDF fallback.
2. The automated print test used LZW. Physical TIFF printing and a broader scanner corpus remain unverified.

## Commits

- `b424bf5` feat(render): import multi-page TIFF scans on-device
