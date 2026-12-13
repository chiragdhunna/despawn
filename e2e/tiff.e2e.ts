import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { launch, newPages, startApp, stubPrint, watch, type RunningServer } from './helpers.js';
import { expectPrintPdf, printPdf } from './pdf.js';

const pages = Buffer.from(
  'SUkqAGgAAACAOEKB6BQSBwWEQeFQaGQmGwuHRGIROHxWJRaKReNRmORiPRuPx2QSORSWQyeSSiTSmWSuXSqYS2Yy+ZTWaTeZzmbTqcTufT2gTyhT+h0GiUejUmi0ukUylU2oU+XwEAAKAAABAwABAAAAGAAAAAEBAwABAAAAEAAAAAIBAwADAAAA5gAAAAMBAwABAAAABQAAAAYBAwABAAAAAgAAABEBBAABAAAACAAAABUBAwABAAAAAwAAABYBAwABAAAAEAAAABcBBAABAAAAXwAAABwBAwABAAAAAQAAAFgBAAAIAAgACAAAAAAASUkqAGgAAACABkWuGBQSBwWEQeFQaGQmGwuHRGIROHxWJRaKReNRmORiPRuPx2QSORSWQyeSSiTSmWSuXSqYS2Yy+ZTWaTeZzmbTqcTufT2gTyhT+h0GiUejUmi0ukUylU2oU+XwEAAKAAABAwABAAAAGAAAAAEBAwABAAAAEAAAAAIBAwADAAAA1gEAAAMBAwABAAAABQAAAAYBAwABAAAAAgAAABEBBAABAAAA+AAAABUBAwABAAAAAwAAABYBAwABAAAAEAAAABcBBAABAAAAXwAAABwBAwABAAAAAQAAAAAAAAAIAAgACAAAAAAA',
  'base64',
);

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

it('decodes two LZW TIFF pages on-device and prints them on two sheets', async () => {
  const { ctx, page } = await newPages(browser);
  try {
    const errors = await watch(page);
    await stubPrint(page, true);
    await page.goto(`${server.url}/app/`);
    await page.getByTestId('file-input').setInputFiles({
      name: 'scan.bin',
      mimeType: 'application/octet-stream',
      buffer: pages,
    });
    await page.locator('[data-testid=preview][data-ready]').waitFor();
    const color = async (index: number): Promise<number[]> =>
      page
        .locator('#print-root img')
        .nth(index)
        .evaluate(async (element) => {
          const image = element as HTMLImageElement;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 1;
          const context = canvas.getContext('2d')!;
          context.drawImage(
            image,
            image.naturalWidth / 2,
            image.naturalHeight / 2,
            1,
            1,
            0,
            0,
            1,
            1,
          );
          return Array.from(context.getImageData(0, 0, 1, 1).data);
        });
    await page.getByTestId('prepare-phone-print').click();
    await page.getByTestId('phone-print').waitFor();
    expect((await color(0))[0]).toBeGreaterThan(150);
    expect((await color(1))[2]).toBeGreaterThan(150);
    await page.getByTestId('phone-print').click();
    expectPrintPdf(await printPdf(page, [297, 210]), 2, [297, 210]);
    expect(await errors()).toEqual([]);
  } finally {
    await ctx.close();
  }
});
