# Despawn: Status

Last updated with the v0.1 candidate build. This page is meant to be honest: it lists what exists, how it was verified, and what has **not** been verified.

## What works, and how it was checked

| Area | State | Evidence |
|---|---|---|
| Cryptography (`packages/crypto`) | Done | Known-answer vectors cross-checked by two independent implementations, tamper and misuse tests, concurrency and fail-closed tests, differential fuzzing during review |
| Wire protocol and validators (`packages/protocol`) | Done | Strict validators, per-direction parsers, 24,000-frame differential fuzz during review, shop-side bundle under 3 KB gzip |
| Session state machine | Done | Transition scenarios, exhaustive state-by-event checks, 40,000-event random walks against invariants |
| Print bundle (`packages/bundle`) | Done | Round trips, every single-bit flip rejected, truncation, reordering, trailing data |
| Relay core (`packages/server-core`) | Done | 31 tests with real crypto and a manual clock: tokens, single approval, two shops, heartbeats, timeouts, kill, caps |
| Node server (`adapters/node`) | Done | Real HTTP and WebSocket tests, path traversal, headers and CSP, limits, startup purge |
| Cloudflare adapter (`adapters/cloudflare`) | Tested locally | Chromium approval and document wipe against local Workers, SQLite Durable Objects, and R2. The release package also passes the Wrangler dry run. |
| Creation abuse controls | Done | In-memory proof of work enabled by default in both entry points. Tests cover client binding, expiry, replay, issuance bounds, and session creation through the owner app. |
| Reproducible build outputs | Tested locally | Independent clean source builds matched for the Node relay, Cloudflare Worker, owner app and shop viewer. CI compares the files and publishes their SHA-256 checksums in its run summary. |
| Firefox printing | Done | Firefox 162's own print pipeline (print to its PDF printer, default margins, headers on) driven end to end. A4, A5 and Letter sheets come out full size with the right count and no address or date. An ID card measures 85.6 × 54 mm. A4 content on Letter paper is scaled to fit without extra sheets. |
| Shop viewer (`apps/viewer`) | Done | Chromium covers handshake, decrypt, black placeholder, blank ordinary print, button print, wipe, and no browser residue. Bundle guard covers ES2018, storage, inline code, and remote URLs. |
| Owner app (`apps/owner`) | Done for v0.1 scope | Chromium covers PDF and PNG import, layout, page ordering, solid masking on the final raster, live approval, receipt, and direct print with relay requests blocked in a mobile viewport. |
| Printer test page | Done | A4 raster PDF checked in Chromium. The local sheet contains 100 mm and 85.6 × 54 mm marks to measure on a physical print. |
| End to end | Chromium | Full flow, two browsers, deny, owner kill, connection loss, ID card sheets, malformed links, insecure origins, and 72 print combinations |

## Implemented features (v0.1)

Files can be shared to the installed app from Android's share sheet. An unapproved session survives a closed or discarded tab, encrypted in the browser's storage, and is forgotten on approval, cancellation or expiry. PDF, PNG, JPEG, GIF, WebP, BMP, SVG, AVIF, classic multi-page TIFF, and UTF-8 text import (type from file contents). HEIC/HEIF uses a compatible browser's native decoder. Text and delimited tables are paginated on the owner's device. Layouts: full page, fit, two per sheet, ID card at actual size (with automatic margin trimming and crop marks). Paper A4, A5, Letter, portrait or landscape. Colour, grey, black and white, with brightness and contrast. Purpose-bound watermark and the self-attested stamp with a reference code. Page selection, reordering, and per-page masks. Solid black replaces the covered pixels. Blur is for obscuring details where reliable removal is unnecessary. Rules: link validity, visible time, number of prints, destroy after print. Link and QR code. Live approval with a matching 4-digit code and hold-to-confirm. Live countdown and **Destroy now**. Local receipts. English and Hindi (Hindi needs native review). Dark and Paper themes. Installable PWA with an offline app shell. Screen wake lock during a session.

## Not implemented yet

| Item | Requirement |
|---|---|
| Automatic ID-number masking | PRP-09 |
| Full-fidelity Office, other Office formats, archives, video and other specialist formats | ING-07 to ING-09 |
| Web Push for approval requests | APR-05 |
| Community AWS adapter | HOST-03 |
| Independent security review | SEC-09 |

The optional public verification QR and revocation service are outside the current plan. Shop links and their sharing QR codes still use short-lived live approval.

Standard DOCX and XLSX can be printed with approximate text and table layouts. Use the original app's Print to PDF for exact formatting, drawings, and charts.

## Not verified

- Real printers, real shop PCs and the browser print dialog. The print tests generate PDFs through Chromium CDP with print media and a paper-sized viewport. PyMuPDF checks the sheet count, dimensions, raster and absence of browser header/footer text. Install the pinned test dependency with `python -m pip install -r e2e/requirements.txt` before running `pnpm e2e` locally.
- Chrome 109 on Windows 7. The viewer bundle is verified to be valid ES2018 and uses no newer APIs, but it has not been run on that browser.
- Safari, iOS, and real phones, including Android's share sheet itself (the test posts the same form Android sends). Firefox was tested for the shop page and printing, on Linux, and not for the owner app. The print matrix ran in Chromium on Windows and Linux. Phone-direct output was checked in Chromium with a mobile viewport, with Android and iOS printer discovery and physical output still unverified.
- Native HEIC/HEIF decoding on Safari and iOS. The signatures are tested in unit tests.
- Physical output from TIFF files. Chromium printed a two-page LZW TIFF to two raster PDF sheets.
- The Docker image and Compose services on the local Windows workstation. The Linux CI smoke test builds the image and checks relay health and the owner app.
- GitHub Actions now includes the Chromium suite and viewer bundle guard. The CI run on GitHub is verified separately from local tests.
- Live Cloudflare deployment and accounting under production load. Local R2 and Durable Objects run without a Cloudflare account.
- Hindi strings, which were written without native review.

## Known limits (by design)

The shop page leaves document pixels off its normal screen. The browser's native print preview still contains the watermarked pages and may let the operator save them as PDF or capture them. A camera can capture the preview or the printed copy. Ending the link affects future access through Despawn. The shop page reports its own wipe. JavaScript cannot guarantee memory scrubbing, and a malicious hosting operator could serve altered viewer code.
