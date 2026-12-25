import { bundleSizeUpperBound, encodeBundle, type Manifest } from '@despawn/bundle';
import {
  base64urlDecode,
  base64urlEncode,
  computeReleaseMac,
  computeSas,
  deriveChannelKey,
  generateEcdhKeyPair,
  generateFileKeyBytes,
  generateLinkSecret,
  generateNoncePrefix,
  importFileKey,
  verifyHelloMac,
  wrapFileKey,
} from '@despawn/crypto';
import {
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_TIMEOUT_MS,
  MAX_BLOB_BYTES,
  parseCreateSessionResponse,
  parseRelayToOwner,
  serializeOwnerToRelay,
  type OwnerToRelay,
  type Rules,
  type SessionState,
  type TerminalReason,
} from '@despawn/protocol';
import { requestCreationProof } from './creation-proof.js';
import type { SessionSecrets } from './pending.js';

/** True when the browser allows the encryption this app depends on (HTTPS pages and localhost). */
export function cryptoAvailable(): boolean {
  return typeof crypto !== 'undefined' && typeof crypto.subtle !== 'undefined';
}

export interface RequestView {
  readonly reqId: string;
  readonly browser: string;
  readonly os: string;
  readonly location: string | null;
  readonly sas: string;
  readonly at: number;
}

export type Phase = 'creating' | 'uploading' | 'armed' | 'live' | 'ended' | 'error';

export interface LiveState {
  readonly phase: Phase;
  readonly sessionState: SessionState | null;
  readonly requests: readonly RequestView[];
  /** Remaining time of the current timer, as of receivedAt. */
  readonly remainingMs: number | null;
  readonly receivedAt: number;
  readonly printsDone: number;
  readonly shopSeen: boolean;
  readonly link: string | null;
  readonly online: boolean;
  readonly approvedAt: number | null;
  readonly destroyed: {
    readonly reason: TerminalReason;
    readonly at: number;
    readonly printsDone: number;
    readonly shopReportedWipe: boolean;
  } | null;
  readonly error: string | null;
}

export interface StartParams {
  readonly pages: Uint8Array[];
  readonly manifest: Manifest;
  readonly rules: Rules;
}

/** Lets the app keep an unapproved session across a closed tab. */
export interface SessionVault {
  save(secrets: SessionSecrets): void;
  clear(): void;
}

/** The relay closes with this code when the session no longer exists. */
const WS_REFUSED = 1008;

const INITIAL: LiveState = {
  phase: 'creating',
  sessionState: null,
  requests: [],
  remainingMs: null,
  receivedAt: 0,
  printsDone: 0,
  shopSeen: false,
  link: null,
  online: false,
  approvedAt: null,
  destroyed: null,
  error: null,
};

/**
 * The owner's side of one session: creates it, uploads the encrypted bundle, keeps the only copy of
 * the file key, verifies and approves shop requests, and can destroy the session at any time.
 */
export class OwnerSession {
  private state: LiveState = INITIAL;
  private ws: WebSocket | null = null;
  private id = '';
  private ownerToken = '';
  private sessionIdBytes: Uint8Array = new Uint8Array();
  private linkSecret: Uint8Array = new Uint8Array();
  private fileKeyRaw: Uint8Array | null = null;
  private seq = 0;
  private hb: ReturnType<typeof setInterval> | null = null;
  private reconnects = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private approving = false;
  private ending = false;
  private receiptTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly creation = new AbortController();
  private readonly shopPubs = new Map<string, Uint8Array>();

  constructor(
    private readonly baseUrl: string,
    private readonly onChange: (s: LiveState) => void,
    private readonly vault?: SessionVault,
  ) {}

  get current(): LiveState {
    return this.state;
  }

  private set(patch: Partial<LiveState>): void {
    this.state = { ...this.state, ...patch };
    this.onChange(this.state);
  }

  private fail(code: string): void {
    this.zeroKey();
    this.set({ phase: 'error', error: code });
    this.stopTimers();
    this.cleanupRemote();
  }

  /** Best effort: a session that never became usable should not linger on the server. */
  private cleanupRemote(): void {
    if (this.id === '' || this.ownerToken === '') {
      return;
    }
    void fetch(`${this.baseUrl}/v1/sessions/${this.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${this.ownerToken}` },
    }).catch(() => undefined);
  }

  private zeroKey(): void {
    this.vault?.clear();
    this.fileKeyRaw?.fill(0);
    this.fileKeyRaw = null;
  }

  private stopTimers(): void {
    if (this.receiptTimer !== null) {
      clearTimeout(this.receiptTimer);
      this.receiptTimer = null;
    }
    if (this.hb !== null) {
      clearInterval(this.hb);
      this.hb = null;
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  async start(p: StartParams): Promise<void> {
    this.set({ ...INITIAL, phase: 'creating' });
    if (!cryptoAvailable()) {
      // Browsers only expose WebCrypto on https:// pages and on localhost.
      this.fail('INSECURE');
      return;
    }
    try {
      const payload = p.pages.reduce((a, b) => a + b.length, 0);
      const bound = bundleSizeUpperBound(payload);
      if (bound > MAX_BLOB_BYTES) {
        this.fail('TOO_LARGE');
        return;
      }
      const proof = await requestCreationProof(this.baseUrl, this.creation.signal);
      if (this.disposed) return;
      if (!proof.ok) {
        this.fail(proof.code);
        return;
      }
      const res = await fetch(`${this.baseUrl}/v1/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          linkTtlMs: p.rules.linkTtlMs,
          liveTtlMs: p.rules.liveTtlMs,
          printLimit: p.rules.printLimit,
          destroyAfterPrint: p.rules.destroyAfterPrint,
          graceMs: p.rules.graceMs,
          blobBytes: bound,
          verifyEnabled: false,
          challengeToken: proof.token,
        }),
      });
      if (!res.ok) {
        this.fail(
          res.status === 429
            ? 'RATE_LIMITED'
            : res.status === 503
              ? 'UNAVAILABLE'
              : 'CREATE_FAILED',
        );
        return;
      }
      const created = parseCreateSessionResponse(await res.json());
      if (!created.ok) {
        this.fail('CREATE_FAILED');
        return;
      }
      this.id = created.msg.sessionId;
      this.ownerToken = created.msg.ownerToken;
      if (this.disposed) {
        this.cleanupRemote();
        return;
      }
      this.sessionIdBytes = base64urlDecode(this.id);
      this.linkSecret = generateLinkSecret();
      this.fileKeyRaw = generateFileKeyBytes();

      this.set({ phase: 'uploading' });
      const bundle = await encodeBundle({
        key: await importFileKey(this.fileKeyRaw, 'encrypt'),
        sessionId: this.sessionIdBytes,
        noncePrefix: generateNoncePrefix(),
        manifest: p.manifest,
        pages: p.pages,
      });
      p.pages.forEach((b) => b.fill(0)); // plaintext pages are no longer needed
      const put = await fetch(`${this.baseUrl}/v1/sessions/${this.id}/blob`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${this.ownerToken}` },
        body: bundle.buffer.slice(
          bundle.byteOffset,
          bundle.byteOffset + bundle.byteLength,
        ) as ArrayBuffer,
      });
      if (this.disposed) {
        this.cleanupRemote();
        return;
      }
      if (put.status !== 204) {
        this.fail('UPLOAD_FAILED');
        return;
      }
      this.vault?.save({
        id: this.id,
        ownerToken: this.ownerToken,
        linkSecret: this.linkSecret,
        fileKey: this.fileKeyRaw,
      });
      this.arm();
    } catch (e) {
      if (this.disposed) {
        this.cleanupRemote();
        return;
      }
      this.fail(
        e instanceof TypeError && /fetch|network|load failed/i.test(e.message)
          ? 'NETWORK'
          : 'INTERNAL',
      );
    } finally {
      p.pages.forEach((page) => page.fill(0));
    }
  }

  /** Continues an uploaded, unapproved session after the tab was closed or discarded. */
  resume(saved: SessionSecrets): void {
    this.id = saved.id;
    this.ownerToken = saved.ownerToken;
    this.sessionIdBytes = base64urlDecode(saved.id);
    this.linkSecret = saved.linkSecret.slice();
    this.fileKeyRaw = saved.fileKey.slice();
    this.arm();
  }

  private arm(): void {
    this.set({
      phase: 'armed',
      link: `${this.baseUrl}/s/${this.id}#${base64urlEncode(this.linkSecret)}`,
    });
    this.connect();
  }

  private wsUrl(): string {
    return `${this.baseUrl.replace(/^http/, 'ws')}/v1/sessions/${this.id}/owner`;
  }

  private connect(): void {
    if (this.disposed || this.state.phase === 'ended' || this.state.phase === 'error') {
      return;
    }
    const ws = new WebSocket(this.wsUrl(), ['despawn.v1', `token.${this.ownerToken}`]);
    this.ws = ws;
    ws.addEventListener('open', () => {
      if (this.ending || this.disposed) {
        ws.close();
        return;
      }
      this.reconnects = 0;
      this.set({ online: true });
      if (this.hb === null) {
        this.hb = setInterval(
          () => this.send({ v: 1, t: 'hb', seq: this.seq++ }),
          HEARTBEAT_INTERVAL_MS,
        );
      }
    });
    ws.addEventListener('message', (e: MessageEvent) => {
      if (typeof e.data === 'string') {
        void this.onFrame(e.data);
      }
    });
    const closed = (e: Event): void => {
      if (this.ws !== ws) {
        return;
      }
      this.set({ online: false });
      if (this.state.phase === 'ended' || this.state.phase === 'error' || this.disposed) {
        return;
      }
      if (this.ending) {
        this.stopTimers();
        this.set({ phase: 'error', error: 'UNCONFIRMED' });
        return;
      }
      if ('code' in e && e.code === WS_REFUSED) {
        // Expired while the phone was away, or the server restarted. Either way the link is dead.
        this.zeroKey();
        this.stopTimers();
        this.set({ phase: 'error', error: 'GONE', link: null, requests: [] });
        return;
      }
      if (this.reconnects++ < 60) {
        this.reconnectTimer = setTimeout(() => this.connect(), 1000);
      }
    };
    ws.addEventListener('close', closed);
    ws.addEventListener('error', closed);
  }

  private send(m: OwnerToRelay): void {
    if (this.ws !== null && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(serializeOwnerToRelay(m));
    }
  }

  private async onFrame(text: string): Promise<void> {
    const r = parseRelayToOwner(text);
    if (!r.ok) {
      return;
    }
    const m = r.msg;
    if (this.ending && m.t !== 'destroyed') return;
    switch (m.t) {
      case 'request': {
        try {
          const shopPub = base64urlDecode(m.shopPub);
          const chan = await deriveChannelKey(this.linkSecret, this.sessionIdBytes);
          const ok = await verifyHelloMac(
            chan,
            this.sessionIdBytes,
            shopPub,
            base64urlDecode(m.mac),
          );
          if (!ok) {
            // Not made with the link secret: someone else, or a tampering relay. Never show it.
            this.send({ v: 1, t: 'deny', reqId: m.reqId });
            return;
          }
          this.shopPubs.set(m.reqId, shopPub);
          const sas = await computeSas(this.sessionIdBytes, shopPub);
          const loc = m.approxLocation;
          const location =
            loc === null
              ? null
              : [loc.region, loc.country].filter((x) => x !== undefined).join(', ') || null;
          const view: RequestView = {
            reqId: m.reqId,
            browser: m.ua.browser,
            os: m.ua.os,
            location,
            sas,
            at: m.at,
          };
          if (
            !this.ending &&
            this.state.phase === 'armed' &&
            !this.state.requests.some((x) => x.reqId === m.reqId)
          ) {
            this.set({ requests: [...this.state.requests, view] });
          }
        } catch {
          this.send({ v: 1, t: 'deny', reqId: m.reqId });
        }
        return;
      }
      case 'requestGone':
        this.set({ requests: this.state.requests.filter((x) => x.reqId !== m.reqId) });
        return;
      case 'status': {
        const live = m.state === 'RELEASED' || m.state === 'LIVE';
        if (live) {
          this.zeroKey();
        }
        this.set({
          sessionState: m.state,
          shopSeen: m.shopSeen,
          printsDone: m.printsDone,
          remainingMs: m.remainingMs,
          receivedAt: Date.now(),
          phase: this.state.phase === 'ended' ? 'ended' : live ? 'live' : 'armed',
          requests: m.pending === 0 ? [] : this.state.requests,
        });
        return;
      }
      case 'destroyed':
        this.zeroKey();
        this.stopTimers();
        this.set({
          phase: 'ended',
          destroyed: {
            reason: m.reason,
            at: m.at,
            printsDone: m.printsDone,
            shopReportedWipe: m.shopReportedWipe,
          },
        });
        this.ws?.close();
        return;
      case 'error':
        return;
    }
  }

  /** Approves one request: wraps the file key for exactly that shop browser. */
  async approve(reqId: string): Promise<boolean> {
    const req = this.state.requests.find((x) => x.reqId === reqId);
    const key = this.fileKeyRaw;
    if (req === undefined || key === null || this.ending || this.approving || !this.state.online) {
      return false;
    }
    this.approving = true;
    try {
      // Only requests whose hello MAC verified are in shopPubs.
      const shopPub = this.shopPubs.get(reqId);
      if (shopPub === undefined) {
        return false;
      }
      const chan = await deriveChannelKey(this.linkSecret, this.sessionIdBytes);
      const kp = await generateEcdhKeyPair();
      const w = await wrapFileKey({
        ownerPrivateKey: kp.privateKey,
        ownerPublicRaw: kp.publicKeyRaw,
        shopPublicRaw: shopPub,
        sessionId: this.sessionIdBytes,
        fileKey: key,
      });
      const mac2 = await computeReleaseMac(chan, {
        sessionId: this.sessionIdBytes,
        ownerPublicRaw: kp.publicKeyRaw,
        shopPublicRaw: shopPub,
        nonce: w.nonce,
        wrappedKey: w.wrappedKey,
      });
      // Hiding the owner tab can cancel a release while WebCrypto is still running.
      if (
        this.ending ||
        this.disposed ||
        this.fileKeyRaw !== key ||
        !this.state.online ||
        !this.state.requests.includes(req)
      )
        return false;
      this.vault?.clear(); // from here a closed tab must end the session, not resume it
      this.send({
        v: 1,
        t: 'approve',
        reqId,
        ownerPub: base64urlEncode(kp.publicKeyRaw),
        nonce: base64urlEncode(w.nonce),
        wrappedKey: base64urlEncode(w.wrappedKey),
        mac2: base64urlEncode(mac2),
      });
      this.set({ requests: [], approvedAt: Date.now() });
      return true;
    } catch {
      return false;
    } finally {
      this.approving = false;
    }
  }

  deny(reqId: string): void {
    this.send({ v: 1, t: 'deny', reqId });
    this.set({ requests: this.state.requests.filter((x) => x.reqId !== reqId) });
  }

  /** Allow a trip to the messaging app until the owner starts approving a shop. */
  endIfApproved(): void {
    if (this.approving || this.state.approvedAt !== null || this.state.phase === 'live') {
      void this.kill();
    }
  }

  /** Stop proving presence immediately, even when both kill requests fail. */
  async kill(): Promise<void> {
    if (this.ending || this.disposed || this.state.phase === 'ended') return;
    this.ending = true;
    this.zeroKey();
    this.stopTimers();
    this.set({ requests: [], link: null });
    this.send({ v: 1, t: 'kill' });
    if (this.ws?.readyState !== WebSocket.OPEN) {
      this.set({ phase: 'error', error: 'UNCONFIRMED' });
    } else {
      this.receiptTimer = setTimeout(() => {
        this.set({ phase: 'error', error: 'UNCONFIRMED' });
        this.ws?.close();
      }, HEARTBEAT_TIMEOUT_MS);
    }
    if (this.id !== '') {
      try {
        await fetch(`${this.baseUrl}/v1/sessions/${this.id}`, {
          method: 'DELETE',
          keepalive: true,
          headers: { Authorization: `Bearer ${this.ownerToken}` },
        });
      } catch {
        // the socket kill or the timers will still end it
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.creation.abort();
    this.zeroKey();
    this.stopTimers();
    this.ws?.close();
  }
}
