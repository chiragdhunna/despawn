import { PAPER_MM, type PaperSize } from './paper.js';

export interface PrintLayer {
  readonly ready: Promise<void>;
  setActive(active: boolean): void;
  remove(): void;
}

function pageRule(): CSSPageRule {
  for (const sheet of Array.from(document.styleSheets)) {
    const rule = Array.from(sheet.cssRules).find(
      (candidate) => candidate.type === CSSRule.PAGE_RULE,
    );
    if (rule !== undefined) return rule as CSSPageRule;
  }
  throw new Error('Print stylesheet unavailable');
}

/** Preloads raster sheets and exposes them to print media only for an explicit print attempt. */
export function mountPrintLayer(
  urls: readonly string[],
  paper: PaperSize,
  landscape: boolean,
): PrintLayer {
  const rule = pageRule();
  const [short, long] = PAPER_MM[paper];
  const [width, height] = landscape ? [long, short] : [short, long];
  const root = document.createElement('div');
  root.id = 'print-root';
  root.style.setProperty('--sheet-w', `${width}mm`);
  // Fractional unit rounding can otherwise carry the last row onto another sheet.
  root.style.setProperty('--sheet-h', `calc(${height}mm - 0.4mm)`);
  const images = urls.map((url) => {
    const img = document.createElement('img');
    img.className = 'print-page';
    img.src = url;
    img.alt = '';
    root.appendChild(img);
    return img.decode();
  });
  document.body.appendChild(root);
  const setActive = (active: boolean): void => {
    root.toggleAttribute('data-print-active', active);
    if (active) rule.style.setProperty('size', `${width}mm ${height}mm`);
    else rule.style.removeProperty('size');
  };
  return {
    ready: Promise.all(images).then(() => undefined),
    setActive,
    remove: () => {
      setActive(false);
      root.remove();
    },
  };
}
