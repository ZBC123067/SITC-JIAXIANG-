import assert from 'node:assert/strict';
import test from 'node:test';
import xlsx from '../server/vendor/sitc-materials/vendor/xlsx.full.min.cjs';
import { editCargo, reviewCargo, reviewIssues, saveEvidence } from '../server/assistant-cargo.mjs';
import { importAssistantDG, importAssistantMaterials } from '../server/assistant-materials.mjs';
import runtime from '../server/vendor/sitc-materials/runtime.cjs';
import { letter } from './helpers/sitc-site.mjs';

// Every letter here is made up. letter() is a complete one: 1x40HC, 12000 KGS and 100 cartons of plastic toys.
const { core } = runtime;
const read = async (changes, more = '') => (await importAssistantMaterials({ customerText: letter(changes) + more })).document;
const boxes = document => document.containers.map(row => [row.type, row.quantity]);
const questions = document => document.conflicts.map(({ path, previous, next, source }) => [path, previous, next, source]);
const unused = document => (document.evidence.unused || []).map(row => row.raw);
const route = { vessel: 'SITC SHUNDE 2701N', etd: '2027-01-08' };
const issue = (document, code) => reviewIssues(document, route).find(item => item.code === code);

function file(name, cells, type = 'xlsx') {
  const book = xlsx.utils.book_new(), sheet = xlsx.utils.aoa_to_sheet(cells);
  xlsx.utils.book_append_sheet(book, sheet, 'Booking');
  return { name, base64: xlsx.write(book, { type: 'base64', bookType: type }) };
}

test('asks which number is meant when a dot stands before three digits', async () => {
  for (const [written, container, filled, other] of [
    ['18.000 KGS', '1x40HC', '18000', '18'], ['36.500', '2x40HC', '36500', '36.5'],
    ['18.125 KGS', '1x20GP', '18125', '18.125'], ['950.000 KGS', '1x40HC', '950', '950000'],
  ]) {
    const document = await read({ 'Gross Weight': written, 'Container Type & Quantity': container });
    assert.equal(document.fields.grossWeight, filled, written);
    assert.deepEqual(questions(document), [['fields.grossWeight', filled, other, 'number-format']], written);
    const { message, messageEn, level } = issue(document, 'conflict');
    assert.equal(level, 'error');
    assert.match(message, new RegExp(`总毛重 KG：原文「${written}」可能是 ${filled}，也可能是 ${other}。现按 ${filled} 填写`));
    assert.match(messageEn, new RegExp(`“${written}” can mean ${filled} or ${other}`));
    // The person who checked the original decides, whichever of the two it is.
    saveEvidence(document, 'fields.grossWeight', filled);
    assert.equal(issue(document, 'conflict'), undefined);
  }
  const both = await read({ 'Gross Weight': '18.000 KGS', 'Net Weight': '17.500 KGS', 'Package Count': '1.000 CTNS' });
  assert.deepEqual(questions(both).map(row => row.slice(0, 3)).sort(), [
    ['fields.grossWeight', '18000', '18'], ['fields.netWeight', '17500', '17.5'], ['fields.packages', '1000', '1']]);
  // Beside a weight written with a comma, the dot is a decimal point.
  assert.deepEqual(questions(await read({ 'Gross Weight': '18,000 KGS', 'Package Count': '100.000 CTNS' })),
    [['fields.packages', '100', '100000', 'number-format']]);
});

test('reads every other way to write a number without a question', async () => {
  for (const [label, written, key, value] of [
    ['Gross Weight', '18,000 KGS', 'grossWeight', '18000'], ['Gross Weight', '18,000.000 KGS', 'grossWeight', '18000'],
    ['Gross Weight', '18000.000', 'grossWeight', '18000'], ['Gross Weight', '18.000,50 KGS', 'grossWeight', '18000.5'],
    ['Gross Weight', '18000,5 KGS', 'grossWeight', '18000.5'], ['Net Weight', '0.500 KGS', 'netWeight', '0.5'],
    ['Volume', '25.000 CBM', 'volume', '25'], ['Volume', '25,5', 'volume', '25.5'],
    ['Package Count', '1.250 CTNS', 'packages', '1250'], ['Package Count', '1,250 CTNS', 'packages', '1250'],
    ['Package Count', '100 DRUMS', 'packages', '100'], ['Package Count', '20 WOODEN CASES', 'packages', '20'],
  ]) {
    const document = await read({ [label]: written });
    assert.equal(document.fields[key], value, written);
    assert.deepEqual(questions(document), [], written);
  }
  const heavy = await read({ 'Gross Weight': '1.234.500 KGS', 'Container Type & Quantity': '50x40HC' });
  assert.deepEqual([heavy.fields.grossWeight, questions(heavy)], ['1234500', []]);
  // Another unit stays as it is written, and the person hears what to enter.
  for (const [label, written, name, ask, nameEn, askEn] of [
    ['Gross Weight', '1800,500 KGS', '总毛重 KG', '请换算成公斤，只填数字', 'Gross weight (kg)', 'Enter the kilograms as a plain number'],
    ['Net Weight', '18 T', '总净重 KG', '请换算成公斤，只填数字', 'Net weight (kg)', 'Enter the kilograms as a plain number'],
    ['Volume', '900 CFT', '总体积 CBM', '请换算成立方米，只填数字', 'Volume (m³)', 'Enter the cubic metres as a plain number'],
    ['Package Count', '500箱', '件数', '请只填整数', 'Package count', 'Enter the whole number only'],
  ]) {
    const { message, messageEn } = issue(await read({ [label]: written }), 'number');
    assert.ok(message.endsWith(`${name}：现为「${written}」，${ask}。`), message);
    assert.equal(messageEn, `${nameEn}: “${written}” is filled in. ${askEn}.`);
  }
});

test('takes the packaging from the unit of the package count when the letter does not name it', async () => {
  const none = { 'Package Type': '', 'Package Description': '', 'Package Count': '' };
  const packaging = async (changes, more = '') => {
    const { fields, conflicts } = await read({ ...none, ...changes }, more);
    return [fields.packages, fields.packageType, fields.packageDesc, conflicts.length];
  };
  for (const [line, ...expected] of [
    ['Package Count: 1,250 CTNS', '1250', 'CTNS', 'CARTON'], ['PACKAGES: 20 PALLETS', '20', 'PALT', 'PALLET'],
    ['QUANTITY: 500 BAGS', '500', 'BAGS', 'BAG'], ['100 DRUMS / 18000 KGS / 25 CBM', '100', 'DRUM', 'DRUM'],
  ]) {
    const [count, type, description, asked] = await packaging({ 'Gross Weight': '', Volume: '' }, '\n\n' + line + (line.includes('/') ? '' : '\nGross Weight: 18000'));
    assert.deepEqual([count, type, asked], [expected[0], expected[1], 0], line);
    assert.match(description, new RegExp('^' + expected[2]), line);
  }
  // A plain figure or a word that SITC does not list leaves the packaging open.
  assert.deepEqual(await packaging({ 'Package Count': '100' }), ['100', '', '', 0]);
  assert.deepEqual((await packaging({ 'Package Count': '100件' })).slice(0, 2), ['100', '']);
  // The packaging that the letter names counts, and a contradiction is still pointed out.
  const named = await read({ 'Package Type': 'PALLETS', 'Package Count': '500 CTNS' });
  assert.equal(named.fields.packageType, 'PALT');
  assert.match(issue(named, 'package-conflict').message, /件数原文单位 CTNS 与包装类型 PALT 冲突/);
});

test('reads the numbers of a dangerous goods declaration by the same rules', async () => {
  const text = letter({ 'Gross Weight': '18,000 KGS', Volume: '' }) + `\nUN NO: 1263\nCLASS: 3\nGross Weight: 17.500 KGS\nNet Weight: 16,5 KGS\nPackage Count: 1.250`;
  const { document } = await importAssistantMaterials({ customerText: text });
  const [row] = document.cargo.dg;
  assert.deepEqual([row.grossWeight, row.netWeight, row.quantity], ['17500', '16.5', '1250']);
  assert.deepEqual(questions(document), [['cargo.dg.0.grossWeight', '17500', '17.5', 'number-format']]);
  assert.match(issue(document, 'conflict').message, /危险品第 1 行 · 毛重 \(KG\)：原文「17\.500 KGS」/);

  const base = core.parseText('POL: THLCH\nPOD: CNXMN\nUN NO: 1263\nGross Weight: 20000', { region: 'TH' });
  delete base.cargo.dg[0].grossWeight;
  const sheet = weight => file('declaration.xlsx', [['UN No.', 'IMO Class', 'Gross Weight', 'Proper Shipping Name'],
    ['1263', '3', weight, 'PAINT']]);
  const written = await importAssistantDG(base, { files: [sheet('17.500')] });
  assert.deepEqual(questions(written.document).map(item => item[0]), ['cargo.dg.0.grossWeight']);
  // A number cell holds the value itself, however many decimals it shows.
  const cell = await importAssistantDG(base, { files: [sheet({ t: 'n', v: 17.5, z: '0.000' })] });
  assert.deepEqual([cell.document.cargo.dg[0].grossWeight, questions(cell.document)], ['17.5', []]);
});

test('asks about the same figures on a declaration form, on a special container form and in an edited declaration', async () => {
  const form = (unNo, gross) => [['SITC THAILAND DANGEROUS GOODS FORM'], ['DG Details'], ['BOOKING NO.: DEMO1234'],
    ['UN No.', unNo, '', '', '', 'Total Gross mass (kgs)', gross], ['IMO Class', '3'], ['Proper Shipping Name', 'DEMO ' + unNo], ['Container No.']];
  const goods = document => questions(document).filter(row => row[0].startsWith('cargo.'));
  for (const [gross, expected] of [['17.500', [['cargo.dg.0.grossWeight', '17500', '17.5', 'number-format']]],
    ['17,500', []], [{ t: 'n', v: 17.5, z: '0.000' }, []], [{ t: 'n', v: 17500, z: '#,##0' }, []]]) {
    const { document } = await importAssistantMaterials({ customerText: letter({ 'Gross Weight': '' }), files: [file('form.xlsx', form('1263', gross))] });
    assert.deepEqual(goods(document), expected, JSON.stringify(gross));
  }
  // Two forms of one booking in one workbook. Each figure keeps the question of its own declaration.
  const book = xlsx.utils.book_new();
  for (const [unNo, gross] of [['1263', '9,500'], ['1866', '8.250']]) xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet(form(unNo, gross)), unNo);
  const both = await importAssistantMaterials({ customerText: letter(), files: [{ name: 'forms.xlsx', base64: xlsx.write(book, { type: 'base64', bookType: 'xlsx' }) }] });
  assert.deepEqual(both.document.cargo.dg.map(row => [row.unNo, row.grossWeight]), [['1263', '9500'], ['1866', '8250']]);
  assert.deepEqual(goods(both.document), [['cargo.dg.1.grossWeight', '8250', '8.25', 'number-format']]);

  const { CFB } = xlsx, zip = CFB.utils.cfb_new({ fileType: 'zip' });
  const cellsOf = row => row.map(text => `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`).join('');
  const table = [['Container No.', 'Gross weight', 'L*W*H (cm)', 'O/H (cm)', 'O/L Fore (cm)', 'O/L After (cm)', 'O/W Right (cm)', 'O/W Left (cm)'],
    ['TCLU1234567', '21.500 KGS', '590 x 1.235 x 300', '45', '', '', '', '']];
  CFB.utils.cfb_add(zip, '/word/document.xml', Buffer.from(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
    <w:p><w:r><w:t>Letter of Indemnity</w:t></w:r></w:p><w:tbl>${table.map(row => `<w:tr>${cellsOf(row)}</w:tr>`).join('')}</w:tbl></w:body></w:document>`));
  const indemnity = { name: 'indemnity.docx', base64: Buffer.from(CFB.write(zip, { type: 'buffer', fileType: 'zip' })).toString('base64') };
  const { document } = await importAssistantMaterials({ customerText: letter({ 'Container Type & Quantity': '1x40FR' }), files: [indemnity] });
  const [box] = document.cargo.special;
  assert.deepEqual([box.containerNo, box.grossWeight, box.length, box.width, box.overHeight], ['TCLU1234567', '21500', '590', '1235', '45']);
  assert.deepEqual(goods(document), [['cargo.special.0.grossWeight', '21500', '21.5', 'number-format'], ['cargo.special.0.width', '1235', '1.235', 'number-format']]);

  // Typed on the review page, the figure is as open as in a letter. An untouched one is not asked about again.
  const edited = await read({}, '\nUN NO: 1263\nCLASS: 3\nGross Weight: 17500'), cargo = reviewCargo(edited);
  cargo.groups.dg.rows[0].grossWeight = '16.250';
  editCargo(edited, cargo, value => value, []);
  assert.deepEqual(goods(edited).map(row => [row[0], row[3]]), [['cargo.dg.0.grossWeight', 'number-format']]);
  editCargo(edited, reviewCargo(edited), value => value, ['cargo.dg.0.grossWeight']);
  assert.deepEqual(goods(edited), []);
  editCargo(edited, reviewCargo(edited), value => value, []);
  assert.deepEqual(goods(edited), []);
});

test('takes a figure that another source of the booking writes clearly', async () => {
  const same = { customerText: letter({ 'Gross Weight': '18.000 KGS' }) };
  for (const weight of ['18,000 KGS', '18000']) {
    const { document } = await importAssistantMaterials({ ...same, files: [file('letter.xlsx', [['POL', 'LAEM CHABANG'], ['POD', 'SHANGHAI'], ['Gross Weight', weight]])] });
    assert.deepEqual([document.fields.grossWeight, questions(document)], ['18000', []], weight);
  }
  const twice = await read({}, '\nGross Weight: 12.000 KGS');
  assert.deepEqual([twice.fields.grossWeight, questions(twice)], ['12000', []]);
  // Two different figures stay a conflict, and the open one is shown as written.
  const other = await read({}, '\nGross Weight: 13.000 KGS');
  assert.deepEqual(questions(other).map(row => row.slice(0, 3)), [['fields.grossWeight', '12000', '13.000 KGS']]);
});

test('asks about a gross weight that no container can have', async () => {
  for (const [weight, container, average] of [['18 KGS', '1x40HC', '18'], ['180000 KGS', '1x40HC', '180000'],
    ['150000 KGS', '1x40HC / 2x20GP', '50000'], ['120000', '2x40FR', '60000']]) {
    const document = await read({ 'Gross Weight': weight, 'Container Type & Quantity': container });
    assert.deepEqual(questions(document).map(row => [row[0], row[3]]), [['fields.grossWeight', 'weight-per-box']], weight);
    assert.match(issue(document, 'conflict').message, new RegExp(`平均每箱 ${average} kg`));
  }
  for (const [weight, container] of [['150 KGS', '1x20GP'], ['28,500 KGS', '1x20GP'], ['90000', '2x40FR'], ['18 KGS', '1x40']]) {
    assert.deepEqual(questions(await read({ 'Gross Weight': weight, 'Container Type & Quantity': container })), [], weight);
  }
  // One cell with type and quantity is split after the letter was read.
  const { document } = await importAssistantMaterials({ files: [file('letter.xlsx', [['POL', 'THLCH'], ['POD', 'CNSHA'],
    ['Container Type', '1 X 40HQ'], ['Gross Weight', '18']])] });
  assert.deepEqual([boxes(document), questions(document).map(row => row[3])], [[['40HC', '1']], ['weight-per-box']]);
  // Once a person has decided, later material does not ask again.
  saveEvidence(document, 'fields.grossWeight', '18');
  const merged = core.mergeDocument(document, core.parseText('Consignee: DEMO IMPORT', { region: 'TH' }));
  assert.equal(merged.conflicts.length, 0);
});

test('takes UN numbers from any line of the letter as dangerous goods', async () => {
  const rows = document => document.cargo.dg.map(row => [row.unNo, row.imoClass, row.packageGroup]);
  for (const [changes, expected] of [
    [{ Commodity: 'PAINT UN1263 CLASS 3 PG III' }, [['1263', '3', 'III']]],
    [{ Commodity: 'LITHIUM ION BATTERIES, UN3480' }, [['3480', '', '']]],
    [{ Commodity: '油漆 危险品 3类 UN1263' }, [['1263', '3', '']]],
    [{ Remark: 'CONTAINS UN 1263 CLASS 3 AND UN NO. 3082 CLASS 9 PKG GROUP III' }, [['1263', '3', ''], ['3082', '9', 'III']]],
    [{ Commodity: 'PAINT', Remark: 'UN1263, UN1263 IMO CLASS 3' }, [['1263', '3', '']]],
  ]) {
    const document = await read(changes);
    assert.equal(document.cargo.type, 'DG', JSON.stringify(changes));
    assert.deepEqual(rows(document), expected);
    assert.deepEqual(document.conflicts, []);
    // Weights further down still belong to the whole booking.
    assert.equal(document.fields.grossWeight, '12000');
    assert.ok(reviewIssues(document, route).some(item => item.path === 'cargo.dg.0.properShippingName' && item.code === 'required'));
  }
  const listed = await read({ Commodity: 'PAINT UN1263' }, '\nUN NO: 1263\nCLASS: 3\nUN NO: 1866\nCLASS: 3');
  assert.deepEqual(rows(listed).map(row => row[0]), ['1263', '1866']);
  // The letter calls the cargo general cargo and names a UN number: a person decides.
  const dry = await read({ Commodity: 'PAINT UN1263' }, '\nCargo Type: DRY');
  assert.deepEqual(questions(dry), [['cargo.type', 'DRY', 'DG', 'cargo-classification']]);
  for (const text of ['1x20GP DG', '1x20GP (DG CLASS 3)']) {
    const boxed = await read({ 'Container Type & Quantity': text });
    assert.deepEqual([boxed.cargo.type, boxes(boxed)], ['DG', [['20GP', '1']]], text);
  }
  assert.equal((await read({}, '\nDG CARGO')).cargo.type, 'DG');
});

test('asks a person when the letter speaks of dangerous goods and the cargo is general cargo', async () => {
  for (const [changes, more, quoted] of [
    [{ Remark: 'DANGEROUS GOODS CLASS 3' }, '', 'DANGEROUS GOODS CLASS 3'], [{ Commodity: 'RESIN SOLUTION CLASS 3' }, '', 'RESIN SOLUTION CLASS 3'],
    [{ Commodity: '锂电池，9类危险品' }, '', '锂电池，9类危险品'], [{ Remark: 'HAZARDOUS CARGO, MSDS ATTACHED' }, '', 'HAZARDOUS CARGO, MSDS ATTACHED'],
    [{ Remark: 'UN3480 NON-DG AS PER SP188' }, '', 'UN3480 NON-DG AS PER SP188'], [{ Remark: 'IMO 5.1' }, '', 'IMO 5.1'],
    [{}, '\nTHIS IS A SEMI-HAZ SHIPMENT', 'THIS IS A SEMI-HAZ SHIPMENT'], [{}, '\nDG: YES', 'DG: YES'], [{}, '\n危险品：是', '危险品：是'],
    [{ Consignee: 'SHANGHAI TRADING LTD\nPAINT UN1263' }, '', 'PAINT UN1263'],
  ]) {
    const document = await read(changes, more);
    assert.equal(document.cargo.type, 'DRY', quoted);
    assert.deepEqual(questions(document), [['cargo.type', 'DRY', 'DG', 'cargo-words']], quoted);
    const { message, path } = issue(document, 'conflict');
    assert.equal(path, 'cargo.type');
    assert.ok(message.includes(`「${quoted}」`), message);
    assert.match(message, /货物属性现为普货/);
  }
  const answered = await read({ Remark: 'DANGEROUS GOODS CLASS 3' });
  const cargo = reviewCargo(answered);
  editCargo(answered, cargo, value => value, []);
  assert.equal(answered.conflicts.length, 1);
  editCargo(answered, cargo, value => value, ['cargo.type']);
  assert.deepEqual([answered.conflicts, answered.cargo.type], [[], 'DRY']);
  const changed = await read({ Remark: 'DANGEROUS GOODS CLASS 3' });
  const form = reviewCargo(changed);
  form.groups.dg.enabled = true;
  editCargo(changed, { ...form, type: 'DG' }, value => value, []);
  assert.deepEqual([changed.conflicts, changed.cargo.type], [[], 'DG']);
});

test('does not take other words for dangerous goods', async () => {
  for (const [changes, more = ''] of [
    [{ Remark: 'NON-DG CARGO' }], [{ Remark: 'NOT DANGEROUS GOODS' }], [{ Remark: 'NO DANGEROUS GOODS INSIDE' }], [{}, '\nDG: NO'], [{}, '\nDangerous Goods: N/A'],
    [{}, '\nDangerous Goods:'], [{ Commodity: '塑料玩具，非危险品' }], [{ Remark: '不含危险品' }], [{ Remark: '本票不是危险品' }], [{}, '\n货类：非危险品\n危险品请附 MSDS'],
    [{ Commodity: 'DIESEL GENERATOR, DG SET 500KVA' }], [{ Commodity: 'FLANGE CLASS 150' }], [{ Commodity: 'BOLT CLASS 8.8' }], [{ Commodity: 'BOLT CLASS 5.6' }],
    [{ Commodity: 'FIRST CLASS PAPER' }], [{ Shipper: 'DG TRADING CO LTD' }], [{ Consignee: 'HAZMAT SUPPLY LTD\nCLASS 3 ROAD' }], [{}, '\nDRY / DG / REEFER'],
    [{ Remark: 'VESSEL IMO 9123456' }], [{ Remark: '□ DG  ☑ DRY' }],
  ]) {
    const document = await read(changes, more);
    assert.deepEqual([document.cargo.type, questions(document), document.cargo.dg.length], ['DRY', [], 0], JSON.stringify([changes, more]));
  }
});

test('keeps shipper-owned and garment containers apart from ordinary ones', async () => {
  for (const text of ['1x40HC(SOC)', '1x40HC SOC', 'SOC 1x40HC', '1x40HC SHIPPER OWNED', "1x40HC, SHIPPER'S OWN", '1x40HC 自备箱', '1 x 40\'HC (S.O.C.)']) {
    const document = await read({ 'Container Type & Quantity': text });
    assert.deepEqual([boxes(document), document.cargo.sections.soc], [[['40HC', '1']], true], text);
    assert.ok(reviewIssues(document, route).some(item => item.path === 'cargo.soc.0.direction' && item.code === 'required'), text);
    assert.deepEqual(unused(document), [], text);
  }
  for (const [changes, more = ''] of [[{ Remark: 'SHIPPER OWNED CONTAINER' }], [{}, '\n客户自备箱'], [{}, '\nCOC/SOC: SOC'], [{}, '\nSOC CONTAINER']]) {
    assert.equal((await read(changes, more)).cargo.sections.soc, true, JSON.stringify([changes, more]));
  }
  for (const [changes, more = ''] of [[{ 'Container Type & Quantity': '1x40HC NON-SOC' }], [{ 'Container Type & Quantity': '1x40HC COC' }],
    [{ Commodity: 'SOC CHIPS' }], [{ POD: 'SOC TRANG' }], [{}, '\nSOC: NO'], [{}, '\nCOC/SOC: COC'], [{ Shipper: 'SOC CONTAINER LTD' }]]) {
    assert.notEqual((await read(changes, more)).cargo.sections.soc, true, JSON.stringify([changes, more]));
  }
  for (const text of ['1x40HC GOH', '1x40HC 挂衣箱', '1x40HC (HANGING GARMENT)']) {
    assert.equal((await read({ 'Container Type & Quantity': text })).cargo.sections.hanging, true, text);
  }
});

test('reminds of words that do not fit the containers', async () => {
  for (const [changes, code, quoted] of [
    [{ 'Container Type & Quantity': '1x40OT', Remark: 'OVER HEIGHT 50CM' }, 'oversize-words', 'OVER HEIGHT 50CM'],
    [{ Commodity: '机器设备，超宽' }, 'oversize-words', '机器设备，超宽'],
    [{ Commodity: 'FROZEN SHRIMP' }, 'reefer-words', 'FROZEN SHRIMP'], [{ Remark: 'KEEP AT -18 C' }, 'reefer-words', 'KEEP AT -18 C'],
    [{ Commodity: '冷冻虾仁' }, 'reefer-words', '冷冻虾仁'],
  ]) {
    const document = await read(changes);
    const reminder = issue(document, code);
    assert.equal(reminder?.level, 'warning', quoted);
    assert.ok(reminder.message.includes(`「${quoted}」`), reminder.message);
    assert.deepEqual(questions(document), [], quoted);
  }
  for (const changes of [{ 'Container Type & Quantity': '1x40RF', Commodity: 'FROZEN SHRIMP' }, { Commodity: 'PLASTIC TOYS, NOT OVERSIZE' },
    { 'Container Type & Quantity': '1x40HC NOR', Remark: 'KEEP FROZEN' }, { Commodity: 'REFRIGERATOR' }, { Remark: 'KEEP DRY' }]) {
    const document = await read(changes);
    assert.ok(!issue(document, 'oversize-words') && !issue(document, 'reefer-words'), JSON.stringify(changes));
  }
});

test('reads the ways in which letters write a departure date', () => {
  const day = (value, today = '2026-12-28', order = 'AUTO') => core.dateValue(value, order, today);
  for (const value of ['2027-01-08', '2027-1-8', '2027/1/8', '20270108', '8-Jan-27', '08-JAN-2027', '08JAN27', '08JAN2027', '8 Jan', '8th Jan 2027',
    'Jan 8', 'Jan 8, 2027', 'January 8th, 2027', '2027年1月8日', '2027年1月8号', '27年1月8日', '1月8日', '1月8号', '1 月 8 日（周五）', 'Fri, 8 Jan 2027', '8 Jan 2027 (FRI)',
    '2027-01-08 12:00:00', '2027/1/8 0:00', '27/01/08', '8 January 2027', '8/Jan/27', '8.Jan.27', '2027.01.08']) {
    assert.equal(day(value), '2027-01-08', value);
  }
  assert.equal(day('15/01/27'), '2027-01-15');
  assert.equal(day('01/15/27'), '2027-01-15');
  assert.equal(day('15/1'), '2027-01-15');
  assert.equal(day('1/15'), '2027-01-15');
  assert.equal(day('30 Dec'), '2026-12-30');
  assert.equal(day('28 Dec', '2027-01-05'), '2026-12-28');
  assert.equal(day('08/01/27', '2026-12-28', 'DMY'), '2027-01-08');
  assert.equal(day('01/08/27', '2026-12-28', 'MDY'), '2027-01-08');
  // Not one certain day: the person who books looks at the letter.
  for (const value of ['08/01/27', '08/01/2027', '01/08', '8/1', 'Jan-27', 'WK2', 'early January', '1月上旬', '31 Feb', '2027年13月8日', '8-15 Jan', '1/8 or 1/15', '08-Jan-99']) {
    assert.equal(day(value), '', value);
  }
  const document = core.parseText('POL: THLCH\nPOD: CNSHA\nETD: 08/01/27', { region: 'TH', today: '2026-12-28' });
  assert.deepEqual([document.fields.etd, document.fields.etdRaw], ['', '08/01/27']);
  assert.equal(core.validate(document).find(item => item.path === 'fields.etd').code, 'ambiguous-date');
});

test('reads the ways in which letters write containers', async () => {
  for (const [text, expected] of [
    ['1x40HC', [['40HC', '1']]], ["1X40'HC", [['40HC', '1']]], ['1 x 40 HC', [['40HC', '1']]], ["2 x 40' HQ", [['40HC', '2']]], ['1 X 40FT HC', [['40HC', '1']]],
    ['40HQ x 3', [['40HC', '3']]], ['40HQ*2 20GP*1', [['40HC', '2'], ['20GP', '1']]], ["40'HQ X 2, 20'GP X 1", [['40HC', '2'], ['20GP', '1']]],
    ['TWO 40HQ', [['40HC', '2']]], ["2 (TWO) X 40'HC", [['40HC', '2']]], ['TWO (2) X 40HC', [['40HC', '2']]], ['2 UNITS 40HC', [['40HC', '2']]],
    ['3 X 20 DRY', [['20GP', '3']]], ["2 x 20' DC", [['20GP', '2']]], ['2个40HQ', [['40HC', '2']]], ['1个40高柜', [['40HC', '1']]], ['2 x 20尺普柜', [['20GP', '2']]],
    ['1x40HC + 2x20GP', [['40HC', '1'], ['20GP', '2']]], ['1 X 40HC X 18 TONS', [['40HC', '1']]],
  ]) {
    assert.deepEqual(boxes(await read({ 'Container Type & Quantity': text })), expected, text);
  }
  // The same notations count on a line of their own, but not inside other text.
  for (const [line, expected] of [["1 x 40' HC", [['40HC', '1']]], ['40HQ x 3', [['40HC', '3']]], ["PLS BOOK 2 X 40'HC", [['40HC', '2']]],
    ['CUTTING DISC 100 X 20 DC', []], ['40HC X 18 TONS', []], ['ROLLS 40 X 200 PCS', []]]) {
    assert.deepEqual(boxes(await read({ 'Container Type & Quantity': '' }, '\n\n' + line)), expected, line);
  }
  // "Container" beside the booked containers repeats them. It is another way to write the row when it stands alone.
  assert.deepEqual(boxes(await read({}, '\nContainer: 1x40HC')), [['40HC', '1']]);
  assert.deepEqual(boxes(await read({ 'Container Type & Quantity': '' }, '\nContainer: 1x40HC, 1x20GP')), [['40HC', '1'], ['20GP', '1']]);
  assert.deepEqual(boxes(await read({ 'Container Type & Quantity': '' }, "\nContainer Type: 40'HQ\nQTY: 2")), [['40HC', '2']]);
  for (const text of ['1x40', '1x40RH']) {
    const document = await read({ 'Container Type & Quantity': text });
    assert.ok(reviewIssues(document, route).some(item => item.level === 'error' && item.path.startsWith('containers')), text);
  }
  const { document } = await importAssistantMaterials({ files: [file('letter.xlsx', [['POL', 'THLCH'], ['POD', 'CNSHA'],
    ['Container Type', 'QTY'], ["40'HC", 1], ['20 GP', 2]])] });
  assert.deepEqual(boxes(document), [['40HC', '1'], ['20GP', '2']]);
});

test('knows the usual names of the fields', async () => {
  for (const [without, line, key, value] of [
    ['Package Count', 'PACKAGES: 100 CTNS', 'packages', '100'], ['Package Count', 'NO OF PKGS: 100', 'packages', '100'], ['Package Count', '总件数：100', 'packages', '100'],
    ['Gross Weight', 'WEIGHT: 18,000 KGS', 'grossWeight', '18000'], ['Gross Weight', 'TOTAL GROSS WEIGHT: 18000', 'grossWeight', '18000'], ['Gross Weight', '总毛重：18000 公斤', 'grossWeight', '18000'],
    ['Volume', 'MEASUREMENT: 25.5 CBM', 'volume', '25.5'], ['Volume', '体积：25.5', 'volume', '25.5'], ['Volume', 'TOTAL CBM: 25.5', 'volume', '25.5'],
    ['Commodity', 'DESCRIPTION OF GOODS: PLASTIC TOYS', 'commodity', 'PLASTIC TOYS'], ['Commodity', '货名：塑料玩具', 'commodity', '塑料玩具'],
    ['Pay Type', 'PAYMENT: FREIGHT COLLECT', 'payType', 'CC'], ['Pay Type', 'PAYMENT TERMS: FREIGHT PREPAID', 'payType', 'PP'], ['Pay Type', 'FREIGHT: PREPAID', 'payType', 'PP'],
    ['Pay Type', 'OCEAN FREIGHT: COLLECT', 'payType', 'CC'], ['Pay Type', 'O/F: PP', 'payType', 'PP'], ['Pay Type', '运费：到付', 'payType', 'CC'], ['Pay Type', '海运费预付', 'payType', 'PP'],
    ['Pay Type', 'FREIGHT COLLECT', 'payType', 'CC'], ['Pay Type', '到付', 'payType', 'CC'],
  ]) {
    const document = await read({ [without]: '' }, '\n' + line);
    assert.equal(document.fields[key], value, line);
    assert.deepEqual([questions(document), unused(document)], [[], []], line);
  }
  // Packages, weight and volume on one line.
  for (const line of ['500 CTNS / 18000 KGS / 25 CBM', 'TOTAL: 500CTNS/18,000KGS/25CBM', '件毛体：500 CTNS 18000 KGS 25 CBM']) {
    const { fields } = await read({ 'Package Count': '', 'Gross Weight': '', Volume: '' }, '\n' + line);
    assert.deepEqual([fields.packages, fields.grossWeight, fields.volume], ['500', '18000', '25'], line);
  }
  // A freight amount is not a payment term, and a known label keeps its value.
  const amount = await read({}, '\n\nFREIGHT: USD 500/40HC\nWEIGHT: SEE ATTACHED');
  assert.deepEqual([amount.fields.payType, amount.fields.grossWeight], ['PP', '12000']);
  assert.deepEqual(unused(amount), ['FREIGHT: USD 500/40HC', 'WEIGHT: SEE ATTACHED']);
  for (const [text, degrees] of [['-18°C', '-18'], ['−18℃', '-18'], ['MINUS 18 C', '-18'], ['- 18 C', '-18'], ['+5 C', '5'], ['零下18度', '-18'], ['-18 DEG C', '-18']]) {
    const { cargo } = await read({ 'Container Type & Quantity': '1x40RF' }, '\nTemperature: ' + text);
    assert.equal(cargo.reefer.temperature, degrees, text);
  }
});

test('tells containers, packages and pieces apart where a letter only says quantity', async () => {
  const count = async (changes, more) => {
    const document = await read(changes, '\n\n' + more);
    return [boxes(document), document.fields.packages, unused(document), document.cargo.dg.length];
  };
  const box = [['40HC', '1']], none = { 'Container Type & Quantity': '' };
  assert.deepEqual(await count({ 'Package Count': '' }, 'Quantity: 250 CTNS'), [box, '250', [], 0]);
  assert.deepEqual(await count({}, 'Quantity: 1'), [box, '100', [], 0]);
  assert.deepEqual(await count({}, 'Quantity: 5000 PCS'), [box, '100', ['Quantity: 5000 PCS'], 0]);
  assert.deepEqual(await count(none, 'Container Type: 40HQ\nQuantity: 2 UNITS'), [[['40HC', '2']], '100', [], 0]);
  assert.deepEqual(await count(none, 'Quantity: 2\nContainer Type: 40HQ'), [[['40HC', '2']], '100', [], 0]);
  // The labels of dangerous goods that stay blank, or say N/A, start no declaration. The weights below them are the booking's.
  const form = await importAssistantMaterials({ customerText: letter().replace('Gross Weight', 'UN No: N/A\nIMO Class:\nGross Weight') });
  assert.deepEqual([form.document.cargo.type, form.document.cargo.dg, form.document.fields.grossWeight], ['DRY', [], '12000']);
  // A packing list counts by its total.
  const none2 = { 'Gross Weight': '', 'Package Count': '', Volume: '' }, rows = '40 CTNS / 5000 KGS / 25 CBM\n60 CTNS / 7000 KGS / 35 CBM\n';
  const list = await read(none2, '\n\n' + rows + 'TOTAL: 100 CTNS / 12000 KGS / 60 CBM');
  assert.deepEqual([list.fields.packages, list.fields.grossWeight, list.fields.volume], ['100', '12000', '60']);
  assert.deepEqual(unused(list), rows.trim().split('\n'));
  assert.deepEqual([(await read(none2, '\n\n' + rows)).fields.packages, unused(await read(none2, '\n\n' + rows))], ['', rows.trim().split('\n')]);
});

test('writes both sides of a conflict the way a person reads them', async () => {
  const both = async (changes, second) => {
    const { document } = await importAssistantMaterials({ customerText: letter(changes), files: [file('second.xlsx', [['POL', 'THLCH'], ['POD', 'CNSHA'], ...second])] });
    const { message, messageEn } = issue(document, 'conflict');
    return [message, messageEn];
  };
  assert.deepEqual(await both({}, [['Container Type & Quantity', '2x40HC']]), ['箱型箱量 · 来源冲突：1×40HC DRY / 2×40HC DRY', 'Sources differ: 1×40HC DRY / 2×40HC DRY']);
  assert.deepEqual(await both({}, [['Gross Weight', '13000']]), ['货物信息 · 总毛重 KG · 来源冲突：12000 / 13000', 'Sources differ: 12000 / 13000']);
  // A long name leaves room for the other one.
  const [long] = await both({ Shipper: 'ACME EXPORT CO LTD\n' + 'LONG STREET '.repeat(40) }, [['Shipper', 'OTHER EXPORT CO LTD']]);
  assert.match(long, /发货人名称 · 来源冲突：ACME EXPORT CO LTD LONG STREET .*… \/ OTHER EXPORT CO LTD$/);
});

test('takes a second mention of the containers as the same ones', async () => {
  const none = { 'Container Type & Quantity': '' };
  for (const more of ['1X40HC', 'Volume: 1x40HQ', '箱量：1*40HC']) assert.deepEqual(boxes(await read({}, '\n\n' + more)), [['40HC', '1']], more);
  // Lines under one label, or below it, add up.
  for (const more of ['Container: 1x40HC\n2x20GP', 'Container: 1x40HC\nContainer: 2x20GP', '1x40HC\n2x20GP']) {
    assert.deepEqual(boxes(await read(none, '\n\n' + more)), [['40HC', '1'], ['20GP', '2']], more);
  }
  // Two labels that name different containers need a person.
  const other = await read({}, '\n\nVolume: 2x40HC');
  assert.deepEqual([boxes(other), questions(other).map(row => row.slice(0, 3))], [[['40HC', '1']], [['containers', '1×40HC', '2×40HC']]]);
  assert.match(issue(other, 'conflict').message, /1×40HC \/ 2×40HC/);
});

test('lists what the letter says and the form does not take', async () => {
  const more = ['', '', 'Service Contract No: SC2701', 'B/L TYPE: TELEX RELEASE', 'PLS DELIVER TO DOOR IN SHANGHAI', '请安排电放', 'Container No: '].join('\n');
  const document = await read({}, more);
  assert.deepEqual(unused(document), ['Service Contract No: SC2701', 'B/L TYPE: TELEX RELEASE', 'PLS DELIVER TO DOOR IN SHANGHAI', '请安排电放']);
  assert.deepEqual(document.evidence.unused[0], { raw: 'Service Contract No: SC2701', source: '粘贴的客户资料.txt', locator: 'line 16' });
  // Lines straight below a remark belong to it and reach SITC with it.
  const remark = await read({}, '\nService Contract No: SC2701\nTELEX RELEASE');
  assert.deepEqual([remark.fields.remark, unused(remark)], ['KEEP DRY\nService Contract No: SC2701\nTELEX RELEASE', []]);

  const mail = ['Dear Vivian,', 'Good morning', 'Please arrange booking as below:', '------------', letter(), '', 'Thank you.', 'Best regards,', 'Somchai', 'Sales Executive', 'Tel: +66 2 000 0000'].join('\n');
  assert.deepEqual(unused((await importAssistantMaterials({ customerText: mail })).document), []);
  const note = mail + '\nPLS NOTE: SEAWAY BILL REQUIRED';
  assert.deepEqual(unused((await importAssistantMaterials({ customerText: note })).document), ['PLS NOTE: SEAWAY BILL REQUIRED']);

  assert.deepEqual(unused(await read({}, '\n\nplease deliver to door\nกรุณาส่งของถึงหน้าบ้าน')), ['please deliver to door', 'กรุณาส่งของถึงหน้าบ้าน']);

  // What was read only in part counts as well.
  assert.deepEqual(unused(await read({ 'Container Type & Quantity': '1x40HC URGENT' })), ['Container Type & Quantity: 1x40HC URGENT']);
  assert.deepEqual(unused(await read({ 'Container Type & Quantity': '1x40' })), ['Container Type & Quantity: 1x40']);
  assert.deepEqual(unused(await read({}, '\n\nDG CARGO, 500 DRUMS, SHIP BEFORE CNY')), ['DG CARGO, 500 DRUMS, SHIP BEFORE CNY']);
});

test('lists the unused cells of a sheet with their place, and leaves an empty form out', async () => {
  const cells = [['BOOKING FORM'], ['I. Shipper Info'], ['POL', 'THLCH', 'POD', 'CNSHA'], ['Commodity', 'PLASTIC TOYS'], ['Container Type & Quantity', '1x40HC'],
    ['Gross Weight', '12000'], ['Contract No', 'SC2701'], ['Forwarder Ref'], ['Fill in all fields'], ['Release', 'TELEX RELEASE'], ['PLS DELIVER TO DOOR']];
  for (const [name, type] of [['letter.xlsx', 'xlsx'], ['letter.xls', 'biff8']]) {
    const { document } = await importAssistantMaterials({ files: [file(name, cells, type)] });
    assert.deepEqual(unused(document), ['Contract No: SC2701', 'Release: TELEX RELEASE', 'PLS DELIVER TO DOOR'], name);
    assert.match(document.evidence.unused[0].locator, /B7$/, name);
  }
  // A field of the form that does not apply is as good as blank. What the customer asks for in its place is not.
  const template = [['SITC-JIAXIANG BOOKING ENTRUSTMENT LETTER'], ...cells.slice(2, 6), ['Temperature - N/A | Humidity (%) - N/A | Ventilation: '],
    ['Waybill No. - N/A for this B/L type'], ['Insurance - N/A for now, pls advise'], ['Vents - N/A | Drain holes - OPEN'], ['KEEP DRY']];
  const { document: filled } = await importAssistantMaterials({ files: [file('template.xlsx', template)] });
  assert.deepEqual(unused(filled), ['Insurance - N/A for now, pls advise', 'Vents - N/A | Drain holes - OPEN', 'KEEP DRY']);
  // Another sheet of the workbook is named with its first cells. A dictionary or a hidden sheet is not.
  const book = xlsx.utils.book_new();
  for (const [name, rows] of [['Booking', cells.slice(0, 6)], ['Packing List', [['Item', 'Cartons'], ['TOYS', 100]]], ['Code Reference', [['CTNS', 'CARTON']]], ['Lists', [['20GP'], ['40HC']]]]) {
    xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet(rows), name);
  }
  book.Workbook = { Sheets: [{}, {}, {}, { Hidden: 1 }] };
  for (const [name, bookType] of [['letter.xlsx', 'xlsx'], ['letter.xls', 'biff8']]) {
    const { document } = await importAssistantMaterials({ files: [{ name, base64: xlsx.write(book, { type: 'base64', bookType }) }] });
    assert.deepEqual(document.evidence.unused, [{ raw: 'Item | Cartons | TOYS | 100', source: name, locator: 'Packing List' }], name);
  }
  // A sheet that declares dangerous goods is more than unused: the cargo cannot pass for general cargo unasked.
  const header = ['No.', 'UN No.', 'IMO Class', 'Proper Shipping Name', 'Gross Weight', 'Remark'];
  const declared = [header, [1, '1263', '3', 'PAINT', 17500, 'KEEP COOL'], [2, '1866', '3', 'RESIN SOLUTION', 900, 'KEEP COOL TOO']];
  for (const [rows, expected] of [[declared, [['cargo.type', 'DRY', 'DG', 'cargo-words']]], [[header], []]]) {
    for (const [name, bookType] of [['letter.xlsx', 'xlsx'], ['letter.xls', 'biff8']]) {
      const pair = xlsx.utils.book_new();
      xlsx.utils.book_append_sheet(pair, xlsx.utils.aoa_to_sheet(cells.slice(0, 6)), 'Booking');
      xlsx.utils.book_append_sheet(pair, xlsx.utils.aoa_to_sheet(rows), 'DG LIST');
      const { document } = await importAssistantMaterials({ files: [{ name, base64: xlsx.write(pair, { type: 'base64', bookType }) }] });
      assert.deepEqual([questions(document), unused(document).length], [expected, 1], name);
      if (expected.length) assert.match(issue(document, 'conflict').message, /原文「DG LIST · UN 1263 · CLASS 3」提到危险品/);
    }
  }
  // Imported as the declaration of a booking, such a sheet names the columns that no field takes.
  const booked = await read({}, '\nUN NO: 1263\nCLASS: 3');
  const result = await importAssistantDG(booked, { files: [file('declaration.xlsx', declared)] });
  assert.deepEqual([result.count, unused(result.document)], [2, ['Remark: KEEP COOL / KEEP COOL TOO']]);
  // A file of which nothing was read is still refused.
  await assert.rejects(importAssistantMaterials({ customerText: 'PLS CALL ME BACK' }), { code: 'unrecognized-material' });
});

test('reads a text file whole when it holds one booking', async () => {
  const text = (name, value) => ({ name, base64: Buffer.from(value).toString('base64') });
  const above = ['Contract No: SC2701', 'Shipper: ABOVE THE PORTS LTD'];
  const { document } = await importAssistantMaterials({ files: [text('one.txt', [...above, letter({ Shipper: '' })].join('\n'))] });
  assert.deepEqual([document.fields.shipper, unused(document)], ['ABOVE THE PORTS LTD', ['Contract No: SC2701']]);
  assert.equal(document.evidence.unused[0].locator, '文本行 1');
  // Of several bookings nobody knows whose the lines above are, so each one shows them.
  const two = [...above, 'POL: LAEM CHABANG', 'POD: SHANGHAI', 'DRY', 'POL: LAEM CHABANG', 'POD: XIAMEN'].join('\n');
  const { tasks } = await importAssistantMaterials({ files: [text('two.txt', two)], separate: true });
  assert.deepEqual(tasks.map(item => [item.document.fields.pod, item.document.fields.shipper, unused(item.document)]), [['SHANGHAI', '', above], ['XIAMEN', '', above]]);
  // Lines about a sign-in are never read. The person hears where they stand, not what they say.
  const secret = await importAssistantMaterials({ files: [text('three.txt', letter() + '\nLogin: SITC-USER\nsecret words')] });
  assert.match(secret.warnings.map(item => item.message).join(), /文本行 15 提到账号、密码或登录/);
  assert.doesNotMatch(JSON.stringify(secret), /SITC-USER|secret words/);
});

test('reads thousands of containers in a moment, on many lines or on one', async () => {
  // While a file is read, the server answers nobody else.
  const start = performance.now();
  for (const [lines, count] of [['1X40HC 2X20GP 1X40HC 1X20GP\n'.repeat(3000), 12001], ["2 x 20' DC + ".repeat(4000), 4001]]) {
    const files = [{ name: 'letter.txt', base64: Buffer.from(letter() + '\n\n' + lines).toString('base64') }];
    assert.equal((await importAssistantMaterials({ files })).document.containers.length, count);
  }
  assert.ok(performance.now() - start < 10000);
});

test('reads Excel cells the way the sheet shows them', async () => {
  const cell = (v, z) => ({ t: 'n', v, z });
  const sheet = changes => Object.entries({ POL: 'THLCH', POD: 'CNSHA', 'Container Type & Quantity': '1x40HC', 'Gross Weight': 12000, ...changes });
  for (const [name, type] of [['letter.xlsx', 'xlsx'], ['letter.xls', 'biff8']]) {
    const fields = async changes => (await importAssistantMaterials({ files: [file(name, sheet(changes), type)] })).document;
    for (const format of ['yyyy-mm-dd', 'dd/mm/yyyy', 'd-mmm-yy', 'm/d/yy', 'yyyy"年"m"月"d"日"', '[$-409]d-mmm-yy;@', 'yyyy/m/d h:mm']) {
      const { etd, etdRaw } = (await fields({ ETD: cell(46395, format) })).fields;
      assert.deepEqual([etd, etdRaw.slice(0, 10)], ['2027-01-08', '2027-01-08'], `${name} ${format}`);
    }
    // Excel adds the year of typing to a day without one, so the day is read as it stands.
    assert.equal((await fields({ ETD: cell(46030, 'd-mmm') })).fields.etdRaw, '8-Jan');
    assert.equal((await fields({ 'HS CODE': cell(39269090, '0000000000') })).fields.hsCode, '0039269090');
    assert.equal((await fields({ 'HS CODE': cell(8471300000, 'General') })).fields.hsCode, '8471300000');
    assert.equal((await fields({ 'Free Time': cell(847130000012, 'General') })).fields.freeTime, '847130000012');
    // The unit belongs to the number.
    const tons = await fields({ 'Gross Weight': cell(18, '0.0" T"') });
    assert.equal(tons.fields.grossWeight, '18.0 T');
    assert.equal(issue(tons, 'number').path, 'fields.grossWeight');
    // What a cell rounds for the eye keeps its value, and three decimals are no question in a number cell.
    assert.equal((await fields({ 'Gross Weight': cell(12000.456, '#,##0') })).fields.grossWeight, '12000.456');
    const decimals = await fields({ 'Net Weight': cell(18.125, '0.000'), 'Package Count': cell(100, '0.000') });
    assert.deepEqual([decimals.fields.netWeight, decimals.fields.packages, questions(decimals)], ['18.125', '100', []]);
    assert.equal((await fields({ 'Net Weight': cell(0.1 + 0.2, 'General') })).fields.netWeight, '0.3');
    // Text cells keep the question, and an error or a hidden number says nothing.
    assert.deepEqual(questions(await fields({ 'Gross Weight': '18.000' })).map(row => row[3]), ['number-format']);
    assert.equal((await fields({ 'Gross Weight': { t: 'e', v: 42 }, 'Net Weight': cell(18, ';;;') })).fields.grossWeight, '');
    // Chinese Excel stores 2027年1月8日 and 1月8日 as the formats 31 and 58, without writing them out.
    for (const [id, format, day] of [[31, 'yyyy"年"m"月"d"日"', '2027-01-08'], [58, 'm"月"d"日"', '1月8日']]) {
      xlsx.SSF.load(format, id);
      const written = file(name, sheet({ ETD: cell(46395, format) }), type);
      xlsx.SSF.load(undefined, id);
      const { etd, etdRaw } = (await importAssistantMaterials({ files: [written] })).document.fields;
      assert.deepEqual([etdRaw, etd.slice(4)], [day, '-01-08'], `${name} ${id}`);
    }
  }
  // A workbook from an old Mac counts its days from 1904.
  const book = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet(sheet({ ETD: cell(44933, 'yyyy-mm-dd') })), 'Booking');
  book.Workbook = { WBProps: { date1904: true } };
  for (const [name, bookType] of [['letter.xlsx', 'xlsx'], ['letter.xls', 'biff8']]) {
    const { document } = await importAssistantMaterials({ files: [{ name, base64: xlsx.write(book, { type: 'base64', bookType }) }] });
    assert.equal(document.fields.etd, '2027-01-08', name);
  }
});
