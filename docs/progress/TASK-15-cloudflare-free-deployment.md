# TASK-15: Deploy Despawn without R2 billing

## Summary

Despawn is deployed to Cloudflare using the Workers Free configuration and a `workers.dev` address. The deployment stores encrypted print bundles in each session's private SQLite Durable Object. The relay deletes bundle rows on download or cancellation and deallocates the session database after terminal cleanup. A sample job passed through live approval, the browser print action, and the viewer wipe. Public verification QR and revocation remain disabled.

## Changes

- `adapters/cloudflare/wrangler.free.jsonc` configures Workers, static assets and SQLite Durable Objects without R2.
- `adapters/cloudflare/src/bundle-storage.ts` implements private SQLite bundle storage and retains the R2 backend for the original configuration.
- `adapters/cloudflare/src/{platform,session-object}.ts` select the configured backend and deallocate storage when the session ends.
- `e2e/cloudflare.e2e.ts` verifies both backends through a runtime restart, cancellation, browser approval and one-time retrieval.

## Verification

- `corepack pnpm install --frozen-lockfile` passed across 13 workspace projects. `corepack pnpm lint`, `corepack pnpm format:check` and `corepack pnpm typecheck` passed.
- `corepack pnpm test` passed 238 tests in 26 files. `corepack pnpm build` passed for both apps and both relays.
- `corepack pnpm check:viewer` passed at 12,063 bytes gzip. `corepack pnpm e2e` passed 44 Chromium tests in ten files.
- `corepack pnpm --filter @despawn/adapter-cloudflare exec wrangler deploy --config wrangler.free.jsonc --dry-run` passed. Wrangler reported 18.85 KiB gzip and no R2 binding.
- The same Wrangler command without `--dry-run` deployed version `4b6cb46e-c7c0-448d-81c6-efc0d24962ea`. `wrangler deployments status --config wrangler.free.jsonc` confirmed that version serving 100% of traffic.
- Live Chromium smoke passed HTTPS health, sample upload and release, matching approval codes, the Print action, the receipt and the viewer wipe. The verification endpoint returned 404.

## Dependencies added

none

## Decisions made

- Use the existing SQLite Durable Object so the test deployment needs no R2 subscription or custom domain. Store 1 MiB chunks to stay below the per-row SQLite limit while supporting the existing bundle size cap.
- Use Cloudflare's default HTTPS hostname. Keep the original R2 configuration available for deployments that explicitly select it.

## Spec issues

none

## Noticed, not done

1. Physical printer output and the native print dialog require a shop test. The smoke test confirmed the print action in Chromium with a simulated dialog close.
2. Cloudflare's SQLite point-in-time recovery can retain historical database contents for up to 30 days. The stored bundles are encrypted and Despawn deletes them from live session storage. [Cloudflare SQLite storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/#pitr-point-in-time-recovery-api)

## Commits

- `85364e7` feat(cloudflare): support deployments without R2 billing
