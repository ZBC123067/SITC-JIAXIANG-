// The booking list, booking details and an account without a booking region. Fictitious bookings and intercepted HTTP only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { assistantVersion } from '../../server/version.mjs';

const browser = await chromium.launch(process.env.SITC_TEST_BROWSER ? { executablePath: process.env.SITC_TEST_BROWSER }
  : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' });
const page = await browser.newPage({ serviceWorkers: 'block', locale: 'zh-CN', viewport: { width: 1360, height: 900 } });
page.setDefaultTimeout(6500);
const site = 'http://127.0.0.1:19572';
const account = { id: randomUUID(), sitcLoginId: 'DEMO-01', displayName: '', region: null, revision: 1, verified: true, sessionSaved: true };
const accountPath = '/api/ebooking/accounts/' + account.id;
// The list has SITC's latest ETD; the booking itself keeps the one planned when it was made.
const planned = { 1: '2026-12-27 19:00:00', 2: '2026-12-29 08:30:00', 3: '2025-12-30 23:15:00' };
const states = ['APPLYING', 'CANCELED', 'CANCELING', 'BKG LOCKED', 'BKG UNLOCKED', 'SPLIT COMBINE CANCEL', 'WAITING'];
const bookings = Array.from({ length: 34 }, (_, index) => ({ id: String(index + 1), bookingNo: 'DEMO' + String(index + 1).padStart(4, '0'),
  billNo: '', status: states[index] || 'ACCEPTED', vessel: 'DEMO VESSEL', voyage: '2601N', pol: 'THLCH', pod: 'CNSHA', del: 'CNSHA',
  etd: index === 2 ? '2026-01-02' : '2026-12-29', originalEtd: '', containers: '1*40HC', createdAt: '2026-12-01 10:00' }));
const errors = [], saved = [], pages = [], refused = [];
let taskReads = 0, workspaces = 0, failList = false;
const byId = id => page.locator('#' + id);
const focused = () => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
const openDialogs = () => page.locator('dialog[open]').evaluateAll(nodes => nodes.map(node => node.id));
const region = value => byId('ebookingAccountForm').locator(`input[name=region][value=${value}]`);
async function capture(name) {
  if (process.env.SITC_TEST_SCREENSHOTS) {
    await page.screenshot({ path: join(process.env.SITC_TEST_SCREENSHOTS, name + '.png'), animations: 'disabled' });
  }
}
// The same screen in both languages, light and dark, from a phone to a desktop.
async function checkLayout(name, selector) {
  for (const lang of ['zh-CN', 'en']) {
    if (await page.locator('html').getAttribute('lang') !== lang) await byId('languageButton').evaluate(el => el.click());
    for (const [width, theme] of [[1360, 'light'], [841, 'dark'], [390, 'light'], [390, 'dark']]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      const overflow = await page.locator(selector).evaluateAll(nodes => nodes.filter(node => node.clientWidth && node.scrollWidth > node.clientWidth + 1)
        .map(node => node.id || node.className));
      assert.deepEqual(overflow, [], `${name} overflows at ${width} in ${lang}`);
      await capture([name, lang, width, theme].join('-'));
    }
  }
  await byId('languageButton').evaluate(el => el.click());
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await page.setViewportSize({ width: 1360, height: 900 });
}

page.on('pageerror', error => errors.push(error.message));
await page.route('**/*', route => {
  const request = route.request();
  const url = new URL(request.url());
  if (url.origin !== site) return route.abort();
  const path = url.pathname;
  const json = (data, code = 200) => route.fulfill({ json: data, status: code });
  if (path === '/assets/config.js') return route.fulfill({ contentType: 'text/javascript', body: 'window.SITC_CLOUD_CONFIG={}' });
  if (path === '/admin-writebacks.html') {
    workspaces++;
    return route.fulfill({ contentType: 'text/html', body: '<title>iLog</title><p>iLog workspace</p>' });
  }
  if (path === '/' || /^\/assets\/[\w./-]+\.(js|css)$/.test(path)) {
    return route.fulfill({ path: fileURLToPath(new URL('../..' + (path === '/' ? '/index.html' : path), import.meta.url)) });
  }
  if (path === '/api/ebooking/session') return json({ account });
  if (path === '/api/ebooking/accounts') return json({ accounts: [account] });
  if (path === accountPath) {
    const { revision, ...body } = request.postDataJSON();
    assert.equal(revision, account.revision);
    saved.push(body);
    Object.assign(account, body, { revision: revision + 1 });
    return json({ account });
  }
  if (path === accountPath + '/status') return json({ account, open: true, signedIn: true });
  if (path === accountPath + '/bookings') {
    const query = request.postDataJSON();
    pages.push(query.page);
    if (failList) return json({ message: '未能读取测试订舱' }, 502);
    return json({ page: query.page, pageSize: 20, total: bookings.length, bookings: bookings.slice((query.page - 1) * 20, query.page * 20) });
  }
  if (path.startsWith(accountPath + '/bookings/')) {
    const booking = bookings.find(item => item.id === path.split('/').at(-1));
    return json({ detail: { id: booking.id, bookingNo: booking.bookingNo, status: booking.status, shipment: { etd: planned[booking.id] } } });
  }
  // The steps the service refuses until the account has a region.
  const step = path.match(/\/assistant\/(search|tasks|ai|backup|read|import)$/)?.[1];
  if (step && !account.region) {
    refused.push(step);
    return json({ code: 'region-required', message: 'Region required' }, 409);
  }
  if (step === 'tasks') { taskReads++; return json({ tasks: [], persistent: true }); }
  if (path.startsWith('/api/ebooking/')) return json({ receipts: [], total: 0 });
  if (path === '/api/sitc/assistant') return route.fulfill({ json: { enabled: true }, headers: { 'X-SITC-Assistant-Version': assistantVersion } });
  if (path.startsWith('/api/sitc/')) return json({ ports: [], sailings: [] });
  if (path.startsWith('/data/')) return json({ type: 'FeatureCollection', features: [], paths: {} });
  return route.abort();
});

try {
  await page.goto(site);
  await page.waitForFunction(() => window.SitcEbooking?.selectedAccount?.() && window.SitcOnlineBookingInstance);
  await page.waitForLoadState('networkidle');

  // ----- One-click booking without a region: one hint, nothing requested, and the search typed so far is kept -----
  await byId('officialBookingButton').evaluate(button => button.click());
  await byId('officialRegionMissing').waitFor();
  assert.equal(await byId('openOfficialPortal').isDisabled(), true);
  for (const id of ['officialTaskTools', 'officialMaterialImport', 'officialMaterialHint', 'officialTaskStatus']) {
    assert.equal(await byId(id).isVisible(), false, id);
  }
  assert.equal(await byId('officialMaterialSection').locator('.official-field-error:visible').count(), 1, 'One message about the region');
  await checkLayout('booking-no-region', '#officialBookingDialog, #officialBookingForm, #officialMaterialSection');
  await byId('officialOrigin').fill('THLCH');
  await byId('officialDestination').fill('CNSHA');
  await byId('officialDestination').press('Enter');
  const typed = () => Promise.all(['officialOrigin', 'officialDestination'].map(id => byId(id).inputValue()));
  await byId('officialChooseRegion').click();
  await byId('ebookingAccountForm').waitFor();
  const search = await typed();
  assert.match(search.join(' '), /THLCH.*CNSHA/);
  assert.deepEqual(await openDialogs(), ['officialBookingDialog', 'ebookingDialog']);
  assert.equal(await page.evaluate(() => document.activeElement.name), 'region');
  assert.equal(await byId('ebookingAccountForm').locator('input[name=region]:checked').count(), 0);
  await byId('ebookingCancelAccount').click();
  await byId('ebookingDialog').waitFor({ state: 'hidden' });
  assert.equal(await focused(), 'officialChooseRegion');
  await byId('officialChooseRegion').click();
  await region('TH').check();
  await byId('ebookingSaveAccount').click();
  await byId('ebookingDialog').waitFor({ state: 'hidden' });
  await byId('officialTaskTools').waitFor();
  assert.deepEqual(saved, [{ displayName: '', region: 'TH' }]);
  assert.deepEqual(await openDialogs(), ['officialBookingDialog']);
  assert.equal(await byId('officialRegionMissing').isVisible(), false);
  assert.equal(await byId('officialMaterialImport').isVisible(), true);
  assert.equal(await byId('openOfficialPortal').isDisabled(), false);
  assert.deepEqual(await typed(), search, 'The search typed before choosing the region is kept');
  assert.equal(await focused(), 'officialBookingTitle');
  await page.waitForLoadState('networkidle');
  assert.deepEqual(refused, [], 'Nothing is requested that the service refuses without a region');
  assert.equal(taskReads, 1);
  await byId('closeOfficialBooking').click();

  // ----- iLog without a region: the workspace waits, and the dialog keeps its height -----
  Object.assign(account, { region: null });
  await page.reload();
  await page.waitForFunction(() => window.SitcEbooking?.selectedAccount?.());
  await byId('ilogWritebackButton').click();
  await byId('ilogRegionMissing').waitFor();
  assert.equal(await byId('ilogWritebackFrame').isVisible(), false);
  const height = () => byId('ilogWritebackDialog').evaluate(node => node.offsetHeight);
  const emptyHeight = await height();
  await checkLayout('ilog-no-region', '#ilogWritebackDialog, #ilogRegionMissing');
  assert.equal(workspaces, 0, 'The workspace is not loaded while iLog would refuse the account');
  await byId('ilogChooseRegion').click();
  await region('ID').check();
  await byId('ebookingSaveAccount').click();
  await byId('ebookingDialog').waitFor({ state: 'hidden' });
  await byId('ilogWritebackFrame').waitFor();
  await page.frameLocator('#ilogWritebackFrame').getByText('iLog workspace').waitFor();
  assert.equal(await byId('ilogRegionMissing').isVisible(), false);
  assert.equal(await height(), emptyHeight);
  assert.equal(await focused(), 'ilogWritebackTitle');
  assert.equal(workspaces, 1);
  await byId('closeIlogWriteback').click();

  // ----- The region stays optional: an alias can be saved without one -----
  Object.assign(account, { region: null });
  saved.length = 0;
  await page.reload();
  await page.waitForFunction(() => window.SitcEbooking?.selectedAccount?.());
  await byId('ebookingButton').click();
  await byId('ebookingAccountList').getByRole('button', { name: '修改' }).click();
  await checkLayout('account-form', '#ebookingDialog, #ebookingAccountForm');
  await byId('ebookingDisplayName').fill('测试别名');
  await byId('ebookingSaveAccount').click();
  await byId('ebookingAccountForm').waitFor({ state: 'hidden' });
  await byId('ebookingRows').locator('tr').first().waitFor();
  assert.deepEqual(saved, [{ displayName: '测试别名' }]);
  assert.deepEqual(await openDialogs(), ['ebookingDialog']);

  // ----- Pages: the new page starts at the top of the list, and no page is skipped -----
  const listTop = () => page.evaluate(() => {
    const header = document.querySelector('#ebookingDialog .official-dialog-header').getBoundingClientRect();
    const table = document.getElementById('ebookingTableWrap').getBoundingClientRect();
    return Math.round(table.top - header.bottom);
  });
  const showsPage = text => byId('ebookingPageInfo').filter({ hasText: text }).waitFor();
  for (const [width, theme] of [[1360, 'light'], [390, 'dark']]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await showsPage('第 1 / 2 页 · 共 34 票');
    pages.length = 0;
    await byId('ebookingNext').dblclick();
    await showsPage('第 2 / 2 页');
    await page.waitForLoadState('networkidle');
    assert.deepEqual(pages, [2], 'A double click opens the next page once');
    assert.equal(await byId('ebookingDetail').isVisible(), false, 'A double click does not reach a booking');
    assert.equal(await byId('ebookingRows').locator('tr').count(), 14);
    assert.ok(await listTop() >= 0 && await listTop() < 60, `The list starts below the dialog header, not at ${await listTop()}`);
    assert.equal(await focused(), 'ebookingTableWrap');
    await capture(['list-page-2', width, theme].join('-'));
    await byId('ebookingPrev').click();
    await showsPage('第 1 / 2 页');
    assert.ok(await listTop() >= 0 && await listTop() < 60, `The list starts below the dialog header, not at ${await listTop()}`);
  }
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  failList = true;
  pages.length = 0;
  await byId('ebookingNext').click();
  await byId('ebookingListStatus').filter({ hasText: '未能读取测试订舱' }).waitFor();
  assert.equal(await byId('ebookingListStatus').isVisible(), true);
  assert.equal(await byId('ebookingPageInfo').textContent(), '第 1 / 2 页 · 共 34 票');
  failList = false;
  await byId('ebookingNext').click();
  await showsPage('第 2 / 2 页');
  assert.deepEqual(pages, [2, 2], 'A failed page is asked for again');
  // A new search started while a page is still being read keeps the customer in the search form.
  await byId('ebookingFilterBooking').evaluate(field => {
    document.getElementById('ebookingPrev').click();
    field.focus();
    field.form.requestSubmit();
  });
  await showsPage('第 1 / 2 页');
  await page.waitForLoadState('networkidle');
  assert.equal(await focused(), 'ebookingFilterBooking');

  // ----- The state of each booking in SITC's own words. Only a cancelled booking is crossed out -----
  assert.deepEqual(await byId('ebookingRows').locator('.ebooking-status').evaluateAll(nodes => nodes.slice(0, 8)
    .map(node => node.textContent + (getComputedStyle(node).textDecorationLine === 'line-through' ? ' ×' : ''))),
  ['申请', '取消订舱 ×', '取消申请', '锁定', '解锁', '拆并单取消', 'WAITING', '确认订舱']);
  await byId('ebookingRows').locator('tr').first().scrollIntoViewIfNeeded();
  await capture('list-states');

  // ----- Details: the latest ETD, with the planned one when the day changed -----
  const detail = label => byId('ebookingDetailBody').locator('dl > div').filter({ has: page.getByText(label, { exact: true }) }).locator('dd').textContent();
  const etd = () => detail('ETD');
  const showDetail = async number => {
    await byId('ebookingRows').getByRole('button', { name: `查看详情 ${number}` }).click();
    await byId('ebookingDetailBody').locator('dd').first().waitFor();
  };
  for (const [number, text] of [['DEMO0001', '2026-12-29（原 12-27 19:00）'], ['DEMO0002', '2026-12-29 08:30:00'],
    ['DEMO0003', '2026-01-02（原 2025-12-30 23:15）']]) {
    await showDetail(number);
    assert.equal(await etd(), text);
    if (number === 'DEMO0001') assert.equal(await detail('状态'), '申请');
    await byId('ebookingDetailBack').click();
  }
  await byId('languageButton').evaluate(el => el.click());
  await byId('ebookingRows').getByRole('button', { name: 'DEMO0001' }).click();
  await byId('ebookingDetailBody').locator('dd').first().waitFor();
  assert.deepEqual([await etd(), await detail('Status')], ['2026-12-29 (originally 12-27 19:00)', 'APPLYING']);
  assert.deepEqual(errors, []);
  console.log('e-booking list pages, latest ETD and accounts without a booking region passed');
} finally {
  await browser.close();
}
