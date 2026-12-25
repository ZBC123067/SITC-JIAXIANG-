// Optional local UI integration test. Uses an empty database and does not load .env or contact external services.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createIlogServer } from '../../server/index.mjs';
import { openIlogStore } from '../../server/ilog-store.mjs';
import { createEbookingStore } from '../../server/ebooking-store.mjs';
import XLSX from '../../server/vendor/sitc-materials/vendor/xlsx.full.min.cjs';

const owner = randomUUID();
const account = 'DEMO-01234567890-THAILAND';
const root = await openIlogStore({ dataDir: 'memory://', encryptionKey: randomBytes(32) });
const identity = await createEbookingStore(root.query).create(owner, { sitcLoginId: account, region: 'TH' });
const store = root.forAccount(identity.id, ['TH', 'HK']);
await store.saveVerified('HK', { clientId: 'demo', clientSecret: 'unused', account: 'DEMO.HK', operator: 'OP',
  officeId: 'HK1', enabled: true, businessType: 'OFC' }, null);
const ticket = { siteBookingNo: 'BKSIT1', billOfLadingNo: 'SITC122233', status: 'LOCKED', source: { kind: 'sitc-visible', verified: true } };
const materials = { bookingNo: ticket.siteBookingNo, billOfLadingNo: ticket.billOfLadingNo, status: 'LOCKED',
  source: { kind: 'sitc-materials', verified: true }, containers: [{ type: '40HC', quantity: '1' }],
  shipment: { pol: 'THLCH', pod: 'KRPUS', del: 'KRPUS', vessel: 'SITC SAMPLE', voyage: '2620S', etd: '2026-12-30' },
  cargo: { description: 'SAMPLE' }, parties: { shipper: { name: 'A' }, consignee: { name: 'B' }, notify: { name: 'C' } },
  equipment: [], routing: [], specialCargo: [] };
const orders = ['SITC123456', 'SITC456789'].map((mblNo, index) => ({
  bkNo: 'HK00000' + index, mblBkNo: 'BKSIT000' + index, mblNo, jobOrderId: 'JOB' + index, voyEtd: '2026-12-12',
  ctnTotal: '1*20GP,3*40HC', lockState: 'U', vessName: 'LONG VESSEL NAME FOR TESTING READABILITY',
}));
function shipment(bookingNo) {
  if (bookingNo === ticket.siteBookingNo) return { ticket, materials };
  const billOfLadingNo = 'SITC55555' + bookingNo.at(-1);
  return {
    ticket: { ...ticket, siteBookingNo: bookingNo, billOfLadingNo },
    materials: { ...materials, bookingNo, billOfLadingNo, specialCargo: [] },
  };
}
const book = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
  ['业务员', '提单号', '目的地', '箱型代码*数量', 'ETD'],
  ['ZHONG-TEST', 'SITC123456', 'VNSGN', '20GP*1,40HC*3', '2026-12-12'],
  ['ZHONG-TEST', 'SITC555555', 'SGSIN', '40RF*1', '2026-12-12'],
  ['LOGI-ZHONG', 'SITC456789', 'SGSIN', '20GP*1', '2026-12-12'],
]), '出口数据');
const buffer = Buffer.from(XLSX.write(book, { type: 'base64', bookType: 'xlsx' }), 'base64');

const send = data => Response.json({ code: '0', data });
const list = items => send({ items, totalCount: items.length, hasMore: false });
const receipts = new Map();
let loginCount = 0, imports = 0, creates = 0, detail, submissions = 0;
async function requestProvider(url, init) {
  const path = new URL(url).pathname;
  if (path.endsWith('is_admin')) return Response.json(true);
  if (path.endsWith('/auth/v1/user')) return Response.json({ id: owner });
  if (path.endsWith('/auth/login')) {
    loginCount++;
    return send({ token: 'demo', officeIds: ['HK1'], scopes: ['freight:write', 'booking:write'], expiresIn: 3600 });
  }
  if (path.endsWith('/bookings')) return list(orders);
  if ((path.endsWith('/bookings/info') || path.endsWith('/shipping-instructions/info')) &&
      new URL(url).searchParams.get('bkNo') === 'HK000001') {
    return send({ ...orders[1], polCode: 'THLCH', podCode: 'KRPUS', officeId: 'HK1',
      qtContainers: [{ containerSizeType: '40HC', quantity: '3', cargoType: '0001' }],
      cargo: { cargoDescription: 'TEST MATERIAL', cargoGrossWeight: 10000 } });
  }
  if (path.endsWith('/base-data/customers')) return list([{ custId: 'ID123', sapCode: '1234', custName: 'Sample Logistics' }]);
  if (path.endsWith('/base-data/cities')) return list([]);
  const body = init.body && JSON.parse(init.body);
  if (path.endsWith('/freights/get')) {
    const records = receipts.get(body.REFNO) || [];
    return send({ records, total: records.length, pages: 1, dataSource: 'ILOG_FREIGHT' });
  }
  if (path.endsWith('/freights/import')) {
    assert.equal(body.importMode, 'APPEND');
    const [{ bkNo, items }] = body.groups;
    const { jobOrderId } = orders.find(order => order.bkNo === bkNo);
    const arCount = items.filter(item => item.rpId === 'R').length;
    const counts = { deletedCount: 0, arCount, apCount: items.length - arCount };
    receipts.set(bkNo, items.map(item => ({ ...item, bkNo, jobOrderId, freightId: 'F' + item.rowNo })));
    imports++;
    return send({ importMode: 'APPEND', groupCount: 1, groups: [{ bkNo, jobOrderId, ...counts }], ...counts });
  }
  if (path.endsWith('/bookings/create')) {
    if (!body.dryRun) {
      creates++;
      const { siMain, cargo, partners } = body.BOOKINGS[0];
      detail = { ...siMain, cargo, businessType: 'OFC', bkNo: 'ORDER1', jobOrderId: 'JOBNEW',
        customer: {}, shipper: partners[1], consignee: partners[2], notifier: partners[3] };
      orders.push(detail);
    }
    return send({ dryRun: body.dryRun, businessType: 'OFC', importMode: 'APPEND', groupCount: 1,
      siMainCount: 1, deletedCount: 0, qtContainerCount: 1, containerCount: 0, cargoCount: 1,
      partnerCount: 4, jobOrderIds: ['JOBNEW'],
      bookings: [{ bkNo: 'ORDER1', jobOrderId: 'JOBNEW', groupNo: 1, generated: true, siMainAction: 'INSERT' }] });
  }
  if (path.endsWith('/bookings/info') || path.endsWith('/bookings/JOBNEW')) return send(detail);
  if (path.endsWith('/shipping-instructions/submit-by-bkno')) {
    submissions++;
    detail.cargo = body.cargo;
    return send({ jobOrderId: 'JOBNEW', status: 'SUBMITTED' });
  }
  throw new Error('Unmocked provider path ' + path);
}

const probe = createServer().listen(0, '127.0.0.1');
await once(probe, 'listening');
const { port } = probe.address();
probe.close();
await once(probe, 'close');
const origin = 'http://127.0.0.1:' + port;
const server = createIlogServer({ store: root, requestProvider, publicOrigin: origin,
  shanghaiAccounts: new Set([identity.id]),
  supabaseUrl: 'https://mock.invalid', supabasePublishableKey: 'test',
  sitcBooking: { readLocked: ({ bookingNo }) => shipment(bookingNo),
    searchLockedVoyage: () => ['BKSIT1', 'BKSIT2', 'BKSIT3'].map(shipment) },
}).listen(port, '127.0.0.1');
await once(server, 'listening');
const browser = await chromium.launch(process.env.SITC_TEST_BROWSER ? { executablePath: process.env.SITC_TEST_BROWSER }
  : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' });
const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1360, height: 960 }, serviceWorkers: 'block' });
page.setDefaultTimeout(6000);
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.text().includes('Content Security Policy')) errors.push(message.text()); });
page.on('dialog', dialog => dialog.accept());
page.on('response', response => { if (response.status() >= 400) console.error(response.status(), response.url()); });
await page.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.pathname.endsWith('/supabase.js')) {
    const stub = `window.supabase={createClient:()=>({rpc:async()=>({data:true}),auth:{
      onAuthStateChange(listener){window.notifyAuth=listener},
      getSession:async()=>({data:{session:{access_token:"test",user:{id:"${owner}"}}}}),
      signOut:async()=>{window.notifyAuth("SIGNED_OUT",null);return {error:null}}
    }})}`;
    return route.fulfill({ contentType: 'text/javascript', body: stub });
  }
  if (url.origin !== origin) return route.abort();
  if (url.pathname === '/assets/config.js') return route.fulfill({ contentType: 'text/javascript',
    body: 'window.SITC_CLOUD_CONFIG={supabaseUrl:"https://mock.invalid",supabasePublishableKey:"mock"}' });
  return route.continue();
});
const fees = page.locator('#writeback-fees');
const click = name => fees.getByRole('button', { name, exact: typeof name === 'string' }).click();
const wait = text => fees.getByText(text, { exact: false }).first().waitFor();
const screenshot = async name => {
  if (process.env.SITC_TEST_SCREENSHOTS) await page.screenshot({ path: join(process.env.SITC_TEST_SCREENSHOTS, name + '.png'), fullPage: true });
};
async function checkWidths(label) {
  for (const [width, theme] of [[1360, 'light'], [841, 'dark'], [390, 'light'], [390, 'dark']]) {
    await page.setViewportSize({ width, height: 920 });
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    const surface = await page.locator('.writeback-panel').first().evaluate(element => getComputedStyle(element).backgroundColor);
    assert.equal(surface, theme === 'dark' ? 'rgb(28, 28, 30)' : 'rgb(255, 255, 255)');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, label + ', ' + width);
    if (width !== 390 || theme === 'dark') await screenshot(label + '-' + width);
  }
  await page.setViewportSize({ width: 1360, height: 960 });
}

try {
  await page.goto(origin + '/admin-writebacks.html?mode=cloud');
  await page.locator('#writeback-mode-fees').click();
  await wait('选择或拖入月度费用表');
  await fees.locator('input[type=file]').setInputFiles({ name: '测试月报.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer });
  await wait('已合并为');
  await checkWidths('monthly');
  assert.match(await fees.innerText(), /应收 USD 35.00 · 应付 USD 21.00/);
  await fees.getByLabel('SITC555555 补录 OF').fill('480');
  await click('应用范围并重算');
  await wait('应收 USD 83.00');
  await fees.getByLabel('选择 SITC555555').uncheck();
  await click(/匹配 iLog 并查重/);
  await wait('本次追加合计');
  assert.equal(imports, 0);
  assert.equal(await fees.getByRole('button', { name: '写入 iLog' }).isDisabled(), true);
  await fees.getByLabel(/已核对所选业务编号/).check();
  await click('写入 iLog');
  await wait('回读一致');
  assert.equal(imports, 1);
  const [download] = await Promise.all([page.waitForEvent('download'), click('导出核对表')]);
  assert.match(download.suggestedFilename(), /\.xlsx$/);
  await click('费用回执');
  await wait('HK000000');
  await click('费用规则');
  await checkWidths('rules');
  await click('费用模板');
  await click('新建模板');
  await click('保存模板');
  await wait('请填写模板名称');
  await fees.getByLabel('模板名称').fill('示例模板');
  await fees.getByLabel('费用名称').fill('SAMPLE');
  await fees.getByLabel('单价', { exact: true }).fill('12');
  await fees.getByLabel('按 TEU').check();
  const customer = fees.getByRole('combobox');
  await customer.fill('Sample');
  await fees.getByRole('option').first().waitFor();
  await customer.press('ArrowDown');
  await customer.press('Enter');
  assert.equal(await customer.inputValue(), 'Sample Logistics');
  await checkWidths('template');
  await click('保存模板');
  await wait('费用模板已保存');
  await fees.locator('textarea').fill('SITC456789');
  await click('匹配并预览');
  await wait('应收 USD 84.00');
  await fees.getByLabel(/已核对所选业务编号/).check();
  await click('写入 iLog');
  await wait('回读一致');
  assert.equal(imports, 2);
  await fees.getByLabel(/从订舱生成模板/).fill('HK000000');
  await click('读取这票费用');
  await wait('已提取 4 行');
  await click('取消编辑');
  await page.locator('#writeback-mode-orders').click();
  await page.getByRole('radio', { name: '上海' }).check();
  assert.equal(await page.locator('input[name="order-region"]:checked').inputValue(), 'SH');
  assert.equal(creates + submissions, 0);
  await page.getByRole('radio', { name: '中国香港' }).check();
  await page.locator('#writeback-order-reference').fill('SITC456789');
  await page.locator('#writeback-order-search').click();
  await page.locator('#writeback-order-results').getByText('HK000001').waitFor();
  await page.locator('#writeback-source summary').click();
  const secret = page.locator('#writeback-source-pass');
  await secret.fill('short');
  await page.getByText('下载加密任务', { exact: true }).click();
  assert.equal(await secret.getAttribute('aria-invalid'), 'true');
  await secret.fill('demo-Standalone-91');
  await page.getByRole('button', { name: '显示口令' }).click();
  assert.equal(await secret.getAttribute('type'), 'text');
  await page.getByRole('button', { name: '隐藏口令' }).click();
  const downloading = page.waitForEvent('download', { timeout: 10000 });
  await page.getByText('下载加密任务', { exact: true }).click();
  const file = await downloading;
  const chunks = [];
  for await (const chunk of await file.createReadStream()) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  assert.equal(JSON.parse(raw).format, 'SITC_JIAXIANG_BACKUP');
  assert.doesNotMatch(raw, /HK000001|TEST MATERIAL|demo-Standalone-91/);
  await page.locator('#writeback-source-status').getByText(/已生成单票任务/).waitFor();
  assert.equal(await secret.inputValue(), '');
  assert.equal(creates + submissions, 0);
  await checkWidths('orders');
  await page.locator('#writeback-mode-single').click();
  await page.locator('#writeback-reference').fill(ticket.siteBookingNo);
  await page.locator('#writeback-read').click();
  await page.locator('#writeback-form').waitFor();
  await page.getByRole('radio', { name: '中国香港' }).check();
  await page.locator('#writeback-principal').fill('Sample Logistics');
  await page.locator('#writeback-preflight').click();
  await page.getByText(/预检通过。确认/).waitFor();
  assert.equal(creates, 0);
  await page.locator('#writeback-principal').fill('Sample Logistics ');
  assert.equal(await page.locator('#writeback-submit').isDisabled(), true);
  await page.locator('#writeback-confirm').check();
  await page.locator('#writeback-message').filter({ hasText: '请核对目标账号' }).waitFor();
  assert.equal(creates, 0);
  await page.locator('#writeback-submit').click();
  await page.getByRole('button', { name: '对比并提交补料' }).waitFor();
  assert.equal(creates, 1);
  assert.equal(await page.locator('#writeback-submit').isDisabled(), true);
  materials.cargo.description = 'AMENDED CARGO';
  await page.locator('#writeback-mode-batch').click();
  await page.locator('#writeback-vessel').fill('SITC SAMPLE');
  await page.locator('#writeback-voyage-no').fill('2620S');
  await page.locator('#writeback-voyage-search').click();
  await page.locator('#writeback-batch-si-list input').check();
  await page.locator('#writeback-batch-si-review').click();
  await page.locator('#writeback-batch-si-list td').getByText('AMENDED CARGO').or(
    page.locator('#writeback-batch-si-list td').filter({ hasText: 'AMENDED CARGO' })).first().waitFor();
  assert.equal(await page.locator('#writeback-batch-si-submit').isDisabled(), true);
  await page.locator('#writeback-batch-si-confirm').check();
  assert.equal(await page.locator('#writeback-batch-si-submit').isDisabled(), false);
  await page.locator('#writeback-batch-si-list input').uncheck();
  assert.equal(await page.locator('#writeback-batch-si-submit').isDisabled(), true);
  assert.equal(submissions, 0);
  await page.locator('#writeback-mode-single').click();
  await page.locator('#writeback-read').click();
  await page.getByText('AMENDED CARGO').first().waitFor();
  await page.getByRole('button', { name: '对比并提交补料' }).click();
  await page.locator('#writeback-instructions').getByText('AMENDED CARGO').waitFor();
  await checkWidths('instruction-comparison');
  const submit = page.getByRole('button', { name: '正式提交补料' });
  assert.equal(await submit.isDisabled(), true);
  await page.locator('#writeback-instructions input').check();
  await submit.click();
  await page.getByRole('button', { name: '复查补料' }).waitFor();
  assert.equal(submissions, 1);
  materials.specialCargo = ['危险品'];
  await page.locator('#writeback-read').click();
  await page.getByText(/请交由业务人员核对/).waitFor();
  assert.equal(await page.locator('#writeback-preflight').isDisabled(), true);
  await page.locator('#writeback-mode-batch').click();
  let attempts = 0;
  await page.route('**/api/ilog/writebacks/preflight', route => {
    if (![1, 4].includes(++attempts)) return route.continue();
    return route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({
      code: 'ILOG_LOGIN_RATE_LIMIT', loginQuota: true, retryAfterMs: attempts === 1 ? 0 : 600, message: '测试登录额度耗尽',
    }) });
  });
  for (const index of [1, 2]) {
    const row = page.locator('#writeback-batch-list article').nth(index);
    await row.locator('input[type=checkbox]').first().check();
    await row.getByRole('radio', { name: '中国香港' }).check();
    await row.locator('input[id$=principal]').fill('Sample');
  }
  await page.locator('#writeback-batch-preflight').click();
  await page.getByRole('button', { name: '继续该公司队列' }).waitFor();
  assert.equal(attempts, 1);
  await page.getByRole('button', { name: '继续该公司队列' }).click();
  await page.locator('#writeback-batch-count').getByText(/1 票预检通过/).waitFor();
  await page.locator('#writeback-batch-retry').click();
  await page.locator('#writeback-batch-count').getByText(/2 票预检通过/).waitFor();
  assert.equal(attempts, 3);
  assert.equal(creates, 1);
  await checkWidths('batch');
  for (const index of [1, 2]) await page.locator('#writeback-batch-list article').nth(index).locator('input[id$=principal]').fill('Sample ');
  await page.locator('#writeback-batch-preflight').click();
  const resume = page.getByRole('button', { name: '继续该公司队列' });
  await resume.waitFor();
  assert.equal(await resume.isDisabled(), true);
  await resume.waitFor({ state: 'detached' });
  await page.locator('#writeback-batch-count').getByText(/1 票预检通过/).waitFor();
  assert.equal(attempts, 5);
  assert.equal(await page.locator('#writeback-batch-write').isDisabled(), true);
  assert.equal(creates, 1);
  assert.equal(loginCount, 1);
  const tokenCount = async () => (await root.query('SELECT 1 FROM sitc_private.ilog_login_sessions WHERE ciphertext IS NOT NULL')).rows.length;
  assert.equal(await tokenCount(), 1);
  const cleared = page.waitForResponse(response => response.url() === origin + '/api/ilog/session' && response.request().method() === 'DELETE');
  await page.locator('#logoutButton').click();
  assert.equal((await cleared).status(), 200);
  await page.locator('#loginView').waitFor();
  assert.equal(await tokenCount(), 0);
  assert.equal(await page.locator('#writeback-workspace').textContent(), '');
  await page.reload();
  await page.locator('#writeback-mode-fees').waitFor();
  await page.evaluate(() => window.notifyAuth('SIGNED_IN', { user: { id: 'other-user' } }));
  await page.locator('#loginView').waitFor();
  assert.equal(await page.locator('#writeback-workspace').textContent(), '');
  assert.equal(loginCount, 1);
  assert.deepEqual(errors, []);
  console.log('Browser checks passed for fees, templates, exports, lookups, creation, SI, manual review and responsive layouts.');
} catch (error) {
  console.error(errors, (await page.locator('body').innerText()).slice(-1250));
  await screenshot('failure');
  throw error;
} finally {
  await browser.close();
  server.close();
  await root.close();
}
