import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAssistantBrowser } from '../server/assistant-browser.mjs';
import { createSitcApiBrowser } from '../server/sitc-api-browser.mjs';
import { searchSitcPorts } from '../server/sitc-ports.mjs';
import { createSitcSite, day, letter, sailing, transfer } from './helpers/sitc-site.mjs';

// The whole booking assistant, with SITC's endpoints in memory behind it and no browser anywhere.
async function start(t, options) {
  const dataDir = await mkdtemp(join(tmpdir(), 'sitc-api-'));
  const site = createSitcSite(options), saved = [], contexts = [], connection = createSitcApiBrowser({ requestProvider: site.fetch });
  const launchPersistentContext = async () => {
    contexts.push(await connection.launchPersistentContext());
    return contexts.at(-1);
  };
  const assistant = createAssistantBrowser({ dataDir, browserType: { launchPersistentContext },
    expectedLoginId: site.loginId, taskKey: randomBytes(32), loadSession: async () => site.session,
    saveSession: async session => { saved.push(session); }, clearSession: async () => { saved.push(null); },
    lookupPort: term => searchSitcPorts(term, { requestProvider: site.fetch }) });
  t.after(async () => {
    await assistant.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  return { site, assistant, saved, contexts };
}

const search = (assistant, options) => assistant.search({ origin: 'THLCH', destination: 'CNSHA', mode: 'direct', startDate: day(5), region: 'TH',
  customerText: letter(), ...options });
async function prepare(assistant, options) {
  const { sailings } = await search(assistant, options);
  return assistant.prepare({ id: sailings[0].id });
}
const savedForm = site => site.sent('saveWithChild').at(-1).body;

test('books a sailing over SITC’s endpoints from the search to the receipt', async t => {
  const { site, assistant, saved } = await start(t);
  assert.deepEqual(await assistant.status(), { open: true, signedIn: true });
  assert.equal(saved.at(-1).cookies[0].name, 'Booking-Token');

  const found = await search(assistant);
  assert.deepEqual(found.sailings.map(({ vessel, voyage, etd, bookable }) => ({ vessel, voyage, etd, bookable })),
    [{ vessel: 'SITC SHUNDE', voyage: '2701N', etd: day(10), bookable: true }]);
  const prepared = await assistant.prepare({ id: found.sailings[0].id });
  assert.deepEqual(prepared.pending, []);
  assert.equal(prepared.readyToSubmit, true);
  assert.deepEqual(prepared.warnings, ['SITC 航线提示 · 请在截关前确认箱型箱量。']);
  assert.equal(site.sent('saveWithChild').length, 0);

  await assert.rejects(assistant.submit({ id: prepared.id }), { code: 'assistant-confirm-required' });
  const submitted = await assistant.submit({ id: prepared.id, confirmed: true });
  assert.equal(submitted.status, 'submitted');
  assert.equal(submitted.receipt.siteBookingNo, 'EGBK2701001');
  assert.equal(submitted.receipt.status, 'APPLYING');

  const form = savedForm(site);
  assert.equal(form.status, 11);
  assert.deepEqual([form.pol, form.pod, form.por, form.del, form.vesselName, form.voyageNo, form.voyageLeg, form.saillingDate],
    ['THLCH', 'CNSHA', 'THLCH', 'CNSHA', 'SITC SHUNDE', '2701', 'N', `${day(10)} 10:00:00`]);
  assert.deepEqual([form.cargoDesc, form.cargoGrossWeight, form.cargoQuantity, form.cargoSize, form.cargoPackageType, form.paidType, form.sales],
    ['PLASTIC TOYS', 12000, 100, 60, 'CTNS', 0, 'SALES01']);
  assert.match(form.remark, /^KEEP DRY\nASSISTANT TASK: [0-9A-F-]{36}$/);
  const [box] = form.webBkPreContainerComs;
  assert.deepEqual([box.containerType, box.quantity, box.cargoTypeCode, box.pickUpDepot, box.returnDepot], ['40HC', 1, '0001', 'LCB1', 'B5']);
  assert.deepEqual(form.webBkCustomerComs.map(party => party.webBkCusCatalogComs[0].catalogContent),
    ['ACME EXPORT CO LTD', 'SHANGHAI TRADING LTD', '', '']);
  // Every call carries this account's own token, and none pretends that a person dragged SITC's slider.
  for (const { headers } of site.calls.filter(call => call.name !== 'queryListPort')) assert.equal(headers.Authorization, site.token);
  assert.ok(site.calls.every(({ headers }) => !Object.keys(headers).some(name => /verify-flag/i.test(name))));

  // The number SITC gives later is found by the task marker or the known number, without a second save.
  const [booking] = site.bookings.values();
  Object.assign(booking, { bkNo: 'BKSIT4321', status: 4 });
  const receipt = await assistant.receipt({ id: prepared.id, refresh: true });
  assert.equal(receipt.receipt.carrierBookingNo, 'BKSIT4321');
  assert.equal((await assistant.submit({ id: prepared.id, confirmed: true })).receipt.carrierBookingNo, 'BKSIT4321');
  assert.equal(site.sent('saveWithChild').length, 1);
});

test('submits without a draft in between and blocks the same booking from being made twice', async t => {
  const { site, assistant } = await start(t);
  const { id } = await prepare(assistant);
  assert.equal(assistant.saveDraft, undefined);
  assert.equal((await assistant.submit({ id, confirmed: true })).status, 'submitted');
  assert.deepEqual(site.sent('saveWithChild').map(({ body }) => body.status), [11]);
  assert.equal(site.sent('queryAutoImportConfig').length, 1);
  const again = await prepare(assistant);
  assert.equal(again.readyToSubmit, false);
  assert.ok(again.duplicate);
  const blocked = await assistant.submit({ id: again.id, confirmed: true });
  assert.equal(blocked.status, 'blocked');
  assert.equal(site.sent('saveWithChild').length, 1);
});

test('says so when SITC kept a submission as a draft only', async t => {
  const { site, assistant } = await start(t);
  const { id } = await prepare(assistant);
  site.replies.saveWithChild = form => site.keep({ ...form, status: 10 });
  const result = await assistant.submit({ id, confirmed: true });
  assert.equal(result.status, 'pending-verification');
  assert.match(result.message, /SITC 只保存了草稿，本票尚未提交/);
});

test('shows what SITC asks before a save and stops where SITC’s page stops', async t => {
  const { site, assistant } = await start(t, { replies: {
    validateCargoDesc: ({ type }) => type === 'CARGO_DESC' ? '“TOYS” 请确认' : null,
    validateBkContentRestrict: () => ({ errorCompulsion: '', errorTip: '玩具类货物请提供说明<br/>请联系客服' }),
  } });
  const prepared = await prepare(assistant);
  assert.equal(prepared.readyToSubmit, true);
  assert.deepEqual(prepared.warnings, ['SITC 航线提示 · 请在截关前确认箱型箱量。', 'SITC 内容提示 · 货描：“TOYS” 请确认', 'SITC 内容提示 · 品名名称：“TOYS” 请确认',
    'SITC 提示 · 玩具类货物请提供说明', 'SITC 提示 · 请联系客服']);

  // A question that is new at the moment of saving has not been seen by the person who confirmed.
  site.replies.validateFeeInfo = () => '缺少有效运价';
  const stopped = await assistant.submit({ id: prepared.id, confirmed: true });
  assert.equal(stopped.status, 'blocked');
  assert.ok(stopped.pending.includes('SITC 费用检查 · 缺少有效运价'));
  assert.equal(site.sent('saveWithChild').length, 0);

  delete site.replies.validateFeeInfo;
  site.replies.validateBkContentRestrict = () => ({ errorCompulsion: '该品名禁止订舱', errorTip: '' });
  const refused = await assistant.editDocument({ id: prepared.id, fields: { remark: 'HANDLE WITH CARE' } });
  assert.equal(refused.readyToSubmit, false);
  assert.deepEqual(refused.pending, ['SITC 强制要求 · 该品名禁止订舱']);
  assert.equal((await assistant.submit({ id: prepared.id, confirmed: true })).status, 'blocked');

  delete site.replies.validateBkContentRestrict;
  await assistant.editDocument({ id: prepared.id, fields: { remark: 'KEEP DRY' } });
  assert.equal((await assistant.submit({ id: prepared.id, confirmed: true })).status, 'submitted');
});

test('books a letter with open questions only after a person answered each of them', async t => {
  const { site, assistant } = await start(t);
  const prepared = await prepare(assistant, { customerText: letter({ 'Gross Weight': '18.000 KGS', Remark: 'DG CARGO' }) });
  const { id } = prepared, open = output => [...output.issues].filter(item => item.level === 'error').map(item => [item.code, item.path]);
  assert.deepEqual(open(prepared), [['conflict', 'fields.grossWeight'], ['conflict', 'cargo.type']]);
  assert.match(prepared.issues[0].message, /原文「18\.000 KGS」可能是 18000，也可能是 18/);
  assert.match(prepared.issues[1].message, /原文「DG CARGO」提到危险品/);
  // SITC's form is still empty, and nobody is told about fields that the letter does fill.
  assert.deepEqual([prepared.pending, prepared.refill, prepared.readyToSubmit], [[], true, false]);
  assert.equal((await assistant.submit({ id, confirmed: true })).status, 'blocked');

  // The weight is settled. A saved edit does not answer the other question on its own.
  const { fields, cargo } = prepared.document;
  const half = await assistant.editDocument({ id, fields, cargo, resolved: ['fields.grossWeight'] });
  assert.deepEqual([open(half), half.readyToSubmit], [[['conflict', 'cargo.type']], false]);
  assert.equal((await assistant.submit({ id, confirmed: true })).status, 'blocked');
  const checked = await assistant.editDocument({ id, fields, cargo, resolved: ['cargo.type'] });
  assert.deepEqual([open(checked), checked.pending, checked.readyToSubmit], [[], [], true]);

  // A weight that these containers cannot have is asked about, also when a person types it.
  const typed = await assistant.editDocument({ id, fields: { grossWeight: '18' } });
  assert.deepEqual(open(typed), [['conflict', 'fields.grossWeight']]);
  assert.match(typed.issues[0].message, /毛重 18 kg 分到 1 个箱，平均每箱 18 kg/);
  assert.equal((await assistant.submit({ id, confirmed: true })).status, 'blocked');
  assert.equal(site.sent('saveWithChild').length, 0);
  assert.equal((await assistant.editDocument({ id, fields: { grossWeight: '18' }, resolved: ['fields.grossWeight'] })).readyToSubmit, true);
  assert.equal((await assistant.editDocument({ id, fields: { remark: 'KEEP DRY' } })).readyToSubmit, true);
  // More containers make it another question. The right weight answers it.
  const boxes = [{ type: '40HC', quantity: '2', cargoType: 'DRY' }];
  assert.deepEqual(open(await assistant.editDocument({ id, containers: boxes })), [['conflict', 'fields.grossWeight']]);
  assert.equal((await assistant.editDocument({ id, fields: { grossWeight: '18000' } })).readyToSubmit, true);
  assert.equal((await assistant.submit({ id, confirmed: true })).status, 'submitted');
  const form = savedForm(site);
  assert.deepEqual([form.cargoGrossWeight, form.webBkPreContainerComs[0].quantity], [18000, 2]);
});

test('takes a corrected container line as the answer to the question about it', async t => {
  const { assistant } = await start(t);
  const { id, issues } = await prepare(assistant, { customerText: letter() + '\n\nVolume: 2x40HC' });
  const open = output => [...output].filter(item => item.level === 'error').map(item => [item.code, item.path]);
  assert.deepEqual(open(issues), [['conflict', 'containers']]);
  assert.match(issues[0].message, /1×40HC \/ 2×40HC/);
  const edit = quantity => assistant.editDocument({ id, containers: [{ type: '40HC', quantity, cargoType: 'DRY' }] });
  assert.deepEqual(open((await edit('1')).issues), [['conflict', 'containers']]);
  const corrected = await edit('2');
  assert.deepEqual([open(corrected.issues), corrected.readyToSubmit], [[], true]);
});

test('books dangerous goods that only a remark mentions as dangerous goods', async t => {
  const { site, assistant } = await start(t);
  const prepared = await prepare(assistant, { customerText: letter({ Remark: 'UN 1263 CLASS 3 PG III' }) });
  const { document, issues } = prepared;
  assert.equal(document.cargoType, 'DG');
  assert.deepEqual([...document.cargo.groups.dg.rows].map(row => [row.unNo, row.imoClass, row.packageGroup]), [['1263', '3', 'III']]);
  // The rest of the declaration is missing, and so is the MSDS.
  assert.ok(issues.some(item => item.code === 'required' && item.path === 'cargo.dg.0.properShippingName'));
  assert.ok(issues.some(item => item.code === 'msds-required'));
  assert.equal((await assistant.submit({ id: prepared.id, confirmed: true })).status, 'blocked');
  assert.equal(site.sent('saveWithChild').length, 0);
});

test('books with the F/T approval number that SITC supplies for the sailing, unless the booking has its own', async t => {
  const { site, assistant } = await start(t, { replies: { getFreeTimeNo: () => 'FT2026-088' }, sailings: [sailing({ agreementNo: 'TESTAGREEMENT1' }),
    sailing({ voyage: '2703', etd: `${day(12)} 10:00`, eta: `${day(19)} 08:00` })] });
  const read = await assistant.readMaterials({ region: 'TH', customerText: letter() });
  const { materialId } = await assistant.materialTasks({ action: 'stage', materialId: read.materialId });
  const find = async () => (await search(assistant, { customerText: '', materialId })).sailings.map(({ id }) => ({ id }));
  const numbers = ({ document, siteDefaults, readyToSubmit }) => [document.fields.freeTime, siteDefaults['fields.freeTime'], readyToSubmit];
  const kept = async () => (await assistant.materialTasks({ action: 'select', materialId })).document.fields;

  const [first, second] = await find(), prepared = await assistant.prepare(first);
  assert.deepEqual(numbers(prepared), ['FT2026-088', 'FT2026-088', true]);
  // The page sends every field when one is corrected. The number is still SITC's own then, and belongs to this sailing alone.
  const { fields } = prepared.document;
  assert.deepEqual(numbers(await assistant.editDocument({ ...first, fields: { ...fields, grossWeight: '12500' } })), ['FT2026-088', 'FT2026-088', true]);
  assert.deepEqual([(await kept()).freeTime, (await kept()).grossWeight], ['NIL', '12500']);
  const other = await assistant.prepare({ ...second, replaceId: first.id });
  assert.deepEqual([...numbers(other), other.document.fields.grossWeight], ['NIL', '', true, '12500']);

  // A person's own answer stands, NIL included. An emptied field goes back to SITC's.
  const [again] = await find();
  await assistant.prepare(again);
  for (const [value, shown] of [['FT-OWN-1', 'FT-OWN-1'], ['NIL', 'NIL'], ['', 'FT2026-088']]) {
    assert.deepEqual(numbers(await assistant.editDocument({ ...again, fields: { freeTime: value } })), [shown, 'FT2026-088', true]);
  }
  // A supplement without a number changes nothing. One that names a number settles it.
  const supply = async text => numbers(await assistant.importMaterials({ ...again, region: 'TH', customerText: text }));
  assert.deepEqual(await supply('HS CODE: 950300'), ['FT2026-088', 'FT2026-088', true]);
  assert.equal((await assistant.submit({ ...again, confirmed: true })).status, 'submitted');
  assert.equal(savedForm(site).freeTimeNo, 'FT2026-088');
  const own = await prepare(assistant, { customerText: letter({ Commodity: 'CANDLES' }) });
  again.id = own.id;
  assert.deepEqual(await supply('F/T No: FT-OWN-2'), ['FT-OWN-2', 'FT2026-088', true]);
  await assistant.submit({ ...again, confirmed: true });
  assert.equal(savedForm(site).freeTimeNo, 'FT-OWN-2');
});

test('says which wish of a letter SITC’s form overrules', async t => {
  const { site, assistant } = await start(t), lane = 'SITC 航线提示 · 请在截关前确认箱型箱量。';
  const prepared = await prepare(assistant, { customerText: letter({ 'Bill Type': 'TELEX RELEASE' }) });
  assert.deepEqual([prepared.warnings, prepared.readyToSubmit], [['提单类型由 SITC 锁定为「正本提单」，托书写的「TELEX RELEASE」没有写入。', lane], true]);
  assert.deepEqual((await assistant.review({ id: prepared.id })).warnings, prepared.warnings);
  assert.deepEqual((await assistant.editDocument({ id: prepared.id, fields: { billType: 'ORIGINAL B/L' } })).warnings, [lane]);
  const fixed = ({ siteDefaults }) => [siteDefaults['fields.billType'], siteDefaults.billTypeLocked];
  assert.deepEqual(fixed(prepared), ['ORIGINAL BL', true]);
  // From Indonesia the customer has the choice, and SITC starts with a bill of lading.
  site.sailings[0] = sailing({ from: 'IDJKT' });
  const indonesian = { origin: 'IDJKT', region: 'ID', customerText: letter({ POL: 'JAKARTA', 'Bill Type': 'TELEX RELEASE' }) };
  const free = await prepare(assistant, indonesian);
  assert.deepEqual([fixed(free), free.warnings], [['BILL OF LADING', false], [lane]]);
  assert.equal(site.sent('saveWithChild').length, 0);
});

test('shows in the task list what became of a submitted booking', async t => {
  const { site, assistant } = await start(t);
  const read = await assistant.readMaterials({ region: 'TH', customerText: letter() });
  const { materialId } = await assistant.materialTasks({ action: 'stage', materialId: read.materialId });
  const known = async () => (await assistant.materialTasks()).tasks[0].receipt;
  const prepared = await prepare(assistant, { customerText: '', materialId });
  assert.equal(await known(), undefined);
  await assistant.submit({ id: prepared.id, confirmed: true });
  const { status, siteBookingNo, carrierBookingNo, locked } = await known();
  assert.deepEqual([status, siteBookingNo, carrierBookingNo, locked], ['submitted', 'EGBK2701001', undefined, false]);
  const [booking] = site.bookings.values();
  Object.assign(booking, { bkNo: 'BKSIT4321', blNo: 'SITGLCSH123456', status: 4 });
  await assistant.receipt({ id: prepared.id, refresh: true });
  const later = await known();
  assert.deepEqual([later.carrierBookingNo, later.billOfLadingNo, later.locked], ['BKSIT4321', 'SITGLCSH123456', true]);
});

test('never repeats a save that SITC may have received', async t => {
  const outcomes = {
    // SITC turned the booking down and lists nothing new, so it can be corrected and sent again.
    refused: { reply: site => site.refuse('舱位已满'), status: 'blocked', pending: /SITC 未接受本次提交：舱位已满/ },
    // The answer was lost, but the booking is there.
    lost: { reply: (site, body) => { site.keep(body); throw new TypeError('fetch failed'); }, status: 'submitted' },
    // SITC says that it saved the booking, but not under which number.
    unnumbered: { reply: (site, body) => { site.keep(body); return null; }, status: 'submitted' },
    unlisted: { reply: () => null, status: 'pending-verification', message: /我的订舱/ },
    // The answer was lost and nothing is listed yet.
    unknown: { reply: () => { throw new TypeError('fetch failed'); }, status: 'pending-verification', message: /我的订舱/ },
    // SITC's gateway answered for a service that may have taken the booking before it broke down.
    broken: { reply: site => site.json({ success: false, errorMessages: ['远端服务调用异常:Read timed out'] }), status: 'pending-verification', message: /我的订舱/ },
    // A connection that never opened has sent nothing.
    offline: { reply: () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }); }, status: 'blocked', pending: /无法连接 SITC/ },
  };
  for (const [name, { reply, status, pending, message }] of Object.entries(outcomes)) await t.test(name, async t => {
    const { site, assistant } = await start(t);
    const { id } = await prepare(assistant);
    site.replies.saveWithChild = body => reply(site, body);
    const result = await assistant.submit({ id, confirmed: true });
    assert.equal(result.status, status);
    if (pending) assert.ok(result.pending.some(item => pending.test(item)), JSON.stringify(result.pending));
    if (message) assert.match(result.message, message);
    const sent = site.sent('saveWithChild').length;
    assert.equal(sent, name === 'offline' ? 2 : 1);
    delete site.replies.saveWithChild;
    const second = await assistant.submit({ id, confirmed: true });
    // Only a booking that SITC does not hold can be sent once more.
    assert.equal(site.sent('saveWithChild').length, sent + (status === 'blocked' ? 1 : 0));
    assert.equal(second.status, status === 'blocked' ? 'submitted' : status);
  });
});

test('fills in the ports of a letter by name and asks SITC only about names it does not know', async t => {
  const { site, assistant } = await start(t), codes = ports => ports.map(port => port?.code);
  const read = changes => assistant.readMaterials({ region: 'ID', customerText: letter(changes) });
  // BATAM and TOKYO have the five letters of a port code.
  const { route } = await read({ POL: 'BATAM', POT: 'shanghai/xiamen', POD: 'TOKYO' });
  assert.deepEqual(codes([route.origin, route.destination, ...route.transitPorts]), ['IDBAT', 'JPTYO', 'CNSHA', 'CNXMN']);
  assert.equal(route.origin.localName, '巴淡');
  assert.equal(site.sent('queryListPort').length, 0);

  site.replies.queryListPort = (_, { query }) => ({ totalRecord: 1, records: query.portName === '%NEW HARBOUR%'
    ? [{ portCode: 'IDNEW', portName: 'NEW HARBOUR', portNameCn: '', countryCode: 'ID' }] : [] });
  assert.deepEqual(codes(Object.values((await read({ POL: 'NEW HARBOUR', POD: 'CNZZZ' })).route).slice(0, 2)), ['IDNEW', 'CNZZZ']);
  assert.equal(site.sent('queryListPort').length, 1);
});

test('names the transfer port of a through service and shows its legs before anything is confirmed', async t => {
  // The place of receipt comes as a name, and BATAM has the five letters of a port code.
  const service = (voyage, etd, onward) => transfer({ legs: [sailing({ from: 'IDBAT', voyage, etd: `${etd} 09:00`, eta: `${day(17)} 21:00` }),
    sailing({ from: 'CNSHA', to: 'JPTYO', vessel: 'GLORY DEMO', code: 'GLD', voyage: '2702', leg: 'E', lane: 'T5', terminal: 'WG5', ...onward })] });
  const { site, assistant } = await start(t, { sailings: [
    service('2701', day(10), { etd: `${day(19)} 18:00`, eta: `${day(22)} 17:00` }),
    service('2703', day(12), { etd: `${day(26)} 17:00`, eta: `${day(23)} 12:00` }),
    service('2705', day(14), { etd: `${day(16)} 17:00`, eta: `${day(24)} 12:00` }),
  ] });
  const { sailings } = await search(assistant, { origin: 'IDBAT', destination: 'JPTYO', region: 'ID', mode: 'transfer',
    customerText: letter({ POL: 'BATAM', POD: 'TOKYO' }) });
  assert.deepEqual(sailings.map(({ voyage, viaCodes, terminal }) => [voyage, viaCodes, terminal]),
    ['2701N', '2703N', '2705N'].map(voyage => [voyage, ['CNSHA'], 'B5']));

  const [good, late, missed] = sailings, shown = await assistant.prepare({ id: good.id });
  assert.deepEqual(shown.booking.legs.map(leg => [leg.from, leg.to, leg.vessel, leg.etd, leg.eta]), [
    ['IDBAT', 'CNSHA', 'SITC SHUNDE 2701N', day(10), day(17)], ['CNSHA', 'JPTYO', 'GLORY DEMO 2702E', day(19), day(22)]]);
  assert.equal(shown.warnings.some(warning => warning.includes('中转第')), false);
  // SITC accepts a connection whose dates cannot hold. The person hears about it first.
  const doubtful = await assistant.prepare({ id: late.id, replaceId: good.id });
  assert.equal(doubtful.warnings[0], `SITC 中转第 2 程 CNSHA→JPTYO 的抵港日 ${day(23)} 早于开航日 ${day(26)}，请先向 SITC 核对。`);
  const broken = await assistant.prepare({ id: missed.id, replaceId: late.id });
  assert.equal(broken.warnings[0], `SITC 中转第 2 程 CNSHA→JPTYO 的开航日 ${day(16)} 早于前一程抵港日 ${day(17)}，请先向 SITC 核对。`);
  assert.deepEqual([broken.pending, broken.readyToSubmit], [[], true]);

  assert.equal((await assistant.submit({ id: missed.id, confirmed: true })).status, 'submitted');
  const form = savedForm(site);
  assert.deepEqual([form.por, form.pol, form.pod, form.del, form.vesselCode, form.eta], ['IDBAT', 'IDBAT', 'JPTYO', 'JPTYO', 'SDE', `${day(24)} 12:00:00`]);
  assert.deepEqual(form.webBkRoutingComs.map(leg => [leg.vesselCode, leg.lineType, leg.carrier, leg.portFrom, leg.portTo, leg.eta]),
    [['SDE', 1, 'SIT', 'IDBAT', 'CNSHA', `${day(17)} 21:00:00`], ['GLD', 1, 'SIT', 'CNSHA', 'JPTYO', `${day(24)} 12:00:00`]]);
});

test('rebuilds the itinerary along the transfer ports of the letter', async t => {
  const first = sailing({ to: 'HKHKG', eta: `${day(14)} 08:00` });
  const onward = options => sailing({ from: 'HKHKG', lane: 'CKV', ...options });
  const placeholder = onward({ vessel: 'T/S', code: 'T/S', voyage: 'T/S', leg: '-', lane: 'T/S', etd: `${day(16)} 00:00`, eta: `${day(20)} 00:00` });
  const { site, assistant } = await start(t, { sailings: [
    transfer({ legs: [first, placeholder], podHidden: 'CNSHA', pod: 'SHANGHAI', podEtaStr: `${day(18)} 09:00` }), first,
    onward({ vessel: 'SITC EARLY', code: 'ERL', voyage: '2699', etd: `${day(13)} 12:00`, eta: `${day(16)} 09:00` }),
    onward({ vessel: 'SITC FULL', code: 'FUL', voyage: '2701', etd: `${day(15)} 02:00`, eta: `${day(17)} 09:00`, status: '1' }),
    onward({ vessel: 'SITC MACAO', code: 'MCO', voyage: '2703', etd: `${day(15)} 12:00`, eta: `${day(18)} 09:00` }),
    onward({ vessel: 'SITC LATER', code: 'LTR', voyage: '2707', etd: `${day(22)} 12:00`, eta: `${day(25)} 09:00` }),
  ] });
  const prepared = await prepare(assistant, { mode: 'transfer', customerText: letter({ POT: 'HONG KONG' }) });
  assert.deepEqual(prepared.booking.legs.map(({ from, to, vessel }) => [from, to, vessel]),
    [['THLCH', 'HKHKG', 'SITC SHUNDE 2701N'], ['HKHKG', 'CNSHA', 'SITC MACAO 2703N']]);
  assert.deepEqual(prepared.pending, []);
  assert.equal((await assistant.submit({ id: prepared.id, confirmed: true })).status, 'submitted');
  const form = savedForm(site);
  assert.equal(form.tsFlag, 1);
  assert.deepEqual(form.webBkRoutingComs.map(row => [row.tripNumber, row.portFrom, row.portTo, row.vesselCode, row.voyageNo, row.etd]),
    [[1, 'THLCH', 'HKHKG', 'SDE', '2701', `${day(10)} 10:00:00`], [2, 'HKHKG', 'CNSHA', 'MCO', '2703', `${day(15)} 12:00:00`]]);
});

test('offers a service that SITC lists via another port than the letter, and books it along the letter', async t => {
  const { site, assistant } = await start(t, { sailings: [
    transfer({ legs: [sailing({ to: 'HKHKG', eta: `${day(13)} 08:00` }),
      sailing({ from: 'HKHKG', vessel: 'SITC MACAO', code: 'MCO', voyage: '2703', etd: `${day(15)} 12:00`, eta: `${day(20)} 09:00` })] }),
    sailing({ to: 'CNNGB', eta: `${day(16)} 08:00` }),
    sailing({ from: 'CNNGB', vessel: 'SITC PENANG', code: 'PNG', voyage: '2705', etd: `${day(17)} 12:00`, eta: `${day(20)} 07:00` }),
  ] });
  const options = { mode: 'transfer', customerText: letter({ POT: 'NINGBO' }) };
  const { sailings: [listed] } = await search(assistant, options);
  assert.deepEqual([listed.voyage, listed.viaCodes, listed.eta], ['2701N', ['HKHKG'], `${day(20)} 09:00`]);
  const prepared = await assistant.prepare({ id: listed.id });
  assert.deepEqual(prepared.booking.legs.map(({ from, to, vessel }) => [from, to, vessel]),
    [['THLCH', 'CNNGB', 'SITC SHUNDE 2701N'], ['CNNGB', 'CNSHA', 'SITC PENANG 2705N']]);
  assert.deepEqual([prepared.pending, prepared.readyToSubmit], [[], true]);
  // The ship along the letter may arrive on another day than the listed service, whose date stays in the header.
  site.sailings.at(-1).podEtaStr = `${day(22)} 07:00:00`;
  const [again] = (await search(assistant, options)).sailings, later = await assistant.prepare({ id: again.id, replaceId: prepared.id });
  assert.deepEqual([later.pending, later.readyToSubmit, later.warnings[0]], [[], true, headerNotice('CNSHA', day(20), day(22))]);
  // The departure is another matter. The letter names the ship alone, and along its port that ship sails a day after the header.
  site.sailings[1] = sailing({ to: 'CNNGB', etd: `${day(11)} 10:00`, eta: `${day(16)} 08:00` });
  const named = letter({ POT: 'NINGBO', 'Vessel Name / Voyage No.': 'SITC SHUNDE 2701N' });
  const [moved] = (await search(assistant, { ...options, customerText: named })).sailings;
  await assert.rejects(assistant.prepare({ id: moved.id, replaceId: again.id }), new RegExp(`表头开航日 ${day(10)} 与首程 ${day(11)} 不一致`));
  // A port typed into the search does narrow the list.
  const narrowed = await search(assistant, { ...options, customerText: letter(), transitPort: 'CNNGB' });
  assert.equal(narrowed.sailings.some(({ viaCodes }) => viaCodes.includes('HKHKG')), false);
  assert.equal(site.sent('saveWithChild').length, 0);
});

test('books a letter that repeats its loading or final port as the POT, and as the POR of a direct sailing', async t => {
  const through = transfer({ legs: [sailing({ to: 'HKHKG', voyage: '2703', etd: `${day(12)} 10:00`, eta: `${day(16)} 08:00` }),
    sailing({ from: 'HKHKG', vessel: 'SITC MACAO', code: 'MCO', voyage: '2705', etd: `${day(17)} 12:00`, eta: `${day(20)} 09:00` })] });
  const { site, assistant } = await start(t, { sailings: [sailing(), through] });
  for (const [changes, repeated, modes, voyage] of [
    [{ POT: 'SHANGHAI' }, ['CNSHA'], ['direct'], '2701N'],
    [{ POT: 'SHANGHAI', 'Shipping Mode': 'DIRECT' }, ['CNSHA'], ['direct'], '2701N'],
    [{ POT: 'LAEM CHABANG / SHANGHAI', POR: 'LAEM CHABANG' }, ['THLCH', 'CNSHA'], ['direct'], '2701N'],
    [{ POT: 'LAEM CHABANG', 'Shipping Mode': 'TRANSFER' }, ['THLCH'], ['transfer'], '2703N'],
  ]) {
    const { materialId, route } = await assistant.readMaterials({ region: 'TH', customerText: letter(changes) });
    assert.deepEqual([route.repeatedPorts.map(port => port.code), route.transitPort, route.transitPorts], [repeated, undefined, undefined]);
    const found = await search(assistant, { mode: 'auto', customerText: '', materialId });
    assert.deepEqual([found.queriedModes, found.sailings.map(row => row.voyage)], [modes, [voyage]]);
    const prepared = await assistant.prepare({ id: found.sailings[0].id });
    assert.deepEqual([prepared.booking.mode, prepared.pending, prepared.readyToSubmit], [modes[0], [], true]);
    // The next file of the customer can repeat the same ports. Any other place of receipt is still a question.
    if (modes[0] === 'direct') {
      const supplement = 'POL: LAEM CHABANG\nPOR: LAEM CHABANG\nPOT: SHANGHAI\nPOD: SHANGHAI\nHS CODE: 950300';
      const imported = await assistant.importMaterials({ id: prepared.id, region: 'TH', customerText: supplement });
      assert.equal(imported.document.fields.hsCode, '950300');
      await assert.rejects(assistant.importMaterials({ id: prepared.id, region: 'TH', customerText: supplement.replace('POR: LAEM CHABANG', 'POR: BANGKOK') }),
        /接货地 POR/);
    }
  }
  // Beside another port the letter does ask for a transfer, and its order needs a look.
  const { materialId, route } = await assistant.readMaterials({ region: 'TH', customerText: letter({ POT: 'SHANGHAI / HONG KONG' }) });
  assert.deepEqual([route.repeatedPorts, route.transitPorts.map(port => port.code)], [undefined, ['CNSHA', 'HKHKG']]);
  await assert.rejects(search(assistant, { mode: 'auto', customerText: '', materialId }), /中转港不能与起运港或最终目的港重复/);
  assert.equal(site.sent('saveWithChild').length, 0);
});

test('says which ports of a letter fit no port of SITC, and why', async t => {
  const { site, assistant } = await start(t);
  const read = changes => assistant.readMaterials({ region: 'TH', customerText: letter(changes) });
  for (const [text, wrongCountry, codes] of [['PORT KLANG, THAILAND', true, []], ['NOWHERE PORT', false, []], ['HOCHIMIN', false, ['VNITC', 'VNSGN']]]) {
    const { destination, unplaced } = (await read({ POD: text })).route;
    assert.deepEqual([destination, unplaced.map(({ candidates, ...port }) => [port, candidates.map(item => item.code)])],
      [null, [[{ place: 'destination', text, wrongCountry }, codes]]]);
  }
  // A name that contradicts its country needs a person, not SITC.
  assert.deepEqual(site.sent('queryListPort').map(call => call.query.portCode), ['%NOWHERE PORT%', '%HOCHIMIN%']);
  // Five letters can be a part of a name. They are taken for a port code when they name nothing.
  for (const [text, code] of [['KLANG', 'MYPKG'], ['CNZZZ', 'CNZZZ']]) {
    const { destination, unplaced } = (await read({ POD: text })).route;
    assert.deepEqual([destination.code, unplaced], [code, undefined]);
  }
  const { materialId, route } = await read({ POT: 'HONG KONG / NOWHERE', POR: 'ELSEWHERE' });
  assert.deepEqual(route.unplaced.map(({ place, text }) => [place, text]), [['receipt', 'ELSEWHERE'], ['transit', 'NOWHERE']]);
  await assert.rejects(search(assistant, { mode: 'transfer', customerText: '', materialId }), /中转港「NOWHERE」没有唯一对应的 SITC 港口/);
  // A place of receipt can be chosen for a transfer. Until then the letter is not booked as if it named none.
  const received = { customerText: '', materialId: (await read({ POR: 'ELSEWHERE' })).materialId };
  for (const mode of ['auto', 'direct', 'transfer']) {
    await assert.rejects(search(assistant, { ...received, mode }), /接货地「ELSEWHERE」没有唯一对应的 SITC 港口，请选「中转」并填写接货地/);
  }
  const through = transfer({ legs: [sailing({ to: 'HKHKG', eta: `${day(14)} 08:00` }),
    sailing({ from: 'HKHKG', vessel: 'SITC MACAO', code: 'MCO', etd: `${day(16)} 12:00`, eta: `${day(20)} 09:00` })] });
  site.sailings.push(through);
  const chosen = await prepare(assistant, { ...received, mode: 'transfer', receiptPort: 'THLCH' });
  assert.deepEqual([chosen.booking.mode, chosen.readyToSubmit], ['transfer', true]);
});

test('reports a transfer leg without a sailing and saves nothing', async t => {
  const first = sailing({ to: 'HKHKG', eta: `${day(14)} 08:00` });
  const later = sailing({ from: 'HKHKG', vessel: 'SITC MACAO', code: 'MCO', etd: `${day(16)} 12:00`, eta: `${day(20)} 09:00` });
  const { site, assistant } = await start(t, { sailings: [transfer({ legs: [first, later] })] });
  const prepared = await prepare(assistant, { mode: 'transfer', customerText: letter({ POT: 'HONG KONG / NINGBO' }) });
  assert.equal(prepared.readyToSubmit, false);
  assert.equal(prepared.refill, true);
  assert.match(prepared.pending.join('\n'), /HKHKG.*CNNGB/);
  assert.equal((await assistant.submit({ id: prepared.id, confirmed: true })).status, 'blocked');
  assert.equal(site.sent('saveWithChild').length, 0);
});

test('offers no sailing from a port the account may not book from', async t => {
  const { assistant, site } = await start(t);
  const { sailings } = await search(assistant);
  site.replies.validatePortPermission = () => false;
  await assert.rejects(assistant.prepare({ id: sailings[0].id }), { code: 'assistant-refresh-required' });
  assert.equal(site.sent('autoGeneralBlNo').length, 0);
  const denied = await search(assistant);
  assert.equal(denied.permissionDenied, true);
  assert.deepEqual(denied.sailings, []);
});

test('reads bookings of the account and says when SITC wants a new sign-in', async t => {
  const { site, assistant } = await start(t);
  const { id } = await prepare(assistant);
  await assistant.submit({ id, confirmed: true });
  const list = await assistant.bookings({ page: 1, pageSize: 20 });
  assert.equal(list.total, 1);
  assert.equal(list.bookings[0].bookingNo, 'EGBK2701001');
  const { detail } = await assistant.bookingDetail({ id: list.bookings[0].id });
  assert.equal(detail.shipment.vessel, 'SITC SHUNDE');
  assert.equal(detail.shipment.documentType, 'ORIGINAL BL');
  assert.deepEqual(detail.containers.map(({ type, quantity, cargoType }) => [type, quantity, cargoType]), [['40HC', '1', 'DRY']]);
  assert.deepEqual(detail.routing.map(({ from, to, etd, eta }) => [from, to, etd, eta]),
    [['THLCH', 'CNSHA', `${day(10)} 10:00:00`, `${day(17)} 08:00:00`]]);

  site.token = 'ended';
  await assert.rejects(assistant.bookings({}), { code: 'assistant-login-required' });
  assert.deepEqual(await assistant.status(), { open: true, signedIn: false });
});

// The form of this letter as somebody else booked it on SITC's own page, on another ship.
async function bookedElsewhere(t) {
  const { site, assistant } = await start(t);
  await assistant.submit({ id: (await prepare(assistant)).id, confirmed: true });
  return { ...savedForm(site), status: 1, remark: 'BOOKED BY PHONE', vesselName: 'SITC HAIPHONG', vesselCode: 'SHP', voyageNo: '2647',
    saillingDate: `${day(4)} 10:00:00` };
}
const renamed = (form, type, name) => ({ ...form, webBkCustomerComs: form.webBkCustomerComs.map(party => party.customerType !== type ? party
  : { ...party, webBkCusCatalogComs: party.webBkCusCatalogComs.map(item => item.sequence === '1' ? { ...item, catalogContent: name } : item) }) });
const cargoLookups = site => site.sent('searhBookingHeadWebComHistory').filter(({ body }) => body.pol && body.createdFrom);
const sameCargo = '「我的订舱」已有 1 票货物资料相同的订舱，请核对是否同一票：';

test('names a booking at SITC with the same cargo and leaves the decision to the person', async t => {
  const form = await bookedElsewhere(t), { site, assistant } = await start(t);
  const { bookingHeadWebComId, bkNo } = site.keep(form), created = site.bookings.get(bookingHeadWebComId).createTime.slice(0, 10);
  const notice = `${sameCargo}SITC HAIPHONG 2647N，${day(4)} 开航，${created} 创建，状态 确认订舱，订舱号 ${bkNo}。`;
  const { id, ...prepared } = await prepare(assistant);
  assert.deepEqual([prepared.warnings[0], prepared.pending, prepared.readyToSubmit], [notice, [], true]);
  assert.deepEqual([cargoLookups(site).length, cargoLookups(site)[0].body.pol, cargoLookups(site)[0].body.createdFrom],
    [1, 'THLCH', day(-60)]);
  assert.equal(site.sent('loadBookingHeadWebInitProps').length, 1);

  // Other cargo is another question. A remark is not, and neither is the confirmed save.
  assert.equal((await assistant.editDocument({ id, fields: { remark: 'HANDLE WITH CARE' } })).warnings[0], notice);
  assert.equal(cargoLookups(site).length, 1);
  assert.equal((await assistant.editDocument({ id, fields: { grossWeight: '13000' } })).warnings.includes(notice), false);
  assert.equal((await assistant.editDocument({ id, fields: { grossWeight: '12,000.0' } })).warnings[0], notice);
  assert.equal(cargoLookups(site).length, 3);
  // Checking again reads the list again, and the booking may be cancelled by then.
  site.bookings.get(bookingHeadWebComId).status = 3;
  assert.equal((await assistant.review({ id })).warnings.includes(notice), false);
  site.bookings.get(bookingHeadWebComId).status = 1;
  assert.equal((await assistant.review({ id })).warnings[0], notice);
  assert.equal((await assistant.submit({ id, confirmed: true })).status, 'submitted');
  assert.equal(cargoLookups(site).length, 5);
});

test('compares what both bookings say about the cargo', async t => {
  const form = await bookedElsewhere(t), { site, assistant } = await start(t);
  const [box] = form.webBkPreContainerComs, boxes = (...rows) => ({ webBkPreContainerComs: rows.map(row => ({ ...box, ...row })) });
  for (const other of [{ status: 3 }, { pod: 'CNNGB', del: 'CNNGB' }, boxes({ quantity: 2 }), boxes({}, { containerType: '20GP' })]) {
    site.keep({ ...form, ...other });
  }
  const { bookingHeadWebComId: old } = site.keep(form);
  site.bookings.get(old).createTime = `${day(-70)} 09:00:00`;
  const { id, warnings } = await prepare(assistant);
  assert.equal(warnings.some(item => item.includes('我的订舱')), false);
  assert.equal(site.sent('loadBookingHeadWebInitProps').length, 0);

  for (const other of [{ cargoGrossWeight: 12500 }, { cargoQuantity: 90 }, { cargoSize: 61 }, renamed(form, 0, 'OTHER EXPORT CO LTD'),
    renamed(form, 1, 'OTHER TRADING LTD'), { ...renamed(form, 0, ''), cargoDesc: 'STEEL PIPES' }]) site.keep({ ...form, ...other });
  assert.equal((await assistant.review({ id })).warnings.some(item => item.includes('我的订舱')), false);
  assert.equal(site.sent('loadBookingHeadWebInitProps').length, 6);

  // Only a cancelled booking is gone. SITC also has states for a cancelled split or an asked-for cancellation.
  site.bookings.clear();
  const shown = async () => (await assistant.review({ id })).warnings[0];
  for (const [status, name] of [[9, '取消申请'], [10, '草稿'], [13, '补录申请'], [16, '拆并单取消']]) {
    const { bookingHeadWebComId } = site.keep({ ...form, status });
    assert.ok((await shown()).includes(`，状态 ${name}`));
    site.bookings.delete(bookingHeadWebComId);
  }

  // Written differently, or left out by the person who booked.
  for (const same of [{ ...renamed(form, 0, 'Acme Export Co., Ltd.'), cargoDesc: 'Plastic  toys', cargoGrossWeight: '12,000.000' },
    { ...renamed(form, 0, ''), cargoQuantity: 0, cargoSize: 0 }]) {
    const { bookingHeadWebComId } = site.keep({ ...form, ...same });
    assert.ok((await shown()).startsWith(sameCargo));
    site.bookings.delete(bookingHeadWebComId);
  }
  site.keep({ ...form, cargoDesc: 'TOYS OF PLASTIC' });
  assert.match(await shown(), /已有 1 票货物资料相近的订舱.+，货描不同。$/);
  const { bookingHeadWebComId, bkNo } = site.keep(form);
  assert.match(await shown(), new RegExp(`已有 2 票货物资料相同或相近的订舱.+，订舱号 ${bkNo}[。；]`));

  // The list gives the boxes in either order, and the last port only when it is not the port of discharge.
  const opened = async crnt => {
    const before = site.sent('loadBookingHeadWebInitProps').length;
    site.replies.searhBookingHeadWebComHistory = () => ({ totalRecord: 1, records: [{ bookingHeadWebComId, status: 1, pol: 'THLCH', pod: 'CNSHA', del: '',
      crnt, etdLatest: day(4), createTime: `${day(0)} 09:00:00` }] });
    await assistant.review({ id });
    return site.sent('loadBookingHeadWebInitProps').length - before;
  };
  assert.deepEqual([await opened('1*40HC'), await opened('40HC*1'), await opened('1 x 40hc'), await opened('2*40HC'),
    await opened('1*40HC,1*20GP')], [1, 1, 1, 0, 0]);
  // Boxes that the list does not tell are read from the booking.
  assert.equal(await opened(''), 1);
  assert.ok((await shown()).startsWith(sameCargo));
  Object.assign(site.bookings.get(bookingHeadWebComId).form, boxes({ quantity: 2 }));
  assert.equal(await opened(''), 1);
  assert.equal((await shown()).includes('我的订舱'), false);
});

test('says when 我的订舱 could not be compared, or only in part', async t => {
  const form = await bookedElsewhere(t), { site, assistant } = await start(t);
  const unread = '暂时无法读取「我的订舱」，未能核对是否已有货物资料相同的订舱，提交前请先查看「我的订舱」。';
  site.replies.searhBookingHeadWebComHistory = () => site.refuse('系统繁忙');
  const { id, ...prepared } = await prepare(assistant);
  assert.deepEqual([prepared.warnings[0], prepared.pending, prepared.readyToSubmit], [unread, [], true]);
  delete site.replies.searhBookingHeadWebComHistory;
  site.keep(form);
  site.replies.loadBookingHeadWebInitProps = () => site.refuse('系统繁忙');
  assert.equal((await assistant.editDocument({ id, fields: { remark: 'HANDLE WITH CARE' } })).warnings[0], unread);
  delete site.replies.loadBookingHeadWebInitProps;
  assert.ok((await assistant.editDocument({ id, fields: { remark: 'KEEP DRY' } })).warnings[0].startsWith(sameCargo));

  // A busy lane: the latest twelve are opened, and three of them are named.
  site.bookings.clear();
  for (let age = 14; age > 0; age -= 1) {
    const { bookingHeadWebComId } = site.keep({ ...renamed(form, 0, 'OTHER EXPORT CO LTD'), voyageNo: String(2600 + age) });
    site.bookings.get(bookingHeadWebComId).createTime = `${day(-age)} 09:00:00`;
  }
  const opened = site.sent('loadBookingHeadWebInitProps').length;
  assert.equal((await assistant.review({ id })).warnings[0],
    '「我的订舱」中同航线、同箱量的订舱较多，只比对了最近创建的 12 票，未见货物资料相同的订舱。');
  assert.equal(site.sent('loadBookingHeadWebInitProps').length, opened + 12);
  for (const booking of site.bookings.values()) booking.form = { ...form, voyageNo: booking.form.voyageNo };
  const [busy] = (await assistant.review({ id })).warnings;
  assert.ok(busy.startsWith('「我的订舱」已有 12 票货物资料相同的订舱，请核对是否同一票，以下为最近创建的 3 票：'));
  assert.deepEqual(busy.match(/SITC HAIPHONG 26\d\dN/g), ['SITC HAIPHONG 2601N', 'SITC HAIPHONG 2602N', 'SITC HAIPHONG 2603N']);
  assert.ok(busy.endsWith('同航线、同箱量的订舱较多，只比对了最近创建的 12 票。'));

  // The person has read that the list could not be compared. A confirmed save goes ahead without another try.
  site.replies.searhBookingHeadWebComHistory = () => site.refuse('系统繁忙');
  assert.equal((await assistant.review({ id })).warnings[0], unread);
  delete site.replies.searhBookingHeadWebComHistory;
  const lookups = cargoLookups(site).length;
  assert.equal((await assistant.submit({ id, confirmed: true })).status, 'submitted');
  assert.equal(cargoLookups(site).length, lookups);

  // Nothing is looked up before the letter says what is shipped.
  const { site: empty, assistant: other } = await start(t);
  const { warnings, issues } = await prepare(other, { customerText: letter({ 'Gross Weight': '' }) });
  assert.deepEqual([cargoLookups(empty).length, warnings.some(item => item.includes('我的订舱')), issues.some(item => item.path === 'fields.grossWeight')],
    [0, false, true]);
});

test('stops when SITC wants a person at its slider, and never answers for that person', async t => {
  const { site, assistant } = await start(t);
  const { id } = await prepare(assistant), slider = () => site.json({ code: 429 }, 500);
  site.replies.saveWithChild = slider;
  const blocked = await assistant.submit({ id, confirmed: true });
  assert.equal(blocked.status, 'blocked');
  assert.ok(blocked.pending.some(item => /请在 SITC 官网登录同一账号，完成滑块验证后重试/.test(item)));
  assert.equal(site.sent('saveWithChild').length, 1);
  site.replies.queryVoyagePlanPage = slider;
  await assert.rejects(search(assistant), { status: 409, code: 'assistant-verification-required', message: /完成滑块验证后重试/ });
  assert.ok(site.calls.every(({ headers }) => !Object.keys(headers).some(name => /verify-flag/i.test(name))));
});

test('asks SITC about a sign-in once, and leaves it alone after it wanted a person', async t => {
  const { site, assistant } = await start(t), asked = () => site.calls.length;
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  assert.equal((await assistant.status()).signedIn, true);
  const first = asked();
  // Opening the page and then 我的订舱 asks again within moments.
  for (let i = 0; i < 3; i++) assert.equal((await assistant.status()).signedIn, true);
  assert.equal(asked(), first);
  t.mock.timers.tick(11 * 60000);
  assert.equal((await assistant.status()).signedIn, true);
  assert.equal(asked(), first + 1, 'the user alone, not the booking list again');

  t.mock.timers.tick(11 * 60000);
  site.replies.getSessionAttrsAndNoPermits = () => site.json({ code: 429 }, 500);
  for (let i = 0; i < 3; i++) assert.deepEqual(await assistant.status(), { open: true, signedIn: false, verification: true });
  assert.equal(asked(), first + 2);
  delete site.replies.getSessionAttrsAndNoPermits;
  t.mock.timers.tick(31000);
  assert.equal((await assistant.status()).signedIn, true);

  // A sign-in that SITC ends in between is noticed by the next request.
  site.token = 'ended';
  await assert.rejects(assistant.bookings({}), { code: 'assistant-login-required' });
  assert.deepEqual(await assistant.status(), { open: true, signedIn: false });
});

test('uses the cookies SITC renews, for its own site only, and saves them all', async t => {
  const { site, assistant, saved } = await start(t);
  const renew = (...cookies) => () => site.json({ success: true, data: [] }, 200, cookies.map(cookie => ['set-cookie', cookie]));
  site.replies.queryNotice = renew('route=A1; Path=/; Secure; HttpOnly', 'lang=zh; Domain=sitcline.com; Path=/api; Max-Age=3600',
    'other=1; Domain=example.com', 'deep=1; Path=/elsewhere');
  const { id } = await prepare(assistant);
  await assistant.status();
  const names = () => site.calls.at(-1).headers.Cookie.split('; ').map(cookie => cookie.split('=')[0]);
  assert.deepEqual(names(), ['Booking-Token', 'route', 'lang']);
  assert.deepEqual(saved.at(-1).cookies.map(({ name, domain, httpOnly }) => [name, domain, httpOnly]).slice(0, 3),
    [['Booking-Token', 'ebusiness.sitcline.com', false], ['route', 'ebusiness.sitcline.com', true], ['lang', '.sitcline.com', false]]);

  // SITC can hand out the next token with any answer, and the one before it ends at that moment.
  site.replies.saveWithChild = form => {
    site.token = 'next/token=';
    return site.json({ success: true, data: site.keep(form) }, 200,
      [['set-cookie', `Booking-Token=${encodeURIComponent(site.token)}; Path=/`], ['set-cookie', 'route=; Max-Age=0; Path=/']]);
  };
  assert.equal((await assistant.submit({ id, confirmed: true })).status, 'submitted');
  assert.deepEqual(names(), ['Booking-Token', 'lang']);
  assert.equal((await assistant.status()).signedIn, true);
  assert.equal(saved.at(-1).cookies.find(({ name }) => name === 'Booking-Token').value, encodeURIComponent('next/token='));
});

test('leaves few pages behind, however many bookings are opened', async t => {
  const voyages = ['2701', '2703', '2705', '2707', '2709', '2711', '2713', '2715'];
  const { site, assistant, contexts } = await start(t, { sailings: voyages.map((voyage, index) =>
    sailing({ voyage, etd: `${day(10 + index)} 10:00`, eta: `${day(17 + index)} 08:00` })) });
  let last;
  for (const index of voyages.keys()) {
    const { sailings } = await search(assistant);
    last = await assistant.prepare({ id: sailings[index].id });
  }
  assert.deepEqual([contexts.length, contexts[0].pages().length], [1, 6]);
  assert.equal((await assistant.submit({ id: last.id, confirmed: true })).status, 'submitted');
  assert.equal(savedForm(site).voyageNo, '2715');
  assert.equal(site.sent('saveWithChild').length, 1);
});

const dangerousRow = { imoClass: '3', unNo: '1263', packageGroup: 'III', packageType: 'DRUM', properShippingName: 'PAINT', chemicalName: 'PAINT',
  emsCode: 'F-E,S-E', emergencyTel: '+66 2 123 4567', quantity: '10', grossWeight: '500', netWeight: '450', packagingCode: '1A1', casNo: '64-17-5',
  size: '1.5', contactName: 'SOMCHAI', contactNumber: '66-2-123-4567', contactType: 'TE', limitedQuantity: 'NO', flashPoint: '25', flashPointUnit: 'C',
  marinePollutant: 'NO' };

test('uploads the MSDS once and saves it with the dangerous goods of the booking', async t => {
  const { site, assistant } = await start(t);
  const prepared = await prepare(assistant), { id } = prepared, { cargo } = prepared.document;
  Object.assign(cargo, { type: 'DG' });
  cargo.groups.dg = { enabled: true, rows: [dangerousRow] };
  const edited = await assistant.editDocument({ id, cargo, containers: [{ type: '40HC', quantity: '1', cargoType: 'SEMI-HAZ' }] });
  assert.equal(edited.readyToSubmit, false);
  assert.deepEqual(edited.pending, ['危险品：MSDS附件需要上传。']);

  const act = (action, values) => assistant.attachment({ id, action, ...values });
  const base64 = Buffer.from('%PDF-1.7 DEMO').toString('base64');
  const { attachment: { file } } = await act('add', { file: { name: 'MSDS.pdf', base64 } });
  const send = () => act('upload', { confirmed: true, attachmentId: file.id, unNos: ['1263'] });
  site.replies.uploadFile = () => site.refuse('文件服务繁忙');
  await assert.rejects(send(), error => error.code === 'assistant-attachment-blocked' && /文件服务繁忙/.test(error.message));
  delete site.replies.uploadFile;
  const uploaded = await send();
  assert.equal(uploaded.attachment.uploaded, true);
  assert.deepEqual(uploaded.pending, []);
  const sent = site.sent('uploadFile').at(-1).body;
  assert.equal(sent.get('bucket'), 'commerce');
  assert.equal(await sent.get('file').text(), '%PDF-1.7 DEMO');

  assert.equal((await assistant.submit({ id, confirmed: true })).status, 'submitted');
  const form = savedForm(site), [row] = form.webBkImoComs;
  assert.deepEqual([form.dgCheckFlag, form.webBkPreContainerComs[0].cargoTypeCode, row.unSeriseNo, row.classType, row.packageDesc, row.packageCode,
    row.casNo1, row.casNo2, row.casNo3, row.flashPoint, row.rateBase, row.isPolutionFlag, row.limitQuantity],
  [1, '0003', '1263', '3', 'III', 'DRUM', '64', '17', '5', 25, 'C', 0, 0]);
  assert.deepEqual(form.webBkImoComFiles.map(({ fileKey, fileName }) => [fileKey, fileName]), [['file-1', 'MSDS.pdf']]);
  // SITC's page writes the clock of a computer in China.
  assert.ok(Math.abs(Date.parse(form.webBkImoComFiles[0].createdDtmLoc.replace(' ', 'T') + '+08:00') - Date.now()) < 60000);
  assert.deepEqual(form.webBkCargoComs[0].webBkImoComs, form.webBkImoComs);
});

const feeder = (etd, eta) => sailing({ from: 'CNXMN', to: 'CNFOC', vessel: 'T/S', code: 'T/S', voyage: 'T/S', leg: '-', lane: 'T/S',
  lineType: '0', etd, eta });
const fuzhou = { destination: 'CNFOC', mode: 'transfer' };

test('keeps the dates of SITC’s domestic feeder, or estimates them behind Xiamen when SITC gives none', async t => {
  const coast = sailing({ from: 'CNSHA', to: 'CNXMN', vessel: 'SITC EAST', code: 'EST', voyage: '2705', leg: 'S', etd: `${day(19)} 12:00`,
    eta: `${day(21)} 09:00` });
  for (const [POT, legs, dates] of [
    ['XIAMEN', [sailing({ to: 'CNXMN' }), feeder(`${day(18)} 00:00`, `${day(19)} 00:00`)], [day(18), day(19)]],
    ['SHANGHAI / XIAMEN', [sailing(), coast, feeder('', '')], [day(22), day(25)]],
  ]) {
    const { site, assistant } = await start(t, { sailings: [transfer({ legs })] });
    const prepared = await prepare(assistant, { ...fuzhou, customerText: letter({ POD: 'FUZHOU', POT }) });
    assert.deepEqual([prepared.booking.pod, prepared.booking.del, prepared.pending], ['CNXMN', 'CNFOC', []]);
    assert.equal((await assistant.submit({ id: prepared.id, confirmed: true })).status, 'submitted');
    const row = savedForm(site).webBkRoutingComs.at(-1);
    assert.deepEqual([row.tripNumber, row.lineType, row.vesselName, row.portFrom, row.portTo, row.carrier, row.etd, row.eta],
      [legs.length, 0, 'T/S', 'CNXMN', 'CNFOC', 'SIT', ...dates.map(date => `${date} 00:00:00`)]);
  }
});

// SITC's page never moves the arrival date of its header, and it saves the booking all the same.
const headerNotice = (port, header, arrival) => `SITC 表头的 ${port} 抵港日为 ${header}，与航段的 ${arrival} 不一致。` +
  '表头日期由 SITC 锁定，会随本票提交。实际抵港日请看中转航段。';

test('books the onward legs behind an Indonesian first leg and names the arrival that SITC keeps in the header', async t => {
  const onward = [sailing({ from: 'CNSHA', to: 'CNXMN', vessel: 'SITC EAST', code: 'EST', voyage: '2705', leg: 'S', etd: `${day(19)} 12:00`,
    eta: `${day(21)} 09:00` }), sailing({ from: 'CNXMN', to: 'CNFOC', vessel: 'SITC NORTH', code: 'NTH', voyage: '2709', etd: `${day(22)} 12:00`,
    eta: `${day(23)} 09:00` })];
  const open = async (origin, POL, coast = onward) => {
    const { site, assistant } = await start(t, { sailings: [sailing({ from: origin }), ...coast] });
    const found = await search(assistant, { ...fuzhou, region: 'ID', origin, rangeWeeks: 4, customerText: letter({ POL, POD: 'FUZHOU',
      POT: 'SHANGHAI / XIAMEN', 'Vessel Name / Voyage No.': 'SITC SHUNDE 2701N', ETD: day(10) }) });
    assert.deepEqual(found.sailings.map(({ destination, viaCodes, firstLegOnly }) => ({ destination, viaCodes, firstLegOnly })),
      [{ destination: 'CNFOC', viaCodes: ['CNSHA', 'CNXMN'], firstLegOnly: true }]);
    return { site, assistant, prepared: await assistant.prepare({ id: found.autoPickId }) };
  };
  const batam = await open('IDBAT', 'BATAM', [onward[0], feeder('', '')]), { id, booking, pending, warnings, readyToSubmit } = batam.prepared;
  assert.deepEqual(booking.legs.map(({ to, eta }) => [to, eta]), [['CNSHA', day(17)], ['CNXMN', day(21)], ['CNFOC', day(25)]]);
  assert.deepEqual([pending, readyToSubmit, warnings[0]], [[], true, headerNotice('CNXMN', day(17), day(21))]);
  assert.equal((await batam.assistant.submit({ id, confirmed: true })).status, 'submitted');
  const form = savedForm(batam.site);
  assert.deepEqual([form.status, form.pol, form.pod, form.del, form.eta], [11, 'IDBAT', 'CNXMN', 'CNFOC', `${day(17)} 08:00:00`]);
  assert.deepEqual(form.webBkRoutingComs.map(row => [row.portTo, row.vesselName, row.eta.slice(0, 10)]),
    [['CNSHA', 'SITC SHUNDE', day(17)], ['CNXMN', 'SITC EAST', day(21)], ['CNFOC', 'T/S', day(25)]]);

  // A ship goes all the way to the final port here, so SITC's list shows the date of the header as the arrival there.
  const jakarta = await open('IDJKT', 'JAKARTA');
  assert.deepEqual([jakarta.prepared.booking.pod, jakarta.prepared.booking.eta, jakarta.prepared.warnings[0]],
    ['CNFOC', '', headerNotice('CNFOC', day(17), day(23))]);
  const reference = { id: jakarta.prepared.id };
  assert.equal((await jakarta.assistant.submit({ ...reference, confirmed: true })).status, 'submitted');
  assert.equal(savedForm(jakarta.site).eta, `${day(17)} 08:00:00`);
  Object.assign(jakarta.site.bookings.values().next().value, { bkNo: 'BKSIT4321', status: 4 });
  const { receipt, receipts } = await jakarta.assistant.receipt({ ...reference, refresh: true });
  assert.equal(receipt.carrierBookingNo, 'BKSIT4321');
  assert.ok(receipts.length && receipts.every(({ zh }) => zh.includes(day(23)) && !zh.includes(day(17))));
});

test('reads a locked booking with its shipping instruction for the account', async t => {
  const { site, assistant } = await start(t);
  const { id } = await prepare(assistant);
  await assistant.submit({ id, confirmed: true });
  const [booking] = site.bookings.values();
  Object.assign(booking, { bkNo: 'BKSIT4321', blNo: 'SITLCB1234567', status: 4 });
  for (const reference of ['BKSIT4321', 'SITLCB1234567']) {
    const { ticket, materials } = await assistant.readLockedReference({ reference });
    assert.equal(ticket.siteBookingNo, 'BKSIT4321');
    assert.equal(ticket.billOfLadingNo, 'SITLCB1234567');
    assert.ok(materials);
  }
  assert.equal((await assistant.readLockedVoyage({ vesselName: 'SITC SHUNDE', voyage: '2701N' })).length, 1);
  await assert.rejects(assistant.readLockedReference({ reference: 'BKSIT0000' }), /我的订舱未返回可核实的相同记录/);
  booking.status = 11;
  await assert.rejects(assistant.readLockedReference({ reference: 'BKSIT4321' }), /不处于锁定状态/);
});
