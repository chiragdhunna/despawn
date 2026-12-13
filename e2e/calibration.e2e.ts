import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { launch, newPages, startApp, stubPrint, type RunningServer } from './helpers.js';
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

it('prints one A4 test sheet with a ruler and ID-card outline without contacting the relay', async () => {
  const { page, ctx } = await newPages(browser);
  try {
    const requests: string[] = [];
    await page.route('**/v1/**', async (route) => {
      requests.push(route.request().method());
      await route.abort();
    });
    await stubPrint(page, true);
    await page.goto(`${server.url}/app/`);
    await page.getByTestId('open-settings').click();
    await page.getByTestId('printer-test').click();
    await page.getByTestId('printer-test-print').click();
    const marks = await page.locator('#print-root[data-print-active] img').evaluate((image) => {
      if (!(image instanceof HTMLImageElement)) throw new Error('Expected a test image');
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      if (context === null) throw new Error('Canvas unavailable');
      context.drawImage(image, 0, 0);
      const span = (x: number, y: number, width: number, height: number) => {
        const samples = context.getImageData(x, y, width, height).data;
        let first = -1;
        let last = -1;
        for (let i = 0; i < samples.length; i += 4) {
          if ((samples[i] ?? 255) > 100) continue;
          if (first === -1) first = i / 4;
          last = i / 4;
        }
        return (last - first) / 10;
      };
      return [span(0, 520, canvas.width, 1), span(0, 740, canvas.width, 1), span(220, 730, 1, 560)];
    });
    [100, 85.6, 54].forEach((target, i) =>
      expect(Math.abs((marks[i] ?? 0) - target)).toBeLessThan(0.25),
    );
    expectPrintPdf(await printPdf(page, [210, 297]), 1, [210, 297]);
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    expect(await page.locator('#print-root[data-print-active]').count()).toBe(0);
    await page.getByRole('button', { name: 'Back' }).click();
    expect(await page.locator('#print-root').count()).toBe(0);
    expect(requests).toEqual([]);
  } finally {
    await ctx.close();
  }
});
