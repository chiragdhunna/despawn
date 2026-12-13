# TASK-13: Check reproducible builds and Docker startup

## Summary

CI builds four deployment outputs and compares their checksums with a build from a fresh source archive. The GitHub Actions run summary records the Node and pnpm versions, platform, and sorted SHA-256 manifest. A Docker Compose smoke test builds and starts the self-hosted deployment and checks its health endpoint and owner page. Two Windows builds of this step produced 58 byte-identical files.

## Changes

- `.github/workflows/ci.yml` compares a clean rebuild and smoke-tests Docker Compose on Linux.
- `scripts/build-checksums.mjs` lists deterministic checksums for the two applications and two relay bundles.
- `.dockerignore` keeps local dependencies, build output, logs, environment files and review archives out of the image build context.
- `docs/{SELF_HOSTING,STATUS}.md` document build verification and the Docker smoke test.

## Verification

- `corepack pnpm install --frozen-lockfile` passed in a clean source archive with pnpm 10.34.9.
- `corepack pnpm lint`, `corepack pnpm format:check`, and `corepack pnpm typecheck` passed.
- `corepack pnpm test` passed 238 tests in 26 files.
- `corepack pnpm build` built the four deployment outputs.
- `corepack pnpm check:viewer` passed at 12,063 bytes gzip.
- `corepack pnpm e2e` passed 41 Chromium tests in nine files.
- `corepack pnpm install --offline --frozen-lockfile` and `corepack pnpm build` in a second source archive produced 58 matching SHA-256 checksums with Node 22.14.0 and pnpm 10.34.9 on Windows x64.
- `bash -n` passed for both new workflow shell blocks. Docker Compose was unavailable on the local workstation, so runtime validation is performed by the Linux CI job after push.

## Dependencies added

none

## Decisions made

- Publish checksums in the existing public CI summary to avoid a separate artifact service.
- Include deployable files in the reproducibility check. Docker Compose runs as a separate startup check.

## Spec issues

none

## Noticed, not done

1. Image bit-for-bit reproducibility and checksums across different operating systems or toolchain versions are outside this check.

## Commits

- `d13ab60` ci: verify repeatable builds and Docker startup
