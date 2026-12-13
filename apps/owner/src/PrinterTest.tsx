import { CARD_MM, mountPrintLayer, PAPER_MM, type PrintLayer } from '@despawn/compose';
import { useEffect, useRef, useState } from 'react';
import { Button } from './components.js';
import type { Key } from './i18n.js';

function testImage(): Promise<Blob> {
  const [width, height] = PAPER_MM.A4;
  const pixelsPerMm = 10;
  const canvas = document.createElement('canvas');
  canvas.width = width * pixelsPerMm;
  canvas.height = height * pixelsPerMm;
  const ctx = canvas.getContext('2d');
  if (ctx === null) return Promise.reject(new Error('Canvas unavailable'));
  ctx.scale(pixelsPerMm, pixelsPerMm);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = ctx.strokeStyle = '#000';
  ctx.font = 'bold 6px sans-serif';
  ctx.fillText('Despawn', 22, 27);
  ctx.font = '4px sans-serif';
  ctx.fillText('100 mm', 22, 43);
  ctx.lineWidth = 0.2;
  ctx.beginPath();
  ctx.moveTo(22, 52);
  ctx.lineTo(122, 52);
  for (let mm = 0; mm <= 100; mm++) {
    const x = 22 + mm;
    const tickHeight = mm % 10 === 0 ? 5 : mm % 5 === 0 ? 3 : 1.5;
    ctx.moveTo(x, 52);
    ctx.lineTo(x, 52 + tickHeight);
  }
  ctx.stroke();
  ctx.strokeRect(22, 74, CARD_MM.width, CARD_MM.height);
  ctx.fillText(`${CARD_MM.width} × ${CARD_MM.height} mm`, 27, 86);
  return new Promise((resolve, reject) => {
    canvas.toBlob((image) => {
      canvas.width = canvas.height = 0;
      if (image === null) reject(new Error('Print image unavailable'));
      else resolve(image);
    }, 'image/png');
  });
}

/** Prints a local reference sheet for checking the printer's scale. */
export function PrinterTest({ tr }: { tr: (key: Key) => string }) {
  const layer = useRef<PrintLayer | null>(null);
  const timer = useRef<number | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'printing' | 'failed'>('loading');

  const endPrint = (next: 'ready' | 'failed'): void => {
    if (timer.current === null) return;
    window.clearTimeout(timer.current);
    timer.current = null;
    layer.current?.setActive(false);
    setState(next);
  };

  useEffect(() => {
    let cancelled = false;
    let url = '';
    const afterPrint = (): void => endPrint('ready');
    window.addEventListener('afterprint', afterPrint);
    void Promise.resolve()
      .then(async () => {
        if (cancelled) return;
        const image = await testImage();
        if (cancelled) return;
        url = URL.createObjectURL(image);
        layer.current = mountPrintLayer([url], 'A4', false);
        await layer.current.ready;
        if (!cancelled) setState('ready');
      })
      .catch(() => {
        if (!cancelled) setState('failed');
      });
    return () => {
      cancelled = true;
      window.removeEventListener('afterprint', afterPrint);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      layer.current?.remove();
      layer.current = null;
      if (url !== '') URL.revokeObjectURL(url);
    };
  }, []);

  const print = (): void => {
    if (layer.current === null || timer.current !== null) return;
    layer.current.setActive(true);
    timer.current = window.setTimeout(() => endPrint('failed'), 30_000);
    setState('printing');
    try {
      window.print();
    } catch {
      endPrint('failed');
    }
  };

  return (
    <>
      <p>{tr('printerTest.help')}</p>
      {state === 'failed' ? <p role="alert">{tr('phone.failed')}</p> : null}
      <Button
        kind="primary"
        full
        onClick={print}
        disabled={state !== 'ready'}
        testId="printer-test-print"
      >
        {tr('printerTest.print')}
      </Button>
    </>
  );
}
