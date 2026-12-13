import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  launch,
  makePdf,
  newPages,
  startApp,
  stubPrint,
  watch,
  type RunningServer,
} from './helpers.js';
import { expectPrintPdf, printPdf } from './pdf.js';

const redAvif = Buffer.from(
  'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUIAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAETAAAAHgAAAChpaW5mAAAAAAABAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAAEAAAABAAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBAAwAAAAAE2NvbHJuY2x4AAEADQAGgAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAAJm1kYXQSAAoGGAz/2BCAMhIUAAMMMMQAAHidaLfr2VdQ4s4=',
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

it('renders UTF-8 from a generically named file and prints two raster sheets', async () => {
  const { ctx, page } = await newPages(browser);
  try {
    const errors = await watch(page);
    await stubPrint(page, true);
    await page.goto(`${server.url}/app/`);
    await page.getByTestId('file-input').setInputFiles({
      name: 'document.bin',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(
        Array.from({ length: 60 }, (_, index) => `Sample row ${index + 1} नमस्ते`).join('\n'),
      ),
    });
    await page.locator('[data-testid=preview][data-ready]').waitFor();
    await page.getByTestId('prepare-phone-print').click();
    await page.getByTestId('phone-print').click();
    expectPrintPdf(await printPdf(page, [210, 297]), 2, [210, 297]);
    expect(await errors()).toEqual([]);
  } finally {
    await ctx.close();
  }
});

it('identifies an AVIF by bytes even when the name and MIME type say PNG', async () => {
  const { ctx, page } = await newPages(browser);
  try {
    const errors = await watch(page);
    await page.goto(`${server.url}/app/`);
    await page.getByTestId('file-input').setInputFiles({
      name: 'wrong.png',
      mimeType: 'image/png',
      buffer: redAvif,
    });
    const preview = page.locator('[data-testid=preview][data-ready]');
    await preview.waitFor();
    const pixel = await preview.evaluate((element) => {
      const canvas = element as HTMLCanvasElement;
      return Array.from(
        canvas.getContext('2d')!.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data,
      );
    });
    expect(pixel[0]).toBeGreaterThan(170);
    expect(pixel[1]).toBeLessThan(90);
    expect(await errors()).toEqual([]);
  } finally {
    await ctx.close();
  }
});

it('opens a password-protected PDF after a rejected password', async () => {
  const password = randomUUID();
  const buffer = execFileSync(
    process.env.DESPAWN_E2E_PYTHON ?? 'python',
    [
      '-c',
      [
        'import os, pymupdf, sys',
        'document = pymupdf.open(stream=sys.stdin.buffer.read(), filetype="pdf")',
        'sys.stdout.buffer.write(document.tobytes(encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw=os.environ["DESPAWN_TEST_FILE_PASSWORD"]))',
      ].join('\n'),
    ],
    { input: makePdf(), env: { ...process.env, DESPAWN_TEST_FILE_PASSWORD: password } },
  );
  const { ctx, page } = await newPages(browser);
  try {
    const errors = await watch(page);
    await page.goto(`${server.url}/app/`);
    await page.getByTestId('file-input').setInputFiles({
      name: 'protected.pdf',
      mimeType: 'application/pdf',
      buffer,
    });
    const input = page.getByTestId('pdf-password');
    await input.fill(randomUUID());
    await page.getByTestId('pdf-password-go').click();
    await page.getByText('That password did not work. Try again.').waitFor();
    await input.fill(password);
    await page.getByTestId('pdf-password-go').click();
    await page.locator('[data-testid=preview][data-ready]').waitFor();
    expect(await errors()).toEqual([]);
  } finally {
    await ctx.close();
  }
});
