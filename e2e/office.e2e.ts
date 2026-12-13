import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { wordFixture, workbookFixture } from '../packages/render/src/office-fixtures.js';
import { launch, newPages, startApp, stubPrint, watch, type RunningServer } from './helpers.js';
import { expectPrintPdf, printPdf } from './pdf.js';

let browser: Browser;
let server: RunningServer;
beforeAll(async () => {
  browser = await launch();
  server = await startApp();
});
afterAll(async () => {
  await browser?.close();
  await server?.close();
});

it.each([
  { type: 'DOCX', fixture: wordFixture },
  { type: 'XLSX', fixture: workbookFixture },
])('previews $type without its filename and prints a local raster sheet', async ({ fixture }) => {
  const { ctx, page } = await newPages(browser);
  try {
    const errors = await watch(page);
    await stubPrint(page, true);
    await page.goto(`${server.url}/app/`);
    await page.getByTestId('file-input').setInputFiles({
      name: 'office-data.bin',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(fixture()),
    });
    await page.getByTestId('office-approximation').waitFor();
    await page.locator('[data-testid=preview][data-ready]').waitFor();
    await page.getByTestId('prepare-phone-print').click();
    await page.getByTestId('phone-print').click();
    expectPrintPdf(await printPdf(page, [210, 297]), 1, [210, 297]);
    expect(await errors()).toEqual([]);
  } finally {
    await ctx.close();
  }
});
