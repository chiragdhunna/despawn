# TASK-14: Add a printer scale test page

## Summary

The owner can print an A4 scale reference from Settings without opening a document or contacting the relay. The sheet includes a 100 mm ruler and an 85.6 × 54 mm card outline. It uses the same print layer as document jobs and supports the regular print dialog. The app description and import tip now reflect the available privacy and file-picker behavior.

## Changes

- `apps/owner/src/PrinterTest.tsx` draws the reference sheet and handles its print lifecycle.
- `apps/owner/src/{App.tsx,i18n.ts}` links to the test page and provides English and Hindi instructions.
- `apps/owner/public/manifest.webmanifest` describes temporary sharing with live approval.
- `e2e/calibration.e2e.ts` checks the calibration marks, single A4 sheet, cleanup and absence of relay requests.
- `README.md` and `docs/STATUS.md` document the test page and the current release scope.

## Verification

- `corepack pnpm install --frozen-lockfile` passed for 13 workspace projects with pnpm 10.34.9.
- `corepack pnpm lint`, `corepack pnpm format:check`, and `corepack pnpm typecheck` passed.
- `corepack pnpm test` passed 238 tests in 26 files.
- `corepack pnpm build` built the four deployment outputs.
- `corepack pnpm check:viewer` passed at 12,063 bytes gzip.
- `corepack pnpm e2e` passed 42 Chromium tests in ten files. The test page produced one A4 PDF and no relay requests.

## Dependencies added

none

## Decisions made

- Put the scale test in Settings so the printer can be checked before opening a sensitive file.
- Use A4 and a monochrome raster generated on demand. The reference sheet follows the normal local print path.

## Spec issues

none

## Noticed, not done

1. The sheet and ID-card scale need measurement on a real shop printer. Android and iOS printer discovery, legacy shop browsers and the Hindi strings still need device or native-speaker review.
2. The optional verification QR and revocation service were skipped at the owner's request. Other release backlog items are recorded in `docs/STATUS.md`.

## Commits

- `31a8cbd` feat(owner): add a printer scale test page
