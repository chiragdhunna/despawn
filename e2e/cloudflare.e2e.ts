import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare } from 'miniflare';
import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  holdApprove,
  launch,
  makePdf,
  newPages,
  ownerCreateLink,
  redPixels,
  watch,
} from './helpers.js';

let worker: Miniflare;
let browser: Browser;
let base: string;
const built = (file: string) =>
  fileURLToPath(new URL(`../adapters/cloudflare/dist/${file}`, import.meta.url));
const creationBody = JSON.stringify({
  linkTtlMs: 300000,
  liveTtlMs: 120000,
  printLimit: 1,
  destroyAfterPrint: true,
  graceMs: 10000,
  blobBytes: 12,
  verifyEnabled: false,
});

function options() {
  return {
    modules: true,
    modulesRoot: built(''),
    scriptPath: built('worker.mjs'),
    compatibilityDate: '2026-04-07',
    bindings: { REQUIRE_CREATION_CHALLENGE: 'true' },
    durableObjects: {
      SESSIONS: { className: 'SessionObject', useSQLite: true },
      ADMISSION: { className: 'Admission', useSQLite: true },
    },
    r2Buckets: { BUNDLES: 'despawn-ciphertext' },
    assets: {
      directory: built('public/'),
      binding: 'ASSETS',
      routerConfig: { has_user_worker: true, invoke_user_worker_ahead_of_assets: true },
      assetConfig: { html_handling: 'none' as const },
    },
  };
}

beforeAll(async () => {
  worker = new Miniflare(options());
  base = (await worker.ready).origin;
  browser = await launch();
});

it('restores an armed session and its ciphertext cleanup after a local runtime restart', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'despawn-worker-test-'));
  const persistent = {
    ...options(),
    bindings: { REQUIRE_CREATION_CHALLENGE: 'false' },
    durableObjectsPersist: path.join(directory, 'sessions'),
    r2Persist: path.join(directory, 'bundles'),
  };
  let local = new Miniflare(persistent);
  try {
    const address = 'http://localhost/v1/sessions';
    const response = await local.dispatchFetch(address, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: creationBody,
    });
    expect(response.status).toBe(201);
    const { sessionId, ownerToken } = (await response.json()) as {
      sessionId: string;
      ownerToken: string;
    };
    const headers = { Authorization: `Bearer ${ownerToken}` };
    const upload = await local.dispatchFetch(`${address}/${sessionId}/blob`, {
      method: 'PUT',
      headers,
      body: new Uint8Array(12),
    });
    expect(upload.status).toBe(204);
    await local.dispose();
    local = new Miniflare(persistent);
    const bucket = await local.getR2Bucket('BUNDLES');
    expect((await bucket.list()).objects).toHaveLength(1);
    const kill = await local.dispatchFetch(`${address}/${sessionId}`, {
      method: 'DELETE',
      headers,
    });
    expect(kill.status).toBe(204);
    expect((await bucket.list()).objects).toHaveLength(0);
  } finally {
    await local.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

afterAll(async () => {
  await browser?.close();
  await worker?.dispose();
});

it('approves a shop and deletes its downloaded ciphertext using Workers, Durable Objects and R2', async () => {
  const denied = await fetch(`${base}/v1/sessions`, { method: 'POST', body: creationBody });
  expect(denied.status).toBe(403);
  const [o, s] = await Promise.all([newPages(browser), newPages(browser)]);
  try {
    const ownerErrors = await watch(o.page);
    const shopErrors = await watch(s.page);
    const link = await ownerCreateLink(o.page, base, {
      name: 'test.pdf',
      mimeType: 'application/pdf',
      buffer: makePdf(),
    });
    const bucket = await worker.getR2Bucket('BUNDLES');
    expect((await bucket.list()).objects).toHaveLength(1);
    const opened = await s.page.goto(link);
    expect(opened?.headers()['content-security-policy']).toContain("default-src 'none'");
    await o.page.getByTestId('takeover').waitFor();
    expect(await s.page.locator('#print-root img').count()).toBe(0);
    await holdApprove(o.page);
    await s.page.waitForSelector('[data-screen=ready]');
    expect(await redPixels(s.page)).toBeGreaterThan(5000);
    expect((await bucket.list()).objects).toHaveLength(0);
    await o.page.getByTestId('destroy-now').click();
    await s.page.waitForSelector('[data-screen=destroyed]');
    await o.page.getByTestId('receipt').waitFor();
    expect(await s.page.locator('#print-root').count()).toBe(0);
    expect(await ownerErrors()).toEqual([]);
    expect(await shopErrors()).toEqual([]);
  } finally {
    await Promise.all([o.ctx.close(), s.ctx.close()]);
  }
});
