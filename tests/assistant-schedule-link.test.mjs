import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { createAssistantBrowser } from '../server/assistant-browser.mjs';

const criteria = { origin: 'THLCH', destination: 'CNSHA', mode: 'transfer', receiptPort: 'THLCH',
  transitPort: 'SGSIN', startDate: '2026-12-30', rangeWeeks: 4 };

// Run the injected browser operation and carrier adapter in an isolated page. On the
// initial page the API is unavailable and the port dropdown has no usable input.
async function fixture({ alterLink, openForm, switchAccount, switchLocalSession, repeatFailure, expired } = {}) {
  const node = (children = {}, textContent = '') => ({ textContent, getClientRects: () => [{}],
    querySelectorAll: selector => children[selector] || [], querySelector: selector => children[selector]?.[0] || null });
  const form = node({ 'button,a[role="button"]': [node({}, '查询')],
    '.el-form-item': ['起运港', '目的港', '起始时间'].map(label => node({ label: [node({}, label)] })) });
  const navigations = [], searches = [], voyages = [], accounts = [];
  let location, runtime;
  const page = {
    url: () => location.href, isClosed: () => false, async waitForLoadState() {}, async bringToFront() {}, async evaluate() {},
    async goto(href) { location = new URL(href); navigations.push(href); },
  };
  const linked = () => location.searchParams.has('bookingQuery');
  async function fetch(request, options) {
    const url = new URL(request, location);
    assert.equal(url.origin, 'https://ebusiness.sitcline.com');
    if (expired?.test(url.pathname)) return { ok: true, status: 200,
      json: async () => ({ errorMessages: ['获取Token失败.'], errorCode: 10000, success: false }) };
    let data;
    if (url.pathname.endsWith('/getSessionAttrsAndNoPermits')) {
      const userCode = switchAccount && linked() ? 'OTHER' : 'TEST';
      accounts.push(userCode);
      data = { sessionAttrs: { loginUser: { userCode } } };
    } else if (url.pathname.endsWith('/queryListPort')) {
      const portCode = url.searchParams.get('portCode').replaceAll('%', '');
      data = { totalRecord: 1, records: [{ portCode, portName: portCode }] };
    } else if (url.pathname.includes('/validatePortPermission/')) data = true;
    else {
      assert.match(url.pathname, /queryVoyagePlanPage$/);
      if (!linked()) return { ok: false };
      voyages.push(JSON.parse(options.body));
      data = { totalRecord: 1, records: [{ status: '3', polHidden: 'THLCH', podHidden: 'CNSHA', potHidden: 'SGSIN',
        vesselName: 'SITC DEMO', voyageNo: '2701', voyageLeg: 'N', polEtdStr: '2027-01-01', podEtaStr: '2027-01-08', voyagePlanId: 7 }] };
    }
    return { ok: true, json: async () => ({ success: true, data }) };
  }
  const session = { async send(method, input) {
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'page', url: page.url(), loaderId: navigations.length } } };
    if (method === 'Page.createIsolatedWorld') return { executionContextId: navigations.length };
    if (method === 'Runtime.evaluate') {
      runtime = vm.createContext({ URL, URLSearchParams, AbortSignal, fetch, location, setTimeout,
        document: { ...node({ form: [form] }), cookie: 'Booking-Token=fixture' },
        getComputedStyle: () => ({ visibility: 'visible', display: 'block' }) });
      vm.runInContext(input.expression, runtime);
      return { result: { value: true } };
    }
    assert.equal(method, 'Runtime.callFunctionOn');
    const [action, payload] = input.arguments.map(arg => structuredClone(arg.value));
    if (action === 'search') {
      searches.push(payload);
      if (repeatFailure && payload.linked) return { result: { value: { ok: false, dictionaryFailure: true, error: '字典重试失败' } } };
    }
    const invoke = vm.runInContext(`(${input.functionDeclaration})`, runtime);
    const value = await invoke(action, payload);
    if (action === 'prepare-schedule-link') {
      if (alterLink) value.url = alterLink(value.url);
      if (openForm) location.hash = '#/bookingSpace/bookingSpaceDetail';
    }
    return { result: { value: structuredClone(value) } };
  } };
  const context = { on() {}, pages: () => location ? [page] : [], async newPage() { return page; },
    async cookies() { return [{ name: 'Booking-Token', value: switchLocalSession && linked() ? 'other' : 'fixture' }]; },
    async clearCookies() {},
    async newCDPSession() { return session; } };
  const browser = createAssistantBrowser({ dataDir: 'simulated-session', expectedLoginId: switchLocalSession ? '' : 'TEST',
    browserType: { async launchPersistentContext() { return context; } } });
  await browser.open();
  return { browser, page, navigations, searches, voyages, accounts };
}

test('uses the SITC dictionary link once and preserves the manual POT and range on the authorized page', async () => {
  const { browser, searches, navigations, voyages, accounts } = await fixture();
  const result = await browser.search(criteria);
  assert.equal(result.sailings[0].vessel, 'SITC DEMO');
  assert.deepEqual(accounts, ['TEST', 'TEST']);
  assert.equal(searches.length, 2);
  assert.deepEqual(searches[1].query, searches[0].query);
  assert.equal(searches[1].linked.url, navigations[1]);
  assert.equal(voyages[0].pot, 'SGSIN');
  assert.equal(voyages[0].etdTo, '2027-01-27');
  await browser.search({ ...criteria, rangeWeeks: 1 });
  assert.equal(searches.length, 3);
  assert.equal(searches[2].linked.url, navigations[2]);
  assert.match(navigations[2], /endDate=2027-01-06/);
  assert.equal(voyages[1].etdTo, '2027-01-06');
});

test('rejects a different origin, booking screen or date range before navigating', async () => {
  for (const alterLink of [
    url => url.replace('ebusiness.sitcline.com', 'other.example'),
    url => url.replace('bookingSpaceList', 'bookingSpaceDetail'),
    url => url.replace('2027-01-27', '2027-01-28'),
  ]) {
    const { browser, navigations } = await fixture({ alterLink });
    await assert.rejects(browser.search(criteria), /船期入口与查询条件不一致/);
    assert.equal(navigations.length, 1);
  }
});

test('does not overwrite a form opened during the dictionary lookup or query a switched account', async () => {
  const changed = await fixture({ openForm: true });
  await assert.rejects(changed.browser.search(criteria), { code: 'assistant-refresh-required' });
  assert.match(changed.page.url(), /bookingSpaceDetail$/);
  assert.equal(changed.navigations.length, 1);
  const switched = await fixture({ switchAccount: true });
  await assert.rejects(switched.browser.search(criteria), { code: 'ebooking-account-mismatch' });
  assert.equal(switched.searches.length, 1);
  const local = await fixture({ switchLocalSession: true });
  await assert.rejects(local.browser.search(criteria), { code: 'assistant-login-required' });
  assert.equal(local.searches.length, 1);
});

test('does not loop when SITC reports another dictionary failure', async () => {
  const { browser, searches, navigations } = await fixture({ repeatFailure: true });
  await assert.rejects(browser.search(criteria), /字典重试失败/);
  assert.equal(searches.length, 2);
  assert.equal(navigations.length, 2);
});

test('an expired SITC sign-in asks the person to sign in again, whichever request meets it first', async () => {
  // Checked before the search, so no sailing is requested for an unknown account.
  const atCheck = await fixture({ expired: /getSessionAttrsAndNoPermits$/ });
  await assert.rejects(atCheck.browser.search(criteria), { status: 409, code: 'assistant-login-required' });
  assert.equal(atCheck.searches.length, 0);
  // The account was verified, then the sign-in ran out before the sailings were read.
  const atSearch = await fixture({ expired: /queryVoyagePlanPage$/ });
  await assert.rejects(atSearch.browser.search(criteria), { status: 409, code: 'assistant-login-required' });
  assert.deepEqual(atSearch.accounts, ['TEST']);
  assert.equal(atSearch.searches.length, 1);
  assert.equal(atSearch.navigations.length, 1);
});
