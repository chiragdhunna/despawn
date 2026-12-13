import { base64urlDecode, base64urlEncode, generateSessionId, randomBytes } from '@despawn/crypto';
import {
  BLOB_TOKEN_TTL_MS,
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_TIMEOUT_MS,
  MAX_FRAME_BYTES,
  MAX_PAGES,
  MAX_PENDING_REQUESTS,
  createSession,
  isSessionId,
  isToken32,
  parseCreateSessionRequest,
  parseOwnerToRelay,
  parseShopToRelay,
  reduce,
  serializeRelayToOwner,
  serializeRelayToShop,
  type ErrorCode,
  type Effect,
  type MachineEvent,
  type OwnerToRelay,
  type Rules,
  type SessionModel,
  type ShopToRelay,
  type ShopToRelayHello,
  type TerminalReason,
} from '@despawn/protocol';
import type { RelayCheckpoint, SessionTimer, ShopCheckpoint } from './checkpoint.js';
import type {
  BlobResult,
  BlobStore,
  CreateResult,
  HttpResult,
  Logger,
  RelayConfig,
  RelaySocket,
  Scheduler,
  ShopMeta,
  SocketHandler,
  TimerHandle,
} from './ports.js';

const NOOP_LOGGER: Logger = { event: () => undefined };
const DESTROYED_FLUSH_WAIT_MS = 2500;
const SHOP_CLOSE_DELAY_MS = 3000;
const MAX_BAD_FRAMES = 3;
const MAX_SHOP_CONNECTIONS = 12;
const HELLO_TIMEOUT_MS = 10_000;

export const DEFAULT_CONFIG: RelayConfig = Object.freeze({
  maxBlobBytes: 26214400,
  maxSessionsPerDay: 10000,
  maxActiveSessions: 1000,
});

const HTTP_STATUS: Record<string, number> = {
  BAD_MESSAGE: 400,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  WRONG_STATE: 409,
  TOO_LARGE: 413,
  RATE_LIMITED: 429,
  TOO_MANY_REQUESTS: 429,
  UNAVAILABLE: 503,
};

function fail(code: ErrorCode): { status: number; json: { error: ErrorCode } } {
  return { status: HTTP_STATUS[code] ?? 400, json: { error: code } };
}

function safeEqualB64(a: string, b: string | null): boolean {
  if (b === null) {
    return false;
  }
  let x: Uint8Array;
  let y: Uint8Array;
  try {
    x = base64urlDecode(a);
    y = base64urlDecode(b);
  } catch {
    return false;
  }
  if (x.length !== y.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < x.length; i++) {
    diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  }
  return diff === 0;
}

async function ownerVerifier(token: string): Promise<string> {
  const bytes = new Uint8Array(base64urlDecode(token));
  try {
    return base64urlEncode(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
  } finally {
    bytes.fill(0);
  }
}

interface ShopConn {
  readonly reqId: string;
  readonly socket: RelaySocket;
  readonly meta: ShopMeta;
  hello: ShopToRelayHello | null;
  helloAt: number;
  badFrames: number;
}

interface ReleaseFields {
  readonly ownerPub: string;
  readonly nonce: string;
  readonly wrappedKey: string;
  readonly mac2: string;
}

class Session {
  model: SessionModel;
  readonly rules: Rules;
  readonly ownerVerifier: string;
  readonly blobBytes: number;
  ownerSocket: RelaySocket | null = null;
  readonly shops = new Map<string, ShopConn>();
  private readonly timers = new Map<SessionTimer, { handle: TimerHandle; deadline: number }>();
  private release: ReleaseFields | null = null;
  private blobToken: string | null = null;
  private expiresBlobTokenAt = 0;
  private lastShopHb = 0;
  private lastOwnerSeen = 0;
  private destroyedPending: { reason: TerminalReason; at: number } | null = null;
  private finished = false;
  private ownerBadFrames = 0;
  private uploading = false;

  constructor(
    readonly id: string,
    rules: Rules,
    verifier: string,
    blobBytes: number,
    private readonly relay: Relay,
    saved?: RelayCheckpoint,
  ) {
    this.rules = rules;
    this.ownerVerifier = verifier;
    this.blobBytes = blobBytes;
    const first = createSession(rules);
    this.model = saved?.model ?? first.model;
    if (saved === undefined) {
      this.exec(first.effects);
    } else {
      this.ownerBadFrames = saved.ownerBadFrames;
      this.blobToken = saved.blobToken;
      this.expiresBlobTokenAt = saved.expiresBlobTokenAt;
      this.lastShopHb = saved.lastShopHb;
      this.lastOwnerSeen = saved.lastOwnerSeen;
      this.destroyedPending = saved.destroyedPending;
      this.finished = saved.finished;
      for (const [name, deadline] of saved.deadlines) this.armTimer(name, deadline);
    }
  }

  private get sched(): Scheduler {
    return this.relay.deps.scheduler;
  }

  dispatch(event: MachineEvent): void {
    if (this.finished) {
      return;
    }
    const t = reduce(this.model, event);
    this.model = t.model;
    this.exec(t.effects);
  }

  private startTimer(name: SessionTimer, ms: number): void {
    this.armTimer(name, this.sched.now() + ms);
  }

  private armTimer(name: SessionTimer, deadline: number): void {
    this.timers.get(name)?.handle.cancel();
    const handle = this.sched.setTimeout(
      () => {
        this.timers.delete(name);
        this.onTimer(name);
      },
      Math.max(0, deadline - this.sched.now()),
    );
    this.timers.set(name, { handle, deadline });
  }

  private cancelTimer(name: SessionTimer): void {
    this.timers.get(name)?.handle.cancel();
    this.timers.delete(name);
  }

  private remainingFor(name: SessionTimer): number | null {
    const t = this.timers.get(name);
    return t === undefined ? null : Math.max(0, t.deadline - this.sched.now());
  }

  private onTimer(name: SessionTimer): void {
    switch (name) {
      case 'upload':
      case 'link':
      case 'release':
      case 'live':
      case 'grace':
        this.dispatch({ type: 'TIMER', name });
        return;
      case 'watchdog':
        this.checkHeartbeats();
        return;
      case 'flush':
        this.flushDestroyed();
        return;
      case 'close':
        for (const c of this.shops.values()) c.socket.close();
        this.ownerSocket?.close();
        this.relay.forget(this.id);
        return;
    }
    const shop = this.shops.get(name.slice(name.indexOf(':') + 1));
    if (shop !== undefined && (name.startsWith('reject:') || shop.hello === null)) {
      shop.socket.close();
    }
  }

  /** Remaining time of the timer that matters in the current state. */
  remainingMs(): number | null {
    switch (this.model.state) {
      case 'CREATED':
        return this.remainingFor('upload');
      case 'ARMED':
      case 'AWAITING':
        return this.remainingFor('link');
      case 'RELEASED':
        return this.remainingFor('release');
      case 'LIVE':
        return this.remainingFor('live');
      default:
        return null;
    }
  }

  private sendOwner(build: () => string): void {
    const s = this.ownerSocket;
    if (s !== null && s.isOpen) {
      s.send(build());
    }
  }

  private sendShop(reqId: string, build: () => string): void {
    const c = this.shops.get(reqId);
    if (c !== undefined && c.socket.isOpen) {
      c.socket.send(build());
    }
  }

  private status(): string {
    const approved = this.model.approvedReqId;
    const shopSeen = approved !== null ? this.shops.has(approved) : this.model.pending.length > 0;
    const live = this.model.state === 'RELEASED' || this.model.state === 'LIVE';
    return serializeRelayToOwner({
      v: 1,
      t: 'status',
      state: this.model.state,
      shopSeen,
      lastHbMs: live ? Math.min(86400000, this.sched.now() - this.lastShopHb) : null,
      printsDone: this.model.printsDone,
      remainingMs: this.remainingMs(),
      pending: this.model.pending.length,
    });
  }

  private requestMessage(reqId: string): string | null {
    const c = this.shops.get(reqId);
    if (c === undefined || c.hello === null) {
      return null;
    }
    return serializeRelayToOwner({
      v: 1,
      t: 'request',
      reqId,
      shopPub: c.hello.shopPub,
      mac: c.hello.mac,
      ua: c.hello.ua,
      approxLocation: c.meta.approxCountry === undefined ? null : { country: c.meta.approxCountry },
      at: c.helloAt,
    });
  }

  private flushDestroyed(): void {
    const d = this.destroyedPending;
    if (d === null) {
      return;
    }
    this.destroyedPending = null;
    this.cancelTimer('flush');
    this.sendOwner(() =>
      serializeRelayToOwner({
        v: 1,
        t: 'destroyed',
        reason: d.reason,
        at: d.at,
        printsDone: this.model.printsDone,
        shopReportedWipe: this.model.shopReportedWipe,
      }),
    );
    this.finish();
  }

  private finish(): void {
    if (this.finished) {
      return;
    }
    this.finished = true;
    for (const name of [...this.timers.keys()]) {
      this.cancelTimer(name);
    }
    this.startTimer('close', SHOP_CLOSE_DELAY_MS);
  }

  private exec(effects: readonly Effect[]): void {
    for (const e of effects) {
      switch (e.type) {
        case 'START_TIMER':
          this.startTimer(e.name, e.ms);
          break;
        case 'CANCEL_TIMER':
          this.cancelTimer(e.name);
          break;
        case 'CANCEL_ALL_TIMERS':
          for (const name of [...this.timers.keys()]) {
            if (name !== 'flush' && name !== 'close') {
              this.cancelTimer(name);
            }
          }
          break;
        case 'SEND_OWNER_REQUEST': {
          const m = this.requestMessage(e.reqId);
          if (m !== null) {
            this.sendOwner(() => m);
          }
          break;
        }
        case 'SEND_OWNER_REQUEST_GONE':
          this.sendOwner(() => serializeRelayToOwner({ v: 1, t: 'requestGone', reqId: e.reqId }));
          break;
        case 'SEND_OWNER_STATUS':
          this.sendOwner(() => this.status());
          break;
        case 'SEND_OWNER_DESTROYED': {
          this.destroyedPending = { reason: e.reason, at: this.sched.now() };
          const approved = this.model.approvedReqId;
          const waitForShop =
            approved !== null &&
            !this.model.shopReportedWipe &&
            (this.shops.get(approved)?.socket.isOpen ?? false);
          if (waitForShop) {
            this.startTimer('flush', DESTROYED_FLUSH_WAIT_MS);
          } else {
            this.flushDestroyed();
          }
          break;
        }
        case 'SEND_SHOP_DENIED':
          this.sendShop(e.reqId, () => serializeRelayToShop({ v: 1, t: 'denied' }));
          this.closeShopLater(e.reqId);
          break;
        case 'SEND_SHOP_REJECT':
          this.sendShop(e.reqId, () => serializeRelayToShop({ v: 1, t: 'error', code: e.code }));
          this.shops.get(e.reqId)?.socket.close();
          break;
        case 'SEND_SHOP_KILL':
          this.sendShop(e.reqId, () => serializeRelayToShop({ v: 1, t: 'kill', reason: e.reason }));
          break;
        case 'RELEASE_TO_SHOP':
          this.releaseTo(e.reqId);
          break;
        case 'DELETE_BLOB':
          void this.relay.deps.blobs.delete(this.id).catch(() => undefined);
          break;
        case 'REVOKE_BLOB_TOKENS':
          this.blobToken = null;
          break;
        case 'DROP_MESSAGE':
          this.relay.log('drop', { from: e.from, reason: e.reason });
          break;
        case 'WRITE_TOMBSTONE':
          this.relay.log('terminal', { state: e.state, reason: e.reason });
          break;
        case 'SHOP_WIPE_CONFIRMED':
          this.flushDestroyed();
          break;
      }
    }
  }

  private closeShopLater(reqId: string): void {
    const c = this.shops.get(reqId);
    if (c === undefined) {
      return;
    }
    this.startTimer(`reject:${reqId}`, 500);
  }

  private releaseTo(reqId: string): void {
    const rel = this.release;
    if (rel === null) {
      return;
    }
    this.blobToken = base64urlEncode(randomBytes(32));
    this.expiresBlobTokenAt = this.sched.now() + BLOB_TOKEN_TTL_MS;
    this.lastShopHb = this.sched.now();
    this.lastOwnerSeen = this.sched.now();
    const token = this.blobToken;
    this.sendShop(reqId, () =>
      serializeRelayToShop({
        v: 1,
        t: 'released',
        ownerPub: rel.ownerPub,
        nonce: rel.nonce,
        wrappedKey: rel.wrappedKey,
        mac2: rel.mac2,
        blobToken: token,
        limits: {
          liveTtlMs: this.rules.liveTtlMs,
          printLimit: this.rules.printLimit,
          destroyAfterPrint: this.rules.destroyAfterPrint,
          graceMs: this.rules.graceMs,
        },
      }),
    );
    this.startTimer('watchdog', HEARTBEAT_INTERVAL_MS / 2);
  }

  private checkHeartbeats(): void {
    if (!this.isLive()) return;
    const now = this.sched.now();
    if (now - this.lastShopHb > HEARTBEAT_TIMEOUT_MS) {
      this.dispatch({ type: 'SHOP_LOST' });
    } else if (now - this.lastOwnerSeen > HEARTBEAT_TIMEOUT_MS) {
      this.dispatch({ type: 'OWNER_LOST' });
    } else {
      this.startTimer('watchdog', HEARTBEAT_INTERVAL_MS / 2);
    }
  }

  ownerAlive(): boolean {
    const s = this.ownerSocket;
    return (
      s !== null && s.isOpen && this.sched.now() - this.lastOwnerSeen <= HEARTBEAT_INTERVAL_MS * 2.5
    );
  }

  // ---- owner side ----

  attachOwner(socket: RelaySocket): SocketHandler {
    this.ownerSocket?.close();
    this.ownerSocket = socket;
    this.ownerBadFrames = 0;
    this.lastOwnerSeen = this.sched.now();
    socket.send(this.status());
    for (const reqId of this.model.pending) {
      const m = this.requestMessage(reqId);
      if (m !== null) {
        socket.send(m);
      }
    }
    return this.ownerHandler(socket);
  }

  private ownerHandler(socket: RelaySocket): SocketHandler {
    return {
      onMessage: (text) => {
        if (this.ownerSocket !== socket) {
          return;
        }
        const r = parseOwnerToRelay(text);
        if (!r.ok) {
          socket.send(serializeRelayToOwner({ v: 1, t: 'error', code: r.code }));
          if (++this.ownerBadFrames >= MAX_BAD_FRAMES) {
            socket.close();
          }
          return;
        }
        this.lastOwnerSeen = this.sched.now();
        this.onOwnerMessage(r.msg);
      },
      onClose: () => {
        if (this.ownerSocket === socket) {
          this.ownerSocket = null;
        }
      },
    };
  }

  private onOwnerMessage(m: OwnerToRelay): void {
    switch (m.t) {
      case 'hb':
        return;
      case 'kill':
        this.dispatch({ type: 'OWNER_KILL' });
        return;
      case 'deny':
        this.dispatch({ type: 'OWNER_DENY', reqId: m.reqId });
        return;
      case 'approve':
        this.release = {
          ownerPub: m.ownerPub,
          nonce: m.nonce,
          wrappedKey: m.wrappedKey,
          mac2: m.mac2,
        };
        this.dispatch({ type: 'OWNER_APPROVE', reqId: m.reqId });
        this.release = null;
        return;
    }
  }

  // ---- shop side ----

  attachShop(socket: RelaySocket, meta: ShopMeta): SocketHandler | null {
    if (this.finished || this.shops.size >= MAX_SHOP_CONNECTIONS) {
      return null;
    }
    const reqId = base64urlEncode(randomBytes(16));
    const conn: ShopConn = { reqId, socket, meta, hello: null, helloAt: 0, badFrames: 0 };
    this.shops.set(reqId, conn);
    // A connection that never says hello must not linger.
    this.startTimer(`hello:${reqId}`, HELLO_TIMEOUT_MS);
    return this.shopHandler(conn);
  }

  private shopHandler(conn: ShopConn): SocketHandler {
    return {
      onMessage: (text) => this.onShopFrame(conn, text),
      onClose: () => this.onShopClosed(conn),
    };
  }

  private onShopFrame(conn: ShopConn, text: string): void {
    const r = parseShopToRelay(text);
    if (!r.ok) {
      conn.socket.send(serializeRelayToShop({ v: 1, t: 'error', code: r.code }));
      if (++conn.badFrames >= MAX_BAD_FRAMES) {
        conn.socket.close();
      }
      return;
    }
    const m: ShopToRelay = r.msg;
    if (m.t === 'hello') {
      if (conn.hello !== null) {
        this.relay.log('drop', { from: 'shop', reason: 'WRONG_STATE' });
        return;
      }
      conn.hello = m;
      conn.helloAt = this.sched.now();
      this.cancelTimer(`hello:${conn.reqId}`);
      this.dispatch({ type: 'SHOP_HELLO', reqId: conn.reqId });
      return;
    }
    if (m.t === 'hb') {
      if (conn.reqId === this.model.approvedReqId) {
        this.lastShopHb = this.sched.now();
      }
      conn.socket.send(
        serializeRelayToShop({
          v: 1,
          t: 'tick',
          ownerAlive: this.ownerAlive(),
          remainingMs: conn.reqId === this.model.approvedReqId ? this.remainingMs() : null,
        }),
      );
      return;
    }
    if (conn.reqId !== this.model.approvedReqId && !this.isTerminalAndWasApproved(conn)) {
      this.relay.log('drop', { from: 'shop', reason: 'WRONG_STATE' });
      return;
    }
    switch (m.t) {
      case 'rendered':
        this.dispatch({ type: 'SHOP_RENDERED' });
        return;
      case 'printStarted':
        this.dispatch({ type: 'SHOP_PRINT_STARTED' });
        return;
      case 'printed':
        this.dispatch({ type: 'SHOP_PRINTED' });
        return;
      case 'wiped':
        this.dispatch({ type: 'SHOP_WIPED', reason: m.reason });
        return;
    }
  }

  private isTerminalAndWasApproved(conn: ShopConn): boolean {
    return this.model.approvedReqId === conn.reqId;
  }

  private onShopClosed(conn: ShopConn): void {
    this.cancelTimer(`hello:${conn.reqId}`);
    this.cancelTimer(`reject:${conn.reqId}`);
    if (this.model.pending.includes(conn.reqId)) {
      this.dispatch({ type: 'SHOP_REQUEST_DROPPED', reqId: conn.reqId });
    } else if (
      conn.reqId === this.model.approvedReqId &&
      (this.model.state === 'RELEASED' || this.model.state === 'LIVE')
    ) {
      this.dispatch({ type: 'SHOP_LOST' });
    }
    if (this.model.state !== 'RELEASED' && this.model.state !== 'LIVE') {
      this.shops.delete(conn.reqId);
    }
  }

  // ---- http side ----

  reserveUpload(length: number): HttpResult {
    if (this.model.state !== 'CREATED' || this.uploading) {
      return fail('WRONG_STATE');
    }
    if (length === 0 || length > this.blobBytes) {
      return fail('TOO_LARGE');
    }
    this.uploading = true;
    return { status: 204 };
  }

  markUploaded(): boolean {
    if (this.model.state !== 'CREATED') return false;
    this.dispatch({ type: 'UPLOADED' });
    return true;
  }

  releaseUpload(): void {
    this.uploading = false;
  }

  takeBlobToken(token: string): boolean {
    if (
      !this.isLive() ||
      !safeEqualB64(token, this.blobToken) ||
      this.sched.now() > this.expiresBlobTokenAt
    ) {
      return false;
    }
    this.blobToken = null;
    return true;
  }

  isLive(): boolean {
    return this.model.state === 'RELEASED' || this.model.state === 'LIVE';
  }

  async authOwner(token: string): Promise<boolean> {
    return isToken32(token) && safeEqualB64(await ownerVerifier(token), this.ownerVerifier);
  }

  kill(): void {
    this.dispatch({ type: 'OWNER_KILL' });
  }

  isFinished(): boolean {
    return this.finished;
  }

  checkpoint(socketId: (socket: RelaySocket) => string | undefined): RelayCheckpoint {
    const shops: ShopCheckpoint[] = [];
    for (const { socket, ...conn } of this.shops.values()) {
      const id = socketId(socket);
      if (id !== undefined) shops.push({ ...conn, socketId: id });
    }
    return {
      v: 1,
      id: this.id,
      model: this.model,
      ownerVerifier: this.ownerVerifier,
      blobBytes: this.blobBytes,
      ownerSocketId: this.ownerSocket === null ? null : (socketId(this.ownerSocket) ?? null),
      ownerBadFrames: this.ownerBadFrames,
      shops,
      deadlines: Array.from(this.timers, ([name, { deadline }]) => [name, deadline]),
      blobToken: this.blobToken,
      expiresBlobTokenAt: this.expiresBlobTokenAt,
      lastShopHb: this.lastShopHb,
      lastOwnerSeen: this.lastOwnerSeen,
      destroyedPending: this.destroyedPending,
      finished: this.finished,
    };
  }

  reconnect(
    saved: RelayCheckpoint,
    sockets: ReadonlyMap<string, RelaySocket>,
  ): ReadonlyMap<string, SocketHandler> {
    const handlers = new Map<string, SocketHandler>();
    if (saved.ownerSocketId !== null) {
      const socket = sockets.get(saved.ownerSocketId);
      if (socket !== undefined) {
        this.ownerSocket = socket;
        handlers.set(saved.ownerSocketId, this.ownerHandler(socket));
      }
    }
    for (const { socketId, ...fields } of saved.shops) {
      const socket = sockets.get(socketId);
      if (socket === undefined) continue;
      const conn = { ...fields, socket };
      this.shops.set(conn.reqId, conn);
      handlers.set(socketId, this.shopHandler(conn));
    }
    for (const reqId of this.model.pending) {
      if (!this.shops.has(reqId)) this.dispatch({ type: 'SHOP_REQUEST_DROPPED', reqId });
    }
    const approved = this.model.approvedReqId;
    if (this.isLive() && (approved === null || !this.shops.has(approved))) {
      this.dispatch({ type: 'SHOP_LOST' });
    }
    return handlers;
  }
}

export interface RelayDeps {
  readonly blobs: BlobStore;
  readonly scheduler: Scheduler;
  readonly config?: Partial<RelayConfig> | undefined;
  readonly logger?: Logger | undefined;
}

export class Relay {
  readonly deps: RelayDeps;
  readonly config: RelayConfig;
  private readonly sessions = new Map<string, Session>();
  private dayStart = 0;
  private createdToday = 0;

  constructor(deps: RelayDeps) {
    this.deps = deps;
    this.config = { ...DEFAULT_CONFIG, ...deps.config };
  }

  log(name: string, fields?: Record<string, string | number | boolean>): void {
    (this.deps.logger ?? NOOP_LOGGER).event(name, fields);
  }

  forget(id: string): void {
    this.sessions.delete(id);
  }

  /** Counts for health checks and tests. Never exposes ids or content. */
  stats(): { sessions: number } {
    return { sessions: this.sessions.size };
  }

  private find(id: string): Session | null {
    return this.sessions.get(id) ?? null;
  }

  async createSession(body: unknown, sessionId?: string): Promise<CreateResult> {
    const parsed = parseCreateSessionRequest(body);
    if (!parsed.ok) {
      return fail('BAD_MESSAGE');
    }
    const req = parsed.msg;
    if (this.config.verifyChallenge !== undefined) {
      const ok = await this.config.verifyChallenge(req.challengeToken);
      if (!ok) {
        return fail('FORBIDDEN');
      }
    }
    if (req.blobBytes > this.config.maxBlobBytes) {
      return fail('TOO_LARGE');
    }
    const id = sessionId ?? base64urlEncode(generateSessionId());
    if (!isSessionId(id)) return fail('BAD_MESSAGE');
    const ownerToken = base64urlEncode(randomBytes(32));
    const verifier = await ownerVerifier(ownerToken);
    const now = this.deps.scheduler.now();
    if (now - this.dayStart > 86400000) {
      this.dayStart = now;
      this.createdToday = 0;
    }
    if (this.createdToday >= this.config.maxSessionsPerDay) {
      return fail('RATE_LIMITED');
    }
    if (this.sessions.size >= this.config.maxActiveSessions || this.sessions.has(id)) {
      return fail('UNAVAILABLE');
    }
    this.createdToday++;
    const rules: Rules = {
      linkTtlMs: req.linkTtlMs,
      liveTtlMs: req.liveTtlMs,
      printLimit: req.printLimit,
      destroyAfterPrint: req.destroyAfterPrint,
      graceMs: req.graceMs,
    };
    this.sessions.set(id, new Session(id, rules, verifier, req.blobBytes, this));
    this.log('created', {});
    return {
      status: 201,
      json: {
        sessionId: id,
        ownerToken,
        limits: {
          maxBlobBytes: this.config.maxBlobBytes,
          maxPages: MAX_PAGES,
          maxFrameBytes: MAX_FRAME_BYTES,
          maxPendingRequests: MAX_PENDING_REQUESTS,
        },
      },
    };
  }

  async putBlob(id: string, ownerToken: string, data: Uint8Array): Promise<HttpResult> {
    const s = this.find(id);
    if (s === null) {
      return fail('NOT_FOUND');
    }
    if (!(await s.authOwner(ownerToken))) return fail('FORBIDDEN');
    const check = s.reserveUpload(data.byteLength);
    if (check.status !== 204) {
      return check;
    }
    try {
      await this.deps.blobs.put(id, data);
      if (s.markUploaded()) return { status: 204 };
      await this.deps.blobs.delete(id);
      return fail('WRONG_STATE');
    } finally {
      s.releaseUpload();
    }
  }

  /** Lets hosts reject unauthorized uploads before reading their request bodies. */
  async authorizedUploadLimit(id: string, ownerToken: string): Promise<number | null> {
    const session = this.find(id);
    return session !== null && (await session.authOwner(ownerToken)) ? session.blobBytes : null;
  }

  async getBlob(id: string, blobToken: string): Promise<BlobResult> {
    const s = this.find(id);
    if (s === null || !s.takeBlobToken(blobToken)) {
      return { status: 404 };
    }
    const data = await this.deps.blobs.get(id);
    // One-time download: the ciphertext is deleted as soon as it has been handed out.
    await this.deps.blobs.delete(id).catch(() => undefined);
    return data === null || !s.isLive() ? { status: 404 } : { status: 200, body: data };
  }

  async deleteSession(id: string, ownerToken: string): Promise<HttpResult> {
    const s = this.find(id);
    if (s === null) {
      return fail('NOT_FOUND');
    }
    if (!(await s.authOwner(ownerToken))) {
      return fail('FORBIDDEN');
    }
    s.kill();
    return { status: 204 };
  }

  async attachOwner(
    id: string,
    ownerToken: string,
    socket: RelaySocket,
  ): Promise<SocketHandler | null> {
    const s = this.find(id);
    if (s === null || !(await s.authOwner(ownerToken)) || s.isFinished() || !socket.isOpen) {
      return null;
    }
    return s.attachOwner(socket);
  }

  attachShop(id: string, socket: RelaySocket, meta: ShopMeta): SocketHandler | null {
    const s = this.find(id);
    return s === null ? null : s.attachShop(socket, meta);
  }

  /** Captures the one session's metadata so a hibernating adapter can restore it. */
  checkpoint(
    id: string,
    socketId: (socket: RelaySocket) => string | undefined,
  ): RelayCheckpoint | null {
    return this.find(id)?.checkpoint(socketId) ?? null;
  }

  /** Restores the recorded deadlines and resumes already-authenticated sockets. */
  restore(
    saved: RelayCheckpoint,
    sockets: ReadonlyMap<string, RelaySocket>,
  ): ReadonlyMap<string, SocketHandler> {
    if (saved.v !== 1 || this.sessions.has(saved.id)) throw new Error('Invalid relay checkpoint');
    const session = new Session(
      saved.id,
      saved.model.rules,
      saved.ownerVerifier,
      saved.blobBytes,
      this,
      saved,
    );
    this.sessions.set(saved.id, session);
    return session.reconnect(saved, sockets);
  }

  /** Terminates every session (graceful shutdown). */
  shutdown(): void {
    for (const s of [...this.sessions.values()]) {
      s.kill();
    }
  }
}
