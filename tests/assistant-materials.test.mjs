import assert from 'node:assert/strict';
import test from 'node:test';
import { crc32 } from 'node:zlib';
import xlsx from '../server/vendor/sitc-materials/vendor/xlsx.full.min.cjs';
import { importAssistantMaterials, importAssistantDG } from '../server/assistant-materials.mjs';
import runtime from '../server/vendor/sitc-materials/runtime.cjs';

const profile = [
  ['POL', 'THLCH'], ['POD', 'CNXMN'], ['ETD', '12/11/2026'],
  ['Cargo Desc', 'PAPER BOXES'], ['Container Type & Quantity', '2x20GP'],
];
const lines = (fields = profile) => fields.map(pair => pair.join(': ')).join('\n');
const file = (name, bytes) => ({ name, base64: Buffer.from(bytes).toString('base64') });

function workbook(type, sheets = [profile]) {
  const book = xlsx.utils.book_new();
  sheets.forEach((rows, index) => xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet(rows), `Booking ${index + 1}`));
  return xlsx.write(book, { type: 'buffer', bookType: type });
}

function thaiForm(unNo, gross) {
  return file(unNo + '.xlsx', workbook('xlsx', [[
    ['SITC THAILAND DANGEROUS GOODS FORM'], ['DG Details'],
    ['UN No.', unNo, '', '', '', 'Total Gross mass (kgs)', gross + ' KG'],
    ['IMO Class', '9'], ['Proper Shipping Name', 'DEMO ' + unNo], ['Container No.'],
  ]]));
}

test('multiple Thai declarations follow the UN number of each source and keep weights per declaration', async () => {
  const { document } = await importAssistantMaterials({
    files: [thaiForm('0123', '300'), file('ticket.txt', lines([...profile, ['Gross Weight', '1000']])), thaiForm('0124', '700')],
  });
  assert.equal(document.fields.grossWeight, '1000');
  assert.equal(document.fields.commodity, 'PAPER BOXES');
  assert.deepEqual(document.cargo.dg.map(row => [row.unNo, row.grossWeight]), [['0123', '300'], ['0124', '700']]);
  assert.equal(document.evidence['cargo.dg.1.properShippingName'][0].source, '0124.xlsx');
  const result = await importAssistantMaterials({ files: [thaiForm('0124', '700')], supplementTo: document });
  assert.equal(result.document.cargo.dg[0].unNo, undefined);
  assert.equal(result.document.cargo.dg[1].unNo, '0124');
  assert.equal(result.document.evidence['cargo.dg.1.unNo'][0].source, '0124.xlsx');
  assert.equal(result.document.fields.grossWeight, '');
  await assert.rejects(importAssistantMaterials({ files: [thaiForm('9000', '200')], supplementTo: document }), /没有相同的 UN/);
  await assert.rejects(importAssistantMaterials({ files: [thaiForm('0123', '300'), thaiForm('0124', '700')] }), /对应/);
});

test('dedicated DG import accepts one matched Excel, preserves same-UN conflicts and never alters the source', async () => {
  const source = runtime.core.parseText('POL: THLCH\nPOD: CNXMN\nShipper: DEMO\nGross Weight: 1000', { region: 'TH' });
  source.cargo.dg = [{ unNo: '0124' }, { unNo: '0123', imoClass: '3' }];
  const excel = (pol, format = 'xlsx') => file('declaration.' + (format === 'biff8' ? 'xls' : 'xlsx'),
    workbook(format, [[['POL', pol], ['POD', 'CNXMN'], ['UN No.', 'IMO Class', 'Proper Shipping Name'],
      ['0123', '9', 'FIRST'], ['0124', '8', 'SECOND']]]));
  for (const format of ['xlsx', 'biff8']) {
    const { document, count } = await importAssistantDG(source, { files: [excel('THLCH', format)] });
    assert.equal(count, 2);
    assert.deepEqual(document.cargo.dg.map(row => row.properShippingName), ['SECOND', 'FIRST']);
    assert.equal(document.fields.grossWeight, '1000');
    assert.equal(document.conflicts.some(item => item.path === 'cargo.dg.1.imoClass'), true);
    assert.equal(source.cargo.dg[0].properShippingName, undefined);
  }
  await assert.rejects(importAssistantDG(source, { files: [excel('THBKK')] }), /不一致/);
  await assert.rejects(importAssistantDG(source, { files: [excel('THLCH'), excel('THBKK')] }), /一份/);
  await assert.rejects(importAssistantDG(source, { files: [file('test.txt', 'UN No.: 0123')] }), /Excel/);
});

function docx(rows) {
  const name = Buffer.from('word/document.xml');
  const body = rows.map(pair => `<w:p><w:r><w:t>${pair.join(': ').replaceAll('&', '&amp;')}</w:t></w:r></w:p>`).join('');
  const xml = Buffer.from(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`);
  const crc = crc32(xml);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50); local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(xml.length, 18); local.writeUInt32LE(xml.length, 22); local.writeUInt16LE(name.length, 26);
  const directory = Buffer.alloc(46);
  directory.writeUInt32LE(0x02014b50); directory.writeUInt32LE(crc, 16);
  directory.writeUInt32LE(xml.length, 20); directory.writeUInt32LE(xml.length, 24); directory.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(directory.length + name.length, 12); end.writeUInt32LE(local.length + name.length + xml.length, 16);
  return Buffer.concat([local, name, xml, directory, name, end]);
}

function pdf(text) {
  const stream = text.split('\n').filter(Boolean).map((line, index) =>
    `BT /F1 11 Tf 1 0 0 1 35 ${750 - index * 20} Tm (${line}) Tj ET`).join('\n');
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Count 1 /Kids [4 0 R] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`];
  let textFile = '%PDF-1.7\n';
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(textFile);
    textFile += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = Buffer.byteLength(textFile);
  textFile += `xref\n0 6\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(textFile);
}

test('one booking can merge a paste and aliased route in a file', async () => {
  const { document, fileNames } = await importAssistantMaterials({
    customerText: 'Shipper: DEMO EXPORT', region: 'MY', dateOrder: 'MDY',
    files: [file('booking.txt', lines()), file('supplement.txt', 'POL: LAEM CHABANG\nPOD: XIAMEN\nConsignee: DEMO IMPORT'),
      file('contact.docx', docx([['Notify Party', 'DEMO NOTIFY']]))],
  });
  assert.deepEqual(fileNames, ['booking.txt', 'supplement.txt', 'contact.docx']);
  assert.equal(document.region, 'MY_WEST');
  assert.equal(document.fields.shipper, 'DEMO EXPORT');
  assert.equal(document.fields.consignee, 'DEMO IMPORT');
  assert.equal(document.fields.notify, 'DEMO NOTIFY');
  assert.equal(document.fields.etd, '2026-12-11');
  assert.equal(document.containers[0].quantity, '2');
  assert.deepEqual(document.conflicts, []);
});

test('reads a single original Excel, DOCX or text PDF into the source document', async () => {
  const formats = [file('booking.xlsx', workbook('xlsx')), file('booking.xls', workbook('biff8')),
    file('booking.docx', docx(profile)), file('booking.pdf', pdf(lines()))];
  for (const source of formats) {
    const { document } = await importAssistantMaterials({ files: [source], dateOrder: 'MDY' });
    assert.equal(document.fields.pol, 'THLCH', source.name);
    assert.equal(document.fields.pod, 'CNXMN', source.name);
    assert.equal(document.fields.commodity, 'PAPER BOXES', source.name);
    assert.equal(document.containers[0].type, '20GP', source.name);
  }
});

test('explicit split import keeps sheets and separate customers apart and rejects orphan supplements atomically', async () => {
  const other = [['POL', 'THLCH'], ['POD', 'CNSHA'], ['Shipper', 'DEMO_TWO']];
  const source = file('mixed.xlsx', workbook('xlsx', [profile, other]));
  const result = await importAssistantMaterials({ separate: true, customerText: lines([['POL', 'THBKK'],
    ['POD', 'KRINC'], ['Shipper', 'DEMO_ONE']]), files: [source] });
  assert.deepEqual(result.tasks.map(item => item.document.fields.pod), ['KRINC', 'CNXMN', 'CNSHA']);
  assert.deepEqual(result.tasks.map(item => item.document.fields.shipper), ['DEMO_ONE', '', 'DEMO_TWO']);
  assert.deepEqual(result.tasks[1].fileNames, ['mixed.xlsx']);
  assert.equal(result.tasks[1].document.containers[0].type, '20GP');
  await assert.rejects(importAssistantMaterials({ separate: true, files: [source, file('supplement.txt', 'Shipper: DEMO')] }),
    error => error.code === 'incomplete-material-task' || error.code === 'unreadable-material');
});

test('rejects mismatched ports, two tickets in one sheet or file, and unrecognized imports', async () => {
  const other = [['POL', 'THLCH'], ['POD', 'CNSHA']];
  await assert.rejects(importAssistantMaterials({ customerText: lines(), files: [file('other.txt', lines(other))] }),
    { code: 'material-route-conflict' });
  await assert.rejects(importAssistantMaterials({ files: [file('combined.xlsx', workbook('xlsx', [profile, other]))] }),
    { code: 'multiple-material-bookings' });
  await assert.rejects(importAssistantMaterials({ customerText: `${lines()}\n\n${lines(other)}` }),
    { code: 'multiple-material-bookings' });
  await assert.rejects(importAssistantMaterials({ customerText: 'Please get back to me soon.' }),
    { code: 'unrecognized-material' });
  await assert.rejects(importAssistantMaterials({ files: [file('scan.pdf', pdf(''))] }), /OCR/);
});

test('equivalent customer date formats and complete vessel/voyage separators keep both sources without a false conflict', async () => {
  const merge = (day, voyage) => importAssistantMaterials({ dateOrder: 'DMY',
    customerText: 'POL: THLCH\nPOD: CNXMN\nETD: 2027-01-12\nVVL: SITC SAMPLE 0101N',
    files: [file('other.txt', 'ETD: ' + day + '\nVVL: sitc sample / ' + voyage)] });
  const same = await merge('12/01/2027', '0101n');
  assert.deepEqual(same.document.conflicts, []);
  assert.equal(same.document.fields.etd, '2027-01-12');
  assert.equal(same.document.evidence['fields.vessel'].length, 2);
  assert.match(same.document.evidence['fields.etdRaw'][1].raw, /12\/01\/2027/);
  const other = await merge('13/01/2027', '0101S');
  assert.ok(other.document.conflicts.some(issue => issue.path === 'fields.vessel'));
  assert.ok(other.document.conflicts.some(issue => issue.path === 'fields.etd'));
});

test('preserves conflicts, and rejects malformed file input and oversized paste', async () => {
  const result = await importAssistantMaterials({ customerText: lines(), files: [file('conflict.txt', 'POL: THLCH\nPOD: CNXMN\nCargo Desc: TEXTILES')] });
  assert.equal(result.document.conflicts.find(item => item.path === 'fields.commodity').next, 'TEXTILES');
  assert.equal(result.warnings.some(item => item.code === 'MATERIAL_CONFLICT'), true);
  await assert.rejects(importAssistantMaterials({ files: [{ name: 'bad.txt', base64: '////bad%$' }] }),
    { code: 'invalid-material-bytes' });
  await assert.rejects(importAssistantMaterials({ customerText: 'X'.repeat(10001) }), { status: 413 });
});
