# TASK-04: Phone-direct printing

## Summary

Prepare now offers **Print from my phone** and **Create a shop link**. Phone printing renders the selected sheets and watermark on the owner's device and opens the native printer picker without starting a relay session. The print images are released when the dialog closes or the owner leaves the screen. The shop-link flow explains the native preview's capture limits before the owner creates a link.

## Changes

- `apps/owner/src/App.tsx` adds the phone path and explains what link printing exposes.
- `apps/owner/src/PhonePrint.tsx` prepares, prints, and releases the local sheets.
- `apps/owner/src/pipeline.ts` releases canvases and encoded bytes when rendering or preparation fails.
- `apps/owner/src/main.tsx` and `apps/owner/src/style.css` apply the shared print layout and show the two print choices.
- `apps/owner/src/i18n.ts` adds English and Hindi phone-print text.
- `e2e/phone-print.e2e.ts` verifies a two-sheet A5 landscape job, Back, cleanup, and successful output with relay routes blocked.
- `README.md`, `docs/ARCHITECTURE.md`, `docs/SELF_HOSTING.md`, and `docs/STATUS.md` describe both modes and the optional managed-browser policy.

## Verification

- `corepack pnpm install --frozen-lockfile` passed. The lockfile is up to date.
- `corepack pnpm lint`, `corepack pnpm format:check`, and `corepack pnpm typecheck` passed.
- `corepack pnpm test` passed with 219 tests in 21 files.
- `corepack pnpm build` built the Node adapter and both web apps.
- `corepack pnpm check:viewer` passed at 12,063 bytes gzip with the ES2018 and forbidden API checks.
- `corepack pnpm --filter @despawn/e2e test phone-print.e2e.ts` passed. The owner produced two raster sheets in a mobile viewport with zero relay requests and no server session.
- `corepack pnpm e2e` passed 32 tests in four files, including the full shop print matrix and phone-direct flow.

## Dependencies added

none

## Decisions made

- Made phone printing the first choice on Prepare because it avoids transferring document pixels to a shop computer that the owner does not control.
- Used a separate **Choose printer** button after raster preparation so the browser gets an explicit gesture to open the native dialog.
- Used the same print layer as the shop viewer and left paper, colour, and duplex controls to the printer service.

## Spec issues

none

## Noticed, not done

1. Verify printer discovery and physical output on Android and iOS. Measure an ID-card print at 85.6 × 54 mm and check for extra sheets.
2. Test real shop browsers, the native preview, Windows 7 with Chrome 109, Firefox, and Safari.
3. Get native-speaker review of the Hindi copy. No managed Chrome policy was applied or tested on a shop computer.
4. Two existing Node adapter test assertions produce an unawaited-promise warning. Their test passed.

## Commits

- `4f4a1ea` feat(owner): print directly from the phone
