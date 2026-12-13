# TASK-12: Require local proof of work for new sessions

## Summary

The standard Node entry point and Cloudflare configuration require a short proof of work before the relay creates a print session. The owner app solves the challenge with WebCrypto on the same origin. The relay binds the puzzle to its requesting client, consumes it once, and limits outstanding puzzles to 30 seconds. The feature uses relay memory and requires no CAPTCHA account, new service or dependency.

## Changes

- `packages/protocol/src/creation-challenge.ts` defines the challenge shape, token bounds and SHA-256 work check.
- `packages/server-core/src/creation-challenges.ts` issues and consumes bounded, client-specific challenges in memory.
- `adapters/node/src/{main,server}.ts` and `adapters/cloudflare/` expose and enforce the challenge.
- `apps/owner/src/{creation-proof,session}.ts` handle challenge discovery, solving and cancellation.
- `packages/server-core/src/creation-challenges.test.ts`, Node and owner tests, and `e2e/cloudflare.e2e.ts` cover the proof and normal creation flow.
- `docs/{ARCHITECTURE,PROTOCOL_SPEC,SELF_HOSTING,STATUS}.md` document the wire format and deployment switch.

## Verification

- `corepack pnpm install --frozen-lockfile` passed for 13 workspace projects with pnpm 10.34.9.
- `corepack pnpm lint`, `corepack pnpm format:check`, and `corepack pnpm typecheck` passed.
- `corepack pnpm test` passed 238 tests in 26 files. Two previously swallowed WebSocket assertions now check the actual close code.
- `corepack pnpm build` built the four deployment outputs.
- `corepack pnpm check:viewer` passed, with the viewer at 12,063 bytes gzip.
- `corepack pnpm e2e` passed 41 tests across nine Chromium test files, including challenge rejection and successful approval in the local Cloudflare runtime.
- `corepack pnpm --filter @despawn/adapter-cloudflare exec wrangler deploy --dry-run` passed with the challenge enabled and an 18.43 KiB gzipped Worker.

## Dependencies added

none

## Decisions made

- Use a SHA-256 leading-zero challenge with four outstanding puzzles per client and 512 per admission process. Issued puzzles are public and any unused puzzle expires after 30 seconds.
- Enable the challenge in the standard entry points with a private-relay opt-out. Low-level Node adapter callers may still inject their own verification hook.
- Retain challenges in memory so evictions or restarts require a fresh challenge without additional storage traffic.

## Spec issues

none

## Noticed, not done

1. Production Cloudflare deployment, load testing and mobile performance measurements remain unverified.

## Commits

- `3cfceca` feat(relay): require local proof of work for new sessions
