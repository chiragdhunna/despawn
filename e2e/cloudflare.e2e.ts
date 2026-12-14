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
const creationRules = {
  linkTtlMs: 300000,
  liveTtlMs: 120000,
  printLimit: 1,
  destroyAfterPrint: true,
  graceMs: 10000,
  blobBytes: 12,
  verifyEnabled: false,
};

function options(storage: 'r2' | 'sqlite' = 'r2') {
  return {
    modules: true,
    modulesRoot: built(''),
    ...(storage === 'r2'
      ? { scriptPath: built('worker.mjs'), r2Buckets: { BUNDLES: 'despawn-ciphertext' } }
      : {
          modules: [
            {
              type: 'ESModule' as const,
              path: built('test-entry.mjs'),
              contents: `
                import { SessionObject } from './worker.mjs';
                export { default, Admission } from './worker.mjs';
                export class TestSessionObject extends SessionObject {
                  ciphertextRows() {
                    const present = this.ctx.storage.sql.exec("SELECT name FROM sqlite_schema WHERE name = 'bundle'").toArray();
                    if (present.length === 0) return [];
                    return this.ctx.storage.sql.exec('SELECT length(data) AS size FROM bundle ORDER BY part').toArray();
                  }
                }
              `,
            },
            { type: 'ESModule' as const, path: built('worker.mjs') },
          ],
        }),
    compatibilityDate: '2026-04-07',
    bindings: {
      REQUIRE_CREATION_CHALLENGE: 'true',
      ...(storage === 'sqlite' ? { BUNDLE_STORAGE: 'sqlite' } : {}),
    },
    durableObjects: {
      SESSIONS: {
        className: storage === 'r2' ? 'SessionObject' : 'TestSessionObject',
        useSQLite: true,
      },
      ADMISSION: { className: 'Admission', useSQLite: true },
    },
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

it.each(['r2', 'sqlite'] as const)(
  'restores an armed %s session and cleans up ciphertext after a restart',
  async (storage) => {
    const directory = await mkdtemp(path.join(tmpdir(), 'despawn-worker-test-'));
    const config = options(storage);
    const persistent = {
      ...config,
      bindings: { ...config.bindings, REQUIRE_CREATION_CHALLENGE: 'false' },
      durableObjectsPersist: path.join(directory, 'sessions'),
      r2Persist: path.join(directory, 'bundles'),
    };
    let local = new Miniflare(persistent);
    try {
      const bytes = storage === 'sqlite' ? 1024 * 1024 + 12 : 12;
      const address = 'http://localhost/v1/sessions';
      const response = await local.dispatchFetch(address, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...creationRules, blobBytes: bytes }),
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
        body: new Uint8Array(bytes),
      });
      expect(upload.status).toBe(204);
      await local.dispose();
      local = new Miniflare(persistent);
      const parts = () => storedParts(local, storage, sessionId);
      expect(await parts()).toEqual(storage === 'sqlite' ? [1024 * 1024, 12] : [12]);
      const kill = await local.dispatchFetch(`${address}/${sessionId}`, {
        method: 'DELETE',
        headers,
      });
      expect(kill.status).toBe(204);
      expect(await parts()).toEqual([]);
    } finally {
      await local.dispose();
      await rm(directory, { recursive: true, force: true });
    }
  },
);

async function storedParts(local: Miniflare, storage: 'r2' | 'sqlite', id: string) {
  if (storage === 'r2') {
    const bucket = await local.getR2Bucket('BUNDLES');
    return (await bucket.list()).objects.map((object) => object.size);
  }
  const namespace = await local.getDurableObjectNamespace('SESSIONS');
  const session = namespace.getByName(id) as unknown as {
    ciphertextRows(): Promise<{ size: number }[]>;
  };
  return (await session.ciphertextRows()).map((row) => row.size);
}

afterAll(async () => {
  await browser?.close();
  await worker?.dispose();
});

it.each(['r2', 'sqlite'] as const)(
  'approves a shop and deletes its downloaded %s ciphertext',
  async (storage) => {
    const local = storage === 'r2' ? worker : new Miniflare(options(storage));
    const address = storage === 'r2' ? base : (await local.ready).origin;
    const denied = await fetch(`${address}/v1/sessions`, {
      method: 'POST',
      body: JSON.stringify(creationRules),
    });
    expect(denied.status).toBe(403);
    const [o, s] = await Promise.all([newPages(browser), newPages(browser)]);
    try {
      const ownerErrors = await watch(o.page);
      const shopErrors = await watch(s.page);
      const link = await ownerCreateLink(o.page, address, {
        name: 'test.pdf',
        mimeType: 'application/pdf',
        buffer: makePdf(),
      });
      const id = new URL(link).pathname.split('/')[2]!;
      expect(await storedParts(local, storage, id)).toHaveLength(1);
      const opened = await s.page.goto(link);
      expect(opened?.headers()['content-security-policy']).toContain("default-src 'none'");
      await o.page.getByTestId('takeover').waitFor();
      expect(await s.page.locator('#print-root img').count()).toBe(0);
      await holdApprove(o.page);
      await s.page.waitForSelector('[data-screen=ready]');
      expect(await redPixels(s.page)).toBeGreaterThan(5000);
      expect(await storedParts(local, storage, id)).toEqual([]);
      await o.page.getByTestId('destroy-now').click();
      await s.page.waitForSelector('[data-screen=destroyed]');
      await o.page.getByTestId('receipt').waitFor();
      expect(await s.page.locator('#print-root').count()).toBe(0);
      expect(await ownerErrors()).toEqual([]);
      expect(await shopErrors()).toEqual([]);
    } finally {
      await Promise.all([o.ctx.close(), s.ctx.close()]);
      if (storage === 'sqlite') await local.dispose();
    }
  },
);
