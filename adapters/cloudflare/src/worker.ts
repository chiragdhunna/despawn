import { base64urlEncode, generateSessionId } from '@despawn/crypto';
import {
  CREATION_CHALLENGE_PATH,
  isSessionId,
  parseCreateSessionRequest,
  RELEASE_TIMEOUT_MS,
  UPLOAD_TIMEOUT_MS,
} from '@despawn/protocol';
import { appCsp, DEFAULT_CONFIG } from '@despawn/server-core';
import {
  admission,
  boundedBody,
  CONNECTION_HEADER,
  error,
  HEADERS,
  JSON_LIMIT,
  reply,
  type Env,
} from './platform.js';
export { Admission } from './admission.js';
export { SessionObject } from './session-object.js';

function randomId(): string {
  return base64urlEncode(generateSessionId());
}

function clientAddress(request: Request): string {
  return request.headers.get('cf-connecting-ip') ?? 'local';
}

async function create(request: Request, env: Env, url: URL): Promise<Response> {
  const bytes = await boundedBody(request, JSON_LIMIT);
  if (bytes === null) return error(413, 'TOO_LARGE');
  let body: unknown;
  try {
    body = JSON.parse(
      new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes),
    ) as unknown;
  } catch {
    return error(400, 'BAD_MESSAGE');
  }
  const parsed = parseCreateSessionRequest(body);
  if (!parsed.ok) return error(400, 'BAD_MESSAGE');
  const rules = parsed.msg;
  if (rules.blobBytes > DEFAULT_CONFIG.maxBlobBytes) return error(413, 'TOO_LARGE');
  const id = randomId();
  const until =
    UPLOAD_TIMEOUT_MS +
    rules.linkTtlMs +
    RELEASE_TIMEOUT_MS +
    rules.liveTtlMs +
    rules.graceMs +
    60_000;
  const registry = admission(env);
  const status = await registry.reserveSession(
    id,
    clientAddress(request),
    until,
    rules.challengeToken,
  );
  if (status === 403) return error(403, 'FORBIDDEN');
  if (status !== 201) return error(status, status === 429 ? 'RATE_LIMITED' : 'UNAVAILABLE');
  let created = false;
  try {
    const response = await env.SESSIONS.getByName(id).fetch(
      new Request(new URL(`/v1/sessions/${id}`, url), {
        method: 'POST',
        body: JSON.stringify(rules),
      }),
    );
    created = response.status === 201;
    return response;
  } finally {
    if (!created) await registry.releaseSession(id);
  }
}

async function connect(
  request: Request,
  env: Env,
  id: string,
  context: ExecutionContext,
): Promise<Response> {
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket')
    return error(426, 'BAD_MESSAGE');
  const headers = new Headers(request.headers);
  headers.delete('x-despawn-country');
  const country = request.cf?.country;
  if (typeof country === 'string' && /^[A-Z]{2}$/.test(country))
    headers.set('x-despawn-country', country);
  const connection = randomId();
  headers.set(CONNECTION_HEADER, connection);
  const registry = admission(env);
  const status = await registry.reserveSocket(connection, id, clientAddress(request));
  if (status !== 101) return error(status, status === 429 ? 'RATE_LIMITED' : 'NOT_FOUND');
  let upgraded = false;
  try {
    const response = await env.SESSIONS.getByName(id).fetch(new Request(request, { headers }));
    upgraded = response.status === 101;
    return response;
  } finally {
    if (!upgraded) context.waitUntil(registry.releaseSocket(connection).catch(() => undefined));
  }
}

async function staticResponse(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return error(405, 'BAD_MESSAGE');
  const path = url.pathname;
  if (path === '/')
    return new Response(null, { status: 302, headers: { ...HEADERS, Location: '/app/' } });
  const shop = /^\/s\/[A-Za-z0-9_-]+\/?$/.test(path);
  const owner = path === '/app' || path.startsWith('/app/');
  if (!shop && !owner && !path.startsWith('/v/')) return error(404, 'NOT_FOUND');
  const assetPath = shop
    ? '/v/index.html'
    : path === '/app' || path === '/app/'
      ? '/app/index.html'
      : path;
  const load = (file: string): Promise<Response> =>
    env.ASSETS.fetch(new Request(new URL(file, url), { method: request.method }));
  let response = await load(assetPath);
  if (response.status === 404 && owner && !path.split('/').pop()?.includes('.')) {
    response = await load('/app/index.html');
  }
  if (!response.ok) return error(response.status, 'NOT_FOUND');
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(HEADERS)) headers.set(name, value);
  headers.set('Content-Security-Policy', appCsp(url.host, owner ? 'owner' : 'viewer'));
  if (assetPath.startsWith('/app/assets/') || assetPath.startsWith('/v/assets/')) {
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  }
  return new Response(response.body, { status: response.status, headers });
}

const worker: ExportedHandler<Env> = {
  async fetch(request, env, context) {
    try {
      const url = new URL(request.url);
      const { method } = request;
      if (method === 'GET' && url.pathname === '/v1/health') return reply(200, { ok: true });
      if (url.pathname === CREATION_CHALLENGE_PATH) {
        if (method !== 'GET') return error(405, 'BAD_MESSAGE');
        if (env.REQUIRE_CREATION_CHALLENGE !== 'true') return reply(204);
        const challenge = await admission(env).issueChallenge(clientAddress(request));
        return challenge === null ? error(429, 'RATE_LIMITED') : reply(200, challenge);
      }
      if (method === 'POST' && url.pathname === '/v1/sessions')
        return await create(request, env, url);
      if (url.pathname.startsWith('/v1/')) {
        const route = /^\/v1\/sessions\/([^/]+)(?:\/(owner|shop|blob))?$/.exec(url.pathname);
        const id = route?.[1];
        const resource = route?.[2];
        if (!isSessionId(id)) return error(404, 'NOT_FOUND');
        if (method === 'GET' && (resource === 'owner' || resource === 'shop'))
          return await connect(request, env, id, context);
        if (
          (resource === 'blob' && (method === 'GET' || method === 'PUT')) ||
          (resource === undefined && method === 'DELETE')
        ) {
          return await env.SESSIONS.getByName(id).fetch(request);
        }
        return error(405, 'BAD_MESSAGE');
      }
      return await staticResponse(request, env, url);
    } catch {
      return error(503, 'UNAVAILABLE');
    }
  },
};

export default worker;
