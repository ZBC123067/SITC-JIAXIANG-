import assert from 'node:assert/strict';
import test from 'node:test';
import { createSitcAccount } from '../server/sitc-api-booking.mjs';
import { createSitcClient } from '../server/sitc-api-client.mjs';
import { applyDepots, checkedTexts, formNotices, missingItems, openForm, savePayload, siteTime, writeDocument } from '../server/sitc-api-form.mjs';
import { kit } from './helpers/sitc-kit.mjs';
import { createSitcSite, day, sailing, transfer } from './helpers/sitc-site.mjs';

const site = createSitcSite();
const client = createSitcClient({ requestProvider: site.fetch, session: { token: () => site.token } });
const lists = await createSitcAccount(client).lists();
// Rows built from a document of the assistant's own world compare as plain data only after a copy.
const plain = value => JSON.parse(JSON.stringify(value));

// Writes one document to a newly opened form and lists what still stops SITC from saving it.
function write(change = () => {}, { row = sailing(), region = 'TH', ports, state: more } = {}) {
  const document = kit.core.emptyDocument(region);
  change(document);
  const state = { form: openForm(row), lists, bookingNumbers: { bkNoFlag: true, blNoFlag: true }, ...more };
  const plan = { taskId: 'TASK-1', ports: { pol: row.polHidden, del: row.podHidden } };
  const { pending, notes } = writeDocument(state, { document, plan, ports }, kit);
  state.refused = pending;
  return { state, form: plain(state.form), notes, refused: pending, missing: missingItems(state, kit).map(item => item.message) };
}
const complete = { commodity: 'PLASTIC TOYS', commodityName: 'TOYS', grossWeight: '12000', payType: 'PREPAID', actualShipper: 'ACME', shipper: 'ACME',
  consignee: 'BUYER' };
const box = (type, cargoType, quantity = '1') => ({ type, quantity, cargoType });
// Only what is wrong with the cargo: everything else on the form is complete.
const cargo = (change, options) => write(document => {
  Object.assign(document.fields, complete);
  change(document);
}, options);

test('opens the form for a sailing as SITC’s page does', () => {
  const thai = openForm(sailing());
  assert.deepEqual([thai.por, thai.pol, thai.pod, thai.del, thai.paidPalce, thai.tsFlag, thai.deliveryDocumentMethod, thai.delAgentFlag],
    ['THLCH', 'THLCH', 'CNSHA', 'CNSHA', 'THLCH', 0, 4, 1]);
  assert.deepEqual([thai.saillingDate, thai.etd, thai.eta], [`${day(10)} 10:00:00`, `${day(10)} 10:00:00`, `${day(17)} 08:00:00`]);
  assert.equal(thai.webBkRoutingComs.length, 1);
  const malay = openForm(sailing({ from: 'MYPKG', agreementNo: 'SC-1' }));
  assert.deepEqual([malay.deliveryDocumentMethod, malay.delAgentFlag, malay.agreementNo], [1, null, 'SC-1']);

  // The ship and the ports of the header come from the ocean legs. The feeder before them only sets the place of receipt.
  const through = openForm(transfer({ legs: [sailing({ from: 'THBKK', to: 'THLCH', vessel: 'BARGE', code: 'BRG', lineType: '0' }), sailing({ to: 'HKHKG' }),
    sailing({ from: 'HKHKG', vessel: 'SITC MACAO', code: 'MCO' })] }));
  assert.deepEqual([through.por, through.pol, through.pod, through.del, through.vesselCode, through.tsFlag, through.webBkRoutingComs.length],
    ['THBKK', 'THLCH', 'CNSHA', 'CNSHA', 'SDE', 1, 3]);
  assert.deepEqual(['2027-01-02', '2027-01-02T03:04', '2027-01-02 03:04:05', '', null, 'soon'].map(siteTime),
    ['2027-01-02 00:00:00', '2027-01-02 03:04:00', '2027-01-02 03:04:05', null, null, null]);
});

test('offers exactly the choices that SITC’s own lists hold, and writes each of them', () => {
  const { core, options } = kit, sorted = values => [...values].sort();
  const offered = path => sorted(options.optionsFor(path).map(item => item.value));
  assert.deepEqual(offered('fields.transportTerms'), sorted(lists.transportTerms));
  assert.deepEqual(offered('cargo.dg.*.packageType'), sorted(lists.dgPackageTypes.map(item => item.packageCode)));
  assert.deepEqual(offered('cargo.dg.*.packageGroup'), sorted(lists.dictionaries.DOC_DG_DIVISION_PACKAGING_GROUP.map(item => item.codeValue)));
  assert.deepEqual(sorted(core.SITC_EQUIPMENT_TYPES), sorted(lists.equipment));

  const { form, refused } = cargo(document => {
    document.containers.push(...core.SITC_CONTAINER_CARGO_TYPES.map(item => box('40HC', item.value)));
    document.cargo.type = 'DG';
    document.cargo.dg = options.optionsFor('cargo.dg.*.packageType').map(item => ({ packageType: item.value }));
    document.cargo.sections = { soc: true };
    document.cargo.soc = options.optionsFor('cargo.soc.*.direction')
      .flatMap(item => [item.value, item.label, ...item.aliases].map(direction => ({ direction })));
  });
  assert.deepEqual(refused, []);
  assert.deepEqual(sorted(form.webBkPreContainerComs.map(row => row.cargoTypeCode)), sorted(lists.cargoTypes.map(item => item.code)));
  assert.deepEqual(sorted(form.webBkImoComs.map(row => row.packageCode)), sorted(lists.dgPackageTypes.map(item => item.packageCode)));
  assert.deepEqual(form.webBkSocComs.map(row => row.direction), [0, 0, 0, 0, 1, 1, 1, 1]);
});

test('names every field that SITC requires for the port of loading', () => {
  const boxes = ['箱型', '数量', '货类'].map(name => `下货纸箱信息 · 序号 1 · ${name}在 SITC 网页未填入。`);
  assert.deepEqual(write().missing, ['货描', '毛重', '付费方式', '品名名称', '实际发货人'].map(name => `SITC 必填 · ${name}`)
    .concat(boxes, '发货人不能为空。', '收货人不能为空。'));
  assert.deepEqual(write(undefined, { row: sailing({ from: 'MYPKG' }), region: 'MY_WEST' }).missing,
    ['货描', '毛重', '付费方式', 'HS CODE'].map(name => `SITC 必填 · ${name}`).concat(boxes));
  const numbered = cargo(({ containers }) => containers.push(box('40HC', 'DRY')), { state: { bookingNumbers: { bkNoFlag: false } } });
  assert.deepEqual(numbered.missing, ['SITC 必填 · 订舱号（该起运港须在 SITC 官网手工填写）']);
  assert.deepEqual(cargo(({ containers }) => containers.push(box('40HC', 'DRY'))).missing, []);
});

test('writes customer values in SITC’s own form and refuses what SITC would cut, round or change', () => {
  const { form, notes, refused } = write(({ fields }) => Object.assign(fields, { grossWeight: '１２,000.5', netWeight: '0', packages: '1,200',
    volume: '60.1230', actualShipper: 'ａcme co', payType: 'COLLECT', packageType: 'CARTONS', shipper: 'A CO\nROAD 1\nBANGKOK', remark: 'a\r\nb',
    billType: 'TELEX RELEASE' }));
  assert.deepEqual(refused, []);
  assert.deepEqual([form.cargoGrossWeight, form.cargoNetWeight, form.cargoQuantity, form.cargoSize, form.actualShipper], [12000.5, 0, 1200, 60.123, 'ACME CO']);
  assert.deepEqual([form.paidType, form.paidPalce, form.cargoPackageType, form.cargoPackageDesc], [1, 'CNSHA', 'CTNS', 'CARTON(S)']);
  assert.deepEqual(form.webBkCustomerComs[0].webBkCusCatalogComs.slice(0, 3).map(({ sequence, catalogContent }) => [sequence, catalogContent]),
    [['1', 'A CO'], ['2', 'ROAD 1\nBANGKOK'], ['7', 'TH']]);
  assert.equal(form.remark, 'A\nB\nASSISTANT TASK: TASK-1');
  assert.deepEqual([form.deliveryDocumentMethod, notes[0].message], [4, 'Bill Type 由 SITC 锁定为「正本提单」，本票资料「TELEX RELEASE」未写入此栏。']);

  const untouched = write(() => {}).form, refusals = {
    actualShipper: ['公'.repeat(34), /上限 100 字节（现为 102）/], commodity: ['货'.repeat(1334), /上限 4000 字节/], commodityName: ['N'.repeat(501), /上限 500 个字符/],
    packageDesc: ['X'.repeat(51), /上限 50 字节/], remark: ['R'.repeat(2000), /上限 2000 字节/], packages: ['100.5', /须为整数/],
    grossWeight: ['12000.1234', /3 位小数/], volume: ['-1', /不能为负数/], netWeight: ['about 5', /不是有效数字/], payType: ['LATER', /没有选项「LATER」/],
    packageType: ['SPACESHIP', /字典中没有「SPACESHIP」/], hsCode: ['ABC-DEF', /无法识别唯一编码/], priceRemark: ['CHEAP', /泰国起运港锁定此栏/],
  };
  for (const [name, [value, message]] of Object.entries(refusals)) {
    const result = write(({ fields }) => { fields[name] = value; });
    assert.deepEqual(result.refused.map(item => item.path), [`fields.${name}`]);
    assert.match(result.refused[0].message, message);
    // The marker stays, so that the booking can be found again whatever is still being corrected.
    assert.deepEqual(result.form, untouched);
  }
  assert.throws(() => write(({ fields }) => { fields.remark = 'ASSISTANT TASK: OTHER'; }), /含助手任务标记/);
});

test('checks reefer, special, shipper-owned and hanging boxes as SITC’s page does', () => {
  const reefer = (type, values) => cargo(document => {
    document.containers.push(box(type, 'REEFER'));
    document.cargo.type = 'REEFER';
    Object.assign(document.cargo.reefer, { temperatureDegree: 'C', temperature: '-18°C', ventilation: '25', ventilationUnit: 'CBM/H', humidity: '60' }, values);
  });
  const cold = reefer('40HR');
  assert.deepEqual(cold.missing, []);
  assert.deepEqual(cold.form.webBkReeferComs, [{ rateBase: 'C', temperature: '-18', maxTemperature: null, minTemperature: null, intakeNum: '25CBM/H',
    humidity: '60%' }]);
  assert.deepEqual(reefer('40HC', { temperature: 'cold', ventilationUnit: '' }).missing, ['冷箱信息 · 序号 1 · 冻柜温度 · 温度「cold」格式不正确，请核对。',
    '冷箱信息第 1 行 · 通风口 · 通风口单位必须为“%”、“CBM/H”或“CLOSED”。', '下货纸中冻货类型只能选HR和RF箱型！']);

  const special = values => cargo(document => {
    document.containers.push(box('20FR', 'FR超高'));
    document.cargo.type = 'SPECIAL';
    document.cargo.special = [{ equipmentType: '20FR', length: '500', width: '230', height: '250', cargoWeight: '8000', quantity: '1',
      commodityName: 'MACHINE', overLengthFront: '0', overLengthBack: '0', overWidthLeft: '0', overWidthRight: '0', overHeight: '20', ...values }];
  });
  const flat = special({ totalWeight: '10800' });
  assert.deepEqual(flat.missing, []);
  assert.deepEqual([flat.form.webBkAkComs[0].akGrossWeight, flat.form.webBkPreContainerComs[0].cargoTypeCode], [10800, '0020']);
  assert.deepEqual(special({ totalWeight: '10000', commodityName: 'MACHINE 1' }).refused.map(item => item.message),
    ['特种箱 · 序号 1 · 品名名称 · 含有 SITC 此栏不接受的字符「1」，请核对。',
      '特种箱 · 序号 1 · 含箱皮总重 (kg) · SITC 自动回填「10800」与资料「10000」不符，请核对。']);
  assert.deepEqual(special({ equipmentType: '40FR', quantity: '2' }).missing, ['特种箱信息中的箱型必须与下货纸箱型匹配！']);

  const owned = cargo(document => {
    document.containers.push(box('40HC', 'DRY'));
    document.cargo.sections = { soc: true };
    document.cargo.soc = [{ direction: 'Two Way', returnToPort: 'SHANGHAI', containerSize: 'general size' },
      { direction: '单程', returnToPort: 'NOWHERE', contactPerson: 'LI', containerSize: '40', fullEmptyType: '重去空回' }];
  }, { ports: new Map([['SHANGHAI', { code: 'CNSHA', name: 'SHANGHAI' }], ['NOWHERE', { error: 'SITC 港口字典没有「NOWHERE」。' }]]) });
  assert.deepEqual(owned.missing, ['SOC · 序号 2 · 还箱港代码 · SITC 港口字典没有「NOWHERE」。', 'SOC · 序号 2 · 箱尺寸 · SITC 没有选项「40」，请核对。',
    'SOC第 1 行 · 联系人在 SITC 网页未填入。', 'SOC第 1 行 · SOC空重类型在 SITC 网页未填入。']);
  assert.deepEqual(owned.form.webBkSocComs.map(row => [row.direction, row.containerSize, row.fullEmptyType]), [[1, 'BZ', ''], [0, '', 1]]);
  assert.match(formNotices(owned.state)[0], /^SITC 拒绝接载以下箱号前缀的 SOC 箱/);

  const hanging = type => cargo(document => {
    document.containers.push(box('40HC', '单挂衣'));
    document.cargo.sections = { hanging: true };
    document.cargo.hanging = [{ containerType: type, quantity: '1', type: '双杠', rope: '5', ties: '6' }];
  });
  assert.deepEqual(hanging('40HC').missing, []);
  assert.deepEqual(hanging('40HC').form.webBkHgComs, [{ containerType: '40HC', quantity: 1, type: 1, rope: 5, ties: 6 }]);
  assert.deepEqual(hanging('20GP').missing, ['挂衣箱信息中的箱型必须与下货纸箱型匹配！']);
});

test('refuses box rows that SITC’s page refuses', () => {
  const boxes = (...rows) => cargo(document => { document.containers.push(...rows); }).missing;
  assert.deepEqual(boxes(box('40HC', 'DRY'), box('40HC', 'DRY', '3')), ['下货纸信息不可以重复，重复数据数量自行累加。']);
  assert.deepEqual(boxes(box('40HC', '半危')), ['货类为全危/半危/空箱半危时，请勾选危险品并录入相应信息！']);
  assert.deepEqual(boxes(box('20FR', 'FR超高')), ['箱型为FR/OT/OH/FH，特种箱信息需勾选并录入相应信息！']);
  assert.deepEqual(boxes(box('99ZZ', 'DRY')), ['下货纸箱信息 · 序号 1 · 箱型 · SITC 没有选项「99ZZ」，请核对。']);
  const empty = cargo(document => {
    document.containers.push(box('40HC', '空箱'));
    document.fields.grossWeight = '0';
  });
  assert.deepEqual([empty.missing, formNotices(empty.state)], [[], []]);
  assert.deepEqual(cargo(document => {
    document.containers.push(box('40HC', 'DRY'));
    document.fields.grossWeight = '0';
  }).missing, ['订舱类型 / 箱型不是空箱，毛重不能为 0。']);
});

test('takes Thai depots from SITC’s table for the box and cargo type', () => {
  const { form } = cargo(document => { document.containers.push(box('40HC', 'DRY'), box('20GP', 'DRY')); });
  const depot = { containerTypes: ['40HC'], cargoTypeCodes: ['0001'], pickUpDate: '2027-01-01', returnDate: '2027-01-05', pickUpDepot: 'A1', returnDepot: 'B2',
    stuffType: 'CY' };
  applyDepots(form, [{ ...depot, containerTypes: ['45HC'], pickUpDepot: 'ZZ' }, depot]);
  assert.deepEqual(form.webBkPreContainerComs.map(row => [row.pickUpDepot, row.returnDepot]), [['A1', 'B2'], ['', '']]);
  assert.equal(form.stuffType, 'CY');
});

test('sends the saved form as SITC’s page sends it', () => {
  const { form } = cargo(document => { document.containers.push(box('40HC', 'DRY', '2')); });
  form.deleteWebBkRoutingComs.push({ id: '7', rowStatus: 8 });
  const before = plain(form), body = savePayload(form);
  assert.deepEqual(form, before);
  // Number inputs of the page turn an empty value into 0, and rows removed there travel with the ones that stay.
  assert.deepEqual([body.status, body.cargoNetWeight, body.cargoGrossWeight, body.webBkPreContainerComs[0].quantity], [11, 0, 12000, 2]);
  assert.deepEqual(body.webBkRoutingComs.map(row => row.rowStatus), [undefined, 8]);
  assert.equal(Object.keys(body).some(name => name.startsWith('delete')), false);
  assert.deepEqual([body.webBkExtendComs[0].polName, body.webBkExtendComs[0].delAgentFlag], ['LAEM CHABANG', 1]);
  assert.deepEqual(checkedTexts(form).map(({ label, body: { type, cargoDesc } }) => [label, type, cargoDesc]), [['发货人名称', 'SHIPPER', 'ACME'],
    ['收货人名称', 'CNEE', 'BUYER'], ['货描', 'CARGO_DESC', 'PLASTIC TOYS'], ['包装描述', 'PAC_DESC', 'PACKAGE(S)'], ['品名名称', 'CARGO_DESC', 'TOYS']]);
});
