import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { Page } from 'playwright-core';
import { expect } from 'vitest';

type PdfPage = {
  width: number;
  height: number;
  images: number;
  hasText: boolean;
  white: boolean;
  redMm?: [number, number] | null;
};

const MM_PER_INCH = 25.4;
const script = fileURLToPath(new URL('./inspect-pdf.py', import.meta.url));

/** Prints via CDP after setting print media and a paper-sized viewport. */
export async function printPdf(
  page: Page,
  [width, height]: readonly [number, number],
  preferCSSPageSize = true,
  displayHeaderFooter = false,
): Promise<Buffer> {
  const cdp = await page.context().newCDPSession(page);
  const paperWidth = width / MM_PER_INCH;
  const paperHeight = height / MM_PER_INCH;
  const margin = displayHeaderFooter ? 10 / MM_PER_INCH : 0;
  try {
    await cdp.send('Emulation.setEmulatedMedia', { media: 'print' });
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      mobile: false,
      deviceScaleFactor: 1,
      width: Math.round(paperWidth * 96),
      height: Math.round(paperHeight * 96),
    });
    const { data } = await cdp.send('Page.printToPDF', {
      paperWidth,
      paperHeight,
      preferCSSPageSize,
      displayHeaderFooter,
      marginTop: margin,
      marginRight: margin,
      marginBottom: margin,
      marginLeft: margin,
      printBackground: true,
    });
    return Buffer.from(data, 'base64');
  } finally {
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await cdp.send('Emulation.setEmulatedMedia', { media: '' });
    await cdp.detach();
  }
}

export function inspectPdf(pdf: Buffer, measureRed = false): PdfPage[] {
  return JSON.parse(
    execFileSync(
      process.env.DESPAWN_E2E_PYTHON ?? 'python',
      [script, ...(measureRed ? ['--red'] : [])],
      { input: pdf, encoding: 'utf8' },
    ),
  ) as PdfPage[];
}

/** Checks that every PDF sheet has the correct size, only the raster, and no browser headers. */
export function expectPrintPdf(
  pdf: Buffer,
  count: number,
  [width, height]: readonly [number, number],
  context?: string,
  blank = false,
): void {
  const pages = inspectPdf(pdf);
  expect(pages, context).toHaveLength(count);
  pages.forEach((sheet, i) => {
    const label = `${context ?? 'PDF'}, sheet ${i + 1}`;
    // Chromium rounds CSS and printer dimensions to whole CSS pixels and PDF points.
    expect(Math.abs(sheet.width - (width * 72) / MM_PER_INCH), label).toBeLessThan(1.5);
    expect(Math.abs(sheet.height - (height * 72) / MM_PER_INCH), label).toBeLessThan(1.5);
    expect(sheet.images, label).toBe(blank ? 0 : 1);
    expect(sheet.hasText, label).toBe(false);
    expect(sheet.white, label).toBe(blank);
  });
}
