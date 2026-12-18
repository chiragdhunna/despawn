# TASK-16: End shop access when the owner puts the phone away

## Summary

At the shop is an optional preset for a customer who is already at the counter. The customer shares a link through WhatsApp or email, returns to the phone browser and approves the matching code on the shop PC. Hiding the owner page during release or after approval asks the relay to end the session and stops the phone's heartbeats. The shop can retry while time remains and before confirming the print. The stale link no longer retrieves the pages, but an open print preview or an independent copy can outlive the session.

## Changes

- `apps/owner/src/App.tsx` and `i18n.ts` add the preset, prioritise link-only sharing and explain the receipt in English and Hindi.
- `apps/owner/src/components.tsx` cancels a partial approval hold when the owner page becomes hidden.
- `apps/owner/src/session.ts` and `session.test.ts` protect against late approval, stop heartbeats on cancellation and handle a missing receipt.
- `apps/viewer/src/session.ts` and `ui.ts` check the deadline and connection at both print entry points and show time remaining on retry.
- `apps/viewer/src/i18n.ts` updates the in-progress prompt shown while the previous confirmation is unavailable.
- `e2e/flow.e2e.ts` and `print.e2e.ts` cover link-only sharing, leaving before and after approval, retries, a copied link and delayed timers.

## Verification

- `git pull --rebase origin main` reported already up to date. `git diff --check` passed.
- `corepack pnpm install --frozen-lockfile` passed across 13 workspaces. `corepack pnpm lint`, `corepack pnpm format:check` and `corepack pnpm typecheck` passed.
- `corepack pnpm test` passed 239 tests in 26 files on the initial run. During high CPU use one repeat timed out on six tests and `corepack pnpm test --maxWorkers=2 --minWorkers=1` timed out on five. Unmodified standard runs passed all 239 before each code push.
- `corepack pnpm build` and `corepack pnpm check:viewer` passed. The final viewer is ES2018, 12,233 bytes gzip, with no storage, inline code or remote URLs.
- `corepack pnpm --filter @despawn/e2e test -t "shares only|expired click"` passed the three focused cases. Both complete `corepack pnpm e2e` runs passed 47 tests in 10 files.
- `corepack pnpm --filter @despawn/adapter-cloudflare exec wrangler deploy --config wrangler.free.jsonc --dry-run` and both deployments without `--dry-run` passed with SQLite and no R2. `wrangler deployments status --config wrangler.free.jsonc` confirmed 100% of traffic on `18b2da7d-bf7d-4817-8278-b2da3f54a18f`. A public verification URL returned 404.
- Inline Chromium checks with synthetic text passed locally and on the public site. A fast retry initially timed out while the old confirmation was still visible. After the fix the original quick interaction passed on both confirmation and owner screen hide. Separate browsers could not retrieve any page from the used link. A third production session expired after one minute on the retry screen, reported its wipe and rejected replay.

## Dependencies added

none

## Decisions made

- Keep Custom as the existing default. At the shop chooses five minutes to approve, one minute of live access, one confirmed print and zero grace using existing rules. There are no new protocol fields, services, accounts or shop installs. Public verification remains disabled.
- Preserve the requested retry. The browser can fire [afterprint](https://developer.mozilla.org/en-US/docs/Web/API/Window/afterprint_event) even for a cancelled preview. The receipt records the shop's confirmations. The [HTML print algorithm](https://html.spec.whatwg.org/multipage/timers-and-user-prompts.html#printing) also supports PDF output and can preserve the earlier page state.
- Treat a [hidden owner page](https://developer.mozilla.org/en-US/docs/Web/API/Document/visibilitychange_event) after approval as a reason to end access. Phone apps may freeze, the network may fail and an owner can walk away with the screen open. The time limit, lost-heartbeat cleanup and manual Destroy now control remain important. The app collects no location data for this feature.
- A preliminary search found [SecureEdox](https://secureedox.com/) describing PIN release and deletion in India, and [US20210081153A1](https://patents.google.com/patent/US20210081153A1/en) describing mobile print release codes and printer groups. These sources do not establish the security of a service or patentability. The owner chose public release.

## Spec issues

none

## Noticed, not done

1. A shop can record the print dialog, select Save as PDF, choose extra copies or retain a print job. The original attachment stays out of chat. The shop still receives printable page images after approval.
2. A field trial should use a synthetic document. Compare link sharing against sending an attachment using time to the first sheet, leftover readable chat files, successful reopens after termination and accidental interruptions. Record only aggregate counts and timings. Test deliberate preview capture separately.
3. Android and iOS background behaviour, WhatsApp and mail client delivery, and a real printer still need field tests. The automated checks simulate the share sheet, visibility changes and print dialog events.

## Commits

- `f65c399` feat: end approved shop sessions when the owner leaves Despawn
- `06d7f3d` fix: hide stale confirmation actions during a print retry
