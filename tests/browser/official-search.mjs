// Exercise the real CDP bridge in a clean browser. Only the SITC website and its HTTP replies are fixtures.
import assert from 'node:assert/strict';
import { mkdtemp, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createAssistantBrowser } from '../../server/assistant-browser.mjs';

const site = 'https://ebusiness.sitcline.com';
const loginId = 'DEMO-TH-01';
const token = 'fixture-token';
const pageHtml = '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><form>' +
  ['POL', 'POD', 'Start Date'].map(label =>
    '<div class="el-form-item"><label>' + label + '</label><input></div>').join('') +
  '<button type="button">Search</button></form>';
const criteria = { region: 'TH', origin: 'THLCH', destination: 'CNSHA', startDate: '2029-01-01', rangeWeeks: 2, mode: 'direct' };
const row = (voyageNo, overrides = {}) => ({
  voyagePlanId: Number(voyageNo), status: '3', polHidden: 'THLCH', podHidden: 'CNSHA',
  vesselName: 'SITC SAMPLE', voyageNo, voyageLeg: 'N', serviceLineCode: 'TEST', terminalCodeF: 'T1',
  polEtdStr: '2029-01-06 11:00', podEtaStr: '2029-01-17 10:00', ...overrides,
});
let direct = [
  row('2901', { isTs: '0' }), row('2902', { status: '2' }), row('2903', { status: '1' }),
  row('2904', { polHidden: 'IDJKT' }), row('2905', { podHidden: 'CNTAO' }),
  row('2906', { polEtdStr: '2029-01-16 11:00' }), row('2907', { status: '0' }),
  row('2909', { isTs: '1' }),
];
const viaSingapore = { isTs: '1', podHidden: 'SGSIN', del: 'CNSHA', porHidden: 'THLCH', potHidden: 'SGSIN' };
const transfer = [row('2910', viaSingapore), row('2911', { ...viaSingapore, porHidden: 'THBKK' })];
let permitted = true;
const queries = [];
const ports = [];
const unexpected = [];
let identities = 0;
let permissions = 0;

async function serveSite(route) {
  const request = route.request();
  const url = new URL(request.url());
  const reject = () => {
    unexpected.push(request.method() + ' ' + url.origin + url.pathname);
    return route.abort();
  };
  if (url.origin !== site) return reject();
  if (request.isNavigationRequest() && url.pathname === '/') {
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: pageHtml });
  }
  const respond = data => route.fulfill({ json: { success: true, data } });
  const endpoint = request.method() + ' ' + url.pathname;
  if (endpoint === 'GET /api/ebusiness/autocomplete/queryListPort') {
    const portCode = url.searchParams.get('portCode')?.replaceAll('%', '');
    ports.push(portCode);
    return respond({ totalRecord: 1, records: [{ portCode, portName: portCode }] });
  }
  if (request.headers().authorization !== token) return reject();
  if (endpoint === 'GET /api/sitceb-authentication/system/security/getSessionAttrsAndNoPermits') {
    identities++;
    return respond({ sessionAttrs: { loginUser: { loginId } } });
  }
  if (endpoint === 'POST /api/ebusiness/svlVoyagePlan/queryVoyagePlanPage') {
    const body = request.postDataJSON();
    queries.push(body);
    const records = body.isTs === '1' ? transfer : direct;
    const offset = (body.currentPage - 1) * body.pageSize;
    return respond({ currentPage: body.currentPage, totalRecord: records.length, records: records.slice(offset, offset + body.pageSize) });
  }
  if (endpoint === 'GET /api/sitceb-system-service/ebSysAccountRolePort/validatePortPermission/THLCH') {
    permissions++;
    return respond(permitted);
  }
  return reject();
}

const browser = await chromium.launch(process.env.SITC_TEST_BROWSER ? { executablePath: process.env.SITC_TEST_BROWSER }
  : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' });
const dataDir = await mkdtemp(join(tmpdir(), 'sitc-official-search-'));
try {
  const context = await browser.newContext({ locale: 'zh-CN', serviceWorkers: 'block' });
  await context.route('**/*', serveSite);
  const assistant = createAssistantBrowser({
    dataDir, headless: true, expectedLoginId: loginId,
    browserType: { launchPersistentContext: async () => context },
    loadSession: async () => ({ cookies: [{ name: 'Booking-Token', value: token, domain: new URL(site).hostname, path: '/', secure: true }] }),
    lookupPort: async () => assert.fail('Unexpected local port lookup'),
  });

  const first = await assistant.search(criteria);
  const [tab] = context.pages();
  assert.equal(tab.url(), site + '/#/bookingSpace/bookingSpaceList');
  assert.equal(await tab.evaluate(() => typeof globalThis.SitcPortal), 'undefined');
  assert.ok(identities > 0);
  assert.deepEqual(ports, ['THLCH', 'CNSHA']);
  assert.equal(permissions, 1);
  assert.equal(queries.length, 1);
  const { pol, pod, etd, etdTo, isTs, currentPage } = queries[0];
  assert.deepEqual({ pol, pod, etd, etdTo, isTs, currentPage }, {
    pol: 'THLCH', pod: 'CNSHA', etd: '2029-01-01', etdTo: '2029-01-15', isTs: '0', currentPage: 1,
  });
  assert.equal(first.source, 'sitc-booking');
  assert.deepEqual(first.sailings.map(s => [s.voyage, s.availability, s.bookable]),
    [['2901N', 'space', true], ['2902N', 'space-tight', true]]);
  assert.equal(first.sailings[0].etdTime, '2029-01-06 11:00');
  assert.doesNotMatch(JSON.stringify(first), /fixture-token|Booking-Token|rowSignature|voyagePlanId/);

  // Identical input must reflect the next official response, invalidating any earlier selection.
  direct = [row('2908', { vesselName: 'SITC NEW', terminalCodeF: 'T2', serviceLineCode: 'NEW' })];
  const second = await assistant.search(criteria);
  assert.deepEqual(queries, [queries[0], queries[0]]);
  assert.deepEqual(second.sailings.map(s => [s.vessel, s.voyage, s.service, s.terminal]), [['SITC NEW', '2908N', 'NEW', 'T2']]);
  await assert.rejects(assistant.prepare({ id: first.sailings[0].id }), { code: 'assistant-refresh-required' });

  direct = [row('2902'), row('2901')];
  const { materialId } = await assistant.readMaterials({
    region: 'TH', customerText: 'POL: THLCH\nPOD: CNSHA\nETD: 2029-01-06\nVVL: SITC SAMPLE 2901N',
  });
  const matched = await assistant.search({ ...criteria, materialId });
  assert.equal(matched.sailings.find(s => s.id === matched.autoPickId)?.voyage, '2901N');
  direct[1].status = '2';
  await assert.rejects(assistant.prepare({ id: matched.autoPickId }), { code: 'assistant-refresh-required' });
  assert.equal(tab.url(), site + '/#/bookingSpace/bookingSpaceList');
  const cleared = await assistant.search({ ...criteria, materialId, vessel: '' });
  assert.equal(cleared.autoPickId, undefined);
  assert.equal(cleared.sailings.length, 2);

  direct = [];
  const empty = await assistant.search({ ...criteria, materialId });
  assert.deepEqual(empty.sailings, []);
  assert.equal(empty.autoPickId, undefined);

  direct = [row('2901', { status: '1' })];
  const fallback = await assistant.search({ ...criteria, mode: 'auto' });
  assert.deepEqual(queries.slice(-2).map(q => q.isTs), ['0', '1']);
  assert.deepEqual(queries.at(-1).por, ['THLCH']);
  assert.deepEqual(fallback.sailings.map(s => [s.voyage, s.mode, s.destination]), [['2910N', 'transfer', 'CNSHA']]);

  transfer.push(row('2912', { ...viaSingapore, potHidden: 'MYPKG' }));
  const specified = await assistant.search({ ...criteria, mode: 'transfer', receiptPort: 'THLCH', transitPort: 'SGSIN' });
  assert.equal(queries.at(-1).pot, 'SGSIN');
  assert.deepEqual(specified.sailings.map(s => s.voyage), ['2910N']);

  direct = [row('2901')];
  permitted = false;
  const denied = await assistant.search(criteria);
  assert.deepEqual(denied.sailings, []);
  assert.equal(denied.permissionDenied, true);
  assert.equal(permissions, queries.length - 1); // SITC skips the permission lookup when there are no records.
  permitted = true;
  direct = [...Array.from({ length: 100 }, (_, index) => row(String(3000 + index), { status: '1' })), row('2901')];
  const paged = await assistant.search({ ...criteria, materialId });
  assert.deepEqual(queries.slice(-2).map(query => query.currentPage), [1, 2]);
  assert.equal(paged.sailings[0].voyage, '2901N');
  assert.equal(paged.autoPickId, paged.sailings[0].id);
  const beforeSignOut = queries.length;
  await context.clearCookies();
  await assert.rejects(assistant.search(criteria), { code: 'assistant-login-required' });
  assert.equal(queries.length, beforeSignOut);
  assert.deepEqual(unexpected, []);
  await assistant.close();
} finally {
  await browser.close();
  await rmdir(dataDir);
}
console.log('SITC official booking search bridge passed (isolated Chromium, intercepted website).');
