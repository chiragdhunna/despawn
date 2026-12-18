import type { Browser, Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  holdApprove,
  launch,
  makePdf,
  newPages,
  ownerCreateLink,
  startApp,
  stubPrint,
  type RunningServer,
} from './helpers.js';
import { expectPrintPdf, printPdf } from './pdf.js';

const papers = {
  A4: [210, 297],
  A5: [148, 210],
  Letter: [215.9, 279.4],
} as const;
type Paper = keyof typeof papers;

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

async function toReady(
  pageCount = 1,
  paper: Paper = 'A4',
  landscape = false,
): Promise<{
  o: Awaited<ReturnType<typeof newPages>>;
  s: Awaited<ReturnType<typeof newPages>>;
}> {
  const o = await newPages(browser);
  const s = await newPages(browser);
  await stubPrint(s.page, true);
  const link = await ownerCreateLink(
    o.page,
    srv.url,
    { name: 'doc.pdf', mimeType: 'application/pdf', buffer: makePdf(pageCount) },
    async (owner) => {
      await owner.getByTestId(`paper-${paper}`).click();
      if (landscape) await owner.getByTestId('landscape').click();
    },
  );
  await s.page.goto(link);
  await o.page.getByTestId('takeover').waitFor();
  await holdApprove(o.page);
  await s.page.waitForSelector('[data-screen=ready]', { timeout: 30_000 });
  return { o, s };
}

async function closePrintDialog(page: Page): Promise<void> {
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await page.waitForSelector('[data-screen=confirm]');
  expect(await page.locator('#print-root[data-print-active]').count()).toBe(0);
}

describe('shop print entry points', () => {
  it.each([false, true])(
    'refuses an expired click before a suspended timer runs (retry=%s)',
    async (retry) => {
      const { o, s } = await toReady();
      try {
        if (retry) {
          await s.page.getByRole('button', { name: 'Print', exact: true }).click();
          await closePrintDialog(s.page);
        }
        const calls = await s.page.evaluate(() => {
          const button = document.querySelector<HTMLButtonElement>(
            '[data-screen=ready] main button, [data-screen=confirm] .secondary',
          );
          if (!button) throw new Error('Missing print action');
          const now = Date.now();
          Date.now = () => now + 125_000;
          button.click();
          return (window as unknown as { __printCalls: number }).__printCalls;
        });
        expect(calls).toBe(retry ? 1 : 0);
        await s.page.waitForSelector('[data-screen=destroyed]');
        expect(await s.page.locator('#print-root').count()).toBe(0);
      } finally {
        await Promise.all([o.ctx.close(), s.ctx.close()]);
      }
    },
  );

  it('shows a black placeholder and prints one white sheet through ordinary browser printing', async () => {
    const { o, s } = await toReady();
    const state = await s.page.evaluate(() => {
      const root = document.getElementById('print-root');
      const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('#print-root img'));
      return {
        exists: root !== null,
        screenDisplay: root ? getComputedStyle(root).display : null,
        loaded: imgs.filter((i) => i.complete && i.naturalWidth > 0).length,
        total: imgs.length,
        otherImages: document.querySelectorAll('#app img:not(.logo), #app canvas').length,
        previewColor: getComputedStyle(document.querySelector('.private-preview')!).backgroundColor,
        path: location.pathname,
        hash: location.hash,
      };
    });
    expect(state).toEqual({
      exists: true,
      screenDisplay: 'none',
      loaded: 1,
      total: 1,
      otherImages: 0,
      previewColor: 'rgb(0, 0, 0)',
      path: '/',
      hash: '',
    });

    expectPrintPdf(await printPdf(s.page, papers.A4, false, true), 1, papers.A4, 'Ctrl+P', true);
    await s.page.waitForSelector('[data-screen=ready]');
    await o.page.getByTestId('destroy-now').click();
    await s.page.waitForSelector('[data-screen=destroyed]');
    expect(await s.page.evaluate(() => document.getElementById('print-root'))).toBeNull();
    expect(
      await s.page.evaluate(() =>
        Array.from(document.styleSheets)
          .flatMap((sheet) => Array.from(sheet.cssRules))
          .filter((rule) => rule.type === CSSRule.PAGE_RULE)
          .map((rule) => (rule as CSSPageRule).style.getPropertyValue('size')),
      ),
    ).toEqual(['']);
    await Promise.all([o.ctx.close(), s.ctx.close()]);
  });

  it('ordinary print events leave the counter untouched and a confirmed button print clears the layer', async () => {
    const { o, s } = await toReady();
    await s.page.evaluate(() => {
      window.dispatchEvent(new Event('beforeprint'));
      window.dispatchEvent(new Event('afterprint'));
    });
    await s.page.waitForSelector('[data-screen=ready]');
    expect(
      await s.page.evaluate(() => (window as unknown as { __printCalls: number }).__printCalls),
    ).toBe(0);
    await s.page.getByRole('button', { name: 'Print', exact: true }).click();
    await closePrintDialog(s.page);
    await s.page.getByRole('button', { name: 'Yes, printed' }).click();
    expect(await s.page.locator('#print-root').count()).toBe(0);
    await s.page.waitForSelector('[data-screen=destroyed]', { timeout: 30_000 });
    await o.page.waitForSelector('[data-testid=receipt]', { timeout: 15_000 });
    expect(await o.page.getByTestId('receipt-prints').innerText()).toBe('1');
    await Promise.all([o.ctx.close(), s.ctx.close()]);
  });

  it('the Print button still works and Print again reprints without a second printStarted', async () => {
    const { o, s } = await toReady();
    await s.page.getByRole('button', { name: 'Print', exact: true }).click();
    await closePrintDialog(s.page);
    await s.page.getByRole('button', { name: 'Print again' }).click();
    expect(await s.page.locator('[data-screen=printing]').count()).toBe(1);
    expect(await s.page.getByRole('button', { name: 'Yes, printed' }).count()).toBe(0);
    expect(
      await s.page.evaluate(() => (window as unknown as { __printCalls: number }).__printCalls),
    ).toBe(2);
    expectPrintPdf(await printPdf(s.page, papers.A4), 1, papers.A4);
    await closePrintDialog(s.page);
    expectPrintPdf(await printPdf(s.page, papers.A4), 1, papers.A4, 'closed dialog', true);
    await o.page.getByTestId('destroy-now').click();
    await Promise.all([o.ctx.close(), s.ctx.close()]);
  });
});

const matrix = (Object.keys(papers) as Paper[]).flatMap((paper) =>
  [false, true].flatMap((landscape) =>
    [1, 2, 3].map((count) => ({
      paper,
      landscape,
      orientation: landscape ? 'landscape' : 'portrait',
      count,
    })),
  ),
);

it.each(matrix)(
  'prints $count page(s) on $paper in $orientation',
  async ({ paper, landscape, count }) => {
    const { o, s } = await toReady(count, paper, landscape);
    try {
      const [w, h] = papers[paper];
      const dimensions = landscape ? ([h, w] as const) : ([w, h] as const);
      for (const preferCSSPageSize of [true, false]) {
        for (const displayHeaderFooter of [false, true]) {
          const name = preferCSSPageSize && !displayHeaderFooter ? 'Print' : 'Print again';
          await s.page.getByRole('button', { name, exact: true }).click();
          const pdf = await printPdf(s.page, dimensions, preferCSSPageSize, displayHeaderFooter);
          await closePrintDialog(s.page);
          expectPrintPdf(
            pdf,
            count,
            dimensions,
            `preferCSSPageSize=${preferCSSPageSize}, displayHeaderFooter=${displayHeaderFooter}`,
          );
        }
      }
    } finally {
      await Promise.all([o.ctx.close(), s.ctx.close()]);
    }
  },
);
