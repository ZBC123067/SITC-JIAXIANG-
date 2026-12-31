import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { browserOperation } from '../server/assistant-browser.mjs';
import { runtimeFiles } from '../server/vendor/sitc-assistant/runtime.mjs';

const runtimeDirectory = new URL('../server/vendor/sitc-assistant/', import.meta.url);
const schedulePage = 'https://ebusiness.sitcline.com/#/bookingSpace/bookingSpaceList';

async function loadRuntime(overrides = {}) {
  const sandbox = vm.createContext({ URL, URLSearchParams, AbortSignal, ...overrides });
  for (const file of runtimeFiles) {
    const source = await readFile(new URL(file, runtimeDirectory), 'utf8');
    vm.runInContext(source, sandbox, { filename: file });
  }
  return sandbox;
}

test('loads the booking assistant scripts in their content-script order without browser extension globals', async () => {
  const runtime = await loadRuntime();
  assert.equal(runtime.chrome, undefined);
  assert.equal(runtime.SitcPortal.listener, undefined);
  assert.equal(typeof runtime.SitcPortal.search, 'function');
  assert.equal(typeof runtime.SitcPortal.selectSchedule, 'function');
  const document = runtime.ShipmentCore.parseText('POL: THLCH\nPOD: CNSHA\nETD: 2026-12-30', { region: 'TH' });
  assert.equal(document.fields.pol, 'THLCH');
  assert.equal(document.fields.pod, 'CNSHA');
});

test('only the filling mode can reach the DOM, without accepting a save, submit, or attachment upload', async () => {
  const runtime = await loadRuntime({
    document: { querySelectorAll() { assert.fail('An unsupported operation attempted to access the page'); } },
    navigator: { locks: { request() { assert.fail('An unsupported operation attempted to acquire a lock'); } } },
  });
  for (const payload of [
    { mode: 'draft', fillAvailable: true }, { mode: 'submit', fillAvailable: true },
    { mode: 'fill' }, { mode: 'fill', fillAvailable: true, attachments: [{ name: 'attachment.pdf' }] },
  ]) {
    const result = await runtime.SitcPortal.fill(payload);
    assert.equal(result.ok, false);
    assert.equal(result.beforeSave, true);
    assert.match(result.error, /预填|附件/);
  }
});

test('only zero net cargo weight can be read back as a blank SITC value', async () => {
  const { ShipmentCore: core, SitcPortal: portal } = await loadRuntime();
  const doc = core.parseText('POL: CNSHA\nPOD: IDJKT\nGross Weight: 500', { region: 'SH' });
  for (const value of ['', '0', '0.000', 0, '123.45', '-1', '0 LBS', '0x0', '1.2.3']) {
    doc.fields.netWeight = value;
    const broken = core.validate(doc).some(issue => issue.path === 'fields.netWeight');
    assert.equal(broken, ['-1', '0 LBS', '0x0', '1.2.3'].includes(value), String(value));
  }
  const check = (key, expected, value) => portal.verifyFieldWrites([{ key, expected, input: { value }, label: key }]);
  assert.ok(check('netWeight', '0.000', ''));
  assert.ok(check('netWeight', '0', '0.00'));
  for (const args of [['netWeight', '5.50', ''], ['netWeight', '0', '5.50'], ['grossWeight', '0', '']]) {
    assert.throws(() => check(...args), /回读不一致/);
  }
});

async function loadScheduleRuntime(hasPermission = () => true) {
  return loadRuntime({
    location: new URL(schedulePage),
    document: { cookie: 'Booking-Token=fixture', querySelectorAll() { return []; } },
    async fetch(request) {
      const url = new URL(request);
      if (url.pathname.endsWith('/queryListPort')) {
        const portCode = url.searchParams.get('portCode').replaceAll('%', '');
        return { ok: true, json: async () => ({ success: true, data: { totalRecord: 1, records: [{ portCode, portName: portCode }] } }) };
      }
      if (url.pathname.includes('/validatePortPermission/')) {
        return { ok: true, json: async () => ({ success: true, data: hasPermission() }) };
      }
      assert.match(url.pathname, /queryVoyagePlanPage$/);
      return { ok: true, json: async () => ({ success: true, data: { records: ['3', '2', '1', '0', '', 'Space'].map((status, index) => ({
        status, polHidden: 'THLCH', podHidden: 'CNSHA', vesselName: 'SITC TEST', voyageNo: `${10 + index}`, voyageLeg: 'N',
        polEtdStr: '2027-01-01', podEtaStr: '2027-01-08', voyagePlanId: index + 1,
      })) } }) };
    },
  });
}

test('requires both a known positive carrier status and the current account port permission', async () => {
  let permitted = true;
  const runtime = await loadScheduleRuntime(() => permitted);
  const criteria = { startDate: '2026-12-30', mode: 'DIRECT' };
  const document = { fields: { pol: 'THLCH', pod: 'CNSHA' } };
  const allowed = await runtime.SitcPortal.search(document, criteria);
  assert.equal(allowed.ok, true, allowed.error);
  assert.equal(allowed.incompleteVesselSearch, true);
  assert.deepEqual(Array.from(allowed.candidates, candidate => candidate.bookable), [true, true, false, false, false, false]);
  permitted = false;
  const blocked = await runtime.SitcPortal.search(document, criteria);
  assert.equal(blocked.ok, true, blocked.error);
  assert.equal(blocked.candidates.some(candidate => candidate.bookable), false);
});

// SITC answers an expired sign-in with HTTP 200 and this body, not with HTTP 401.
const expiredReply = { ok: true, status: 200,
  json: async () => ({ errorMessages: ['获取Token失败.'], errorCode: 10000, success: false }) };

test('a sign-in rejected by SITC asks for a new sign-in instead of reading the visible page', async () => {
  for (const rejection of [expiredReply, { ok: false, status: 401 }]) {
    const runtime = await loadRuntime({
      location: new URL(schedulePage),
      document: { cookie: 'Booking-Token=expired', querySelectorAll() { return []; } },
      async fetch(request) {
        const url = new URL(request);
        if (!url.pathname.endsWith('/queryListPort')) return rejection;
        const portCode = url.searchParams.get('portCode').replaceAll('%', '');
        return { ok: true, json: async () => ({ success: true, data: { totalRecord: 1, records: [{ portCode, portName: portCode }] } }) };
      },
    });
    const result = await runtime.SitcPortal.search({ fields: { pol: 'THLCH', pod: 'CNSHA' } }, { startDate: '2026-12-30', mode: 'DIRECT' });
    assert.equal(result.ok, false);
    assert.equal(result.context.kind, 'LOGIN_REQUIRED');
    assert.match(result.error, /登录已失效/);
    assert.equal(result.candidates.length, 0);
  }
});

test('the account check treats only an explicit SITC rejection as signed out', async () => {
  let reply;
  const runtime = await loadRuntime({ location: new URL(schedulePage), fetch: async () => reply,
    document: { cookie: 'Booking-Token=fixture', querySelectorAll() { return []; } } });
  const invoke = vm.runInContext(`(${browserOperation.toString()})`, runtime);
  const check = async value => { reply = value; return structuredClone(await invoke('identity')); };
  const json = (body, status = 200) => ({ ok: status === 200, status, json: async () => body });
  const page = status => ({ ok: false, status, json: async () => { throw new SyntaxError('This is a page.'); } });
  for (const rejection of [expiredReply, page(401), json({ success: false, code: '401' }),
    json({ success: true, sessionAttrs: { loginUser: null } })]) {
    assert.deepEqual(await check(rejection), { ids: [], signedOut: true });
  }
  // Other failures say nothing about the sign-in, so the person is not sent to sign in again.
  for (const failure of [page(502), json({ success: true, sessionAttrs: { loginUser: { userCode: 'own01' } } }, 500), json({ success: false, errorCode: 500 }),
    json({ success: false, errorCode: 429 })]) {
    assert.deepEqual(await check(failure), { ids: [] });
  }
  for (const status of [200, 500]) assert.match((await check(json({ code: 429 }, status))).message, /完成滑块验证后重试/);
  assert.deepEqual(await check(json({ success: true, sessionAttrs: { loginUser: { userCode: 'own01' } } })), { ids: ['OWN01'] });
});

test('the browser applies the exact SITC search even when the letter would change vessel, range or POT defaults', async () => {
  const runtime = await loadScheduleRuntime();
  const invoke = vm.runInContext(`(${browserOperation.toString()})`, runtime);
  const document = runtime.ShipmentCore.parseText('POL: THLCH\nPOD: CNSHA', { region: 'TH' });
  const query = Object.freeze({ startDate: '2026-12-30', rangeWeeks: 4, mode: 'TRANSFER', por: 'THLCH', pot: 'SGSIN', vessel: '' });
  document.routing.providedPOT = query.pot;
  const result = await invoke('search', { document, query });
  assert.equal(result.ok, true, result.error);
  const [route] = result.candidates;
  assert.deepEqual(structuredClone(route.evidence.scheduleQuery), query);
  runtime.location.hash = '#/bookingSpace/bookingSpaceDetail';
  runtime.SitcPortal.inspectPage = () => ({ kind: 'NEW_BOOKING', newBooking: true, transfer: true,
    pol: 'THLCH', por: 'THLCH', pod: 'CNSHA', del: 'CNSHA', vessel: 'SITC TEST 10N', etd: '2027-01-01' });
  const request = { taskId: 'JX-42', document, route, query, customerSchedule: { vessel: route.vessel, etd: '2099-01-01' } };
  const filled = await invoke('fill', request);
  assert.equal(filled.ok, true);
  assert.equal(filled.context.vessel, route.vessel);
  for (const change of [{ vessel: route.vessel }, { rangeWeeks: 1 }, { pot: '' }, { startDate: '2026-12-31' }]) {
    await assert.rejects(invoke('fill', { ...request, query: { ...query, ...change } }), /候选不属于当前查询条件/);
  }
});

test('the SITC adapter checks the final page for other bookable rows even without an explicit vessel filter', async () => {
  const pages = [];
  const runtime = await loadRuntime({
    location: { href: schedulePage, origin: new URL(schedulePage).origin },
    document: { cookie: 'Booking-Token=fixture', querySelectorAll() { return []; } },
    async fetch(request, options) {
      const url = new URL(request);
      let data;
      if (url.pathname.endsWith('/queryListPort')) {
        const portCode = url.searchParams.get('portCode').replaceAll('%', '');
        data = { totalRecord: 1, records: [{ portCode, portName: portCode }] };
      } else if (url.pathname.includes('/validatePortPermission/')) data = true;
      else {
        assert.match(url.pathname, /queryVoyagePlanPage$/);
        const { currentPage, pageSize } = JSON.parse(options.body);
        pages.push(currentPage);
        data = { currentPage, totalRecord: pageSize + 1,
          records: Array.from({ length: currentPage === 1 ? pageSize : 1 }, (_, i) => ({
            status: i ? '1' : '3', polHidden: 'THLCH', podHidden: 'CNSHA', vesselName: 'SITC DEMO',
            voyageNo: String(1000 * currentPage + i), voyageLeg: 'N', polEtdStr: '2027-01-01',
            podEtaStr: '2027-01-08', voyagePlanId: 1000 * currentPage + i,
          })) };
      }
      return { ok: true, json: async () => ({ success: true, data }) };
    },
  });
  const result = await runtime.SitcPortal.search({ fields: { pol: 'THLCH', pod: 'CNSHA' } }, { startDate: '2026-12-30', mode: 'DIRECT' });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(pages, [1, 2]);
  assert.equal(result.incompleteVesselSearch, false);
  assert.equal(result.candidates.filter(row => row.bookable).length, 2);
});

const node = (selectors = {}, properties = {}) => ({
  getClientRects: () => [{}], querySelectorAll: selector => selectors[selector] || [],
  querySelector: selector => (selectors[selector] || [])[0] || null,
  classList: { contains: () => false }, ...properties,
});

async function preparedBooking({ missingWeight = false, unknownAfterClick = false, msds = false } = {}) {
  const origin = new URL(schedulePage).origin;
  const location = { origin, href: schedulePage };
  Object.defineProperty(location, 'hash', {
    get() { return new URL(this.href).hash; },
    set(hash) { this.href = origin + '/' + hash; },
  });
  const editable = value => node({}, { value, focus() {}, blur() {}, dispatchEvent() {} });
  const weight = editable(missingWeight ? '' : '900');
  const fields = Object.entries({ VVL: 'SITC SHUNDE 2701N', POL: 'THLCH', POD: 'CNSHA',
    DEL: 'CNSHA', 'POL ETD': '2027-01-01', 'Gross Weight(KG)': weight,
    Remark: msds ? 'ASSISTANT TASK: JX-42' : '',
  }).map(([name, value]) => {
    const label = node({}, { textContent: name });
    const input = typeof value === 'string' ? editable(value) : value;
    return node({ label: [label],
      'input:not([type="password"]):not([type="hidden"]),textarea,select': [input],
      'input:not([type="hidden"]),textarea,select,[contenteditable="true"]': [input],
      'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]),textarea,select,[contenteditable="true"]': [input],
    }, { classList: { contains: key => input === weight && key === 'is-required' } });
  });
  const headers = (...names) => [node({ th: names.map(textContent => node({}, { textContent })) })];
  const un = node({}, { value: '0123' });
  const unCell = node({ 'input:not([type="hidden"]),textarea,select,[contenteditable="true"]': [un] });
  const dg = node({ 'thead tr': headers('UN No.', 'IMO Class'), 'tbody tr': [node({ td: [unCell, node()] })] });
  const attachmentRows = [], uploadDialogs = [];
  let changes = 0;
  const time = node({}, { textContent: '2026-12-14 09:23' });
  const file = node({}, { dispatchEvent(event) {
    assert.equal(event.type, 'change');
    changes++;
    attachmentRows.push(node({ td: [node({}, { textContent: file.files[0].name }), time] }));
  } });
  const close = node({}, { click() { uploadDialogs.length = 0; } });
  const uploadDialog = node({ 'input[type="file"]': [file], '.drag-head .dialog-title,.el-dialog__title': [node({}, { textContent: '附件' })],
    '.el-table,table': [node({ 'thead tr': headers('文件名', '上传时间'), 'tbody tr': attachmentRows })],
    '.drag-head .dialog-opt .el-icon-close,.el-dialog__headerbtn': [close],
  }, { getClientRects: () => uploadDialogs, closest: () => null });
  const openAttachment = node({}, { textContent: 'MSDS 上传', click() { uploadDialogs.push(uploadDialog); } });
  const form = node({ label: fields.map(item => item.querySelector('label')), '.el-form-item': fields,
    ...(msds ? { '.el-table,table': [dg], 'button,a[role="button"]': [openAttachment] } : {}) });
  const dialog = number => node({ '.el-message-box__status.el-icon-success': [node()],
    '.el-message-box__message p': [node({}, { textContent: `保存并提交成功【${number}】` })],
  });
  const dialogs = [dialog('EGBKOTHER')], errors = [];
  let clicks = 0;
  const controls = [node({}, { textContent: '保存草稿', click: () => assert.fail('Unexpected draft click') }),
    node({}, { textContent: '保存并提交', click() {
      clicks++;
      if (unknownAfterClick) errors.push(node({}, { textContent: '操作结果等待核实' }));
      else dialogs.push(dialog('EGBKFIXTURE42'));
    } })];
  const queryForm = node({ 'button,a[role="button"]': [node({}, { textContent: '查询' })],
    '.el-form-item': ['起运港', '目的港', '起始时间'].map(textContent => node({ label: [node({}, { textContent })] })),
  });
  const page = { cookie: 'Booking-Token=fixture', querySelectorAll(selector) {
    if (!location.hash.startsWith('#/bookingSpace/bookingSpaceDetail')) return selector === 'form' ? [queryForm] : [];
    return ({ form: [form], 'button,a[role="button"]': controls, '.el-message-box': dialogs, '.el-dialog,[role="dialog"]': uploadDialogs,
      '.el-message--error,.el-form-item__error': errors })[selector] || [];
  } };
  const runtime = await loadRuntime({ location, document: page, setTimeout,
    crypto: globalThis.crypto, TextEncoder, Event, atob, File,
    HTMLInputElement: class { set value(value) { this.value = value; } },
    DataTransfer: class { files = []; items = { add: file => this.files.push(file) }; },
    getComputedStyle: () => ({ visibility: 'visible', display: 'block' }),
    navigator: { locks: { request: (_key, _options, operation) => operation({}) } },
    async fetch(request) {
      const url = new URL(request);
      let data;
      if (url.pathname.endsWith('/queryListPort')) {
        const portCode = url.searchParams.get('portCode').replaceAll('%', '');
        data = { totalRecord: 1, records: [{ portCode, portName: portCode }] };
      } else if (url.pathname.includes('/validatePortPermission/')) data = true;
      else if (url.pathname.endsWith('/queryNotice')) data = [];
      else {
        assert.match(url.pathname, /queryVoyagePlanPage$/);
        data = { records: [{ status: '3', polHidden: 'THLCH', podHidden: 'CNSHA', vesselName: 'SITC SHUNDE',
          voyageNo: '2701', voyageLeg: 'N', polEtdStr: '2027-01-01', podEtaStr: '2027-01-08', voyagePlanId: 7,
        }] };
      }
      return { ok: true, json: async () => ({ success: true, data }) };
    },
  });
  const document = runtime.ShipmentCore.parseText('POL: THLCH\nPOD: CNSHA\nETD: 2027-01-01\nVVL: SITC SHUNDE 2701N', { region: 'TH' });
  const portal = runtime.SitcPortal;
  const result = await portal.search(document, { startDate: '2026-12-30', mode: 'DIRECT' });
  assert.equal(result.ok, true, result.error);
  const request = { taskId: 'JX-42', route: result.candidates[0], document };
  const selected = await portal.selectSchedule(request.route, request.taskId);
  assert.equal(selected.ok, true, selected.error);
  if (msds) Object.assign(document.cargo, { type: 'DG', dg: [{ unNo: '0123', imoClass: '9' }] });
  return { portal, request, controls, weight, clicks: () => clicks, un, time, changes: () => changes };
}

// SITC can move the header of a transfer from the first discharge port to the final port while its form is open, and leave the arrival
// at the first port beside it. As in booking assistant 0.8.48, only an itinerary out of Indonesia that fits in every leg goes on.
test('follows the header SITC moves to the final port of an Indonesian transfer, and names both arrivals', async () => {
  const route = { mode: 'TRANSFER', polCode: 'IDSUB', podCode: 'CNSHA', delCode: 'CNLYG', porCode: 'IDSUB', vessel: 'SITC BATANGAS 2703N', etd: '2027-01-23',
    eta: '2027-02-06', bookable: true, evidence: { source: 'sitc-visible', url: schedulePage, observedAt: '2027-01-02T03:00:00Z', query: {} } };
  const open = async ({ header = {}, second = {}, pol = 'IDSUB' } = {}) => {
    const field = value => node({ 'input:not([type="hidden"])': [node({}, { value })],
      'input:not([type="password"]):not([type="hidden"]),textarea,select': [node({}, { value })] });
    const caption = textContent => node({}, { textContent });
    const values = { VVL: route.vessel, POL: pol, POD: 'CNLYG', DEL: 'CNLYG', POR: pol, 'POL ETD': '2027-01-23 23:00', 'POD ETA': '2027-02-03 21:00', ...header };
    const fields = Object.entries(values).map(([name, value]) => Object.assign(field(value), { querySelector: selector => selector === 'label' ? caption(name) : null }));
    const legs = [{ no: 1, vessel: 'SITC BATANGAS', voyage: '2703', leg: 'N', from: pol, to: 'CNSHA', etd: '2027-01-23 23:00:00', eta: '2027-02-03 21:00:00' },
      { no: 2, vessel: 'YM IDEALS', voyage: '469', leg: 'S', from: 'CNSHA', to: 'CNLYG', etd: '2027-02-05 10:00:00', eta: '2027-02-06 12:00:00', ...second }];
    const table = node({ 'thead tr': [node({ th: ['Trip No', 'Vessel Name', 'Voyage No', 'Voyage Leg', 'Port From', 'Port To', 'Sailling Date', 'To ETA'].map(caption) })],
      'tbody tr': legs.map(row => node({ td: [row.no, row.vessel, row.voyage, row.leg, row.from, row.to, row.etd, row.eta].map(field) })) });
    const form = node({ label: fields.map(item => item.querySelector('label')), '.el-form-item': fields, '.el-table,table': [table] });
    const { SitcPortal: portal, ShipmentCore: core } = await loadRuntime({ location: new URL('https://ebusiness.sitcline.com/#/bookingSpace/bookingSpaceDetail'),
      document: node({ form: [form], 'button,a[role="button"]': [caption('Save Draft')] }), getComputedStyle: () => ({ visibility: 'visible', display: 'block' }) });
    const page = portal.inspectPage(), document = core.parseText(`POL: ${pol}\nPOD: CNLYG\nPOT: SHANGHAI`, { region: 'ID' });
    const request = { taskId: 'JX-42', document, mode: 'fill', attachments: [],
      route: { ...route, polCode: pol, porCode: pol, legs: [{ ...page.transferLegs[0] }, { ...page.transferLegs[1], ...(second.eta ? { eta: '2027-02-06' } : {}) }] } };
    return { page, plan: () => portal.createPlan(request, page).route };
  };
  const { page, plan } = await open();
  assert.deepEqual({ ...page.headerArrival }, { port: 'CNLYG', date: '2027-02-03 21:00', leg: '2027-02-06' });
  assert.equal(page.transferDateWarnings, undefined);
  assert.deepEqual([plan().podCode, plan().podEta], ['CNLYG', '2027-02-06']);
  for (const [changes, message] of [
    [{ header: { POD: 'CNTAO' } }, /POD 与所选路径不一致/], [{ header: { DEL: 'CNTAO' } }, /与所选路径不一致/],
    [{ header: { 'POL ETD': '2027-01-24 23:00' } }, /不一致/], [{ second: { eta: '2027-02-08 12:00:00' } }, /中转船段.*不一致/],
    [{ pol: 'THLCH' }, /POD 与所选路径不一致/],
  ]) assert.throws((await open(changes)).plan, message, JSON.stringify(changes));
  // Another date in the header is still a difference that a person has to settle at SITC.
  const other = await open({ header: { 'POD ETA': '2027-02-04 21:00' } });
  assert.equal(other.page.headerArrival, undefined);
  assert.match(other.page.transferDateWarnings.join(), /抵港日 2027-02-04 与航段 2027-02-06 不一致/);
});

test('corrections update only values previously written and verified on the same form, not manual changes', async () => {
  const { portal, request, weight, clicks } = await preparedBooking({ missingWeight: true });
  const doc = request.document;
  doc.region = 'MY_WEST';
  doc.fields = { pol: 'THLCH', pod: 'CNSHA', vessel: 'SITC SHUNDE 2701N', etd: '2027-01-01', grossWeight: '1100' };
  const fill = replaceOwn => portal.fill({ ...request, mode: 'fill', fillAvailable: true, replaceOwn });
  const first = await fill(false);
  assert.equal(first.ok, true, first.error);
  assert.equal(weight.value, '1100');
  doc.fields.grossWeight = '1200';
  const second = await fill(true);
  assert.equal(second.ok, true, second.error);
  assert.equal(weight.value, '1200');
  const reviewed = portal.reviewPrepared(request);
  assert.equal(reviewed.readyToSubmit, true, reviewed.error);
  weight.value = '900';
  assert.equal(portal.reviewPrepared(request).readyToSubmit, false);
  assert.equal((await portal.submitPrepared(request)).beforeSave, true);
  const rejected = await fill(true);
  assert.match(rejected.skipped.join(' '), /已有不同资料/);
  assert.equal(weight.value, '900');
  assert.equal(portal.reviewPrepared(request).readyToSubmit, false);
  assert.equal(clicks(), 0);
});

test('an explicitly reviewed original is uploaded once to its exact form and its timestamp is checked again without re-uploading', async () => {
  const file = { id: 'original', selected: true, reviewed: true, purpose: 'MSDS', name: 'sample.pdf',
    unNos: ['0123'], base64: Buffer.from('%PDF-1.5 DEMO').toString('base64') };
  for (const changed of [false, true]) {
    const { portal, request, un, time, changes, clicks } = await preparedBooking({ msds: true });
    assert.equal((await portal.reviewPrepared(request)).readyToSubmit, false);
    assert.equal((await portal.uploadPrepared(request, { ...file, reviewed: false })).beforeUpload, true);
    un.value = '0124';
    assert.equal((await portal.uploadPrepared(request, file)).beforeUpload, true);
    assert.equal(changes(), 0);
    un.value = '0123';
    const result = await portal.uploadPrepared(request, file);
    assert.equal(result.ok, true, result.error);
    assert.equal(result.uploaded.id, file.id);
    assert.equal(JSON.stringify(result).includes(file.base64), false);
    assert.equal((await portal.uploadPrepared(request, file)).ok, false);
    assert.equal((await portal.reviewPrepared(request)).readyToSubmit, true);
    assert.equal(clicks(), 0);
    if (changed) time.textContent = '2026-12-14 10:23';
    const saved = await portal.submitPrepared(request);
    assert.equal(saved.ok, !changed, saved.error);
    assert.equal(clicks(), changed ? 0 : 1);
    assert.equal(changes(), 1);
  }
});

test('reviews live required fields and clicks only the bound native submit button once', async () => {
  const { portal, request, weight, clicks } = await preparedBooking({ missingWeight: true });
  const previous = await portal.reviewPrepared(request);
  assert.equal(previous.readyToSubmit, false);
  assert.match(previous.pending[0].message, /Gross Weight/);
  assert.equal((await portal.submitPrepared(request)).beforeSave, true);
  assert.equal(clicks(), 0);
  weight.value = '900';
  assert.equal((await portal.reviewPrepared(request)).readyToSubmit, true);
  const submitted = await portal.submitPrepared(request);
  assert.equal(submitted.submissionConfirmed, true, submitted.error);
  assert.equal(submitted.record.applicationNo, 'EGBKFIXTURE42');
  assert.equal(submitted.beforeSave, false);
  assert.equal((await portal.submitPrepared(request)).ok, false);
  assert.equal(clicks(), 1);
});

test('stops before clicking a disabled button or a different task', async () => {
  const { portal, request, controls, clicks } = await preparedBooking();
  assert.equal((await portal.submitPrepared({ ...request, taskId: 'JX-other' })).beforeSave, true);
  controls[1].disabled = true;
  assert.equal((await portal.submitPrepared(request)).beforeSave, true);
  assert.equal(clicks(), 0);
});

test('returns an uncertain result after one click when the carrier does not confirm the booking', async () => {
  const { portal, request, clicks } = await preparedBooking({ unknownAfterClick: true });
  const pending = await portal.submitPrepared(request);
  assert.equal(pending.beforeSave, false);
  assert.equal(pending.submissionConfirmed, false);
  assert.equal(pending.record, undefined);
  assert.match(pending.error, /我的订舱/);
  assert.equal((await portal.submitPrepared(request)).beforeSave, false);
  assert.equal(clicks(), 1);
});
