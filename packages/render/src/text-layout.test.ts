import { describe, expect, it } from 'vitest';
import { prepareText, readText } from './text-layout.js';

const bytes = (value: string) => new TextEncoder().encode(value);

describe('printable UTF-8', () => {
  it('recognizes a header split inside a UTF-8 character but rejects full malformed and binary input', () => {
    const sample = bytes('line with आ');
    expect(readText(sample.subarray(0, sample.length - 1), true)).toBe('line with ');
    expect(readText(sample.subarray(0, sample.length - 1))).toBeNull();
    expect(readText(bytes('text\u0000binary'))).toBeNull();
  });

  it('preserves source markup as text and enforces the page budget', () => {
    expect(prepareText(bytes('<script>fetch("/v1/health")</script>'), 1)).toEqual({
      type: 'pages',
      pages: [['<script>fetch("/v1/health")</script>']],
    });
    expect(prepareText(bytes('line\n'.repeat(60)), 1)).toEqual({ type: 'too-many-pages' });
  });

  it('formats delimited cells with quotes and preserves embedded line breaks', () => {
    const result = prepareText(bytes('name,note\n"John, Doe","one\ntwo"\n'), 1);
    expect(result.type).toBe('pages');
    if (result.type !== 'pages') return;
    expect(result.pages[0]?.[0]).toMatch(/^name\s+\| note/u);
    expect(result.pages[0]?.[1]).toMatch(/^John, Doe\s+\| one/u);
    expect(result.pages[0]?.[2]).toMatch(/^\s+\| two/u);
  });
});
