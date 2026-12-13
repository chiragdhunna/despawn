# TASK-08: Cloudflare relay adapter

## Summary

The Cloudflare Worker serves the owner and shop apps on one origin. It runs the shared relay in SQLite-backed Durable Objects with hibernating WebSockets and alarms, and keeps encrypted bundles in private R2. Durable metadata lets an armed session survive a cold start, and stores a SHA-256 verifier for the owner bearer token. The adapter defaults to conservative admission limits and can be exercised locally without a Cloudflare account.

## Changes

- `adapters/cloudflare/` builds the Worker and browser assets, routes requests, and implements admission, hibernation, alarms, and R2 cleanup.
- `packages/server-core/` checkpoints session state and deadlines, consumes download tokens once, and prevents concurrent uploads from overwriting each other.
- `adapters/node/src/server.ts` uses the shared CSP and pauses incoming frames during asynchronous owner authentication.
- `e2e/cloudflare.e2e.ts` tests local runtime restart, browser approval, and encrypted bundle deletion.
- `pnpm-lock.yaml` and the adapter and browser test manifests pin local deployment and test tooling.
- `docs/ARCHITECTURE.md`, `docs/SELF_HOSTING.md`, and `docs/STATUS.md` document the adapter and optional deployment.

## Verification

- `corepack pnpm install --frozen-lockfile` confirmed the lockfile is up to date.
- `corepack pnpm lint`, `corepack pnpm format:check`, and `corepack pnpm typecheck` passed.
- `corepack pnpm test` passed 224 tests in 22 files.
- `corepack pnpm build` built both apps and both relay adapters.
- `corepack pnpm check:viewer` passed at 12,063 bytes gzip, ES2018, with storage, inline code, and remote URL checks passing.
- `corepack pnpm e2e` passed 35 tests in six files, including the two local Cloudflare tests.
- Local Wrangler served the owner and shop pages with `Cache-Control: no-store` and returned `201` for session creation.
- `corepack pnpm --filter @despawn/adapter-cloudflare exec wrangler deploy --dry-run` passed. The Worker bundle was 17.53 KiB gzip and the four expected bindings were present.

## Dependencies added

| Name | Version | Licence | Approximate unpacked size | Reason |
|---|---|---|---|---|
| Wrangler | 4.86.0 | MIT or Apache-2.0 | 16.6 MB | Local Worker development and optional deployment. Compatible with the project's Node 22 installation. |
| Cloudflare Workers types | 4.20260426.1 | MIT or Apache-2.0 | 11.7 MB | Type checks Cloudflare bindings without adding runtime code. |
| Miniflare | 4.20260426.0 | MIT | 19.2 MB | Runs the packaged Worker, SQLite state, R2, and WebSockets locally in browser tests. Wrangler already uses the same version. |

## Decisions made

- Shared the existing reducer, timers, session rules, and browser CSP across the two adapters.
- Defaulted Cloudflare to 100 new sessions daily and 25 active sessions to limit resource use at small volumes.
- Kept live deployment opt-in because R2 requires an account subscription. No deployment or account changes were made.

## Spec issues

none

## Noticed, not done

1. Verify the deployed Worker on a real Cloudflare account and measure usage before raising caps. Local restart and checkpoint tests exercise restoration, but live edge hibernation has yet to be observed.
2. Review abuse controls before public launch. The adapter enforces limits, and the optional creation challenge is still a separate step.
3. Two existing Node adapter tests report an unawaited-assertion warning, although they pass.

## Commits

- `fb69959` feat(cloudflare): deploy the relay with Durable Objects and R2
