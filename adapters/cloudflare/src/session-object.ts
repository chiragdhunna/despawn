import { DurableObject } from 'cloudflare:workers';
import { isSessionId, isToken32, MAX_FRAME_BYTES } from '@despawn/protocol';
import {
  Relay,
  type RelayCheckpoint,
  type RelaySocket,
  type SocketHandler,
} from '@despawn/server-core';
import { AlarmScheduler } from './alarm-scheduler.js';
import { r2Bundles, sqliteBundles } from './bundle-storage.js';
import {
  admission,
  boundedBody,
  CONNECTION_HEADER,
  error,
  HEADERS,
  reply,
  SOCKET_PROTOCOL,
  type Env,
} from './platform.js';

const STORAGE_KEY = 'session';
const DELETE_RETRY_MS = 5000;
const MAX_DELETE_ATTEMPTS = 6;

interface StoredSession {
  readonly id: string;
  readonly relay: RelayCheckpoint | null;
  readonly deletePending: boolean;
  readonly deleteFailures: number;
  readonly retryDeleteAt: number;
}

class SessionSocket implements RelaySocket {
  private closing = false;

  constructor(
    readonly id: string,
    readonly ws: WebSocket,
    private readonly outbox: (() => void)[],
  ) {}

  get isOpen(): boolean {
    return !this.closing && this.ws.readyState === WebSocket.OPEN;
  }

  send(text: string): void {
    this.outbox.push(() => {
      if (this.ws.readyState === WebSocket.OPEN) this.ws.send(text);
    });
  }

  close(code = 1000): void {
    this.closing = true;
    this.outbox.push(() => {
      if (this.ws.readyState === WebSocket.OPEN) this.ws.close(code);
    });
  }
}

/** One session with durable metadata, hibernating sockets, and private ciphertext storage. */
export class SessionObject extends DurableObject<Env> {
  private readonly scheduler = new AlarmScheduler();
  private readonly sockets = new Map<WebSocket, SessionSocket>();
  private handlers = new Map<string, SocketHandler>();
  private readonly outbox: (() => void)[] = [];
  private readonly cleanups: Promise<void>[] = [];
  private chain = Promise.resolve();
  private id: string | null = null;
  private deletePending = false;
  private deleteFailures = 0;
  private retryDeleteAt = 0;
  private readonly relay: Relay;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const blobs =
      env.BUNDLE_STORAGE === 'sqlite'
        ? sqliteBundles(ctx.storage)
        : env.BUNDLES === undefined
          ? null
          : r2Bundles(env.BUNDLES);
    if (blobs === null) throw new Error('Missing bundle storage binding');
    this.relay = new Relay({
      scheduler: this.scheduler,
      blobs: {
        ...blobs,
        delete: (id) => {
          const deleting = blobs.delete(id);
          this.cleanups.push(deleting);
          return deleting;
        },
      },
    });
    void ctx.blockConcurrencyWhile(async () => {
      const saved = await this.ctx.storage.get<StoredSession>(STORAGE_KEY);
      if (saved === undefined) return;
      this.id = saved.id;
      this.deletePending = saved.deletePending;
      this.deleteFailures = saved.deleteFailures;
      this.retryDeleteAt = saved.retryDeleteAt;
      if (saved.relay !== null) {
        const online = new Map<string, SessionSocket>();
        for (const ws of this.ctx.getWebSockets()) {
          const socketId: unknown = ws.deserializeAttachment();
          if (isSessionId(socketId)) {
            const socket = new SessionSocket(socketId, ws, this.outbox);
            this.sockets.set(ws, socket);
            online.set(socketId, socket);
          }
        }
        this.handlers = new Map(this.relay.restore(saved.relay, online));
      }
    });
  }

  override fetch(request: Request): Promise<Response> {
    return this.run(() => this.handle(request));
  }

  override alarm(): Promise<void> {
    return this.run(() => undefined);
  }

  override webSocketMessage(ws: WebSocket, frame: string | ArrayBuffer): Promise<void> {
    return this.run(() => {
      const socket = this.sockets.get(ws);
      if (socket === undefined) return;
      if (typeof frame !== 'string') socket.close(1003);
      else if (
        frame.length > MAX_FRAME_BYTES ||
        new TextEncoder().encode(frame).length > MAX_FRAME_BYTES
      )
        socket.close(1009);
      else this.handlers.get(socket.id)?.onMessage(frame);
    });
  }

  override webSocketClose(ws: WebSocket): Promise<void> {
    return this.disconnect(ws);
  }

  override webSocketError(ws: WebSocket): Promise<void> {
    return this.disconnect(ws);
  }

  private disconnect(ws: WebSocket): Promise<void> {
    return this.run(() => {
      const socket = this.sockets.get(ws);
      if (socket === undefined) return;
      this.sockets.delete(ws);
      this.handlers.get(socket.id)?.onClose();
      this.handlers.delete(socket.id);
      socket.close();
      this.ctx.waitUntil(
        admission(this.env)
          .releaseSocket(socket.id)
          .catch(() => undefined),
      );
    });
  }

  private run<T>(step: () => T | Promise<T>): Promise<T> {
    const job = this.chain.then(async () => {
      if (this.deletePending && this.id !== null && this.scheduler.now() >= this.retryDeleteAt) {
        void this.relay.deps.blobs.delete(this.id).catch(() => undefined);
      }
      this.scheduler.drain();
      try {
        return await step();
      } finally {
        const frames = this.outbox.splice(0);
        await this.save();
        // Socket messages must follow the durable change so a restart cannot undo a release.
        for (const send of frames) {
          try {
            send();
          } catch {
            /* A peer can close between queuing and sending. */
          }
        }
      }
    });
    this.chain = job.then(
      () => undefined,
      () => undefined,
    );
    return job;
  }

  private async save(): Promise<void> {
    const id = this.id;
    if (id === null) return;
    const cleanup = await Promise.allSettled(this.cleanups.splice(0));
    if (cleanup.length > 0) {
      const failed = cleanup.some((result) => result.status === 'rejected');
      this.deleteFailures = failed ? this.deleteFailures + 1 : 0;
      this.deletePending = failed && this.deleteFailures < MAX_DELETE_ATTEMPTS;
      this.retryDeleteAt = this.deletePending
        ? this.scheduler.now() + DELETE_RETRY_MS * 2 ** (this.deleteFailures - 1)
        : 0;
    }
    const saved = this.relay.checkpoint(id, (socket) =>
      socket instanceof SessionSocket ? socket.id : undefined,
    );
    if (saved === null && !this.deletePending) {
      // Each object owns one session, so deallocate its database after the last cleanup.
      await this.ctx.storage.deleteAll();
      this.ctx.waitUntil(
        admission(this.env)
          .releaseSession(id)
          .catch(() => undefined),
      );
      this.id = null;
    } else {
      await this.ctx.storage.put(STORAGE_KEY, {
        id,
        relay: saved,
        deletePending: this.deletePending,
        deleteFailures: this.deleteFailures,
        retryDeleteAt: this.retryDeleteAt,
      } satisfies StoredSession);
    }
    const deadline = this.scheduler.next();
    const next = this.deletePending ? Math.min(deadline ?? Infinity, this.retryDeleteAt) : deadline;
    const previous = await this.ctx.storage.getAlarm();
    if (next === null && previous !== null) await this.ctx.storage.deleteAlarm();
    if (next !== null && next !== previous) await this.ctx.storage.setAlarm(next);
  }

  private async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const route = /^\/v1\/sessions\/([^/]+)(?:\/(owner|shop|blob))?$/.exec(url.pathname);
    const id = route?.[1];
    const resource = route?.[2];
    if (!isSessionId(id)) return error(404, 'NOT_FOUND');
    if (request.method === 'POST' && resource === undefined && this.id === null) {
      const created = await this.relay.createSession(await request.json(), id);
      if (created.status === 201) this.id = id;
      return reply(created.status, created.json);
    }
    if (id !== this.id) return error(404, 'NOT_FOUND');
    if (request.method === 'GET' && (resource === 'owner' || resource === 'shop')) {
      return this.upgrade(request, id, resource);
    }
    if (request.method === 'GET' && resource === 'blob') {
      const token = url.searchParams.get('t');
      if (!isToken32(token)) return error(404, 'NOT_FOUND');
      const result = await this.relay.getBlob(id, token);
      return result.body === undefined
        ? error(404, 'NOT_FOUND')
        : new Response(new Uint8Array(result.body), {
            headers: { ...HEADERS, 'Content-Type': 'application/octet-stream' },
          });
    }
    const token = (request.headers.get('authorization') ?? '').match(/^Bearer (\S+)$/)?.[1];
    if (!isToken32(token)) return error(403, 'FORBIDDEN');
    if (request.method === 'PUT' && resource === 'blob') {
      const maxBytes = await this.relay.authorizedUploadLimit(id, token);
      if (maxBytes === null) return error(403, 'FORBIDDEN');
      const body = await boundedBody(request, maxBytes);
      if (body === null) return error(413, 'TOO_LARGE');
      const result = await this.relay.putBlob(id, token, body);
      return reply(result.status, result.json);
    }
    if (request.method === 'DELETE' && resource === undefined) {
      const result = await this.relay.deleteSession(id, token);
      return reply(result.status, result.json);
    }
    return error(405, 'BAD_MESSAGE');
  }

  private async upgrade(request: Request, id: string, role: 'owner' | 'shop'): Promise<Response> {
    const offered = (request.headers.get('sec-websocket-protocol') ?? '')
      .split(',')
      .map((token) => token.trim());
    const token = offered.find((value) => value.startsWith('token.'))?.slice(6);
    const connection = request.headers.get(CONNECTION_HEADER);
    if (!offered.includes(SOCKET_PROTOCOL) || !isSessionId(connection))
      return error(400, 'BAD_MESSAGE');
    if (role === 'owner' && !isToken32(token)) return error(401, 'FORBIDDEN');
    const pair = new WebSocketPair();
    const socket = new SessionSocket(connection, pair[1], this.outbox);
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment(connection);
    const country = request.headers.get('x-despawn-country');
    const handler =
      role === 'owner'
        ? await this.relay.attachOwner(id, token ?? '', socket)
        : this.relay.attachShop(
            id,
            socket,
            country !== null && /^[A-Z]{2}$/.test(country) ? { approxCountry: country } : {},
          );
    if (handler === null) {
      socket.close(1008);
      return error(role === 'owner' ? 403 : 404, role === 'owner' ? 'FORBIDDEN' : 'NOT_FOUND');
    }
    this.sockets.set(pair[1], socket);
    this.handlers.set(connection, handler);
    return new Response(null, {
      status: 101,
      webSocket: pair[0],
      headers: { 'Sec-WebSocket-Protocol': SOCKET_PROTOCOL },
    });
  }
}
