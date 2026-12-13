# TASK-06: Run browser and print checks in CI

## Summary

The public repository's standard GitHub Actions job now builds the app and runs the Chromium tests on pushes to main and on pull requests. It installs the Chromium version selected by the locked Playwright package and the pinned PDF inspection tool. The job runs the viewer bundle guard and has read-only repository permissions.

## Changes

- `.github/workflows/ci.yml` installs the test tools and runs the Chromium suite and viewer bundle guard.
- `e2e/requirements.txt` pins the external PDF inspection tool.
- `docs/STATUS.md` records the CI and local browser test setup.

## Verification

- `corepack pnpm install --frozen-lockfile` confirmed the lockfile is up to date.
- `corepack pnpm lint`, `corepack pnpm format:check`, and `corepack pnpm typecheck` passed.
- `corepack pnpm test` passed 219 tests in 21 files.
- `corepack pnpm --filter @despawn/e2e exec playwright-core install --dry-run chromium` resolved Playwright Chromium v1255 and its platform tools.
- `python -m pip install -r e2e/requirements.txt` installed PyMuPDF 1.26.7 in an isolated Python environment.
- `corepack pnpm e2e` built both apps and the Node relay, then passed 32 tests in four files using installed Chrome and the pinned PyMuPDF.
- `corepack pnpm check:viewer` passed the ES2018 and forbidden API checks at 12,063 bytes gzip.

## Dependencies added

| Name | Version | Licence | Size | Reason |
|---|---|---|---|---|
| PyMuPDF | 1.26.7 | AGPL-3.0 or Artifex commercial licence | 18.4 MB Windows wheel | Already used by the PDF tests. This step pins the test-only executable dependency. |
| actions/setup-python | 6.3.0 | MIT | Hosted action | Provides Python and caches pip downloads on the standard runner. |

## Decisions made

- Ran CI setup before the backlog so the remaining steps get the same browser checks on GitHub.
- Reused the workflow's existing standard runner and built once through the browser command.

## Spec issues

none

## Noticed, not done

1. The first hosted run failed during job setup because GitHub could not resolve the action pin. The replacement is the commit confirmed by the upstream `v6.3.0` tag. The unchanged local checks passed again from a separate clean checkout with the replacement pin.
2. Physical printers, real phones, and the native print dialog still need hands-on testing.

## Commits

- `f35657b` ci: run Chromium print checks on GitHub
