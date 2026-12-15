import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import XLSX from '../server/vendor/sitc-materials/vendor/xlsx.full.min.cjs';
import { openIlogStore } from '../server/ilog-store.mjs';
import { createEbookingStore } from '../server/ebooking-store.mjs';
import { createFeeStore } from '../server/ilog-fee-store.mjs';
import { checkedRule, checkedTemplate, readMonthlyFile } from '../server/ilog-fee-workspace.mjs';
import { handleFees, verifyFees } from '../server/ilog-fees.mjs';
import { createIlogSessions } from '../server/ilog-api.mjs';
import { checkCompany } from '../server/ilog-connection.mjs';

const bill = 'SITC1234567';
const settings = { clientId: 'demo', clientSecret: 'server-only-secret', officeId: 'HK1', operator: 'DEMO',
  enabled: true, businessType: 'OFC', account: 'demo-hk' };
const data = value => Response.json({ code: '0', data: value });
const file = sheets => {
  const book = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
  return { name: 'example.xlsx', base64: XLSX.write(book, { type: 'base64', bookType: 'xlsx' }) };
};
const thai = () => file({
  出口数据: [
    ['业务员', 'OF', 'ETD', 'ATD', '提单号', '目的地', '箱型代码*数量', 'CARGO TYPE', '危险品等级'],
    ['ZHONG-NOEY', '', '2026-12-12', '', bill, 'VNSGN', '20GP*1,40HC*3'],
    ['ZHONG - NOEY', '', '2026-12-12', '', bill + 'A', 'VNSGN', ''],
    ['ZHONG-TEST', '', '2026-12-12', '', 'SITC00001', 'SGSIN', '40RF*1'],
    ['ZHONG', 500, '2026-12-12', '', 'SITC00002', 'SGSIN', '40FR*2'],
    ['LOGI-ZHONG', 500, '2026-12-12', '', 'SITC00003', 'SGSIN', '40HC*2', '', '3'],
    ['ZHONG-TEST', '', '2026-12-12', '', 'SITC00004', 'CNTAO', '40RF*1'],
    ['ZHONG-TEST', 20, '2026-12-13', '', 'SITC00005', 'CNTAO', '20GP*1,40RF*1'],
  ],
  财务数据: [['DOCUMENT NO.', 'OF(USD)'], ['SITC00004', 120], ['SITC00004', 80]],
});
const indonesian = () => file({ 'Raw Data': [
  ['B/L No.', 'Size/Type*Qty', 'DEL', 'POD', 'ETD', 'Sales'],
  ['SITC00001', '40RF*2', 'CNTAO', 'CNTAO', '2026-12-12', 'ANY'],
  ['SITC00002', '40RF*2,20GP*1', 'VNSGN', 'VNSGN', '2026-12-12', 'ANY'],
] });
const sample = () => ({ name: '按柜服务费', items: [
  { rpId: 'R', frtName: 'SAMPLE', countStyle: 'QUANTITY', boxType: '40', unitPrice: 5, currency: 'USD', payTerm: 'PPD' },
  { rpId: 'P', frtName: 'FEE', custId: 'C1', countStyle: 'TEU', unitPrice: 2, currency: 'USD', payTerm: 'CLL' },
  { rpId: 'R', frtName: 'PER BILL', countStyle: 'BILL', quantity: 1, unitPrice: 8, currency: 'HKD', payTerm: 'PPD' },
] });

function mockProvider() {
  const orders = [{ bkNo: 'HK123456', jobOrderId: 'JOB123', mblBkNo: 'BKSIT1', mblNo: bill, hblNo: 'HBL12345',
    ctnTotal: '1*20GP,3*40HC', lockState: 'U', voyEtd: '2026-12-12' }];
  const entries = [], requests = [];
  const mock = {
    orders, entries, requests, scopes: ['freight:write', 'booking:write'], imports: 0,
    async send(url, init) {
      const path = new URL(url).pathname;
      requests.push(path);
      if (path.endsWith('login')) return data({ token: 'test-token', officeIds: ['HK1'], scopes: mock.scopes, expiresIn: 3600 });
      if (path.endsWith('bookings')) return data({ items: orders, totalCount: orders.length, hasMore: false });
      const body = JSON.parse(init.body);
      const { bkNo, jobOrderId } = orders[0];
      assert.equal(body.SettleOffice, 'SJXHK');
      if (path.endsWith('freights/get')) {
        assert.equal(body.REFNO, bkNo);
        return data({ dataSource: 'ILOG_FREIGHT', total: entries.length, records: entries, pages: mock.pages || 1 });
      }
      assert.ok(path.endsWith('freights/import'));
      mock.imports++;
      mock.sent = body;
      assert.equal(body.user, 'DEMO');
      assert.equal(body.importMode, 'APPEND');
      const [{ items }] = body.groups;
      if (mock.drop) throw new Error('private transport');
      entries.push(...items.map(item => ({ ...item, bkNo, jobOrderId, freightId: 'F' + item.rowNo })));
      const arCount = items.filter(item => item.rpId === 'R').length;
      const counts = { arCount, apCount: items.length - arCount, deletedCount: 0 };
      const groups = [{ bkNo, jobOrderId, ...counts }];
      return data({ importMode: 'APPEND', groupCount: 1, groups, ...counts });
    },
  };
  return mock;
}

let root;
test.before(async () => { root = await openIlogStore({ dataDir: 'memory://', encryptionKey: randomBytes(32) }); });
test.after(async () => root.close());
async function fixture(region = 'TH') {
  const account = await createEbookingStore(root.query).create(randomUUID(), { sitcLoginId: randomUUID(), region });
  const regions = [region, 'HK'];
  const store = root.forAccount(account.id, regions);
  await store.saveVerified('HK', settings, null);
  const mock = mockProvider();
  const options = { fees: createFeeStore(root.query, account.id, region), scope: { ebookingAccount: account, regions },
    store, loginScope: {}, requestProvider: mock.send };
  const call = (action = '', input = {}) => handleFees(action, input, options);
  return { call, options, mock };
}

test('Excel fees are isolated by account and region and only the checked structured sheet survives', async () => {
  const { call, options, mock } = await fixture();
  options.preview = true;
  const initial = await call();
  assert.equal(initial.connected, false);
  assert.ok(!JSON.stringify(initial).includes('server-only-secret'));
  await assert.rejects(call('import', { ...indonesian(), version: initial.version }), /地区/);
  const view = await call('import', { ...thai(), version: initial.version });
  assert.ok(!JSON.stringify(view).includes('base64'));
  const { entries, sales, month, importedAt } = view.batch;
  assert.deepEqual(sales, ['ZHONG-NOEY', 'ZHONG-TEST']);
  assert.equal(entries.length, 6);
  assert.equal(entries[0].parts.length, 2);
  assert.deepEqual(entries.map(row => row.inScope), [true, true, false, false, true, true]);
  assert.deepEqual(entries.map(row => row.fee.receivable), [35, 0, 100, 50, 20, 0]);
  assert.equal(entries[0].fee.payable, 21);
  assert.match(entries[1].fee.issues[0], /OF/);
  assert.equal(entries[4].fee.ofSource, '财务数据');
  assert.match(entries[5].fee.issues[0], /拆分/);
  assert.equal(month, '2026-12');
  const next = await call('options', { version: view.version, sales, month, importedAt, ruleId: '',
    overrides: { SITC00001: 500 }, receivableOnly: true });
  assert.equal(next.batch.entries[0].fee.payable, 0);
  assert.equal(next.batch.entries[1].fee.receivable, 50);
  assert.equal(next.batch.entries[1].fee.ofSource, '人工');
  await assert.rejects(call('remove', { version: view.version }), /已变化/);
  const rule = next.rules[0];
  rule.effectiveFrom = '2026-12';
  rule.categories.dry.near.r20 = 8;
  const changed = await call('save-rule', { version: next.version, rule });
  assert.equal(changed.batch.activeRule, 'TH-2026-12');
  assert.equal(changed.batch.entries[0].fee.receivable, 38);
  await assert.rejects(call('match', { version: changed.version, key: bill }), /部署/);
  assert.equal(mock.requests.length, 0);
  const other = await fixture();
  assert.equal((await other.call()).batch, undefined);
  const reset = await call('reset-rules', { version: changed.version });
  assert.equal(reset.rules.length, 1);
  assert.equal((await call('remove', { version: reset.version })).batch, undefined);
});

test('Indonesia excludes China and has no default payable, West Malaysia can use templates without monthly rules', async () => {
  const { call } = await fixture('ID');
  const { batch } = await call('import', { ...indonesian(), version: (await call()).version });
  assert.match(batch.entries[0].fee.skip, /CN/);
  assert.equal(batch.entries[1].fee.receivable, 30);
  assert.equal(batch.entries[1].fee.payable, 0);
  const { call: my } = await fixture('MY');
  const malaysia = await my();
  assert.deepEqual(malaysia.rules, []);
  await assert.rejects(my('import', { ...thai(), version: malaysia.version }), /西马/);
  assert.equal((await my('save-template', { template: sample(), version: malaysia.version })).templates.length, 1);
});

test('fees share the verified company session, refresh a 200 ILG_401 read once and never repeat an import', async () => {
  const { call, mock, options } = await fixture();
  mock.orders[0].bkNo = 'HK878888';
  const scope = () => createIlogSessions(root.loginVault).get(options.scope.ebookingAccount.id, 'Bearer test-session');
  await checkCompany('HK', settings, settings.operator, settings.businessType, mock.send, settings.officeId, scope());
  const logins = () => mock.requests.filter(path => path.endsWith('/auth/login')).length;
  const view = await call('import', { ...thai(), version: (await call()).version });
  const input = { key: bill, version: view.version };
  let reads = 0, imports = 0, rejectReads = false;
  options.loginScope = scope();
  options.requestProvider = async (url, init) => {
    if (url.endsWith('/freights/get')) {
      reads++;
      if (reads === 1 || rejectReads) return Response.json({ code: 'ILG_401' });
    }
    if (url.endsWith('/freights/import')) {
      imports++;
      return Response.json({ code: 'ILG_401' });
    }
    return mock.send(url, init);
  };
  const plan = await call('match', input);
  assert.equal(reads, 2);
  assert.equal(logins(), 2);
  const written = await call('write', { ...input, confirmed: true, approval: plan.approval });
  assert.equal(written.state, 'uncertain');
  assert.equal(imports, 1);
  assert.equal(logins(), 2);
  options.loginScope = scope();
  rejectReads = true;
  await assert.rejects(call('match', input), /完整费用/);
  assert.equal(reads, 5);
  assert.equal(logins(), 4);
  assert.equal(imports, 1);
});

test('fee plan is recomputed, checked against booking, then appended once with read-back and linked rows', async () => {
  const { call, mock } = await fixture();
  const view = await call('import', { ...thai(), version: (await call()).version });
  const input = { key: bill, version: view.version };
  mock.orders[0].lockState = 'L';
  assert.equal((await call('match', input)).state, 'locked');
  mock.orders[0].lockState = 'U';
  mock.pages = 2;
  await assert.rejects(call('match', input), /完整费用/);
  mock.pages = 1;
  mock.orders[0].ctnTotal = '';
  const unverified = await call('match', input);
  assert.match(unverified.warnings.join(''), /未返回箱型箱量/);
  mock.orders[0].ctnTotal = '1*20GP,3*40HC';
  const plan = await call('match', input);
  assert.notEqual(plan.approval, unverified.approval);
  await assert.rejects(call('write', { ...input, confirmed: true, approval: unverified.approval }), /变化/);
  assert.equal(plan.items.length, 4);
  const payload = { ...input, confirmed: true, approval: plan.approval, items: [{ unitPrice: 1 }], user: 'FORGED' };
  await assert.rejects(call('write', { ...payload, confirmed: false }), /确认/);
  mock.orders[0].ctnTotal = '2*20GP';
  await assert.rejects(call('write', payload), /箱型箱量/);
  mock.orders[0].ctnTotal = '1*20GP,3*40HC';
  const result = await call('write', payload);
  assert.equal(result.state, 'written');
  assert.deepEqual(result.receipt.freightIds, ['F1', 'F2', 'F3', 'F4']);
  const report = await call('export', { version: view.version });
  const book = XLSX.read(report.base64, { type: 'base64' });
  assert.deepEqual(book.SheetNames, ['费用核对', '录入回执']);
  assert.equal(book.Sheets['费用核对'].K2.v, 35);
  assert.equal(book.Sheets['费用核对'].U2.v, 'F1 F2 F3 F4');
  assert.equal(book.Sheets['录入回执'].E5.v, 'F4');
  assert.deepEqual(mock.sent.groups[0].items, plan.items);
  assert.equal(mock.sent.groups[0].items[3].relatedArRowNo, 2);
  assert.equal((await call('match', input)).state, 'done');
  await assert.rejects(call('write', payload), /变化/);
  mock.entries.length = 0;
  await assert.rejects(call('write', payload), /已有录入记录/);
  assert.equal(mock.imports, 1);
  assert.equal((await call()).attempts[0].state, 'written');
});

test('template capture, box/TEU/bill planning, lost response recovery and cross-account duplicate guard', async () => {
  const { call, mock } = await fixture();
  mock.orders[0].bkNo = 'HK62488';
  const view = await call('save-template', { version: (await call()).version, template: sample() });
  const input = { version: view.version, templateId: view.templates[0].id, reference: 'HBL12345' };
  const plan = await call('match', input);
  assert.deepEqual(plan.items.map(row => row.quoteAmount), [15, 14, 8]);
  assert.match(plan.warnings[0], /20GP/);
  mock.drop = true;
  const payload = { ...input, approval: plan.approval, confirmed: true };
  const result = await call('write', payload);
  assert.equal(result.state, 'uncertain');
  const recheck = { version: view.version, id: result.receipt.id };
  assert.equal((await call('recheck', recheck)).state, 'uncertain');
  await assert.rejects(call('write', payload), /已有录入记录/);
  const other = await fixture();
  const otherView = await other.call();
  assert.equal(otherView.templates.length, 0);
  await assert.rejects(other.call('recheck', { ...recheck, version: otherView.version }), /没有对应/);
  other.mock.orders[0].bkNo = 'HK62488';
  const saved = await other.call('save-template', { version: otherView.version, template: sample() });
  const otherRequest = { ...input, templateId: saved.templates[0].id, version: saved.version };
  const otherPlan = await other.call('match', otherRequest);
  await assert.rejects(other.call('write', { ...otherRequest, approval: otherPlan.approval, confirmed: true }), /已有录入记录/);
  assert.equal(other.mock.imports, 0);
  mock.entries.push(...plan.items.map(item => ({ ...item, bkNo: plan.bkNo, jobOrderId: plan.jobOrderId })));
  assert.equal((await call('recheck', recheck)).state, 'written');
  assert.equal((await call('capture', { ...input, reference: plan.bkNo })).template.items.length, 3);
  assert.equal(mock.imports, 1);
  assert.equal((await call('match', input)).state, 'done');
  assert.equal(verifyFees([mock.entries[0]], [plan.items[0], plan.items[0]]), false);
  assert.equal(verifyFees([{ ...mock.entries[0], settleCurrency: 'THB' }], [plan.items[0]]), false);
});

test('reject unsafe fee inputs and missing freight permission before import', async () => {
  const { call, mock } = await fixture();
  const initial = await call();
  const rule = initial.rules[0];
  rule.categories.dg.r = 101;
  assert.throws(() => checkedRule(rule, 'TH'), /比例/);
  const template = sample();
  template.items[1].custId = '';
  assert.throws(() => checkedTemplate(template), /应付需要客户/);
  assert.throws(() => readMonthlyFile({ base64: 'YWJj', name: 'example.xls' }), /格式/);
  mock.scopes = ['booking:write', 'freight:read'];
  mock.orders[0].bkNo = 'HK65488';
  const view = await call('save-template', { version: initial.version, template: sample() });
  const input = { version: view.version, templateId: view.templates[0].id, reference: bill };
  const plan = await call('match', input);
  await assert.rejects(call('write', { ...input, confirmed: true, approval: plan.approval }), /freight:write/);
  assert.equal(mock.imports, 0);
});
