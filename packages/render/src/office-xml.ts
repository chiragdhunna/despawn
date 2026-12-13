import { SaxesParser, type SaxesTagNS } from 'saxes';
import { OfficeError } from './office-archive.js';

export type Element = SaxesTagNS;

export function attribute(element: Element, name: string): string | undefined {
  return element.attributes[name]?.value;
}

/** Traverses XML without a DOM, DTDs, external entities, styles, or network access. */
export function readXml(
  bytes: Uint8Array,
  visit: {
    readonly start?: (element: Element) => void;
    readonly end?: (element: Element) => void;
    readonly text?: (value: string) => void;
  },
): void {
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const parser = new SaxesParser({ xmlns: true });
  let depth = 0;
  let count = 0;
  parser.on('doctype', () => {
    throw new OfficeError('UNSUPPORTED');
  });
  parser.on('opentag', (element) => {
    depth++;
    count++;
    if (depth > 128 || count > 150_000) throw new OfficeError('UNSUPPORTED');
    visit.start?.(element);
  });
  parser.on('closetag', (element) => {
    visit.end?.(element);
    depth--;
  });
  parser.on('text', (value) => visit.text?.(value));
  parser.on('cdata', (value) => visit.text?.(value));
  parser.write(xml).close();
}
