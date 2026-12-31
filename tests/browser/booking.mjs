// Local browser test. No saved profiles, real credentials, external requests or official submissions.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createIlogServer } from '../../server/index.mjs';
import { createAssistantBrowser } from '../../server/assistant-browser.mjs';
import { reviewCatalog, reviewCargo } from '../../server/assistant-cargo.mjs';
import runtime from '../../server/vendor/sitc-materials/runtime.cjs';

const account = { id: randomUUID(), sitcLoginId: 'DEMO-TH-2026', displayName: 'Booking test', region: 'TH', sessionSaved: true };
const owner = randomUUID();
const dataDir = await mkdtemp(join(tmpdir(), 'sitc-booking-ui-'));
let sentText;
const assistant = createAssistantBrowser({ dataDir, expectedLoginId: account.sitcLoginId, taskKey: randomBytes(32),
  aiConfig: { endpoint: 'https://example.invalid/chat/completions', model: 'test-only',
    async fetchImpl(_, options) {
      sentText = JSON.parse(options.body).messages[1].content;
      return Response.json({ choices: [{ message: { content: JSON.stringify({ suggestions: [
        { path: 'fields.hsCode', value: '761699', raw: 'Shipping reference 761699' },
      ] }) } }] });
    } },
  lookupPort: async () => ({ ports: [] }), browserType: { launch: () => assert.fail('Unexpected real browser launch') } });
const etd = '2029-01-06';
const sailing = { vessel: 'SITC SAMPLE', voyage: '2901N', origin: 'THBKK', destination: 'CNXMN',
  etd, eta: '2029-01-15', id: randomUUID(), mode: 'direct', bookable: true, availability: 'space' };
const snapshot = { prepared: true, booking: { vessel: sailing.vessel, etd, pol: 'THBKK', pod: 'CNXMN' },
  sources: { 'fields.shipper': [{ source: '托书.xlsx', locator: 'B11' }], 'fields.commodity': [{ source: 'cargo.txt', locator: 'line 3' }] },
  unused: { rows: [{ text: 'TELEX RELEASE', source: 'cargo.txt', locator: 'line 9' }, { text: 'X'.repeat(180), source: '托书.xlsx', locator: 'Sheet1!B40' }], total: 5 },
  document: { region: 'TH', fields: { actualShipper: 'TEST', transportTerms: 'CY-CY', payType: 'PREPAID', freeTime: 'FT',
    shipper: 'DEMO TH', consignee: 'DEMO CN', commodity: 'PAPER BOXES', commodityName: 'PAPER', grossWeight: '1800',
    packageType: 'CTN', packageDesc: 'CARTON' }, containers: [{ type: '20GP', quantity: '2', cargoType: 'DRY' }] },
  pending: [], readyToSubmit: true, catalog: reviewCatalog };
snapshot.document.cargo = reviewCargo(runtime.core.parseText('POL: THBKK\nPOD: CNXMN\nContainer Type & Quantity: 2x20GP', { region: 'TH' }));
const dgSnapshot = structuredClone(snapshot);
dgSnapshot.document.cargo.groups.dg = { enabled: true, rows: [{ unNo: '0123' }, { unNo: '0124' }] };
dgSnapshot.attachment = { unNos: ['0123', '0124'] };
dgSnapshot.readyToSubmit = false;
dgSnapshot.issues = [{ code: 'msds-required', path: 'cargo.dg.0', message: 'MSDS required' }];
let dangerous = false;
let scenario = '';
const calls = [];
let attempt;
const locked = { id: sailing.id, locked: true, receipt: { applicationNo: 'EGBK0123', carrierBookingNo: 'BKSIT12345', status: 'BKG LOCKED' },
  vessel: sailing.vessel, etd, status: 'submitted', versions: 1, receipts: [{ stage: 'booking', version: 1,
    zh: '订舱成功回执\n订舱号 BKSIT12345', en: 'Booking receipt\nBooking number BKSIT12345' }] };
const source = { ticket: { siteBookingNo: 'BKSIT12345', billOfLadingNo: 'SITC123456', status: 'BKG LOCKED' },
  materials: { bookingNo: 'BKSIT12345', billOfLadingNo: 'SITC123456', status: 'BKG LOCKED',
    containers: snapshot.document.containers, equipment: [], routing: [], specialCargo: [], cargo: { description: 'PAPER' },
    shipment: { vessel: 'SITC SAMPLE', voyage: '2901N', etd, pol: 'THBKK', pod: 'CNXMN', del: 'CNXMN' },
    parties: { shipper: { name: 'A' }, consignee: { name: 'B' }, notify: { name: 'C' } } } };
const session = { ...assistant, status: async () => ({ open: true, signedIn: true }),
  lockedQueue: async () => [{ bookingNo: 'BKSIT12345', billNo: 'SITC123456', vessel: sailing.vessel, etd }],
  readLockedReference: async ({ reference }) => { assert.equal(reference, 'BKSIT12345'); return source; },
  readLockedVoyage: async () => [source],
  bookings: async () => ({ bookings: [], total: 0, page: 1, pageSize: 20 }),
  search: async input => {
    calls.push(['search', input]);
    const result = { source: 'sitc-booking', queriedAt: new Date().toISOString(), queriedModes: ['direct'],
      sailings: [sailing], startDate: input.startDate, endDate: '2029-01-13', autoPickId: sailing.id };
    if (scenario === 'denied') return { ...result, sailings: [], permissionDenied: true };
    if (scenario === 'first-leg') return { ...result, sailings: [{ ...sailing, mode: 'transfer',
      firstLegOnly: true, viaCodes: ['SGSIN', 'HKHKG'] }] };
    if (scenario === 'empty') return { ...result, sailings: [] };
    if (scenario === 'unverified') return { ...result, source: 'public-schedule' };
    if (scenario === 'failed') throw Object.assign(new Error('SITC 测试查询失败'), { status: 502 });
    if (scenario === 'updated') return { ...result, queriedModes: ['direct', 'transfer'], autoPickId: 'updated',
      sailings: [{ ...sailing, id: 'updated', mode: 'transfer', receiptPort: 'THLCH', vessel: 'SITC UPDATED',
        viaCodes: ['SGSIN'], etdTime: etd + ' 15:30', dischargePort: 'SGSIN', podEta: '2029-01-10 12:00', availability: 'space-tight' }] };
    return result;
  },
  prepare: async input => {
    calls.push(['prepare', input]);
    if (scenario === 'first-leg') {
      scenario = 'connections-checked';
      throw Object.assign(new Error('核对支线日期'), { status: 409, code: 'assistant-check-transfer' });
    }
    if (scenario === 'connections-checked') return { ...snapshot, booking: { ...snapshot.booking, mode: 'transfer', legs: [
      { from: 'THBKK', to: 'SGSIN', vessel: sailing.vessel, etd, eta: '2029-01-09' },
      { from: 'SGSIN', to: 'HKHKG', vessel: 'SITC CONNECTION 2902N', etd: '2029-01-10', eta: '2029-01-12' },
      { from: 'HKHKG', to: 'CNXMN', vessel: 'FEEDER', etd: '2029-01-13', eta: '2029-01-15', estimatedDates: true },
    ] } };
    if (scenario === 'changed') {
      scenario = 'updated';
      throw Object.assign(new Error('SITC 测试航次已变化'), { status: 409, code: 'assistant-refresh-required' });
    }
    return dangerous ? dgSnapshot : snapshot;
  },
  importMaterials: async input => {
    calls.push(['import', input]);
    return { ...dgSnapshot, declarationCount: 2 };
  },
  attachment: async input => {
    calls.push(['attachment', input]);
    if (input.action === 'add') dgSnapshot.attachment.file = { id: 'msds', name: input.file.name, size: 120 };
    if (input.action === 'remove') delete dgSnapshot.attachment.file;
    if (input.action === 'upload') { dgSnapshot.attachment.uploaded = true; dgSnapshot.issues = []; }
    return dgSnapshot;
  },
  editDocument: async input => { calls.push(['edit', input]); return snapshot; },
  review: async input => { calls.push(['review', input]); return snapshot; },
  submit: async input => {
    calls.push(['submit', input]);
    attempt = { id: sailing.id, status: 'submitted', receipt: { applicationNo: 'EGBK0123', status: 'SUBMITTED' },
      vessel: sailing.vessel, etd, canSupplement: true, tracking: true };
    return attempt;
  },
  receiptHistory: async () => ({ items: attempt ? [attempt] : [], total: attempt ? 1 : 0, page: 1, pageSize: 10 }),
  receipt: async input => {
    calls.push(['receipt', input]);
    if (input.paused !== undefined) attempt = { ...attempt, paused: input.paused, tracking: !input.paused };
    if (input.manual) attempt = { ...attempt, manual: { ...input.manual, observedAt: new Date().toISOString() } };
    if (input.refresh) attempt = locked;
    return attempt;
  },
};
const server = createIlogServer({ preview: true, assistantBrowser: {},
  store: { forAccount(id) { assert.equal(id, account.id); return { listWritebacks: async () => [] }; } }, ebooking: {
  auth: { current: async () => ({ owner, loginId: account.sitcLoginId }) },
  store: { own: async () => account, get: async () => account, markSignedIn: async () => account },
  sessions: { has: () => true, get: () => session } }, requestProvider: async () => assert.fail('Unexpected external request') });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch(process.env.SITC_TEST_BROWSER ? { executablePath: process.env.SITC_TEST_BROWSER }
  : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' });
const errors = [];
const page = await browser.newPage({ viewport: { width: 1360, height: 920 }, serviceWorkers: 'block', locale: 'zh-CN' });
page.setDefaultTimeout(6000);
await page.addInitScript(() => {
  let text = '';
  Object.defineProperty(navigator, 'clipboard', { value: {
    async writeText(value) { text = value; }, async readText() { return text; },
  } });
});
page.on('pageerror', error => errors.push(error.message));
page.on('dialog', dialog => dialog.accept());
page.on('response', response => {
  if (response.status() === 502 && scenario === 'failed' || response.status() === 409 && scenario === 'updated') return;
  if (response.status() >= 400) console.error(response.status(), response.url());
});
await page.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname === '/assets/config.js') return route.fulfill({ contentType: 'text/javascript', body: 'window.SITC_CLOUD_CONFIG={}' });
  if (url.pathname === '/api/sitc/ports') return route.fulfill({ json: { ports: [] } });
  if (url.pathname === '/api/sitc/schedules') return route.fulfill({ json: { sailings: [] } });
  return route.continue();
});
const get = id => page.locator('#official' + id);
const tasks = get('TaskList').locator('.official-task-row');
const drawer = get('BookingDialog');
const screenshot = async name => {
  if (process.env.SITC_TEST_SCREENSHOTS) await page.screenshot({ path: join(process.env.SITC_TEST_SCREENSHOTS, name + '.png'), animations: 'disabled' });
};
async function checkWidths(label) {
  for (const [width, theme] of [[1360, 'light'], [841, 'dark'], [390, 'light'], [390, 'dark']]) {
    await page.setViewportSize({ width, height: 920 });
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    const target = { manual: 'AssistantVersions', msds: 'AssistantAttachments', backup: 'TaskBackup', ai: 'TaskAI', reefer: 'Review-cargo-extraReefers-0-temperature' }[label];
    if (target) await get(target).evaluate(node => node.scrollIntoView({ block: 'center' }));
    const overflow = await drawer.evaluate(element => [element, ...element.querySelectorAll('form, .official-step, .official-task-row, .official-review-section')]
      .filter(node => node.clientWidth && node.scrollWidth > node.clientWidth + 1).map(node => [node.className, node.scrollWidth, node.clientWidth]));
    await screenshot(label + '-' + width + '-' + theme);
    assert.deepEqual(overflow, [], label + ', ' + width);
  }
  await page.setViewportSize({ width: 1360, height: 920 });
}
const file = (name, pol, pod) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(
  ['POL: ' + pol, 'POD: ' + pod, 'ETD: ' + etd, 'Cargo Desc: PAPER BOXES', 'Container Type & Quantity: 2x20GP', 'Shipping reference 761699'].join('\n')) });
async function open(localAssistant = true) {
  await page.goto(origin);
  await page.waitForFunction(() => window.SitcEbooking?.selectedAccount?.() && window.SitcOnlineBookingInstance);
  if (await page.locator('#ebookingButton').isVisible()) await page.locator('#ebookingButton').click();
  else {
    await page.locator('#mobileMoreButton').click();
    await page.locator('#mobileMoreBackdrop [data-action=ebooking]').click();
  }
  await page.locator('#ebookingNewBooking').click();
  await get(localAssistant ? 'MaterialSection' : 'BookingExtras').waitFor();
  if (localAssistant) {
    assert.equal(await get('AccountHelp').count(), 0);
    assert.doesNotMatch(await get('AccountField').innerText(), /本机助手|Local assistant|0\.8\.\d+/);
    assert.equal(await get('AccountOptions').locator('input:checked').inputValue(), account.id);
  }
}
try {
  await open();
  assert.equal(await get('Origin').inputValue(), '');
  assert.equal(await get('Destination').inputValue(), '');
  assert.match(await get('BookingRoute').textContent(), /SITC 官网舱位/);
  await get('Origin').fill('THBKK');
  await get('Destination').fill('CNXMN');
  await get('StartDate').fill(etd);
  await get('Vessel').fill('SITC SAMPLE 2901N');
  for (const [kind, note] of [['empty', /暂无确认可订/], ['denied', /没有该起运港/],
    ['unverified', /无法核实 SITC 官网查询来源/], ['failed', /SITC 测试查询失败/]]) {
    scenario = kind;
    await page.locator('#openOfficialPortal').click();
    await get('ScheduleStatus').filter({ hasText: note }).waitFor();
    assert.equal(await get('ScheduleList').locator('li').count(), 0);
    await get('BookingBack').click();
  }
  assert.ok(calls.every(([action]) => action === 'search'));
  scenario = 'changed';
  await page.locator('#openOfficialPortal').click();
  await get('ScheduleStatus').filter({ hasText: /已重新查询/ }).waitFor();
  assert.match(await get('ScheduleStatus').textContent(), /SITC 官网订舱查询.*直达 → 中转/);
  assert.deepEqual(calls.slice(-3).map(([method]) => method), ['search', 'prepare', 'search']);
  assert.deepEqual(calls.at(-1)[1], calls.at(-3)[1]);
  const updated = await get('ScheduleList').innerText();
  assert.match(updated, /15:30[\s\S]*SITC UPDATED/);
  assert.match(updated, /舱位紧张[\s\S]*SGSIN ETA 2029-01-10 12:00/);
  assert.equal(await get('ScheduleList').locator('[data-sailing-id=updated]').count(), 1);
  await checkWidths('live-sailings');
  await get('BookingBack').click();
  scenario = 'first-leg';
  await page.locator('#openOfficialPortal').click();
  await get('AssistantFeedback').filter({ hasText: /原表单/ }).waitFor();
  assert.doesNotMatch(await get('BookingTitle').textContent(), /可订航次/);
  assert.match(await get('ScheduleList').innerText(), /仅首程有舱/);
  assert.doesNotMatch(await get('ScheduleList').innerText(), /2029-01-15/);
  await get('ScheduleList').getByRole('button', { name: '复核中转航段' }).click();
  await get('AssistantLegs').waitFor();
  assert.deepEqual(calls.slice(-3).map(([method]) => method), ['search', 'prepare', 'prepare']);
  assert.deepEqual(calls.at(-1)[1], calls.at(-2)[1]);
  assert.equal(await get('AssistantLegs').locator('li').count(), 3);
  assert.match(await get('AssistantLegs').innerText(), /HKHKG → CNXMN.*FEEDER[\s\S]*推算值/);
  await checkWidths('connections');
  await page.locator('#languageButton').evaluate(button => button.click());
  await get('AssistantLegs').filter({ hasText: 'Feeder dates are estimated' }).waitFor();
  assert.match(await get('StepRoute').textContent(), /Transshipment .* SITC booking search/);
  assert.doesNotMatch(await get('StepRoute').textContent(), /中转|官网订舱/);
  await checkWidths('connections-en');
  await page.locator('#languageButton').evaluate(button => button.click());
  await get('AssistantLegs').filter({ hasText: '推算值' }).waitFor();
  await page.locator('#closeOfficialBooking').click();
  await drawer.waitFor({ state: 'hidden' });
  await page.evaluate(() => {
    document.getElementById('departureDate').value = '2031-01-02';
    document.getElementById('destinationSelect').selectedIndex = -1;
    window.SitcOnlineBookingInstance.refresh();
  });
  assert.equal(await get('BookingButton').isDisabled(), false);
  assert.equal(await page.locator('#mobileOfficialBookingButton').isDisabled(), false);
  await get('BookingButton').evaluate(node => node.click());
  await drawer.waitFor();
  for (const field of ['Origin', 'Destination', 'Transit', 'ReceiptPort', 'Vessel', 'RequestedEtd']) {
    assert.equal(await get(field).inputValue(), '', field);
  }
  assert.notEqual(await get('StartDate').inputValue(), etd);
  assert.notEqual(await get('StartDate').inputValue(), '2031-01-02');
  scenario = '';
  calls.length = 0;
  assert.ok(await get('AssistantUpdate').isHidden());
  const routePort = get('Transit');
  await routePort.fill('巴生港');
  await get('TransitOptions').getByText(/MYPKG/).waitFor();
  await get('TransitOptions').getByText(/MYWSP/).waitFor();
  await routePort.press('ArrowDown');
  await routePort.press('Enter');
  assert.match(await routePort.inputValue(), /^MY(PKG|WSP)$/);
  await routePort.fill('');
  await drawer.locator('input[name=transport][value=transfer]').check();
  await get('Origin').fill('THBKK');
  await get('Origin').blur();
  assert.equal(await get('ReceiptPort').inputValue(), 'THBKK');
  await get('ReceiptPort').fill('THLCH');
  await get('ReceiptPortOptions').locator('mark').first().waitFor();
  await get('ReceiptPort').press('Escape');
  assert.equal(await get('ReceiptPortOptions').isHidden(), true);
  await get('ReceiptPort').locator('..').getByRole('button', { name: '选择接货地' }).click();
  assert.ok(await get('ReceiptPortOptions').getByRole('option').count() > 100);
  await get('ReceiptPort').press('Escape');
  await get('Origin').fill('THLCH');
  await get('Origin').fill('THBKK');
  await get('Origin').blur();
  assert.equal(await get('ReceiptPort').inputValue(), 'THLCH');
  await drawer.locator('input[name=transport][value=auto]').check();
  await drawer.locator('[name=material-mode][value=split]').check();
  await get('AssistantFiles').setInputFiles([file('one.txt', 'THLCH', 'CNSHA'), file('two.txt', 'THBKK', 'CNXMN')]);
  await get('TaskAdd').click();
  await tasks.nth(1).waitFor();
  assert.match(await get('Destination').inputValue(), /CNSHA/);
  assert.equal(await get('StartDate').inputValue(), etd);
  assert.equal(await get('RangeField').locator('input:checked').inputValue(), '1');
  await tasks.nth(0).getByText('改名').click();
  await tasks.nth(0).locator('input').fill('TEST CUSTOMER A');
  await tasks.nth(0).locator('input').press('Enter');
  await tasks.nth(0).getByText('TEST CUSTOMER A').waitFor();
  await get('TaskSearch').fill('cnxmn');
  assert.equal(await tasks.count(), 1);
  await get('TaskList').getByText(/THBKK/).waitFor();
  await drawer.locator('[name=task-filter][value=saved]').check();
  assert.equal(await tasks.count(), 0);
  await drawer.locator('[name=task-filter][value=all]').check();
  await get('TaskSearch').fill('');
  await tasks.nth(1).getByText('载入', { exact: true }).click();
  await tasks.nth(1).getByText('已载入').waitFor();
  assert.match(await get('Origin').inputValue(), /THBKK/);
  assert.match(await get('Destination').inputValue(), /CNXMN/);
  await checkWidths('tasks');
  await get('TaskAI').locator('summary').click();
  await get('AiPreview').click();
  await get('AiText').waitFor();
  const textToSend = await get('AiText').inputValue();
  assert.match(textToSend, /Shipping reference 761699/);
  assert.equal(sentText, undefined);
  await get('AiExtract').click();
  await get('AiApply').waitFor();
  assert.equal(sentText, textToSend);
  await checkWidths('ai');
  await get('AiApply').click();
  await get('TaskAI').getByText(/已补入本票/).waitFor();
  await get('TaskAI').locator('summary').click();
  await get('BackupTitle').click();
  const password = get('BackupPassword');
  await password.fill('123');
  await get('BackupAll').click();
  await get('BackupError').waitFor();
  const demoSecret = 'Demo backup password';
  await password.fill(demoSecret);
  await get('BackupReveal').click();
  assert.equal(await password.getAttribute('type'), 'text');
  assert.equal(await password.inputValue(), demoSecret);
  await get('BackupReveal').click();
  await checkWidths('backup');
  const waitFile = page.waitForEvent('download');
  await get('BackupAll').click();
  const exported = await waitFile;
  const bytes = await readFile(await exported.path());
  assert.equal(JSON.parse(bytes).format, 'SITC_JIAXIANG_BACKUP');
  assert.equal(bytes.includes('TEST CUSTOMER A'), false);
  assert.equal(await password.inputValue(), '');
  await get('BackupFile').setInputFiles({ name: 'tasks.json', mimeType: 'application/json', buffer: bytes });
  await password.fill(demoSecret);
  await get('BackupRestore').click();
  await get('BackupResult').getByText(/跳过同号 2 票/).waitFor();
  assert.equal(await password.inputValue(), '');
  await get('BackupTitle').click();
  await get('CustomerText').fill('POL: THLCH\nPOD: CNSHA');
  await page.locator('#openOfficialPortal').click();
  await get('AssistantFileError').getByText(/识别并加入任务/).waitFor();
  assert.deepEqual(calls, []);
  await get('CustomerText').fill('');
  await page.locator('#openOfficialPortal').click();
  await get('AssistantForm').waitFor();
  assert.deepEqual(calls.map(([name]) => name), ['search', 'prepare']);
  assert.ok(calls[0][1].materialId);
  assert.equal(calls[0][1].region, 'TH');
  assert.equal(calls[0][1].rangeWeeks, 1);
  assert.deepEqual([calls[0][1].origin, calls[0][1].destination, calls[0][1].startDate], ['THBKK', 'CNXMN', etd]);
  assert.equal(await get('BookingTitle').textContent(), snapshot.booking.vessel);
  assert.ok(await get('AssistantLegs').isHidden());
  const unused = get('AssistantForm').locator('.assistant-unused');
  await unused.getByText('客户资料中没有用到的内容 (5)').waitFor();
  assert.deepEqual(await unused.locator('li').first().locator('span, small').allTextContents(), ['TELEX RELEASE', 'cargo.txt · 第 9 行']);
  await unused.getByText('另有 3 行未列出，请对照原件核对。').waitFor();
  const sources = get('AssistantForm').locator('.assistant-sources');
  await sources.locator('summary').click();
  await sources.getByText('cargo.txt · 第 3 行').waitFor();
  await checkWidths('review');
  await sources.getByRole('button').first().click();
  assert.ok(await get('Review-shipper').evaluate(input => document.activeElement === input));
  await sources.locator('summary').click();
  const extra = get('AssistantForm').locator('.assistant-cargo-toggles');
  const net = get('Review-netWeight');
  for (const [value, valid] of [['-1', false], ['0', true], ['0.000', true], ['12.50', true], ['', true]]) {
    await net.fill(value);
    await net.blur();
    assert.equal(await net.evaluate(input => input.validity.valid), valid, 'total net weight ' + value);
    assert.equal(await net.getAttribute('aria-invalid'), valid ? null : 'true');
  }
  const gross = get('Review-grossWeight');
  await gross.fill('0');
  await gross.blur();
  assert.equal(await gross.getAttribute('aria-invalid'), 'true');
  await gross.fill('1800');
  await gross.blur();
  await extra.getByText('危险品', { exact: true }).click();
  await get('Review-container-0-unNos').fill('0123');
  await get('Review-cargo-dg-0-unNo').fill('0123');
  await get('Review-cargo-dg-0-imoClass').fill('9');
  assert.equal(await get('Review-container-0-cargoType').inputValue(), 'SEMI-HAZ');
  await get('Review-cargo-dg-0-imoClass').fill('4.1');
  const tempCheck = get('Review-cargo-dg-0-temperatureControlled').locator('..');
  await tempCheck.locator('input[type=radio][value=YES]').check();
  assert.equal(await get('Review-container-0-cargoType').inputValue(), 'HAZARDOUS');
  await extra.getByText('危险品', { exact: true }).click();
  await get('Review-container-0-cargoType').fill('DRY');
  await get('Review-container-0-cargoType').press('Escape');
  const boxType = get('Review-container-0-type');
  await boxType.fill('40HC');
  await page.locator('#officialReview-container-0-type-options mark').first().waitFor();
  await boxType.press('ArrowDown');
  await boxType.press('Enter');
  assert.equal(await boxType.inputValue(), '40HC');
  const cargoPanel = get('AssistantForm').locator('.assistant-cargo-toggles');
  await cargoPanel.getByText('冷箱', { exact: true }).click();
  const reefers = get('AssistantForm').locator('[data-cargo-group=reefer]');
  await reefers.getByText('添加一行').click();
  await get('AssistantPending').getByText(/冷箱 · 2 · 温度未提供/).click();
  assert.equal(await page.evaluate(() => document.activeElement.dataset.path), 'cargo.extraReefers.0.temperature');
  await get('AssistantCopyPending').click();
  await get('AssistantCopyStatus').getByText('已复制').waitFor();
  const checklist = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(checklist.split('\n').filter(line => line === '温度未提供').length, 1);
  await checkWidths('reefer');
  for (const group of ['reefer', 'extraReefers-0']) {
    const temperature = get('Review-cargo-' + group + '-temperature');
    await temperature.fill('-5');
    await get('Review-cargo-' + group + '-ventilation').fill('CLOSED');
    await get('Review-cargo-' + group + '-temperatureDegree').locator('..').getByText('C', { exact: true }).click();
  }
  const quantity = get('AssistantForm').locator('[data-container-field=quantity]').first();
  await quantity.fill('3');
  await page.evaluate(() => window.SitcOnlineBookingInstance.refresh());
  assert.equal(await quantity.inputValue(), '3');
  assert.equal(await get('AssistantConfirm').isDisabled(), true);
  await get('AssistantSave').click();
  await get('AssistantSave').waitFor({ state: 'hidden' });
  assert.equal(calls.at(-1)[1].containers[0].quantity, '3');
  assert.equal(calls.at(-1)[1].cargo.groups.reefer.rows[1].temperature, '-5');
  assert.equal(await get('AssistantSubmit').isDisabled(), true);
  await get('AssistantConfirm').check();
  assert.equal(await get('AssistantSubmit').isEnabled(), true);
  await get('AssistantSubmit').click();
  await get('AssistantReceipt').getByText('EGBK0123').waitFor();
  assert.deepEqual(calls.at(-1), ['submit', { id: sailing.id, confirmed: true }]);
  const versions = get('AssistantVersions');
  await versions.getByText('暂停跟踪').click();
  await versions.getByText('继续跟踪').click();
  await versions.getByText('暂停跟踪').waitFor();
  await versions.getByText('补录已核实的回执').click();
  const saveManual = versions.getByText('保存人工核实资料');
  assert.ok(await saveManual.isDisabled());
  const supplement = key => versions.locator('[data-path="manual.' + key + '"]');
  await supplement('carrierBookingNo').fill('BKSIT12345');
  await supplement('routeName').fill('SAMPLE');
  await supplement('eta').fill('2029-01-12');
  await supplement('containers').fill('1×40HC');
  await versions.getByRole('checkbox').check();
  assert.equal(await supplement('reference').count(), 0);
  await supplement('siteBookingNo').fill('SITE-DEMO-123');
  assert.ok(await saveManual.isDisabled());
  await versions.getByRole('checkbox').check();
  await checkWidths('manual');
  await saveManual.click();
  await versions.getByText(/人工核实资料 · SITE-DEMO-123/).waitFor();
  assert.equal(calls.at(-1)[1].manual.verified, true);
  assert.equal(calls.at(-1)[1].manual.reference, undefined);
  await versions.getByText('按号码核对官网').click();
  await versions.getByText('只读核对', { exact: true }).click();
  await get('AssistantReceipt').getByText('BKSIT12345').waitFor();
  assert.equal(calls.at(-1)[1].refresh, true);
  assert.equal(calls.at(-1)[1].reference, 'SITE-DEMO-123');
  await get('AssistantReceiptCheck').click();
  const download = page.waitForEvent('download');
  await versions.getByText('下载文本').click();
  assert.equal((await download).suggestedFilename(), 'BKSIT12345-booking-v1.txt');
  await checkWidths('receipt');
  await page.evaluate(() => localStorage.setItem('sitc-lang', 'en'));
  await open();
  await get('TaskCount').click();
  await tasks.nth(0).getByText('TEST CUSTOMER A').waitFor();
  await tasks.nth(0).getByText('Remove', { exact: true }).click();
  await tasks.nth(1).waitFor({ state: 'detached' });
  await checkWidths('tasks-en');
  await tasks.first().getByText('Load', { exact: true }).click();
  await tasks.first().getByText('Loaded').waitFor();
  dangerous = true;
  await page.locator('#openOfficialPortal').click();
  const msds = get('AssistantAttachments');
  await drawer.locator('[name=assistant-supplement][value=dg]').check();
  assert.ok(await get('CustomerText').isHidden());
  await get('AssistantFiles').setInputFiles({ name: 'wrong.txt', buffer: Buffer.from('TEST'), mimeType: 'text/plain' });
  await get('AssistantFileError').filter({ hasText: /XLS or XLSX/ }).waitFor();
  await get('AssistantFiles').setInputFiles({ name: 'detail.xls', buffer: Buffer.from('TEST'), mimeType: 'application/vnd.ms-excel' });
  await get('AssistantFileError').filter({ hasText: /Read 2 dangerous goods/ }).waitFor();
  assert.equal(calls.at(-1)[1].dgExcel, true);
  assert.equal(calls.at(-1)[1].region, 'TH');
  await drawer.locator('[name=assistant-supplement][value=general]').check();
  await get('AssistantPending').getByText('MSDS required').click();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'officialAssistantAttachmentFiles');
  const original = { name: 'DEMO.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.5 DEMO') };
  await get('AssistantAttachmentFiles').setInputFiles({ ...original, name: 'DEMO.exe' });
  await get('AssistantAttachmentError').waitFor();
  await get('AssistantAttachmentFiles').setInputFiles(original);
  await msds.getByText('Remove', { exact: true }).click();
  await get('AssistantAttachmentFiles').setInputFiles(original);
  await msds.getByText('UN 0123').click();
  assert.equal(await get('AssistantAttachmentUpload').isDisabled(), true);
  await msds.getByText('UN 0124').click();
  assert.equal(await get('AssistantAttachmentUpload').isEnabled(), true);
  await checkWidths('msds');
  await get('AssistantAttachmentUpload').click();
  await msds.getByText(/Upload verified on SITC/).waitFor();
  assert.deepEqual(calls.at(-1)[1], { id: sailing.id, action: 'upload', attachmentId: 'msds', confirmed: true, unNos: ['0123', '0124'] });
  assert.equal(await get('AssistantSubmit').isDisabled(), true);
  // Submitting is the only way to save a booking.
  assert.equal(await get('AssistantDraft').count(), 0);
  assert.equal(calls.filter(([name]) => name === 'submit').length, 1);
  await page.locator('#closeOfficialBooking').click();
  await page.locator('#ebookingButton').click();
  await page.locator('#ebookingReceiptCount').click();
  await page.locator('#ebookingReceiptList').getByText(/View receipts/).click();
  await page.locator('#ebookingReceiptList textarea').waitFor();
  assert.match(await page.locator('#ebookingReceiptList textarea').inputValue(), /Booking receipt/);
  await page.setViewportSize({ width: 390, height: 920 });
  await screenshot('history-en');
  await page.locator('#ebookingReceiptList').getByText('View iLog queue').click();
  const frame = page.frameLocator('#ilogWritebackFrame');
  const wb = key => frame.locator('#writeback-' + key);
  await wb('locked-items').getByRole('button', { name: /BKSIT12345/ }).click();
  await wb('booking').getByText('SITC123456').waitFor();
  assert.equal(await frame.locator('html').getAttribute('data-theme'), 'dark');
  assert.equal(await wb('preflight').isDisabled(), true);
  assert.equal(await wb('submit').isDisabled(), true);
  await screenshot('preview-ilog');
  await wb('mode-batch').click();
  await wb('vessel').fill('SITC SAMPLE');
  await wb('voyage-no').fill('2901N');
  await wb('voyage-search').click();
  await wb('batch-list').locator('small').filter({ hasText: 'BKSIT12345' }).waitFor();
  assert.equal(await wb('batch-list').locator('[type=checkbox]').first().isDisabled(), true);
  assert.equal(await wb('batch-preflight').isDisabled(), true);
  await open();
  await drawer.locator('[name=material-mode][value=merge]').check();
  await get('AssistantFiles').setInputFiles([file('new.txt', 'THLCH', 'CNXMN')]);
  await get('TaskStage').click();
  await get('TaskStatus').filter({ hasText: /combined booking/ }).waitFor();
  await tasks.first().getByText(/new.txt/).waitFor();
  assert.equal(await get('TaskStage').isHidden(), true);
  dangerous = false;
  snapshot.duplicate = { id: 'prior-booking', reference: 'EGBK0123', canRepeat: true };
  snapshot.readyForRepeat = true;
  snapshot.readyToSubmit = false;
  await page.locator('#openOfficialPortal').click();
  await get('AssistantDuplicate').waitFor();
  assert.ok(await get('AssistantConfirm').isDisabled());
  await get('AssistantRepeat').check();
  assert.ok(await get('AssistantSubmit').isDisabled());
  await get('AssistantConfirm').check();
  await get('AssistantSubmit').click();
  await get('AssistantReceipt').getByText('EGBK0123').waitFor();
  assert.equal(calls.at(-1)[1].repeatOf, 'prior-booking');
  assert.equal(calls.at(-1)[1].separateConfirmed, true);
  await page.route('**/api/sitc/assistant', route => route.fulfill({ json: { enabled: true } }));
  await open();
  await get('AssistantUpdate').waitFor();
  assert.match(await get('AssistantUpdate').textContent(), /restart the local server/);
  await page.evaluate(() => localStorage.setItem('sitc-lang', 'zh'));
  await page.setViewportSize({ width: 390, height: 850 });
  await open();
  await get('AssistantUpdate').waitFor();
  assert.match(await get('AssistantUpdate').textContent(), /重启本机网站服务/);
  await page.route('**/api/sitc/assistant', route => route.fulfill({ json: { enabled: false } }));
  let enterpriseQuery;
  await page.route('**/api/sitc/booking-options?*', route => {
    enterpriseQuery = new URL(route.request().url()).searchParams;
    return route.fulfill({ json: { code: 'integration-unavailable' } });
  });
  await open(false);
  assert.equal(await get('Origin').inputValue(), '');
  await get('Origin').fill('THBKK');
  await get('Destination').fill('CNXMN');
  await get('StartDate').fill(etd);
  await drawer.locator('[name=rangeWeeks][value="3"]').check();
  await page.locator('#openOfficialPortal').click();
  await get('BookingSearchLink').waitFor();
  assert.equal(enterpriseQuery.get('rangeWeeks'), '3');
  assert.equal(await get('ScheduleList').locator('li').count(), 0);
  const link = new URL(await get('BookingSearchLink').getAttribute('href'));
  assert.equal(link.origin + link.hash.split('?')[0], 'https://ebusiness.sitcline.com#/bookingSpace/bookingSpaceList');
  const params = new URLSearchParams(link.hash.split('?')[1]);
  assert.deepEqual(['pol', 'pod', 'startDate', 'endDate'].map(key => params.get(key)), ['THBKK', 'CNXMN', etd, '2029-01-27']);
  await screenshot('official-import');
  assert.deepEqual(errors, []);
  console.log('Booking UI passed. Split files, encrypted task recovery, scoped sailing selection, review, consent and responsive layouts.');
} catch (error) {
  console.error(errors, (await page.locator('dialog[open]').allInnerTexts()).join('').slice(-950));
  await screenshot('booking-error');
  throw error;
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await assistant.close();
  await rm(dataDir, { recursive: true, force: true });
}
