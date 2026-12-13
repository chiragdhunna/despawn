import { mountPrintLayer, type PrintLayer } from '@despawn/compose';
import type { Source } from '@despawn/render';
import { useEffect, useRef, useState } from 'react';
import { Button } from './components.js';
import type { Key } from './i18n.js';
import { buildSheets, type PrepareOptions } from './pipeline.js';

const PRINT_FALLBACK_MS = 30_000;

type Outcome = 'closed' | 'unavailable';
type Stage = 'preparing' | 'ready' | 'printing' | 'failed' | Outcome;

/** Prepares the owner's print job locally and opens their phone's native printer dialog. */
export function PhonePrint({
  source,
  options,
  jobRef,
  onDone,
  tr,
}: {
  source: Source;
  options: PrepareOptions;
  jobRef: string;
  onDone: () => void;
  tr: (key: Key) => string;
}) {
  const [stage, setStage] = useState<Stage>('preparing');
  const layer = useRef<PrintLayer | null>(null);
  const timer = useRef<number | null>(null);
  const finish = useRef<(outcome: Outcome) => void>(() => undefined);
  useEffect(() => {
    let cancelled = false;
    const urls: string[] = [];
    const release = (): void => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      layer.current?.remove();
      layer.current = null;
      urls.splice(0).forEach((url) => URL.revokeObjectURL(url));
    };
    const close = (outcome: Outcome): void => {
      cancelled = true;
      release();
      setStage(outcome);
    };
    finish.current = (outcome) => {
      if (timer.current !== null) close(outcome);
    };
    const afterPrint = (): void => finish.current('closed');
    const pageHide = (): void => close('closed');
    window.addEventListener('afterprint', afterPrint);
    window.addEventListener('pagehide', pageHide);

    // StrictMode discards the first effect before this microtask can start rendering.
    void Promise.resolve().then(async () => {
      if (cancelled) return;
      try {
        const built = await buildSheets(source, options, jobRef, () => {
          if (cancelled) throw new Error('Print preparation cancelled');
        });
        try {
          if (cancelled) return;
          built.pages.forEach((bytes, i) => {
            const info = built.manifest.pages[i]!;
            const copy = new Uint8Array(bytes);
            try {
              urls.push(URL.createObjectURL(new Blob([copy], { type: info.mime })));
            } finally {
              copy.fill(0);
            }
          });
        } finally {
          built.pages.forEach((bytes) => bytes.fill(0));
        }
        const printLayer = mountPrintLayer(urls, options.paper, options.landscape);
        layer.current = printLayer;
        await printLayer.ready;
        if (!cancelled) setStage('ready');
      } catch {
        if (!cancelled) {
          release();
          setStage('failed');
        }
      }
    });

    return () => {
      cancelled = true;
      release();
      window.removeEventListener('afterprint', afterPrint);
      window.removeEventListener('pagehide', pageHide);
    };
  }, [source, options, jobRef]);

  const print = (): void => {
    if (layer.current === null || timer.current !== null) return;
    layer.current.setActive(true);
    timer.current = window.setTimeout(() => finish.current('unavailable'), PRINT_FALLBACK_MS);
    setStage('printing');
    try {
      window.print();
    } catch {
      finish.current('unavailable');
    }
  };

  return (
    <>
      <p>{tr('phone.printer')}</p>
      <p className="muted small">{tr('phone.trust')}</p>
      <p aria-live="polite" data-testid="phone-print-status">
        {tr(`phone.${stage}`)}
      </p>
      {stage === 'ready' ? (
        <Button kind="primary" full onClick={print} testId="phone-print">
          {tr('phone.print')}
        </Button>
      ) : null}
      {stage === 'closed' || stage === 'failed' || stage === 'unavailable' ? (
        <Button kind="primary" full onClick={onDone} testId="phone-print-done">
          {tr('receipt.done')}
        </Button>
      ) : null}
    </>
  );
}
