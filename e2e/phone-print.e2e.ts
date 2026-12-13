import { devices, type Browser } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { launch, makePdf, startApp, stubPrint, watch, type RunningServer } from './helpers.js';
import { expectPrintPdf, printPdf } from './pdf.js';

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

it('prints watermarked pages from the owner phone with the relay blocked', async () => {
  const context = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' });
  try {
    const page = await context.newPage();
    const errors = await watch(page);
    const relayRequests: string[] = [];
    await page.route('**/v1/**', async (route) => {
      relayRequests.push(route.request().method());
      await route.abort();
    });
    await stubPrint(page, true);
    await page.goto(`${srv.url}/app/`);
    await page.getByTestId('file-input').setInputFiles({
      name: 'test.pdf',
      mimeType: 'application/pdf',
      buffer: makePdf(2),
    });
    await page.getByTestId('preview').waitFor();
    await page.getByTestId('paper-A5').click();
    await page.getByTestId('landscape').click();
    await page.getByTestId('prepare-phone-print').click();
    const print = page.getByTestId('phone-print');
    await print.waitFor();
    expect(await page.locator('#print-root img').count()).toBe(2);
    await page.getByRole('button', { name: 'Back' }).click();
    expect(await page.locator('#print-root').count()).toBe(0);
    await page.getByTestId('prepare-phone-print').click();
    await print.click();
    expect(await page.locator('#print-root[data-print-active]').count()).toBe(1);
    expectPrintPdf(await printPdf(page, [210, 148]), 2, [210, 148]);
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await page.getByTestId('phone-print-done').waitFor();
    expect(await page.locator('#print-root').count()).toBe(0);
    await page.getByTestId('phone-print-done').click();
    await page.getByTestId('new-job').waitFor();
    expect(relayRequests).toEqual([]);
    expect((await srv.inspect()).sessions).toBe(0);
    expect(await errors()).toEqual([]);
  } finally {
    await context.close();
  }
});
