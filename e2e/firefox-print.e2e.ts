import type { Browser, Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Firefox } from './firefox.js';
import {
  holdApprove,
  launch,
  makePdf,
  makePng,
  newPages,
  ownerCreateLink,
  startApp,
  type RunningServer,
} from './helpers.js';
import { inspectPdf } from './pdf.js';

// Firefox lays print pages out differently from Chromium: it once shrank every sheet to 87% and
// printed the site address on it while all Chromium checks passed. Set GECKODRIVER_PATH to run
// these (and FIREFOX_PATH if Firefox is not on the PATH). CI always sets it.
const MM = 72 / 25.4;
type Paper = keyof typeof papers;
const papers = { A4: [210, 297], A5: [148, 210], Letter: [215.9, 279.4] } as const;

describe.skipIf(!process.env.GECKODRIVER_PATH)('printing from Firefox', () => {
  let owner: Browser;
  let srv: RunningServer;
  const shops = new Map<Paper, Firefox>();
  beforeAll(async () => {
    owner = await launch();
    srv = await startApp();
  });
  afterAll(async () => {
    for (const shop of shops.values()) await shop.close();
    await owner?.close();
    await srv?.close();
  });

  async function print(
    file: { name: string; mimeType: string; buffer: Buffer },
    tweak?: (p: Page) => Promise<void>,
    loaded: Paper = 'A4',
  ): Promise<Buffer> {
    const shop = shops.get(loaded) ?? (await Firefox.launch(loaded));
    shops.set(loaded, shop);
    const o = await newPages(owner);
    try {
      const link = await ownerCreateLink(o.page, srv.url, file, tweak);
      await shop.goto(link);
      await o.page.getByTestId('takeover').waitFor();
      await holdApprove(o.page);
      await shop.waitFor('[data-screen=ready]');
      await shop.click('main .btn.primary');
      const pdf = await shop.printed();
      await shop.waitFor('[data-screen=confirm]');
      await shop.click('main .btn.primary');
      await shop.waitFor('[data-screen=destroyed]');
      expect(await shop.evaluate('return document.querySelectorAll("#print-root").length')).toBe(0);
      return pdf;
    } finally {
      await o.ctx.close();
    }
  }

  const doc = (pages: number) => ({
    name: 'doc.pdf',
    mimeType: 'application/pdf',
    buffer: makePdf(pages),
  });

  it.each([
    ['A4', false, 1],
    ['A4', false, 3],
    ['A4', true, 2],
    ['A5', false, 2],
    ['Letter', false, 2],
  ] as const)(
    '%s (landscape=%s): %i full-size sheets, no address or date',
    async (paper, landscape, count) => {
      const pdf = await print(
        doc(count),
        async (p) => {
          await p.getByTestId(`paper-${paper}`).click();
          if (landscape) await p.getByTestId('landscape').click();
        },
        paper,
      );
      const sheets = inspectPdf(pdf);
      expect(sheets).toHaveLength(count);
      const [short, long] = papers[paper];
      const [w, h] = landscape ? [long, short] : [short, long];
      for (const sheet of sheets) {
        expect(Math.abs(sheet.width - w * MM)).toBeLessThan(1.5);
        expect(Math.abs(sheet.height - h * MM)).toBeLessThan(1.5);
        expect(sheet).toMatchObject({ hasText: false, white: false });
      }
    },
  );

  it('fits an A4 document to Letter paper without extra sheets', async () => {
    const sheets = inspectPdf(await print(doc(2), undefined, 'Letter'));
    expect(sheets).toHaveLength(2);
    for (const sheet of sheets) expect(sheet).toMatchObject({ hasText: false, white: false });
  });

  it('prints an ID card at its real size', async () => {
    const card = {
      name: 'c.png',
      mimeType: 'image/png',
      buffer: makePng(1011, 638, [220, 20, 20]),
    };
    const pdf = await print(card, (p) => p.getByTestId('layout-idcard').click());
    const [sheet, ...extra] = inspectPdf(pdf, true);
    expect(extra).toEqual([]);
    expect(Math.abs(sheet!.redMm![0] - 85.6)).toBeLessThan(0.6);
    expect(Math.abs(sheet!.redMm![1] - 54)).toBeLessThan(0.6);
  });
});
