# TASK-09: Print UTF-8 text and native still images

## Summary

Despawn can import UTF-8 text and make fixed-width printable pages on the owner's device. Consistent CSV and TSV records render in aligned columns, while source code and markup remain literal text. The owner also recognizes AVIF and HEIC/HEIF from file bytes and uses the browser's image decoder. A browser regression test covers retrying an incorrect PDF password.

## Changes

- `packages/render/src/text-layout.ts` and `text.worker.ts` detect printable UTF-8 and paginate text or delimited records.
- `packages/render/src/sniff.ts` recognizes AVIF and HEIC/HEIF file brands.
- `packages/render/src/render.ts` uses the on-device text worker and native image decoders, and closes failed PDF-loading tasks.
- `apps/owner/src/App.tsx` and `i18n.ts` handle the text-size limit and release sources when import is cancelled.
- `e2e/formats.e2e.ts` verifies text output, AVIF detection, and the password prompt.
- `docs/FILE_SUPPORT.md` and `docs/STATUS.md` describe the formats and current limits.

## Verification

- `corepack pnpm install --frozen-lockfile` confirmed the lockfile is up to date.
- `corepack pnpm lint`, `corepack pnpm format:check`, and `corepack pnpm typecheck` passed.
- `corepack pnpm test` passed 228 tests in 23 files.
- `corepack pnpm build` built both browser apps and both adapters.
- `corepack pnpm check:viewer` passed at 12,063 bytes gzip with the ES2018 and forbidden API checks.
- `corepack pnpm e2e` passed 38 tests in seven files. Chromium printed two raster sheets from a UTF-8 file, decoded a mislabeled AVIF, and reopened a protected PDF after a wrong password.

## Dependencies added

none

## Decisions made

- Used a 1 MiB text input cap and the existing 50-page cap to limit worker allocations.
- Supported HEIC/HEIF where the browser can already decode it, avoiding a bundled HEVC decoder.
- Printed Markdown, JSON, and code as literal text to preserve their contents without interpreting markup.

## Spec issues

none

## Noticed, not done

1. Verify HEIC and HEIF pixel output on Apple hardware. Unit tests cover signature detection.
2. Native HEIC/HEIF availability depends on the browser. The existing system Print to PDF fallback covers unsupported clients.

## Commits

- `2cc868e` feat(render): print UTF-8 text and native still images
