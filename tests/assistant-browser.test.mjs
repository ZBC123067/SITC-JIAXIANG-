import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { browserOperation, createAssistantBrowser } from '../server/assistant-browser.mjs';
import runtime from '../server/vendor/sitc-materials/runtime.cjs';
import xlsx from '../server/vendor/sitc-materials/vendor/xlsx.full.min.cjs';

const site = 'https://ebusiness.sitcline.com';
const formURL = `${site}/#/bookingSpace/bookingSpaceDetail`;
const criteria = { origin: 'THLCH', destination: 'CNSHA', mode: 'direct', startDate: '2026-12-30', region: 'TH' };
const sailing = {
  id: 'source-id', mode: 'DIRECT', polCode: 'THLCH', podCode: 'CNSHA', delCode: 'CNSHA',
  vessel: 'SITC SHUNDE 2701N', etd: '2027-01-01', eta: '2027-01-08',
  bookable: true, evidence: { source: 'sitc-visible', summary: 'Liner 7Days | Space', rowSignature: 'exact-row', url: site + '/#/bookingSpace/bookingSpaceList' },
};

function capturedRow(row, query) {
  return { ...row, evidence: {
    observedAt: new Date().toISOString(), scheduleQuery: { ...query }, ...row.evidence,
    query: { pol: { code: row.polCode }, pod: { code: row.delCode },
      ...(query.por ? { por: { code: query.por } } : {}), ...(query.pot ? { pot: { code: query.pot } } : {}),
      ...row.evidence.query },
  } };
}

function fixture({ loggedOut = false, differentOnRequery = false, documentFields = {}, ledgerDir,
  pending = [], submission, importDocument = {}, captureRecord, candidates, lookup, upload, source, incomplete = false, onFill,
  searchRows, firstLegForm, defaults } = {}) {
  const pages = [], calls = [], filled = [];
  let searchCount = 0, connected;
  const context = {
    on() {},
    pages: () => pages,
    async newPage() {
      const page = { location: 'about:blank', url() { return this.location; }, isClosed() { return this.closed === true; }, async close() { this.closed = true; },
        async goto(url) { this.location = url; }, async bringToFront() {}, async waitForLoadState() {} };
      pages.push(page);
      return page;
    },
    async close() {},
    async newCDPSession(page) {
      return { async send(method, input) {
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', url: page.location, loaderId: String(pages.indexOf(page)) } } };
        if (method === 'Page.createIsolatedWorld') return { executionContextId: 7 };
        if (method === 'Runtime.evaluate') return { result: { value: true } };
        assert.equal(method, 'Runtime.callFunctionOn');
        assert.equal(input.executionContextId, 7);
        const [action, payload] = input.arguments.map(argument => argument.value);
        calls.push(action);
        const booking = connected || { kind: 'NEW_BOOKING', newBooking: true, pol: 'THLCH', pod: 'CNSHA', del: 'CNSHA',
          vessel: 'SITC SHUNDE 2701N', etd: '2027-01-01', eta: '2027-01-08', identifiers: {}, transfer: candidates?.[0]?.mode === 'TRANSFER', defaults };
        if (action === 'inspect') return { result: { value: loggedOut ? { kind: 'LOGIN_REQUIRED' }
          : page.location === formURL ? booking : { kind: 'SCHEDULE_SEARCH' } } };
        if (action === 'normalize') return { result: { value: payload.document } };
        if (action === 'document') return { result: { value: source || { fields: { pol: 'THLCH', pod: 'CNSHA', ...documentFields }, routing: {}, region: 'TH' } } };
        if (action === 'upload-msds') return { result: { value: upload(payload.attachment) } };
        if (action === 'search') {
          searchCount++;
          const candidate = differentOnRequery && searchCount > 1 ? { ...sailing, bookable: false } : sailing;
          const list = (searchRows?.(payload, searchCount) || candidates || [candidate]).map(item => capturedRow(item, payload.query));
          return { result: { value: { ok: true, candidates: list, incompleteVesselSearch: incomplete, summary: { rows: list.length } } } };
        }
        if (action === 'select') {
          assert.equal(payload.route.id, sailing.id);
          page.location = formURL;
          if (payload.firstLegOnly) {
            assert.equal(payload.route.delCode, 'CNSHA');
            return { result: { value: { ok: true, context: { ...booking, pol: 'IDJKT', openedTaskId: payload.taskId } } } };
          }
          return { result: { value: { ok: true, context: booking } } };
        }
        if (action === 'prepare-connection') {
          const reply = firstLegForm(payload);
          if (reply.ok) connected = reply.context;
          return { result: { value: reply } };
        }
        if (action === 'fill') {
          onFill?.(payload);
          assert.equal(payload.route.id, sailing.id);
          filled.push(payload.document);
          return { result: { value: { ok: true, beforeSave: true, filledCount: 3, pending: [{ label: '联系人', message: '请填写联系人' }], context: booking } } };
        }
        if (action === 'merge') {
          assert.equal(payload.document.fields.pol, 'THLCH');
          assert.equal(payload.incoming.fields.shipper, 'Customer Shipper');
          return { result: { value: { fields: { ...payload.document.fields, ...payload.incoming.fields }, routing: {}, region: 'TH' } } };
        }
        if (action === 'receipt-lookup') {
          assert.equal(page.location, site + '/#/bookingSpace/bookingSpaceMy');
          return { result: { value: await lookup(payload) } };
        }
        if (action === 'same-cargo') return { result: { value: { ok: true, bookings: [], unread: 0 } } };
        if (action === 'review') return { result: { value: { ok: true, readyToSubmit: pending.length === 0,
          beforeSave: true, pending, context: booking } } };
        if (action === 'submit') {
          assert.equal(payload.route.id, sailing.id);
          if (submission instanceof Error) throw submission;
          return { result: { value: (typeof submission === 'function' ? submission() : submission) || { ok: true, beforeSave: false, submissionConfirmed: true,
            record: { applicationNo: 'EGBK-EXAMPLE-1', status: 'SUBMITTED', source: { verified: true } } } } };
        }
        if (action === 'capture') {
          assert.match(payload.taskId, /^[0-9a-f-]{36}$/i);
          assert.deepEqual(payload.route, { vessel: sailing.vessel, etd: sailing.etd });
          const record = typeof captureRecord === 'function' ? captureRecord() : captureRecord;
          return { result: { value: { ok: Boolean(record), ...(record ? { record } : {}) } } };
        }
        assert.fail(action);
      }, async detach() {} };
    },
  };
  const browser = createAssistantBrowser({ dataDir: 'dedicated-test-session', loadRuntime: async () => '', ledgerDir,
    importMaterial: async () => ({ document: { fields: { shipper: 'Customer Shipper', ...importDocument }, routing: {}, region: 'TH' } }),
    lookupPort: async term => ({ ports: term === 'LAEM CHABANG'
      ? [{ code: 'THLCH', name: 'LAEM CHABANG', localName: '林查班', country: 'TH' }] : [] }),
    browserType: { async launchPersistentContext(directory, options) {
      assert.equal(directory, 'dedicated-test-session');
      assert.equal(options.headless, false);
      return context;
    } } });
  return { browser, pages, calls, filled };
}

test('opens a dedicated sign-in window and never queries a signed-out browser', async () => {
  const { browser, calls } = fixture({ loggedOut: true });
  await assert.rejects(browser.search(criteria), error => error.code === 'assistant-login-required');
  assert.equal((await browser.open()).opened, true);
  await assert.rejects(browser.search(criteria), error => error.code === 'assistant-login-required');
  assert.deepEqual(calls, ['inspect']);
});

test('rechecks the opaque selection, opens the corresponding new form and fills only its bound document', async () => {
  const { browser, calls, pages } = fixture();
  await browser.open();
  const result = await browser.search({ ...criteria, customerText: '资料' });
  const [candidate] = result.sailings;
  assert.notEqual(candidate.id, sailing.id);
  assert.deepEqual([candidate.vessel, candidate.voyage], ['SITC SHUNDE', '2701N']);
  assert.equal(candidate.evidence, undefined);
  const prepared = await browser.prepare({ id: candidate.id });
  assert.equal(prepared.prepared, true);
  assert.equal(prepared.booking.etd, sailing.etd);
  assert.equal(prepared.filledCount, 3);
  assert.deepEqual(calls.filter(action => ['search', 'select', 'fill'].includes(action)), ['search', 'search', 'select', 'fill']);
  await browser.search(criteria);
  assert.equal(pages[0].location, formURL);
  assert.equal(pages.length, 2);
  await assert.rejects(browser.prepare({ id: candidate.id }), error => error.code === 'assistant-refresh-required');
});

test('switching sails explicitly opens a fresh form for the same task, preserves corrections and invalidates the previous selection', async t => {
  const second = { ...sailing, terminal: 'Other terminal', evidence: { ...sailing.evidence, rowSignature: 'other' } };
  const { browser, calls, pages, filled } = fixture({ candidates: [sailing, second], ledgerDir: await tempLedger(t) });
  await browser.open();
  const { sailings } = await browser.search({ ...criteria, customerText: 'Customer sample', requestedEtd: '2027-01-02' });
  const [first, next] = sailings;
  const checked = await browser.prepare(first);
  assert.match(checked.warnings[0], /2027-01-02.+2027-01-01/);
  await browser.editDocument({ id: first.id, fields: { grossWeight: '123' } });
  await assert.rejects(browser.prepare(next), error => error.code === 'assistant-refresh-required');
  const result = await browser.prepare({ id: next.id, replaceId: first.id });
  assert.equal(result.id, next.id);
  assert.equal(pages.length, 2);
  assert.equal(filled.at(-1).fields.grossWeight, '123');
  await assert.rejects(browser.submit({ id: first.id, confirmed: true }), error => error.code === 'assistant-refresh-required');
  await browser.submit({ id: next.id, confirmed: true });
  await assert.rejects(browser.prepare({ id: first.id, replaceId: next.id }), error => error.code === 'assistant-refresh-required');
  assert.equal(calls.filter(action => action === 'submit').length, 1);
});

test('only offers enabled official rows with affirmative space evidence within the selected date range', async () => {
  const { browser } = fixture({ candidates: [
    { ...sailing, etd: '2027-01-06' }, { ...sailing, etd: '2027-01-07' },
    { ...sailing, evidence: { ...sailing.evidence, summary: 'No Space' } },
    { ...sailing, evidence: { ...sailing.evidence, summary: 'No \n Space' } },
    { ...sailing, evidence: { ...sailing.evidence, summary: 'N/A' } },
    { ...sailing, evidence: { ...sailing.evidence, url: site + '/#/home' } },
    { ...sailing, evidence: { ...sailing.evidence, observedAt: '2020-01-01' } },
    { ...sailing, evidence: { ...sailing.evidence, scheduleQuery: { mode: 'DIRECT', startDate: '2026-12-29', rangeWeeks: 1 } } },
    { ...sailing, evidence: { ...sailing.evidence, query: { pol: { code: 'THBKK' } } } },
    { ...sailing, spaceStatus: '1', evidence: { ...sailing.evidence, via: 'sitc-api' } },
    { ...sailing, bookable: false },
  ] });
  await browser.open();
  const result = await browser.search({ ...criteria, rangeWeeks: '1' });
  assert.deepEqual(result.sailings.map(item => item.etd), ['2027-01-06']);
  assert.equal(result.autoPickId, result.sailings[0].id);
  await assert.rejects(browser.search({ ...criteria, rangeWeeks: [1] }), { code: 'invalid-range' });
});

test('conflicting source files are reviewed before the first fill and only their locators are exposed', async () => {
  const source = runtime.core.parseText('POL: THLCH\nPOD: CNSHA\nCommodity: GLASS', { region: 'TH' });
  const path = 'fields.commodity';
  source.conflicts.push({ path, previous: 'GLASS', next: 'PAPER', source: 'other.xlsx' });
  source.evidence[path] = [{ raw: 'PRIVATE LINE', source: 'customer.xlsx', locator: 'Sheet A!B13' },
    { raw: 'PRIVATE LINE', source: 'other.xlsx', locator: 'Sheet B!D21' }];
  const f = fixture({ source });
  const prepared = await select(f);
  assert.equal(f.filled.length, 0);
  assert.equal(prepared.readyToSubmit, false);
  assert.equal(prepared.refill, true);
  assert.equal(prepared.sources[path][1].locator, 'Sheet B!D21');
  assert.doesNotMatch(JSON.stringify(prepared), /PRIVATE LINE/);
  assert.ok(prepared.issues.some(issue => issue.code === 'conflict' && issue.path === path));
  await f.browser.editDocument({ id: prepared.id, fields: { commodity: 'GLASS' } });
  assert.equal(f.filled.length, 0);
  await f.browser.editDocument({ id: prepared.id, fields: { commodity: 'GLASS' }, resolved: [path] });
  assert.equal(f.filled.length, 1);
  assert.equal(f.filled[0].fields.commodity, 'GLASS');
});

test('unresolved vessel or ETD conflicts never reach schedule lookup or selection', async () => {
  const source = runtime.core.parseText('POL: THLCH\nPOD: CNSHA', { region: 'TH' });
  for (const path of ['fields.vessel', 'fields.etd', 'routing.providedPOT']) {
    source.conflicts = [{ path, previous: 'A', next: 'B' }];
    const f = fixture({ source });
    await assert.rejects(select(f), { code: 'assistant-material-route-conflict' });
    assert.ok(!f.calls.includes('search') && !f.calls.includes('select'));
  }
});

test('declaration Excel conflicts require an explicit field decision before refilling the current form', async () => {
  const source = runtime.core.parseText('POL: THLCH\nPOD: CNSHA', { region: 'TH' });
  source.cargo.dg = [{ unNo: '0123', imoClass: '3' }];
  source.cargo.type = 'DG';
  const { browser, filled } = fixture({ source });
  await browser.open();
  const { autoPickId: id } = await browser.search(criteria);
  await browser.prepare({ id });
  const book = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(book, xlsx.utils.aoa_to_sheet([['UN No.', 'IMO Class'], ['0123', '9']]), 'DG');
  const file = { name: 'dg.xlsx', base64: xlsx.write(book, { type: 'base64', bookType: 'xlsx' }) };
  const output = await browser.importMaterials({ id, dgExcel: true, files: [file] });
  const path = 'cargo.dg.0.imoClass';
  assert.equal(output.declarationCount, 1);
  assert.equal(output.readyToSubmit, false);
  assert.ok(output.issues.some(issue => issue.code === 'conflict' && issue.path === path));
  assert.equal(filled.length, 1);
  const result = await browser.editDocument({ id, cargo: output.document.cargo, resolved: [path] });
  assert.ok(!result.issues.some(issue => issue.code === 'conflict' && issue.path === path));
  assert.equal(filled.length, 2);
  assert.equal(filled.at(-1).cargo.dg[0].imoClass, '3');
  assert.equal(filled.at(-1).evidence[path].at(-1).source, 'operator-edit');
});

test('stops before opening a sailing when a new query shows it is no longer bookable', async () => {
  const { browser, calls } = fixture({ differentOnRequery: true });
  await browser.open();
  const result = await browser.search(criteria);
  await assert.rejects(browser.prepare({ id: result.sailings[0].id }), error => error.code === 'assistant-refresh-required');
  assert.equal(calls.includes('select'), false);
  assert.equal(calls.includes('fill'), false);
});

test('uses the requested departure separately from the inferred query start day', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-24T03:00:00Z') });
  const { browser } = fixture({ documentFields: { etd: '2027-01-01' } });
  await browser.open();
  const { startDate, endDate, sailings, autoPickId } = await browser.search({ ...criteria, startDate: '', customerText: 'ETD: 2027-01-01' });
  // As in booking assistant 0.8.5: the search starts on the customer's ETD and covers one week.
  assert.equal(startDate, '2027-01-01');
  assert.equal(endDate, '2027-01-08');
  assert.equal(autoPickId, sailings[0].id);
});

test('rejects a known customer destination conflict before sending a SITC lookup', async () => {
  const { browser, calls } = fixture({ documentFields: { pod: 'CNNKG' } });
  await browser.open();
  await assert.rejects(browser.search(criteria), error => error.code === 'assistant-port-conflict');
  assert.equal(calls.includes('search'), false);
});

test('a letter POT drives the transfer leg checks and only a manual POT narrows the SITC search', async () => {
  const candidate = { ...sailing, mode: 'TRANSFER', porCode: 'THLCH', evidence: { ...sailing.evidence } };
  const source = { fields: { pol: 'THLCH', pod: 'CNSHA' }, routing: { providedPOT: 'SGSIN' }, region: 'TH' };
  let request;
  const f = fixture({ candidates: [candidate], source, onFill: payload => { request = payload; } });
  await f.browser.open();
  const input = { ...criteria, mode: 'transfer', customerText: 'test' };
  assert.equal((await f.browser.search(input)).autoPickId, undefined);
  source.fields.vessel = sailing.vessel;
  const { autoPickId: id } = await f.browser.search(input);
  assert.ok(id);
  await f.browser.prepare({ id });
  assert.equal(request.requireExactLetterVessel, true);
  assert.equal(request.letterVessel, sailing.vessel);
  assert.equal(request.query.pot, '');
  assert.equal(request.document.routing.providedPOT, 'SGSIN');
  const filtered = await f.browser.search({ ...input, transitPort: 'SGSIN' });
  await f.browser.prepare({ id: filtered.autoPickId });
  assert.equal(request.query.pot, 'SGSIN');
  candidate.potCodes = ['MYPKG'];
  assert.deepEqual((await f.browser.search(input)).sailings, []);
});

test('incomplete pages or a second newly available sailing prevent automatic entry', async () => {
  const partial = fixture({ incomplete: true });
  await partial.browser.open();
  const result = await partial.browser.search({ ...criteria, mode: 'auto' });
  assert.equal(result.autoPickId, undefined);
  assert.equal(result.incomplete, true);
  assert.deepEqual(result.queriedModes, ['direct']);
  const candidates = [sailing];
  const f = fixture({ candidates });
  await f.browser.open();
  const { autoPickId: id } = await f.browser.search(criteria);
  candidates.push({ ...sailing, evidence: { ...sailing.evidence, rowSignature: 'added' } });
  await assert.rejects(f.browser.prepare({ id }), { code: 'assistant-refresh-required' });
  assert.equal(f.calls.includes('select'), false);
});

function indonesiaConnection({ rows, form, noDate = false } = {}) {
  const source = runtime.core.emptyDocument('ID');
  Object.assign(source.fields, { pol: 'IDJKT', pod: 'CNFOC', vessel: sailing.vessel, etd: noDate ? '' : sailing.etd });
  source.routing.providedPOT = 'CNSHA / CNXMN';
  const direct = { ...sailing, polCode: 'IDJKT', eta: '2027-01-08' };
  const transferLegs = [
    { from: 'IDJKT', to: 'CNSHA', vessel: sailing.vessel, etd: '2027-01-01', eta: '2027-01-08' },
    { from: 'CNSHA', to: 'CNXMN', vessel: 'DEMO EAST 123E', etd: '2027-01-10', eta: '2027-01-13' },
    { from: 'CNXMN', to: 'CNFOC', vessel: 'DEMO NORTH 456N', etd: '2027-01-14', eta: '2027-01-15' },
  ];
  let request;
  const inputs = { region: 'ID', origin: 'IDJKT', destination: 'CNFOC', mode: 'transfer', customerText: 'sample',
    startDate: criteria.startDate, rangeWeeks: 4 };
  const f = fixture({
    source,
    searchRows: ({ query, document }, count) => {
      if (query.mode === 'TRANSFER') {
        assert.equal(document.fields.pod, 'CNFOC');
        assert.equal(query.pot, '');
        return [];
      }
      assert.equal(document.fields.pod, 'CNSHA');
      assert.equal(query.vessel, sailing.vessel);
      return rows ? rows(direct, count) : [direct];
    },
    firstLegForm: (payload) => {
      assert.equal(payload.delCode, 'CNFOC');
      assert.equal(payload.route.delCode, 'CNSHA');
      const context = { kind: 'NEW_BOOKING', newBooking: true, identifiers: {}, transfer: true,
        openedTaskId: payload.taskId, pol: 'IDJKT', por: 'IDJKT', pod: 'CNXMN', del: 'CNFOC',
        vessel: sailing.vessel, etd: sailing.etd, eta: '2027-01-15', podEta: '2027-01-13', transferLegs };
      return form ? form(context, payload) : { ok: true, context };
    },
    onFill: (payload) => { request = payload; },
  });
  return { ...f, inputs, filledRequest: () => request };
}

test('Indonesian multi-port letter falls back only to a rechecked unique first voyage and retains the final port', async () => {
  for (const noDate of [false, true]) {
    const f = indonesiaConnection({ noDate });
    await f.browser.open();
    const result = await f.browser.search(f.inputs);
    assert.ok(result.autoPickId);
    assert.equal(result.destination, 'CNFOC');
    assert.deepEqual(result.sailings[0].viaCodes, ['CNSHA', 'CNXMN']);
    assert.equal(result.sailings[0].destination, 'CNFOC');
    assert.equal(result.sailings[0].firstLegOnly, true);
    assert.equal(result.sailings[0].eta, '');
    const prepared = await f.browser.prepare({ id: result.autoPickId });
    assert.equal(prepared.booking.del, 'CNFOC');
    assert.equal(prepared.booking.pod, 'CNXMN');
    assert.equal(prepared.booking.eta, '2027-01-15');
    assert.equal(f.filledRequest().route.legs.length, 3);
    assert.equal(f.filledRequest().route.evidence.firstLeg.delCode, 'CNSHA');
    assert.equal(f.filledRequest().document.fields.pod, 'CNFOC');
    assert.equal(f.calls.filter(name => name === 'search').length, 3);
    assert.equal(f.calls.includes('submit'), false);
  }
});

test('browser rechecks the live connection before review, and blocks a changed leg before any write', async () => {
  const f = indonesiaConnection();
  await f.browser.open();
  const result = await f.browser.search(f.inputs);
  await f.browser.prepare({ id: result.autoPickId });
  const request = f.filledRequest();
  const live = { kind: 'NEW_BOOKING', newBooking: true, transfer: true, openedTaskId: request.taskId,
    pol: 'IDJKT', por: 'IDJKT', pod: 'CNXMN', del: 'CNFOC', vessel: sailing.vessel, etd: sailing.etd,
    podEta: '2027-01-13', eta: '2027-01-15', transferLegs: structuredClone(request.route.legs) };
  const invoke = vm.runInNewContext(`(${browserOperation.toString()})`, {
    location: new URL(formURL), ShipmentCore: runtime.core, ShipmentWorkflow: runtime.workflow,
    SitcPortal: { inspectPage: () => live, reviewPrepared: verified => verified.route.delCode,
      submitPrepared() { assert.fail('A changed leg must never reach submission'); } },
  });
  assert.equal(await invoke('review', request), 'CNFOC');
  live.transferLegs[1].vessel = 'SITC REPLACEMENT 123E';
  await assert.rejects(invoke('submit', request), /中转航段发生变化/);
});

test('a second first-leg candidate, a changed departure or reversed onward ports prevent prefill', async () => {
  for (const rows of [
    (r) => [r, { ...r, id: 'other' }],
    (r) => [{ ...r, etd: '2027-01-03' }],
    (r) => [{ ...r, bookable: false }],
  ]) {
    const f = indonesiaConnection({ rows });
    await f.browser.open();
    const result = await f.browser.search(f.inputs);
    assert.equal(result.autoPickId, undefined);
    assert.deepEqual(result.sailings, []);
  }
  for (const config of [
    { rows: (r, n) => n === 3 ? [r, { ...r, id: 'new' }] : [r] },
    { form: context => ({ ok: true, context: { ...context, transferLegs: context.transferLegs.slice().reverse() } }) },
  ]) {
    const f = indonesiaConnection(config);
    await f.browser.open();
    const result = await f.browser.search(f.inputs);
    assert.ok(result.autoPickId);
    await assert.rejects(f.browser.prepare({ id: result.autoPickId }));
    assert.equal(f.calls.includes('fill'), false);
  }
});

test('when a transfer header needs checking, a second review keeps the same form without opening another booking', async () => {
  const f = indonesiaConnection({
    form: (context, payload) => payload.review === 'header' ? { ok: true, context } :
      { ok: false, context: { ...context, pendingHeaderId: payload.route.id }, error: '复核表头日期' },
  });
  await f.browser.open();
  const { autoPickId: id } = await f.browser.search(f.inputs);
  await assert.rejects(f.browser.prepare({ id }), { code: 'assistant-check-transfer' });
  assert.equal(f.calls.includes('fill'), false);
  assert.equal((await f.browser.prepare({ id })).booking.del, 'CNFOC');
  assert.equal(f.calls.filter(a => a === 'select').length, 1);
});

async function select(f) {
  await f.browser.open();
  const { sailings } = await f.browser.search(criteria);
  const { id } = sailings[0];
  return f.browser.prepare({ id });
}

async function tempLedger(t) {
  const dir = await mkdtemp(join(tmpdir(), 'sitc-ledger-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('only explicit confirmation of the original and all UN rows permits one upload on its own prepared form', async t => {
  const original = { name: 'MSDS.pdf', base64: Buffer.from('%PDF-1.7 DEMO').toString('base64') };
  const source = runtime.core.parseText('POL: THLCH\nPOD: CNSHA\nContainer Type & Quantity: 2x20GP', { region: 'TH' });
  Object.assign(source.cargo, { type: 'DG', dg: [{ unNo: '0001' }, { unNo: '0002' }] });
  const upload = file => {
    assert.equal(file.base64, original.base64);
    return { ok: true, uploaded: { id: file.id, name: file.name, time: '2027-01-02 23:07' } };
  };
  for (const lost of [false, true]) {
    const f = fixture({ source, ledgerDir: await tempLedger(t), upload: lost ? () => { throw Error('Connection lost'); } : upload });
    const { id, issues } = await select(f);
    assert.equal(issues.filter(item => item.code === 'msds-required').length, 2);
    const act = (action, values = {}) => f.browser.attachment({ id, action, ...values });
    const saved = await act('add', { file: original });
    const attachmentId = saved.attachment.file.id;
    assert.ok(!JSON.stringify(saved).includes(original.base64));
    assert.equal((await act('download', { attachmentId })).base64, original.base64);
    await assert.rejects(act('upload', { attachmentId }), /确认上传/);
    await assert.rejects(act('upload', { confirmed: true, attachmentId, unNos: ['0001'] }), /全部 UN/);
    await assert.rejects(act('upload', { confirmed: true, attachmentId: 'other', unNos: ['0001','0002'] }));
    assert.ok(!f.calls.includes('upload-msds'));
    const send = () => act('upload', { confirmed: true, attachmentId, unNos: ['0002','0001'] });
    const result = await send();
    assert.equal(result.attachment.pending, lost);
    assert.equal(result.attachment.uploaded, !lost);
    assert.equal(result.issues.some(item => item.code === 'msds-required'), lost);
    assert.equal(result.readyToSubmit, false); // Other mandatory DG fields are still missing.
    await assert.rejects(send(), /勿重复/);
    await assert.rejects(act('remove', { attachmentId }), /勿重复/);
    assert.equal(f.calls.filter(name => name === 'upload-msds').length, 1);
    assert.equal(f.calls.includes('submit'), false);
    const cargo = structuredClone(result.document.cargo);
    cargo.groups.dg.rows[0].unNo = '0003';
    await assert.rejects(f.browser.editDocument({ id, cargo }), /MSDS/);
    await f.browser.search(criteria);
    await assert.rejects(act('download', { attachmentId }), error => error.code === 'assistant-refresh-required');
  }
});

test('imports later materials into the selected form and flags route conflicts before prefilling', async () => {
  const f = fixture();
  const prepared = await select(f);
  assert.equal(prepared.readyToSubmit, true);
  const imported = await f.browser.importMaterials({ id: prepared.id, customerText: 'Shipper: Customer Shipper', region: 'TH' });
  assert.equal(imported.filledCount, 3);
  assert.ok(f.calls.includes('merge'));
  assert.ok(f.calls.includes('review'));

  const wrong = fixture({ importDocument: { pod: 'CNNKG' } });
  const selected = await select(wrong);
  await assert.rejects(wrong.browser.importMaterials({ id: selected.id, customerText: 'POD: CNNKG', region: 'TH' }),
    error => error.code === 'assistant-material-route-conflict');
  assert.equal(wrong.calls.includes('merge'), false);
});

test('returns the booking fields for review and fills corrected fields and containers into SITC again', async () => {
  const f = fixture();
  const prepared = await select(f);
  assert.equal(prepared.document.region, 'TH');
  assert.equal(prepared.document.fields.pol, undefined);
  const edited = await f.browser.editDocument({ id: prepared.id, fields: { actualShipper: 'ACME CO., LTD.', packageType: 'cartons', remark: 'fragile', pol: 'CNNKG' },
    containers: [{ type: '40hq', quantity: '2', cargoType: 'DRY' }] });
  const sent = f.filled.at(-1);
  assert.equal(sent.fields.actualShipper, 'ACME CO., LTD.');
  assert.equal(sent.fields.packageType, 'CTNS');
  assert.equal(sent.fields.remark, 'FRAGILE');
  assert.equal(sent.fields.pol, 'THLCH');
  assert.deepEqual(sent.containers.map(({ type, quantity, cargoType }) => ({ type, quantity, cargoType })), [{ type: '40HC', quantity: 2, cargoType: 'DRY' }]);
  assert.equal(edited.document.fields.actualShipper, 'ACME CO., LTD.');
  assert.deepEqual(edited.document.containers, [{ type: '40HC', quantity: '2', cargoType: 'DRY' }]);
  await assert.rejects(f.browser.editDocument({ id: prepared.id, containers: [{ type: '20GP', quantity: '0' }] }),
    error => error.code === 'assistant-edit-invalid');
  await assert.rejects(f.browser.editDocument({ id: prepared.id, fields: { shipper: 42 } }), error => error.code === 'assistant-edit-invalid');
});

test('fills SITC’s form with the approval number that the form itself brings, and never over one of the customer', async () => {
  const letter = { fields: { pol: 'THLCH', pod: 'CNSHA', freeTime: 'NIL' }, routing: {}, region: 'TH', defaultedFields: { freeTime: true } };
  for (const [source, number, sent] of [[letter, 'FT2026-088', 'FT2026-088'], [letter, 'NIL', 'NIL'],
    [{ ...letter, fields: { ...letter.fields, freeTime: 'FT-OWN-1' }, defaultedFields: {} }, 'FT2026-088', 'FT-OWN-1']]) {
    const f = fixture({ source, defaults: { freeTime: number } }), prepared = await select(f);
    assert.deepEqual([f.filled.at(-1).fields.freeTime, prepared.document.fields.freeTime], [sent, sent]);
    assert.equal(prepared.siteDefaults['fields.freeTime'], number === 'NIL' ? '' : number);
  }
});

test('reads customer material before the search, fills the query and then the selected SITC form', async () => {
  const f = fixture({ importDocument: { pol: 'LAEM CHABANG', pod: 'CNSHA', etd: '2027-01-01', vessel: 'SITC SHUNDE 2701N' } });
  const read = await f.browser.readMaterials({ customerText: 'Shipper: Customer Shipper', region: 'TH' });
  assert.equal(read.route.origin.code, 'THLCH');
  assert.equal(read.route.destination.code, 'CNSHA');
  assert.equal(read.route.etd, '2027-01-01');
  assert.equal(read.document.fields.shipper, 'Customer Shipper');
  assert.equal(f.calls.length, 0, 'Reading material does not touch the SITC page');

  await f.browser.open();
  const { sailings } = await f.browser.search({ ...criteria, materialId: read.materialId });
  assert.ok(f.calls.includes('normalize'));
  assert.equal(f.calls.includes('document'), false);
  await f.browser.prepare({ id: sailings[0].id });
  assert.equal(f.filled.at(-1).fields.shipper, 'Customer Shipper');
  await assert.rejects(f.browser.search({ ...criteria, materialId: 'unknown' }), error => error.code === 'assistant-material-expired');
  await assert.rejects(f.browser.search({ ...criteria, destination: 'JPTYO', materialId: read.materialId }), error => error.code === 'assistant-port-conflict');
});

function trackingRecord(taskMarker, status = 'BKG LOCKED', overrides = {}) {
  const siteBookingNo = 'BKSIT4321';
  return { siteBookingNo, carrierBookingNo: siteBookingNo, billOfLadingNo: 'SITC123456', routeName: 'SAMPLE',
    vessel: sailing.vessel, etd: sailing.etd, eta: sailing.eta, containers: [{ type: '20GP', quantity: '2' }],
    status, confirmationVerified: status === 'CONFIRMED', siteCreatedAt: '2026-12-14 09:00:00',
    source: { kind: 'sitc-visible', verified: true, taskMarker, recordIdentity: { siteBookingNo },
      url: site + '/#/bookingSpace/bookingSpaceMy?private=not-public', observedAt: new Date().toISOString() }, ...overrides };
}

test('refreshes numbers in another tab, keeps separate BKSIT and confirmed versions, and never exposes page proof', async t => {
  const ledgerDir = await tempLedger(t);
  let mode = 'wrong-task';
  const f = fixture({ ledgerDir, lookup: ({ taskId, identifiers, route }) => {
    assert.equal(route.delCode, 'CNSHA');
    assert.equal(identifiers.applicationNo, 'EGBK-EXAMPLE-1');
    const record = trackingRecord(mode === 'wrong-task' ? 'OTHER' : taskId, mode === 'confirmed' ? 'CONFIRMED' : 'LOCKED');
    if (mode === 'wrong-booking') record.carrierBookingNo = 'BKSIT567';
    return { ok: true, record };
  } });
  const { id } = await select(f);
  const initial = await f.browser.submit({ id, confirmed: true });
  assert.deepEqual(initial.receipts, []);
  const query = { id, refresh: true };
  assert.ok((await f.browser.receipt(query)).checkMessage);
  assert.equal(f.pages[0].url(), formURL);
  assert.equal(f.pages[1].isClosed(), true);
  mode = 'locked';
  const locked = await f.browser.receipt(query);
  assert.equal(locked.locked, true);
  assert.equal((await f.browser.lockedQueue())[0].bookingNo, 'BKSIT4321');
  assert.equal(locked.tracking, false);
  assert.equal(locked.receipt.applicationNo, initial.receipt.applicationNo);
  assert.equal(locked.receipt.carrierBookingNo, 'BKSIT4321');
  assert.equal(locked.receipts.length, 1);
  assert.equal(locked.receipts[0].stage, 'booking');
  assert.match(locked.receipts[0].zh, /待船公司确认/);
  assert.doesNotMatch(locked.receipts[0].en, /SITC123456/);
  mode = 'wrong-booking';
  assert.equal((await f.browser.receipt(query)).receipt.carrierBookingNo, 'BKSIT4321');
  mode = 'confirmed';
  const confirmed = await f.browser.receipt(query);
  assert.deepEqual(await f.browser.lockedQueue(), []);
  assert.equal(confirmed.receipts[0].stage, 'confirmed');
  assert.match(confirmed.receipts[0].en, /SITC123456/);
  assert.doesNotMatch(JSON.stringify(confirmed), /not-public|recordIdentity|proof|taskMarker/);
  assert.deepEqual((await f.browser.receipt(query)).receipts, confirmed.receipts);
  const restart = fixture({ ledgerDir });
  const history = await restart.browser.receiptHistory();
  assert.equal(history.items[0].versions, confirmed.receipts.length);
  assert.equal(history.items[0].carrierConfirmed, true);
  assert.equal(history.items[0].id, id);
  assert.equal(history.items[0].receipts, undefined);
  assert.deepEqual((await restart.browser.receipt({ id })).receipts, confirmed.receipts);
  assert.equal(f.calls.filter(name => name === 'submit').length, 1);
});

test('pauses automatic checks, reconciles an uncertain save with a unique marker and retains cancellation', async t => {
  let mode = 'unverified';
  const f = fixture({ ledgerDir: await tempLedger(t), submission: new Error('connection lost'),
    lookup: ({ taskId }) => ({ ok: true, record: trackingRecord(mode === 'unverified' ? '' : taskId, mode === 'cancel' ? 'CANCELLED' : 'APPLYING') }) });
  const { id } = await select(f);
  await f.browser.submit({ id, confirmed: true });
  assert.equal((await f.browser.receipt({ id, paused: true })).paused, true);
  await f.browser.receipt({ id, automatic: true, refresh: true });
  assert.ok(!f.calls.includes('receipt-lookup'));
  assert.equal((await f.browser.receipt({ id, paused: false })).tracking, true);
  assert.equal((await f.browser.receipt({ id, refresh: true })).status, 'pending-verification');
  mode = 'found';
  const result = await f.browser.receipt({ id, refresh: true });
  assert.equal(result.status, 'submitted');
  assert.equal(result.receipts[0].stage, 'booking');
  mode = 'cancel';
  const cancelled = await f.browser.receipt({ id, refresh: true });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.tracking, false);
  assert.equal(cancelled.receipts.length, 1);
  assert.equal((await f.browser.submit({ id, confirmed: true })).status, 'cancelled');
  assert.equal(f.calls.filter(name => name === 'submit').length, 1);
});

test('a website B/L can arrive before BKSIT without confirming, locking or repeating a booking', async t => {
  const ledgerDir = await tempLedger(t);
  const f = fixture({ ledgerDir, lookup: ({ taskId }) => {
    const record = trackingRecord(taskId, 'WAITING', { siteBookingNo: 'EGBK-EXAMPLE-1',
      applicationNo: 'EGBK-EXAMPLE-1', carrierBookingNo: '' });
    record.source.recordIdentity = { siteBookingNo: record.siteBookingNo, billOfLadingNo: record.billOfLadingNo };
    return { ok: true, record };
  } });
  const { id } = await select(f);
  await f.browser.submit({ id, confirmed: true });
  const result = await f.browser.receipt({ id, refresh: true });
  assert.equal(result.receipt.billOfLadingNo, 'SITC123456');
  assert.ok(!result.receipt.carrierBookingNo);
  assert.equal(result.tracking, true);
  assert.equal(result.carrierConfirmed, false);
  assert.deepEqual(result.receipts, []);
  assert.deepEqual(await f.browser.lockedQueue(), []);
  assert.equal(f.calls.filter(name => name === 'submit').length, 1);
});

test('manual receipt confirmation records four independent identifiers and the verification time without a file name', async t => {
  const ledgerDir = await tempLedger(t);
  const f = fixture({ ledgerDir });
  const { id } = await select(f);
  const initial = await f.browser.submit({ id, confirmed: true });
  const manual = { verified: true, applicationNo: 'EGBK-EXAMPLE-1', carrierBookingNo: 'BKSIT4321',
    siteBookingNo: 'SITE-TEST-809', billOfLadingNo: 'SITC123456' };
  for (const siteBookingNo of ['NULL', manual.billOfLadingNo, 'BKSIT9876', 'EGBKOTHER']) {
    await assert.rejects(f.browser.receipt({ id, manual: { ...manual, siteBookingNo } }), { code: 'assistant-receipt-invalid' });
  }
  const result = await f.browser.receipt({ id, manual });
  assert.deepEqual(result.receipt, initial.receipt);
  assert.equal(result.manual.siteBookingNo, manual.siteBookingNo);
  assert.ok(Number.isFinite(Date.parse(result.manual.observedAt)));
  for (const value of Object.values(manual).filter(item => typeof item === 'string'))
    assert.ok(result.manual.reference.includes(value));
  assert.deepEqual(await f.browser.lockedQueue(), []);
});

test('operator receipts have a separate source, history and confirmation and cannot create locked iLog work', async t => {
  const ledgerDir = await tempLedger(t);
  const f = fixture({ ledgerDir });
  const { id } = await select(f);
  const initial = await f.browser.submit({ id, confirmed: true });
  const manual = { applicationNo: 'egbk-example-1', carrierBookingNo: 'BKSIT4321', billOfLadingNo: 'SITC123456',
    vessel: sailing.vessel, etd: sailing.etd, eta: sailing.eta, routeName: 'DEMO', status: 'BKG LOCKED',
    containers: '1×40HC + 2x20GP', reference: 'carrier-reply.pdf', verified: true };
  for (const invalid of [{ verified: false }, { applicationNo: 'EGBK999' }, { reference: 'https://example.invalid/?token=TEST' },
    { applicationNo: '' }, { containers: '2x20GP + ???' }, { eta: '2027-02-31' }, { billOfLadingNo: 'EGBK1234' }]) {
    await assert.rejects(f.browser.receipt({ id, manual: { ...manual, ...invalid } }), { code: 'assistant-receipt-invalid' });
  }
  const supplied = await f.browser.receipt({ id, manual });
  assert.deepEqual(supplied.receipt, initial.receipt);
  assert.equal(supplied.locked, false);
  assert.equal(supplied.tracking, true);
  assert.equal(supplied.receipts.length, 1);
  assert.equal(supplied.receipts[0].manual, true);
  assert.match(supplied.receipts[0].zh, /操作员核对的船公司资料/);
  assert.doesNotMatch(supplied.receipts[0].en, /SITC123456/);
  assert.deepEqual(await f.browser.lockedQueue(), []);
  const confirmed = await f.browser.receipt({ id, manual: { ...manual, status: 'CONFIRMED' } });
  assert.equal(confirmed.receipts[0].stage, 'confirmed');
  assert.equal(confirmed.carrierConfirmed, false);
  assert.equal((await f.browser.receiptHistory()).items[0].carrierConfirmed, false);
  assert.equal(confirmed.tracking, true);
  const restarted = fixture({ ledgerDir });
  assert.deepEqual((await restarted.browser.receipt({ id, manual: { ...manual, status: 'CONFIRMED' } })).receipts, confirmed.receipts);
  assert.deepEqual(await restarted.browser.lockedQueue(), []);
  assert.equal(f.calls.filter(name => name === 'submit').length, 1);
  assert.ok(!f.calls.includes('receipt-lookup'));
});

test('a number entered for an uncertain save is a query hint only and never substitutes for carrier identity', async t => {
  let mode = 'unrelated';
  const f = fixture({ ledgerDir: await tempLedger(t), submission: new Error('lost'),
    lookup: ({ taskId, identifiers, lookupReference }) => {
      assert.equal(lookupReference, 'BKSIT4321');
      assert.equal(identifiers.carrierBookingNo, '');
      const record = trackingRecord(mode === 'unrelated' ? '' : taskId);
      if (mode === 'lookup-only') record.source.lookupOnlyIdentifiers = ['siteBookingNo', 'carrierBookingNo'];
      if (mode === 'other') record.source.recordIdentity.siteBookingNo = record.siteBookingNo = record.carrierBookingNo = 'BKSIT999';
      if (mode === 'different') record.etd = '2027-02-02';
      return { ok: true, record };
    } });
  const { id } = await select(f);
  await f.browser.submit({ id, confirmed: true });
  await assert.rejects(f.browser.receipt({ id, refresh: true, reference: 'BKSIT123, BKSIT456' }), { code: 'assistant-receipt-invalid' });
  const query = { id, reference: 'bksit4321', refresh: true };
  for (mode of ['unrelated', 'other', 'lookup-only', 'different']) {
    const result = await f.browser.receipt(query);
    assert.equal(result.status, 'pending-verification');
    assert.equal(result.receipt, undefined);
    assert.ok(result.checkMessage);
    assert.deepEqual(await f.browser.lockedQueue(), []);
  }
  mode = 'exact';
  const locked = await f.browser.receipt(query);
  assert.equal(locked.locked, true);
  assert.equal(locked.receipt.carrierBookingNo, 'BKSIT4321');
  assert.equal(f.calls.filter(name => name === 'submit').length, 1);
});

test('a draft saved by an earlier version stays readable and never stands in the way of the booking', async t => {
  const ledgerDir = await tempLedger(t), first = fixture({ ledgerDir });
  const { id } = await select(first);
  await first.browser.submit({ id, confirmed: true });
  const path = join(ledgerDir, id + '.json'), { receipt, ...saved } = JSON.parse(await readFile(path, 'utf8'));
  const draft = { draftId: '12345678901234567', status: 'DRAFT' };
  // What an earlier version left: a draft on SITC, one whose saving was never confirmed, and one submitted on SITC's site since.
  for (const [status, kept, duplicate] of [['draft', draft], ['pending-verification'], ['submitted', receipt, id]]) {
    await writeFile(path, JSON.stringify({ ...saved, status, receipt: kept, proof: { ...saved.proof, operation: 'draft' } }));
    const next = fixture({ ledgerDir }), record = await next.browser.receipt({ id });
    assert.deepEqual([record.operation, record.status, record.receipt], ['draft', status, kept]);
    const prepared = await select(next);
    assert.deepEqual([prepared.duplicate?.id, prepared.readyToSubmit], [duplicate, !duplicate]);
  }
});

test('reimporting the same payload requires separate consent bound to the prior booking even after restart', async t => {
  const ledgerDir = await tempLedger(t);
  const first = fixture({ ledgerDir, documentFields: { shipper: 'DEMO', commodity: 'GLASS', etdRaw: '01/01/2027' } });
  const { id: original } = await select(first);
  await first.browser.submit({ id: original, confirmed: true });
  const second = fixture({ ledgerDir, documentFields: { commodity: 'Glass', shipper: 'DEMO', etdRaw: '2027-01-01' } });
  const prepared = await select(second);
  assert.equal(prepared.duplicate.id, original);
  assert.equal(prepared.readyToSubmit, false);
  assert.equal(prepared.readyForRepeat, true);
  assert.doesNotMatch(JSON.stringify(prepared), /documentDigest/);
  const input = { id: prepared.id, confirmed: true };
  assert.equal((await second.browser.submit(input)).status, 'blocked');
  assert.equal((await second.browser.submit({ ...input, repeatOf: original })).status, 'blocked');
  assert.equal((await second.browser.submit({ ...input, repeatOf: prepared.id, separateConfirmed: true })).status, 'blocked');
  assert.equal(second.calls.includes('submit'), false);
  assert.equal((await second.browser.submit({ ...input, repeatOf: original, separateConfirmed: true })).status, 'submitted');
  assert.equal(second.calls.filter(action => action === 'submit').length, 1);
  const different = fixture({ ledgerDir, documentFields: { shipper: 'ANOTHER', commodity: 'GLASS' } });
  assert.equal((await select(different)).readyToSubmit, true);
});

test('a lost reply blocks a reimport, including an attempted override, until a matching receipt is found', async t => {
  const ledgerDir = await tempLedger(t);
  const first = fixture({ ledgerDir, submission: new Error('lost') });
  const { id: original } = await select(first);
  await first.browser.submit({ id: original, confirmed: true });
  const second = fixture({ ledgerDir });
  const prepared = await select(second);
  assert.equal(prepared.duplicate.canRepeat, false);
  assert.equal(prepared.readyForRepeat, false);
  const input = { id: prepared.id, confirmed: true, repeatOf: original, separateConfirmed: true };
  assert.equal((await second.browser.submit(input)).status, 'blocked');
  assert.equal(second.calls.includes('submit'), false);
});

test('one-ticket edits survive a new search for the same in-memory material', async () => {
  const f = fixture();
  await f.browser.open();
  const { materialId } = await f.browser.readMaterials({ customerText: 'demo' });
  const { autoPickId: id } = await f.browser.search({ ...criteria, materialId });
  await f.browser.prepare({ id });
  await f.browser.editDocument({ id, fields: { shipper: 'VERY NEW NAME' } });
  const result = await f.browser.search({ ...criteria, materialId });
  await f.browser.prepare({ id: result.autoPickId });
  assert.equal(f.filled.at(-1).fields.shipper, 'VERY NEW NAME');
});

test('a bound assistant rejects accounts querying a different loading region before opening SITC', async () => {
  const browser = createAssistantBrowser({ expectedLoginId: 'DEMO', dataDir: 'dedicated-test-session',
    browserType: { launchPersistentContext() { assert.fail('must not open a browser'); } } });
  await assert.rejects(browser.search({ ...criteria, origin: 'IDJKT' }), { code: 'assistant-region-port' });
});

test('checks live fields, submits once after explicit confirmation and returns the same verified receipt', async t => {
  const pending = ['请填写联系人'];
  const f = fixture({ ledgerDir: await tempLedger(t), pending });
  const prepared = await select(f);
  assert.equal(prepared.readyToSubmit, false);
  await assert.rejects(f.browser.submit({ id: prepared.id }), error => error.code === 'assistant-confirm-required');
  const blocked = await f.browser.submit({ id: prepared.id, confirmed: true });
  assert.equal(blocked.status, 'blocked');
  assert.equal(f.calls.includes('submit'), false);
  pending.length = 0;
  assert.equal((await f.browser.review({ id: prepared.id })).readyToSubmit, true);
  const results = await Promise.all(Array.from({ length: 2 }, () => f.browser.submit({ id: prepared.id, confirmed: true })));
  assert.equal(results[0].status, 'submitted');
  assert.equal(results[0].receipt.applicationNo, 'EGBK-EXAMPLE-1');
  assert.deepEqual(results[1], results[0]);
  assert.deepEqual(await f.browser.receipt({ id: prepared.id }), results[0]);
  assert.equal(f.calls.filter(action => action === 'submit').length, 1);
});

test('keeps a durable uncertain attempt and prevents retry after an interrupted carrier call', async t => {
  const ledgerDir = await tempLedger(t);
  const f = fixture({ ledgerDir, submission: new Error('connection lost') });
  const prepared = await select(f);
  const uncertain = await f.browser.submit({ id: prepared.id, confirmed: true });
  assert.equal(uncertain.status, 'pending-verification');
  assert.equal(uncertain.receipt, undefined);
  const restarted = fixture({ ledgerDir });
  assert.deepEqual(await restarted.browser.receipt({ id: prepared.id }), uncertain);
  assert.deepEqual(await restarted.browser.submit({ id: prepared.id, confirmed: true }), uncertain);
  assert.equal(restarted.calls.length, 0);
});

test('allows another confirmed attempt only after the native adapter proves no click occurred', async t => {
  const ledgerDir = await tempLedger(t);
  let first = true;
  const f = fixture({ ledgerDir, submission: () => {
    if (!first) return null;
    first = false;
    return { ok: false, beforeSave: true, error: '请补充资料' };
  } });
  const prepared = await select(f);
  const blocked = await f.browser.submit({ id: prepared.id, confirmed: true });
  assert.equal(blocked.status, 'blocked');
  assert.ok(blocked.pending.includes('请补充资料'));
  await assert.rejects(f.browser.receipt({ id: prepared.id }), error => error.code === 'assistant-receipt-not-found');
  assert.equal((await f.browser.submit({ id: prepared.id, confirmed: true })).status, 'submitted');
});

test('retains the selected official voyage and warns when a customer requests a different one', async () => {
  const f = fixture({ importDocument: { etd: '2026-12-31', vessel: 'SITC XIN 2601N' } });
  const prepared = await select(f);
  const imported = await f.browser.importMaterials({ id: prepared.id, customerText: 'test' });
  assert.equal(imported.booking.etd, sailing.etd);
  assert.equal(imported.booking.vessel, sailing.vessel);
  assert.match(imported.warnings[0], /2026-12-31.+2027-01-01/);
  assert.match(imported.warnings[1], /SITC XIN 2601N.+SITC SHUNDE 2701N/);
});

test('read-only reconciliation requires a verified exact receipt and never clicks submit again', async t => {
  const ledgerDir = await tempLedger(t);
  const original = { applicationNo: 'EGBKEXAMPLE9', status: 'SUBMITTED', vessel: sailing.vessel,
    etd: sailing.etd, source: { verified: true, url: formURL } };
  let record = { ...original, vessel: 'WRONG VESSEL' };
  const f = fixture({ ledgerDir, submission: new Error('connection lost'), captureRecord: () => record });
  const prepared = await select(f);
  const uncertain = await f.browser.submit({ id: prepared.id, confirmed: true });
  assert.equal(uncertain.status, 'pending-verification');
  assert.equal((await f.browser.receipt({ id: prepared.id })).status, 'pending-verification');
  record = original;
  const reconciled = await f.browser.receipt({ id: prepared.id });
  assert.equal(reconciled.status, 'submitted');
  assert.equal(reconciled.receipt.applicationNo, 'EGBKEXAMPLE9');
  assert.deepEqual(await fixture({ ledgerDir }).browser.receipt({ id: prepared.id }), reconciled);
  assert.equal(f.calls.filter(action => action === 'submit').length, 1);
});

test('resumes a saved sign-in after a restart and does not mistake the user centre for a sign-in page', async () => {
  const userCentre = `${site}/#/userCenter/userCenter`;
  const listPage = `${site}/#/bookingSpace/bookingSpaceList`;
  const pages = [], calls = [];
  let launched = 0;
  const context = {
    on() {},
    pages: () => pages,
    async addCookies(cookies) { calls.push(['cookies', cookies.length]); },
    async addInitScript() {},
    async storageState() { return { cookies: [], origins: [] }; },
    async newPage() {
      const page = { location: userCentre, url() { return this.location; }, isClosed: () => false,
        async goto(url) { this.location = url; }, async bringToFront() {}, async waitForLoadState() {} };
      pages.push(page);
      return page;
    },
    async close() {},
    async newCDPSession(page) {
      return { async send(method, input) {
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', url: page.location, loaderId: page.location } } };
        if (method === 'Page.createIsolatedWorld') return { executionContextId: 7 };
        if (method === 'Runtime.evaluate') return { result: { value: true } };
        const [action] = input.arguments.map(argument => argument.value);
        calls.push([action, page.location]);
        // The user centre shows a change-password field while signed in.
        if (action === 'inspect') return { result: { value: { kind: page.location === userCentre ? 'LOGIN_REQUIRED' : 'SCHEDULE_SEARCH' } } };
        if (action === 'bookings') return { result: { value: { ok: true, page: 1, pageSize: 20, total: 1, bookings: [{ bookingNo: 'TEST0001' }] } } };
        if (action === 'document') return { result: { value: { fields: { pol: 'THLCH', pod: 'CNSHA' }, routing: {}, region: 'TH' } } };
        if (action === 'search') return { result: { value: { ok: true, candidates: [capturedRow(sailing, input.arguments[1].value.query)], summary: { rows: 1 } } } };
        assert.fail(action);
      }, async detach() {} };
    },
  };
  const saved = { cookies: [{ name: 'Booking-Token', value: 'fixture', domain: 'ebusiness.sitcline.com', path: '/' }], origins: [] };
  const browser = createAssistantBrowser({ dataDir: 'resumed-session', loadRuntime: async () => '', headless: true,
    loadSession: async () => saved, saveSession: async () => {},
    browserType: { async launchPersistentContext() { launched++; return context; } } });

  assert.deepEqual(await browser.status(), { open: true, signedIn: true });
  assert.equal(launched, 1);
  assert.deepEqual(calls[0], ['cookies', 1]);
  pages[0].location = userCentre;
  assert.equal((await browser.bookings({})).total, 1);
  const result = await browser.search(criteria);
  assert.equal(result.sailings.length, 1);
  assert.equal(pages[0].location, listPage, 'The search runs from the booking list page.');
});

test('does not start a browser for status when no sign-in was saved', async () => {
  let launched = 0;
  const browser = createAssistantBrowser({ dataDir: 'never-signed-in', loadRuntime: async () => '', headless: true,
    loadSession: async () => null, browserType: { async launchPersistentContext() { launched++; } } });
  assert.deepEqual(await browser.status(), { open: false, signedIn: false });
  await assert.rejects(browser.bookings({}), error => error.code === 'assistant-login-required');
  assert.equal(launched, 0);
});

test('a background sign-in stops before filling credentials if the SITC page redirected elsewhere', async () => {
  const page = {
    async goto(url) { assert.equal(new URL(url).origin, site); },
    url: () => 'https://other.example.test/',
    isClosed: () => false,
    async waitForLoadState() {},
    locator() { assert.fail('Never interact with a form on another site'); },
  };
  const browser = createAssistantBrowser({
    dataDir: 'sign-in-test', headless: true, expectedLoginId: 'TEST01',
    browserType: { async launchPersistentContext() {
      return { on() {}, pages: () => [], newPage: async () => page, async close() {} };
    } },
  });
  await assert.rejects(browser.viewerLogin({ loginId: 'TEST01', password: 'fixture' }),
    { status: 502, code: 'assistant-site-unverified' });
  await browser.close();
});

test('reads「我的订舱」only while SITC reports the bound login ID as the signed-in user', async () => {
  const listPage = `${site}/#/bookingSpace/bookingSpaceList`;
  const pages = [];
  let signedInAs = 'OWN01', cookies = [{ name: 'Booking-Token', value: 'token-a', domain: 'ebusiness.sitcline.com', path: '/' }];
  let identityReads = 0, cleared = 0;
  const context = {
    on() {},
    pages: () => pages,
    async addCookies() {},
    async addInitScript() {},
    async cookies() { return cookies; },
    async clearCookies() { cookies = []; },
    async storageState() { return { cookies, origins: [] }; },
    async newPage() {
      const page = { location: listPage, url() { return this.location; }, isClosed: () => false,
        async goto(url) { this.location = url; }, async bringToFront() {}, async waitForLoadState() {}, async evaluate() {} };
      pages.push(page);
      return page;
    },
    async close() {},
    async newCDPSession(page) {
      return { async send(method, input) {
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', url: page.location, loaderId: page.location } } };
        if (method === 'Page.createIsolatedWorld') return { executionContextId: 7 };
        if (method === 'Runtime.evaluate') return { result: { value: true } };
        const [action] = input.arguments.map(argument => argument.value);
        if (action === 'identity') { identityReads++; return { result: { value: { ids: [signedInAs] } } }; }
        if (['locked-reference', 'locked-voyage'].includes(action)) {
          const { reference, byBill, voyage, leg } = input.arguments[1].value;
          assert.equal(page.location, site + '/#/bookingSpace/bookingSpaceMy');
          const record = { ...trackingRecord('mark'), vesselName: 'SITC SHUNDE', voyage: '2701N' };
          const materials = { bookingNo: 'BKSIT4321', status: 'LOCKED', billOfLadingNo: 'SITC123456',
            source: { kind: 'sitc-materials', verified: true, observedAt: new Date().toISOString(), url: site + '/#/bookingSpace/bookMaterialsDetail' } };
          if (action === 'locked-voyage') {
            assert.equal(voyage, '2701');
            assert.equal(leg, 'N');
            return { result: { value: { ok: true, bookings: [{ record, materials }] } } };
          }
          assert.equal(byBill, reference.startsWith('SIT'));
          return { result: { value: { ok: true, record, materials } } };
        }
        if (action === 'bookings') return { result: { value: { ok: true, page: 1, pageSize: 20, total: 1, bookings: [{ bookingNo: signedInAs }] } } };
        assert.fail(action);
      }, async detach() {} };
    },
  };
  const browser = createAssistantBrowser({ dataDir: 'bound-session', loadRuntime: async () => '', headless: true, expectedLoginId: 'own01',
    loadSession: async () => ({ cookies, origins: [] }), saveSession: async () => {}, clearSession: async () => { cleared++; },
    browserType: { async launchPersistentContext() { return context; } } });

  assert.deepEqual(await browser.status(), { open: true, signedIn: true });
  assert.equal((await browser.bookings({})).bookings[0].bookingNo, 'OWN01');
  assert.equal((await browser.readLockedReference({ reference: 'BKSIT4321' })).ticket.siteBookingNo, 'BKSIT4321');
  assert.equal((await browser.readLockedReference({ reference: 'SITC123456' })).materials.bookingNo, 'BKSIT4321');
  await assert.rejects(browser.readLockedReference({ reference: 'BKSIT0000' }), { code: 'sitc-booking-unverified' });
  await assert.rejects(browser.readLockedReference({ reference: 'SITC999999' }), { code: 'sitc-booking-unverified' });
  assert.equal((await browser.readLockedVoyage({ vesselName: 'SITC SHUNDE', voyage: '2701N' })).length, 1);
  assert.equal((await browser.readLockedVoyage({ vesselName: 'WRONG SHIP', voyage: '2701N' })).length, 0);
  assert.equal(identityReads, 1, 'The same SITC sign-in is checked once.');

  // Another SITC user signs in inside the same browser.
  signedInAs = 'OTHER01';
  cookies = [{ name: 'Booking-Token', value: 'token-b', domain: 'ebusiness.sitcline.com', path: '/' }];
  await assert.rejects(browser.bookings({}), { status: 403, code: 'ebooking-account-mismatch' });
  assert.deepEqual(cookies, [], 'The other user is signed out.');
  assert.equal(cleared, 1, 'The saved sign-in is forgotten.');
  await assert.rejects(browser.bookings({}), { code: 'assistant-login-required' });
  assert.deepEqual(await browser.status(), { open: true, signedIn: false });
});
