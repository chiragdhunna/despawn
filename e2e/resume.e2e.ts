import type { Browser, Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  holdApprove,
  launch,
  makePdf,
  newPages,
  ownerCreateLink,
  redPixels,
  startApp,
  stubPrint,
  type RunningServer,
} from './helpers.js';
import { inspectPdf, printPdf } from './pdf.js';

let browser: Browser;
let srv: RunningServer;
beforeAll(async () => {
  browser = await launch();
  srv = await startApp();
});
afterAll(async () => {
  await browser?.close();
  await srv?.close();
});

const doc = (pages = 1) => ({
  name: 'doc.pdf',
  mimeType: 'application/pdf',
  buffer: makePdf(pages),
});

/** Every byte the owner app left in IndexedDB, as text. */
function stored(page: Page): Promise<{ records: number; text: string; keyExportable: boolean }> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('despawn-pending');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const all = db.objectStoreNames.contains('session')
      ? await new Promise<Array<{ key: CryptoKey; data: ArrayBuffer }>>((resolve) => {
          const r = db.transaction('session').objectStore('session').getAll();
          r.onsuccess = () => resolve(r.result as Array<{ key: CryptoKey; data: ArrayBuffer }>);
        })
      : [];
    db.close();
    return {
      records: all.length,
      text: all.map((x) => new TextDecoder('latin1').decode(x.data)).join(),
      keyExportable: all.some((x) => x.key.extractable),
    };
  });
}

describe('the owner closes the tab before approving', () => {
  it('continues the same link after a reload, then forgets it once approved', async () => {
    const o = await newPages(browser);
    const s = await newPages(browser);
    await stubPrint(s.page);
    try {
      const link = await ownerCreateLink(o.page, srv.url, doc());
      const saved = await stored(o.page);
      expect(saved).toMatchObject({ records: 1, keyExportable: false });
      expect(saved.text).not.toContain('ownerToken');
      expect(saved.text).not.toContain(link.split('#')[1]!);

      await o.page.goto('about:blank');
      await s.page.goto(link); // the shop opens the link while the phone tab is closed
      await s.page.waitForSelector('[data-screen=waiting]');
      await o.page.goto(`${srv.url}/app/`);
      await o.page.getByTestId('takeover').waitFor();
      expect(await o.page.getByTestId('sas').getAttribute('data-code')).toBe(
        await s.page.locator('[data-code]').getAttribute('data-code'),
      );
      await holdApprove(o.page);
      await s.page.waitForSelector('[data-screen=ready]');
      expect(await redPixels(s.page)).toBeGreaterThan(5_000);
      expect((await stored(o.page)).records).toBe(0);

      // Closing the tab after approval must end the session, never resume it.
      await o.page.reload();
      await o.page.waitForSelector('[data-testid=new-job]');
      await s.page.waitForSelector('[data-screen=destroyed]', { timeout: 20_000 });
      expect(await o.page.locator('[data-testid=takeover]').count()).toBe(0);
    } finally {
      await Promise.all([o.ctx.close(), s.ctx.close()]);
    }
  });

  it('a second tab does not take the session over, and cancelling forgets it', async () => {
    const o = await newPages(browser);
    try {
      await ownerCreateLink(o.page, srv.url, doc());
      const second = await o.ctx.newPage();
      await second.goto(`${srv.url}/app/`);
      await second.waitForSelector('[data-testid=new-job]');
      await second.waitForTimeout(500);
      expect(await second.locator('[data-testid=share-link]').count()).toBe(0);
      await second.close();
      await o.page.getByTestId('cancel-session').click();
      await o.page.waitForSelector('[data-testid=receipt]');
      expect((await stored(o.page)).records).toBe(0);
    } finally {
      await o.ctx.close();
    }
  });

  it('explains when the link ended while the phone was away', async () => {
    const o = await newPages(browser);
    try {
      await ownerCreateLink(o.page, srv.url, doc());
      await o.page.goto('about:blank');
      srv.relay.shutdown();
      await expect.poll(async () => (await srv.inspect()).sessions, { timeout: 15_000 }).toBe(0);
      await o.page.goto(`${srv.url}/app/`);
      await o.page.getByTestId('session-error').waitFor();
      expect(await o.page.locator('main').innerText()).toContain('expired or already ended');
      expect((await stored(o.page)).records).toBe(0);
    } finally {
      await o.ctx.close();
    }
  });
});

it('opens a file shared from the Android share sheet and keeps no copy', async () => {
  const o = await newPages(browser);
  try {
    await o.page.goto(`${srv.url}/app/`);
    await o.page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await o.page.goto('about:blank');
    // What Android does: a multipart POST navigation to the manifest's share target.
    await o.page.setContent(
      `<form method="post" enctype="multipart/form-data" action="${srv.url}/app/share-target">
         <input type="file" name="file" /></form>`,
    );
    await o.page.setInputFiles('input', doc(2));
    await o.page.evaluate(() => document.querySelector('form')!.submit());
    await o.page.waitForSelector('[data-screen=prepare]', { timeout: 30_000 });
    expect(new URL(o.page.url()).search).toBe('');
    expect(await o.page.locator('.page-order li').count()).toBe(2);
    const cached = await o.page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys())
        for (const req of await (await caches.open(name)).keys()) urls.push(req.url);
      return urls;
    });
    expect(cached.filter((u) => u.includes('share'))).toEqual([]);
    await o.page.reload();
    await o.page.waitForSelector('[data-testid=new-job]');
  } finally {
    await o.ctx.close();
  }
});

it('prints three pages two per sheet, with brightness applied to the pages only', async () => {
  const o = await newPages(browser);
  const s = await newPages(browser);
  await stubPrint(s.page, true);
  try {
    const link = await ownerCreateLink(o.page, srv.url, doc(3), async (p) => {
      await p.getByTestId('layout-two').click();
      await p.getByTestId('brightness').fill('-0.2');
    });
    await s.page.goto(link);
    await o.page.getByTestId('takeover').waitFor();
    await holdApprove(o.page);
    await s.page.waitForSelector('[data-screen=ready]');
    await s.page.getByRole('button', { name: 'Print', exact: true }).click();
    const sheets = inspectPdf(await printPdf(s.page, [297, 210]));
    expect(sheets).toHaveLength(2);
    for (const sheet of sheets) expect(sheet.width).toBeGreaterThan(sheet.height);
    const greys = await s.page.evaluate(async () => {
      const img = document.querySelector<HTMLImageElement>('#print-root img')!;
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const mm = c.width / 297;
      const max = (x: number, y: number): number => {
        const d = ctx.getImageData(x * mm, y * mm, 6 * mm, 6 * mm).data;
        return d.reduce((m, v, i) => (i % 4 === 0 ? Math.max(m, v) : m), 0);
      };
      return { margin: max(1, 1), page: max(20, 25) };
    });
    expect(greys.margin).toBeGreaterThan(250);
    expect(greys.page).toBeLessThan(215);
  } finally {
    await Promise.all([o.ctx.close(), s.ctx.close()]);
  }
});
