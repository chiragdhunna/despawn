import { strToU8, zipSync } from 'fflate';

const CONTENT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const OFFICE_RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const SHEET = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

function packageXml(parts: Record<string, string>): Uint8Array {
  return zipSync(
    Object.fromEntries(Object.entries(parts).map(([path, xml]) => [path, strToU8(xml)])),
  );
}

export function wordFixture(extra: Record<string, string> = {}): Uint8Array {
  return packageXml({
    '[Content_Types].xml': `<Types xmlns="${CONTENT}"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    'word/document.xml': `<w:document xmlns:w="${WORD}"><w:body><w:p><w:r><w:t>Paper invoice</w:t></w:r><w:del><w:r><w:delText>DELETED</w:delText></w:r></w:del></w:p><w:p><w:r><w:t>Sample address</w:t></w:r></w:p></w:body></w:document>`,
    ...extra,
  });
}

export function workbookFixture(): Uint8Array {
  return packageXml({
    '[Content_Types].xml': `<Types xmlns="${CONTENT}"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`,
    'xl/workbook.xml': `<workbook xmlns="${SHEET}" xmlns:r="${OFFICE_RELS}"><sheets><sheet name="Visible items" r:id="rId2"/><sheet name="Hidden sheet" r:id="rId1" state="hidden"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${OFFICE_RELS}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${OFFICE_RELS}/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`,
    'xl/sharedStrings.xml': `<sst xmlns="${SHEET}"><si><t>Office supplies</t></si></sst>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${SHEET}"><sheetData><row><c r="A1" t="inlineStr"><is><t>HIDDEN SHEET</t></is></c></row></sheetData></worksheet>`,
    'xl/worksheets/sheet2.xml': `<worksheet xmlns="${SHEET}"><cols><col min="2" max="2" hidden="1"/></cols><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>HIDDEN COLUMN</t></is></c><c r="C1"><f>20+3</f><v>23</v></c></row><row hidden="true"><c r="A2" t="inlineStr"><is><t>HIDDEN ROW</t></is></c></row></sheetData></worksheet>`,
  });
}
