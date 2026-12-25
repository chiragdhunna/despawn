# TASK-17: Print from real Firefox, keep unapproved sessions, accept shared files

## Summary

The owner's print reports came from Firefox, while every earlier print test ran in Chromium. The owner's saved PDF names Firefox as its creator. It was also misread before: it is a five-page document with all five pages printed, not one page and four blank sheets. The actual fault was that four of the five sheets were shrunk to 87% and carried the site address. The print layer from TASK-01 already fixes that, and this task proves it in Firefox and keeps it tested. It also closes gaps in the requirements: a session lost when Android discards the tab, sharing a file into the app, two pages per sheet, and brightness and contrast.

## Changes

- `e2e/firefox.ts` and `firefox-print.e2e.ts` drive Firefox over WebDriver and measure its printed output. `inspect-pdf.py` can measure a printed area in millimetres. CI runs them.
- `apps/owner/src/pending.ts` stores one unapproved session, encrypted. `session.ts` saves, clears and resumes it, and reports a link the relay no longer knows instead of reconnecting for a minute.
- `apps/owner/public/manifest.webmanifest`, `sw.js` and `src/share-target.ts` accept a file from Android's share sheet.
- `packages/compose` adds the two-per-sheet layout, brightness and contrast. The Prepare screen exposes them.
- Both apps use the light-background logo in the light theme. The dark one was close to invisible there.
- `e2e/resume.e2e.ts` covers all of the owner app changes in Chromium.

## Verification

- Firefox 162: A4 portrait with 1 and 3 pages, A4 landscape, A5 and Letter all printed full size with the right sheet count and no text. The ID card measured 85.6 × 54 mm within 0.6 mm. A4 content on Letter paper stayed on its own two sheets.
- The build from before TASK-01 printed the address and shrank the page in the same Firefox, so the check detects the original fault.
- Full command results are in the pull request.

## Dependencies added

none. The Firefox tests need `geckodriver` and Firefox, which GitHub's Ubuntu runners include. They are skipped when `GECKODRIVER_PATH` is not set.

## Decisions made

- The saved session holds the file key on the phone until approval. Without it, sending the link through a messaging app could silently end the job. It never holds the document.
- The record is deleted before the approval is sent, so TASK-16's rule still holds: closing the page after approval ends shop access.
- SET-03 (relay address override) stays unbuilt. Every self-hosted instance serves its own owner app, and pointing one at another server would mean opening the content security policy to other origins.

## Spec issues

none

## Noticed, not done

1. A real printer, a real Android phone and Safari are still untested.
2. Browsers cannot remove "Save to PDF" from their print window or block screenshots. That is unchanged.

## Commits

Listed in the pull request.
