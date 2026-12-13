import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  holdApprove,
  launch,
  makePdf,
  newPages,
  ownerCreateLink,
  redPixels,
  startApp,
  type RunningServer,
} from './helpers.js';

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

it('reorders pages and permanently masks the selected area on the moved page', async () => {
  const [owner, shop] = await Promise.all([newPages(browser), newPages(browser)]);
  try {
    const link = await ownerCreateLink(
      owner.page,
      srv.url,
      { name: 'two-pages.pdf', mimeType: 'application/pdf', buffer: makePdf(2) },
      async (page) => {
        await page.getByTestId('edit-masks').click();
        await page.getByTestId('mask-page').selectOption('1');
        const canvas = page.locator('[data-testid=mask-canvas][data-page="1"]');
        const draw = async (): Promise<void> => {
          await canvas.evaluate((element) => element.scrollIntoView({ block: 'center' }));
          const bounds = await canvas.boundingBox();
          if (bounds === null) throw new Error('Mask preview is missing');
          await page.mouse.move(bounds.x + bounds.width * 0.12, bounds.y + bounds.height * 0.06);
          await page.mouse.down();
          await page.mouse.move(bounds.x + bounds.width * 0.82, bounds.y + bounds.height * 0.32);
          await page.mouse.up();
        };
        await draw();
        await page.getByTestId('mask-undo').click();
        await page.locator('[data-testid=mask-undo]:disabled').waitFor();
        await draw();
        await page.locator('[data-testid=mask-undo]:enabled').waitFor();
        await page.getByTestId('edit-masks').click();
        await page.getByTestId('move-page-2-up').click();
      },
    );
    await shop.page.goto(link);
    await owner.page.getByTestId('takeover').waitFor();
    await holdApprove(owner.page);
    await shop.page.waitForSelector('[data-screen=ready]');
    expect(await shop.page.locator('#print-root img').count()).toBe(2);
    expect(await redPixels(shop.page, 0)).toBe(0);
    expect(await redPixels(shop.page, 1)).toBeGreaterThan(5_000);
  } finally {
    await Promise.all([owner.ctx.close(), shop.ctx.close()]);
  }
});
