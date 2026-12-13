# TASK-07: Mask sensitive areas and reorder sheets

## Summary

The owner can draw a solid or blurred mask on an individual source page, enter coordinates with the keyboard, and undo the last mask. The render pipeline applies masks to the source raster before layout or encoding, so they carry through to both phone printing and the shop link. In a multi-page job, the owner can move pages up or down, exclude them, and preview each resulting sheet.

## Changes

- `apps/owner/src/MaskEditor.tsx` adds the per-page mask editor and coordinate inputs.
- `apps/owner/src/App.tsx`, `i18n.ts`, and `style.css` add page order controls, sheet navigation, and bilingual help.
- `apps/owner/src/pipeline.ts` uses source-page masks and the selected print order.
- `packages/compose/src/mask.ts` implements solid replacement and blur. Its tests cover clipped and reversed selections.
- `e2e/prepare.e2e.ts` tests drawing, undoing, reordering, and the rasters that reach the approved shop.
- `docs/STATUS.md` records masking, page order, and the owner's decision to skip the public verification QR.

## Verification

- `corepack pnpm install --frozen-lockfile` confirmed the lockfile is up to date.
- `corepack pnpm lint`, `corepack pnpm format:check`, and `corepack pnpm typecheck` passed.
- `corepack pnpm test` passed 221 tests in 22 files.
- `corepack pnpm e2e` built both apps and the Node adapter, then passed 33 tests in five files.
- `corepack pnpm check:viewer` passed at 12,063 bytes gzip, ES2018, with the storage, inline code, and remote URL checks passing.

## Dependencies added

none

## Decisions made

- Bound masks to source page coordinates so reordering or placement on a different paper size preserves coverage.
- Made solid black the default and kept it opaque where a blur overlaps it.
- Used up and down buttons so page order works with touch and keyboard without depending on drag-and-drop.

## Spec issues

none

## Noticed, not done

1. Automated ID-number detection and masking remain separate roadmap items.
2. The Hindi strings still need native-speaker review.

## Commits

- `ccd3be6` feat(owner): mask source pages and reorder print output
