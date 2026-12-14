import type { Admission } from './admission.js';
import type { SessionObject } from './session-object.js';
import { privateResponseHeaders } from '@despawn/server-core';

export interface Env {
  readonly ASSETS: Fetcher;
  readonly ADMISSION: DurableObjectNamespace<Admission>;
  readonly SESSIONS: DurableObjectNamespace<SessionObject>;
  readonly BUNDLES?: R2Bucket;
  readonly BUNDLE_STORAGE?: 'sqlite';
  readonly MAX_SESSIONS_PER_DAY?: string;
  readonly MAX_ACTIVE_SESSIONS?: string;
  readonly CREATES_PER_MINUTE_PER_IP?: string;
  readonly MAX_SOCKETS_PER_IP?: string;
  readonly REQUIRE_CREATION_CHALLENGE?: string;
}

export const SOCKET_PROTOCOL = 'despawn.v1';
export const CONNECTION_HEADER = 'x-despawn-connection';
export const JSON_LIMIT = 4096;
export const HEADERS = privateResponseHeaders;

export function admission(env: Env): DurableObjectStub<Admission> {
  return env.ADMISSION.getByName('admission');
}

export function error(status: number, code: string): Response {
  return Response.json({ error: code }, { status, headers: HEADERS });
}

export function reply(status: number, body?: unknown): Response {
  return body === undefined
    ? new Response(null, { status, headers: HEADERS })
    : Response.json(body, { status, headers: HEADERS });
}

/** Rejects oversized streaming requests before materializing them as a byte array. */
export async function boundedBody(request: Request, max: number): Promise<Uint8Array | null> {
  if (Number(request.headers.get('content-length')) > max) return null;
  if (request.body === null) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
