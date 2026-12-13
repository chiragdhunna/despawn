import { describe, expect, it } from 'vitest';
import { wordFixture, workbookFixture } from './office-fixtures.js';
import { renderOffice } from './office-layout.js';

describe('Office raster source layout', () => {
  it('reads a Word body without revision deletions or external content', () => {
    expect(renderOffice(wordFixture(), 50)).toEqual({
      type: 'docx',
      pages: [['Paper invoice', 'Sample address']],
    });
  });

  it('uses visible workbook values and discards hidden rows, columns, and sheets', () => {
    const result = renderOffice(workbookFixture(), 50);
    expect(result.type).toBe('xlsx');
    const content = result.pages.flat().join('\n');
    expect(content).toContain('Visible items');
    expect(content).toContain('Office supplies');
    expect(content).toContain('| 23');
    expect(content).not.toMatch(/hidden|20\+3/iu);
  });

  it('rejects DTDs and Office parts over the extraction budget', () => {
    expect(() =>
      renderOffice(wordFixture({ 'word/document.xml': '<!DOCTYPE document><document/>' }), 50),
    ).toThrow('UNSUPPORTED');
    expect(() =>
      renderOffice(
        wordFixture({ 'word/document.xml': `<document>${' '.repeat(4 * 1024 * 1024)}</document>` }),
        50,
      ),
    ).toThrow('UNSUPPORTED');
  });
});
