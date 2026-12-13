# TASK-01: Shop print privacy and pagination

## Summary

The approved shop page displays a black placeholder with no document pixels. Its Print button temporarily enables watermarked pages in the native print dialog, and ordinary browser printing outside that attempt produces a blank sheet. The viewer removes the printable images after the last confirmed print and clears them on the existing terminal paths. A shared print stylesheet uses one unnamed page rule and gives each image 0.4 mm of height clearance to prevent a rounding spill.

## Changes

- `apps/viewer/` preloads print-only images, activates them from Print, and explains capture and printer settings in English and Hindi.
- `packages/compose/` contains the shared print layer and uses the existing paper dimensions.
- `packages/bundle/src/bundle.test.ts` checks each byte and page count without the generic equality operation that timed out on the large fixture.
- `e2e/` checks ordinary blank output, button output, retry, wipe, and the paper and print settings matrix using PyMuPDF.
- `pnpm-lock.yaml` links the existing compose workspace package into the viewer build.
- `README.md`, `docs/ARCHITECTURE.md`, and `docs/STATUS.md` describe the actual print surface and its limits.

## Verification

- `corepack pnpm install --frozen-lockfile` passed with pnpm 10.34.9. The lockfile is up to date.
- `corepack pnpm lint` and `corepack pnpm format:check` passed. The Windows checkout had CRLF line endings, so the local checkout was normalized to match the tracked LF files before formatting checks.
- `corepack pnpm typecheck` passed across the workspace.
- `corepack pnpm test` passed with 219 tests in 21 files. The baseline timed out in the large print-bundle round trip. The byte comparison now preserves the original checks within the same timeout.
- `corepack pnpm e2e` built the application and passed 31 tests in three files. The print matrix passed 72 combinations. PyMuPDF also confirmed one white sheet for ordinary prints outside an active attempt.
- `corepack pnpm check:viewer` reported ES2018, 12,063 bytes gzip, and passed the storage, inline code, and remote URL checks.
- The old CSS did not reproduce the reported five sheets in the CDP matrix. Browser print preview and physical printers still need a manual check.

## Dependencies added

| Name | Version | Licence | Size | Reason |
|---|---|---|---|---|
| PyMuPDF | 2.2 | AGPL-3.0 or Artifex commercial licence | 63.1 MB Windows wheel | Optional external tool for browser tests only. The application and deployment do not include it. |

## Decisions made

- Used the existing checkout at `34ec6bb` as the baseline after the owner clarified where to work.
- Used a black placeholder with no raster content after the owner asked for black screen capture and blank Ctrl+P output.
- Kept a zero-margin page rule for blank output and cleared its runtime size whenever the print layer was disarmed.
- Let the native dialog provide paper, colour, page range, and duplex options when supported by the printer.

## Spec issues

- The latest request changes the original handoff's Ctrl+P behaviour. The shop page's own Print button is now the document's print entry point.
- Once printable pixels enter a native browser dialog, the shop's browser and operating system control its output destinations and how its preview can be captured.

## Noticed, not done

1. Verify with a real printer, a real print dialog, Chrome 109 on Windows 7, Firefox, Safari, and real phones.
2. Get native-speaker review of the new Hindi copy.

## Commits

- `f074699` fix(viewer): expose pages only during explicit print attempts
