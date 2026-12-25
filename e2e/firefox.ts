import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ELEMENT = 'element-6066-11e4-a52e-4f735466cecf';
const JSON_HEADERS = { 'content-type': 'application/json' };
const PRINTER = 'Mozilla Save to PDF';
const PREFIX = `print.printer_${PRINTER.replaceAll(' ', '_')}.`;

/** Paper loaded in the printer: id, unit (0 inches, 1 millimetres), width, height. */
const PAPER = {
  A4: ['iso_a4', 1, '210', '297'],
  A5: ['iso_a5', 1, '148', '210'],
  Letter: ['na_letter', 0, '8.5', '11'],
} as const;

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const address = s.address();
      s.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
    });
  });
}

/**
 * A real Firefox driven over WebDriver. window.print() runs Firefox's own print pipeline: the
 * silent-print preference only skips the dialog and "prints" to the built-in PDF printer, with the
 * default margins and the header and footer switched on, as in a shop.
 */
export class Firefox {
  private constructor(
    private readonly driver: ChildProcess,
    private readonly base: string,
    private readonly dir: string,
  ) {}

  static async launch(paper: keyof typeof PAPER = 'A4'): Promise<Firefox> {
    const dir = await mkdtemp(path.join(tmpdir(), 'despawn-firefox-'));
    const port = await freePort();
    const driver = spawn(
      process.env.GECKODRIVER_PATH ?? 'geckodriver',
      ['--port', String(port), '--log', 'error'],
      { stdio: 'ignore' },
    );
    const root = `http://127.0.0.1:${port}`;
    for (let i = 0; ; i++) {
      const up = await fetch(`${root}/status`).then(
        (r) => r.ok,
        () => false,
      );
      if (up) break;
      if (i > 100 || driver.exitCode !== null) throw new Error('geckodriver did not start');
      await new Promise((r) => setTimeout(r, 100));
    }
    const [paperId, unit, width, height] = PAPER[paper];
    const res = await fetch(`${root}/session`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        capabilities: {
          alwaysMatch: {
            browserName: 'firefox',
            'moz:firefoxOptions': {
              args: ['-headless'],
              ...(process.env.FIREFOX_PATH ? { binary: process.env.FIREFOX_PATH } : {}),
              prefs: {
                'print.always_print_silent': true,
                print_printer: PRINTER,
                [`${PREFIX}print_to_file`]: true,
                [`${PREFIX}print_to_filename`]: path.join(dir, 'out.pdf'),
                [`${PREFIX}print_paper_id`]: paperId,
                [`${PREFIX}print_paper_size_unit`]: unit,
                [`${PREFIX}print_paper_width`]: width,
                [`${PREFIX}print_paper_height`]: height,
              },
            },
          },
        },
      }),
    });
    const body = (await res.json()) as { value: { sessionId?: string; message?: string } };
    if (body.value.sessionId === undefined) {
      driver.kill();
      throw new Error(`Firefox did not start: ${body.value.message ?? res.status}`);
    }
    return new Firefox(driver, `${root}/session/${body.value.sessionId}`, dir);
  }

  private async call<T>(method: string, route: string, body?: unknown): Promise<T> {
    const res = await fetch(this.base + route, {
      method,
      ...(body === undefined ? {} : { headers: JSON_HEADERS, body: JSON.stringify(body) }),
    });
    const { value } = (await res.json()) as { value: T & { error?: string; message?: string } };
    if (!res.ok) throw new Error(`${value.error ?? res.status}: ${value.message ?? ''}`);
    return value;
  }

  async goto(url: string): Promise<void> {
    await this.call('POST', '/url', { url });
  }

  evaluate<T>(script: string): Promise<T> {
    return this.call<T>('POST', '/execute/sync', { script, args: [] });
  }

  async waitFor(selector: string, timeout = 30_000): Promise<void> {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (
        await this.evaluate<boolean>(`return !!document.querySelector(${JSON.stringify(selector)})`)
      )
        return;
      await new Promise((r) => setTimeout(r, 100));
    }
    const screen = await this.evaluate<string>('return document.body.innerText');
    throw new Error(`Timed out waiting for ${selector}. Screen: ${screen.slice(0, 300)}`);
  }

  async click(selector: string): Promise<void> {
    const el = await this.call<Record<string, string>>('POST', '/element', {
      using: 'css selector',
      value: selector,
    });
    await this.call('POST', `/element/${el[ELEMENT] ?? ''}/click`, {});
  }

  /** The PDF Firefox wrote for the last print, once it is complete. */
  async printed(timeout = 30_000): Promise<Buffer> {
    const file = path.join(this.dir, 'out.pdf');
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (existsSync(file)) {
        const data = await readFile(file);
        if (data.subarray(-32).toString('latin1').includes('%%EOF')) {
          await rm(file);
          return data;
        }
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('Firefox produced no printed output');
  }

  async close(): Promise<void> {
    await this.call('DELETE', '').catch(() => undefined);
    this.driver.kill();
    await rm(this.dir, { recursive: true, force: true });
  }
}
