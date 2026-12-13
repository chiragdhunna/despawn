# TASK-11: Import Word and Excel files on-device

## Summary

The owner can import standard DOCX and XLSX files and print locally generated text and table pages. A background worker reads a bounded set of Office XML parts and ignores external relationships. The owner sees an approximation warning in Preview and can export a PDF from the original app where exact layout matters. Browser tests print one raster sheet from each format with relay access blocked.

## Changes

- `packages/render/src/office-*.ts` reads bounded Office archives and creates text or table pages.
- `packages/render/src/{sniff,render,text-layout}.ts` detects Office files and reuses text pagination and on-device workers.
- `apps/owner/src/{App.tsx,i18n.ts}` shows the Office preview notice and supported extensions.
- `packages/render/package.json` and `pnpm-lock.yaml` add and lock the archive and XML parsers.
- `e2e/office.e2e.ts` checks preview and direct printing for both formats.
- `docs/{FILE_SUPPORT,STATUS}.md` document the approximation limits.

## Verification

- `corepack pnpm install --frozen-lockfile` passed for 13 workspace projects with pnpm 10.34.9.
- `corepack pnpm lint`, `corepack pnpm format:check`, and `corepack pnpm typecheck` passed.
- `corepack pnpm test` passed 233 tests in 25 files. Vitest reported two existing unawaited assertions in the Node integration suite.
- `corepack pnpm build` built the owner, viewer, Node and Cloudflare outputs.
- `corepack pnpm check:viewer` passed ES2018, storage, inline code and remote URL checks at 12,063 bytes gzip.
- `corepack pnpm e2e` passed 41 tests in Chromium, including the two direct-print Office cases.

## Dependencies added

| Name | Version | Licence | Approximate unpacked size | Reason |
| --- | --- | --- | --- | --- |
| `fflate` | 0.8.4 | MIT | 836 kB | Selective ZIP decompression in the render worker |
| `saxes` | 6.0.0 | ISC | 164 kB | Streaming XML parsing without a document model |
| `xmlchars` | 2.2.0 | MIT | 59 kB | Transitive XML character validation for `saxes` |

## Decisions made

- Read visible Word text and cached spreadsheet values locally. Skip drawings and external relationships, and use the original app's PDF output for exact layout.
- Reject unsupported archive layouts and known hidden text or number formats that the approximation cannot safely interpret.

## Spec issues

none

## Noticed, not done

1. Printed Office output was checked as Chromium-generated raster PDFs. Physical printer output still needs a shop test.
2. Presentation files and legacy Office formats remain outside this import path.

## Commits

- `b8dadd5` feat(render): print local Word and Excel approximations
