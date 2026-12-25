<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo/logo-dark.svg">
    <img alt="Despawn" src="assets/logo/logo-light.svg" width="360">
  </picture>
</p>

<p align="center"><b>Print a document with live approval.</b><br>Share a temporary link instead of sending the original file.</p>

<p align="center">
  <i>Status: v0.1 candidate. The whole flow works end to end in a real browser. See <a href="docs/STATUS.md">docs/STATUS.md</a> for exactly what is done and what is not.</i>
</p>

---

## The problem

You need to print your PAN card, Aadhaar, passport or a bank statement at a photocopy shop. You send the file over WhatsApp, the shopkeeper prints it, and the file stays in his Downloads folder, his WhatsApp backup and his recycle bin. You can ask him to delete it, but you cannot check, and you will be at a different shop next time.

## Choose how to print

**Print from my phone** sends the watermarked pages through your phone's print dialog. Use it when your phone can connect directly to a trusted physical printer. Despawn creates no link and makes no relay upload in this mode. The printer can still retain a job depending on its settings. [Android printing](https://support.google.com/chrome/answer/1069693?co=GENIE.Platform%3DAndroid) · [AirPrint](https://support.apple.com/en-us/109349)

**Create a shop link** works with a shop's existing browser and printer. Send the link over WhatsApp or another channel, then approve at the counter.

### Shop link flow

1. On your phone, Despawn flattens the document into page images, adds a purpose watermark, and encrypts the pages.
2. You give the shop a link (WhatsApp is fine, the link carries no file and no file key).
3. The shop opens the link in a supported browser without an install or account.
4. Your phone shows who is asking and a 4-digit code. You compare it with the shop screen and approve.
5. Your phone sends the key, wrapped for the approved tab. The shop page shows a black placeholder. Its **Print** button opens the browser's regular printer dialog, with the options provided by the printer. Ctrl+P or the browser's Print menu outside that attempt prints a blank page.
6. With the default rules, the shop page clears the document when the operator confirms the print. You can tap **Destroy now** at any time. The session also ends on timeout or connection loss.

## What Despawn controls

- Despawn sends a link that requires your live approval and can release the document to one tab.
- The viewer processes the watermarked page images in memory. It offers no download button or browser storage for the document.
- A session ending invalidates the link and clears the viewer. Its receipt reports whether the viewer confirmed the wipe.

## What it cannot guarantee

The native print preview contains readable, watermarked pages. The browser or operating system can save a PDF from that dialog or capture the preview. Someone can photograph the preview or the printed sheet. Ending the session has no effect on copies made during it or on jobs retained by the printer. [Threat model](docs/ARCHITECTURE.md#2-threat-model)

## Try it

```bash
pnpm install
pnpm build
pnpm start
# open http://localhost:8080/app/ in one browser tab (the owner app),
# then open the link it shows in another browser window (the shop).
```

Use `http://localhost` for local trials on one computer. For a phone, or any other address, the pages must be served over HTTPS because browsers only expose WebCrypto on secure pages. The apps say so when it is missing. See ["Trying it on your phone"](docs/SELF_HOSTING.md#trying-it-on-your-phone-at-home).

In the owner app, open **Settings → Printer test page** to check print scale. Print on A4 at Actual size or 100%, then measure the 100 mm ruler and 85.6 × 54 mm card outline.

## Documentation

| Document | What it covers |
|---|---|
| [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) | Vision, constraints, personas, functional and non-functional requirements, acceptance criteria, release phases |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Threat model, components, crypto protocol, session state machine, API, repo layout, deployment, decisions |
| [docs/STATUS.md](docs/STATUS.md) | What is implemented, what is tested, what is not, and known limits |
| [docs/STATE_MACHINE.md](docs/STATE_MACHINE.md) | Session transitions, effects and invariants |
| [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md) | Run your own instance with Docker or Node, HTTPS, configuration |
| [docs/FILE_SUPPORT.md](docs/FILE_SUPPORT.md) | How any file format becomes printable pages, support matrix, fidelity levels, limits |
| [docs/UI_DESIGN.md](docs/UI_DESIGN.md) | Brand, logo, design tokens, components, every screen with wireframes, copy, accessibility |
| [docs/COSTING.md](docs/COSTING.md) | Running costs for a free, open-source deployment at different scales |
| [design/tokens.css](design/tokens.css) | Design tokens, ready to import |
| [assets/logo/](assets/logo/) | Logo set (SVG) and the script that generates it |

## Planned stack

TypeScript monorepo. Owner app: installable PWA (React, Vite, WebCrypto, pdf.js). Shop viewer: tiny framework-free page. Server: portable core with adapters for Node/Docker (self-host), Cloudflare Workers with Durable Objects and R2 (public instance), and AWS serverless (community).

## Roadmap

| Phase | Goal |
|---|---|
| 0. Spike | Encrypted handshake, PDF render, print on a real shop-style PC |
| 1. MVP (v0.1) | PDF and images, watermark, ID-card layout, live approval, destroy, self-host |
| 2. v0.2 | Office/HEIC/TIFF/text, masking, page editing, Hindi UI, phone-direct print |
| 3. v0.3 | Archives, video frames, optional full-fidelity converter |
| 4. v1.0 | External review and auto-mask via on-device OCR |

## Prior art

Burn-after-read tools such as Cryptgeon and BurnLink hand a recipient a note or file that disappears after viewing. Despawn targets a different case: the recipient needs to print, not keep, and the owner stays in the loop live. Check current projects before claiming novelty.

## Development

### Prerequisites
- Node.js >= 22 (see `.nvmrc`)
- pnpm 10.x

### Install
```bash
pnpm install
```

### Commands
- `pnpm build`: Build all packages and applications
- `pnpm lint`: Lint all workspace code
- `pnpm format`: Format files using Prettier
- `pnpm format:check`: Check formatting with Prettier
- `pnpm typecheck`: Run TypeScript type-checking across workspace
- `pnpm test`: Run test suites with Vitest
- `GECKODRIVER_PATH=/path/to/geckodriver pnpm e2e`: Also print from real Firefox (skipped without it; add `FIREFOX_PATH` if Firefox is not on the PATH)
- `pnpm start`: Run the built relay, owner app and shop viewer on port 8080 (run `pnpm build` first)
- `pnpm check:viewer`: Verify the built shop viewer is ES2018, small, self-contained and storage-free (run after `pnpm build`)
- `pnpm e2e`: Build, then run the real-browser end-to-end tests (needs Chromium: `npx playwright-core install chromium`, or set `CHROMIUM_PATH`)
- `pnpm clean`: Clean build artifacts and caches

### Folders
- `apps/` contains web applications (`owner` PWA and `viewer` shop interface); `packages/` contains shared protocol, crypto, bundle, render, compose, ui, and server core logic.
- `adapters/` includes Node and Cloudflare deployments and an AWS skeleton. `e2e/` holds the real-browser tests. `docs/` and `design/` hold the system specifications and visual design tokens.

## Contributing, security, license

- Contributions welcome once the repo opens for code. Start with the docs and open an issue to discuss.
- Report vulnerabilities privately (a `SECURITY.md` will describe the channel before v0.1).
- License: **Apache-2.0 proposed**, final choice pending (see open decisions in REQUIREMENTS.md).
