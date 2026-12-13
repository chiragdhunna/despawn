# Despawn: Self-hosting

One small Node process serves the relay API, the owner app (`/app/`) and the shop viewer (`/s/<id>`). Ciphertext is kept for minutes and can live in RAM only. There is no database and no account system.

## Requirements

- Docker (or Node 22 and pnpm 10 to run from source).
- **HTTPS.** Browsers only expose WebCrypto on secure pages, so Despawn works on `https://` and on `http://localhost`, but **not** on `http://192.168.x.x` or any plain-HTTP address. Put a TLS reverse proxy in front for real use.

## Quick start (Docker)

```bash
git clone https://github.com/chiragdhunna/despawn
cd despawn
docker compose up -d --build
# open http://localhost:8080/ on the same machine to try it
```

The compose file binds to `127.0.0.1:8080`, keeps ciphertext on a RAM-backed `tmpfs`, runs read-only, drops all capabilities and sets `TRUST_PROXY=true` (only correct when a proxy you control is in front).

## HTTPS with Caddy (example)

```
despawn.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

Caddy gets and renews the certificate on its own and forwards WebSockets without extra settings. Any proxy works if it forwards `Upgrade` headers and sets `X-Forwarded-For`.

## Trying it on your phone at home

A phone opening `http://192.168.x.x:8080` is **not** a secure page, so the browser hides the encryption APIs and Despawn tells you so instead of failing. Pick one:

1. **HTTPS tunnel (easiest).** With the server running on port 8080, run `cloudflared tunnel --url http://localhost:8080` (or any similar tunnel). It prints an `https://` address. Open `https://<that address>/app/` on the phone, and open the share link on the "shop" computer. Both ends now work.
2. **Chrome flag for development only.** On Android Chrome open `chrome://flags/#unsafely-treat-insecure-origin-as-secure`, add `http://192.168.x.x:8080` (your computer's address), enable it and relaunch. On the shop laptop you can open the same link but replace the address with `http://localhost:8080`, which browsers always treat as secure.
3. **Your own domain with HTTPS** (see the Caddy example above).

In Prepare, choose **Print from my phone** when the phone can connect directly to a physical printer. Android uses the phone's print service. On Apple devices use an AirPrint printer on the same network. The app keeps the print job off the relay and does not send a shop link. Any decision to use the phone's Save to PDF option is yours. [Android printing](https://support.google.com/chrome/answer/1069693?co=GENIE.Platform%3DAndroid) · [AirPrint](https://support.apple.com/en-us/109349)

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PORT`, `HOST` | `8080`, `0.0.0.0` | Listen address |
| `OWNER_DIST`, `VIEWER_DIST` | set in the image | Built apps to serve |
| `BLOB_DIR` | `/data/blobs` | Where ciphertext is stored. Leave unset to keep it in process memory |
| `TRUST_PROXY` | `false` | Trust `X-Forwarded-For` and `CF-IPCountry` from a proxy you control |
| `MAX_BLOB_BYTES` | `26214400` | Largest upload (25 MiB) |
| `MAX_SESSIONS_PER_DAY` | `10000` | Global daily cap |
| `MAX_ACTIVE_SESSIONS` | `1000` | Sessions alive at once |
| `REQUIRE_CREATION_CHALLENGE` | `true` | Require a short, same-origin proof of work before creating a session |

Per-client limits (20 session creations a minute, 40 sockets) are options of `startServer` and can be changed in `adapters/node/src/main.ts`.

The default Node entry point and the supplied Cloudflare configuration enable the challenge without an external service. Set `REQUIRE_CREATION_CHALLENGE=false` on a private relay if you want to skip it. A relay restart invalidates outstanding challenges, and the owner can select **Try again**. The challenge slows simple automated creation. Keep the size, rate and session caps enabled for a public relay.

## From source

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm start   # or: PORT=8080 pnpm start
```

To verify a build, use the source commit, Node and pnpm versions, and platform recorded in the GitHub Actions run. After installing from the frozen lockfile and building, run `node scripts/build-checksums.mjs` and compare the sorted SHA-256 list with the run's summary. CI rebuilds from an independent clean archive and compares all Node, Worker, owner app, and shop viewer outputs byte for byte.

## What the server keeps

Encrypted bundles (deleted when downloaded, when the session ends, or when the process restarts), session state in memory, and short-lived rate-limit counters keyed by a salted hash of the client address. Logs are structured events with no content, file names, keys or tokens. The server cannot decrypt anything: the key only ever travels from the owner's phone to the approved shop browser.

## Operating notes

- A restart ends every session and deletes leftover ciphertext (fail closed).
- Run one instance. Sessions live in memory, so there is no shared state between instances.
- Back up nothing. There is nothing worth keeping.
- If you serve a public instance, publish a privacy notice and add an abuse contact. The relay cannot inspect content, so rely on the size, time and rate limits.
- The Docker Compose CI smoke test builds the image and checks relay health and the owner page from outside the container.

## Optional Cloudflare deployment

The Cloudflare adapter serves both apps on the Worker origin. A SQLite-backed Durable Object coordinates each session, and a separate object enforces daily and per-client limits. R2 stores encrypted bundles in a private bucket. The owner bearer token is returned once and only its SHA-256 verifier enters durable session storage. The relay deletes a bundle when it is downloaded or when the session ends.

### Test on your computer

Run these commands from the repository root. Wrangler uses local storage and needs no Cloudflare account for this step.

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @despawn/adapter-cloudflare dev
```

Open `http://localhost:8787/app/`. To check the deployment package without uploading it, run `pnpm --filter @despawn/adapter-cloudflare exec wrangler deploy --dry-run`.

### Deploy to your account

Use a Workers Free account with SQLite Durable Objects and a private Standard R2 bucket. R2 requires subscription checkout. The bucket has a free allowance, and account-wide usage above that allowance can incur charges. The Node self-hosted route above works without an R2 account. [R2 setup](https://developers.cloudflare.com/r2/get-started/) · [R2 pricing](https://developers.cloudflare.com/r2/pricing/) · [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)

1. Enable R2 in the dashboard, then authenticate Wrangler with `pnpm --filter @despawn/adapter-cloudflare exec wrangler login`.
2. Create a private bucket named `despawn-ciphertext`, or set `bucket_name` in `adapters/cloudflare/wrangler.jsonc` to your private bucket's name. Keep public bucket access disabled.
3. Set a one-day expiration rule for the `blob/` prefix as a cleanup backstop.

   ```bash
   pnpm --filter @despawn/adapter-cloudflare exec wrangler r2 bucket lifecycle add despawn-ciphertext session-backstop blob/ --expire-days 1
   ```

4. Run `pnpm build` and `pnpm --filter @despawn/adapter-cloudflare run deploy`. Open the printed HTTPS address at `/app/`.

The adapter defaults to 100 new sessions per UTC day, 25 active sessions, 20 creations per minute per client, and 40 open sockets per client. The corresponding Worker variables are `MAX_SESSIONS_PER_DAY`, `MAX_ACTIVE_SESSIONS`, `CREATES_PER_MINUTE_PER_IP`, and `MAX_SOCKETS_PER_IP`. These application limits bound admitted traffic. Cloudflare usage and cost also depend on the account and incoming requests. [Worker limits](https://developers.cloudflare.com/workers/platform/limits/) · [R2 object lifecycle](https://developers.cloudflare.com/r2/buckets/object-lifecycles/)

## Optional managed setup for partner shops

A shop that manages its Chrome installation can set `PrinterTypeDenyList` to include `pdf` and remove Chrome's built-in Save as PDF destination. Configure operating-system PDF printers separately. Silent kiosk printing sends jobs to the configured default printer and skips the usual controls for options such as duplex and colour. These changes require access to the shop computer and leave screenshots and cameras outside the policy's control. [Chrome printer destination policy](https://chromium.googlesource.com/chromium/src/+/HEAD/components/policy/resources/templates/policy_definitions/Printing/PrinterTypeDenyList.yaml) · [Chrome silent printing policy](https://chromeenterprise.google/policies/silent-printing-enabled/)
