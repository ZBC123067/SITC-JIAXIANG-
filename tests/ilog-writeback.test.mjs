import assert from 'node:assert/strict';
import test from 'node:test';
import { createIlogWriteback } from '../server/ilog-writeback.mjs';

function input() {
  return {
    region: 'HK', principalName: 'Demo consignee', shippingConfirmed: true,
    preview: {
      ticket: {
        siteBookingNo: 'BKSIT-42', billOfLadingNo: 'SITC-42', status: 'BKG LOCKED',
        source: { kind: 'sitc-visible', verified: true },
      },
      materials: {
        bookingNo: 'BKSIT-42', billOfLadingNo: 'SITC-42', status: '已锁定',
        source: { kind: 'sitc-materials', verified: true },
        shipment: { pol: 'HKHKG', pod: 'THLCH', vessel: 'SITC TEST', voyage: '2604E', etd: '2026-12-12' },
        parties: {
          shipper: { name: 'Demo shipper', address: 'Address A' },
          consignee: { name: 'Demo consignee', address: 'Address B' },
          notify: { name: 'Demo notify', address: 'Address C' },
        },
        cargo: { description: 'DEMO CARGO' }, containers: [{ type: '40HC', quantity: '1' }],
        equipment: [], specialCargo: [], routing: [],
      },
    },
  };
}

function harness({
  scopes = ['booking:write'], loseResponse = false, preview = false, wrongReadback = false, rejectFirstWrite = false,
  defaultSales = '', connection = {},
} = {}) {
  let job;
  let savedBooking;
  let fingerprint;
  let failedReads = loseResponse;
  const requests = [];
  const writes = [];
  const credentials = {
    officeId: 'HK-01', revision: '1', enabled: true, clientId: 'test-client', clientSecret: 'test-secret',
    operator: 'DEMO', businessType: 'OFC', sales: defaultSales, ...connection,
  };
  const store = {
    getCredentials: async () => credentials,
    getWriteback: async (id, options) => id === job?.id
      ? { ...job, ...(options?.includeFingerprint ? { fingerprint } : {}) } : null,
    findWriteback: async () => job,
    listWritebacks: async () => job ? [job] : [],
    async claimWriteback({ region, officeId, bookingNo, masterBlNo, fingerprint: evidence }) {
      if (job && job.state !== 'failed') return { claimed: false, job };
      fingerprint = evidence;
      job = { region, officeId, bookingNo, masterBlNo, id: 'job-1', revision: '1', state: 'writing' };
      return { claimed: true, job };
    },
    async finishWriteback({ id, revision, state, ilogId }) {
      assert.equal(id, job.id);
      assert.equal(revision, job.revision);
      assert.equal(job.state, 'writing');
      job = { ...job, state, ilogId, revision: '2' };
      return job;
    },
    async reconcileWriteback({ id, revision, ilogId }) {
      assert.equal(id, job.id);
      assert.equal(revision, job.revision);
      assert.ok(['uncertain', 'writing'].includes(job.state));
      job = { ...job, state: 'written', ilogId, revision: '3' };
      return job;
    },
  };
  const reply = data => Response.json({ code: '0', data });
  const requestProvider = async (url, init) => {
    const endpoint = new URL(url);
    assert.equal(endpoint.origin, 'https://logistics.sitc.com');
    const path = endpoint.pathname.replace('/mcpapi/api/v1', '');
    const body = init.body && JSON.parse(init.body);
    requests.push({ path, body });
    if (path === '/auth/login') return reply({ token: 'test-token', officeIds: ['HK-01'], scopes });
    assert.equal(init.headers.Authorization, 'Bearer test-token');
    const stored = savedBooking?.siMain;
    const listed = stored && !failedReads ? [{
      bkNo: 'ILOG-42', jobOrderId: 'ORDER-42', mblBkNo: stored.mblBkNo, mblNo: stored.mblNo, inputOfficeCode: 'HK-01',
    }] : [];
    if (path === '/bookings') return reply({ items: listed, hasMore: false, totalCount: listed.length });
    if (path === '/base-data/cities') return reply({ items: [], hasMore: false, totalCount: 0 });
    if (path === '/base-data/customers') {
      assert.equal(endpoint.searchParams.get('keyword'), 'Demo');
      return reply({ items: [{ custId: 'CUSTOMER', sapCode: 'SAP-42', custName: 'Demo Customer' }], hasMore: false, totalCount: 1 });
    }
    if (path === '/bookings/info') return reply({
      ...stored, jobOrderId: 'ORDER-42', bkNo: 'ILOG-42', businessType: 'OFC', customer: {},
      ...(wrongReadback ? { polCode: 'CNSHA' } : {}),
    });
    assert.equal(path, '/bookings/create');
    if (!body.dryRun) {
      assert.equal(job.state, 'writing');
      writes.push(body);
      if (rejectFirstWrite && writes.length === 1) {
        return Response.json({ code: 'ILG_400', data: { errors: [{ field: 'shipper', message: 'Invalid shipper' }] } }, { status: 400 });
      }
      savedBooking = body.BOOKINGS[0];
      if (loseResponse) throw new Error('Simulated timeout after the request reached iLog');
    }
    return reply({
      dryRun: body.dryRun, businessType: body.businessType, importMode: 'APPEND',
      groupCount: 1, siMainCount: 1, deletedCount: 0, qtContainerCount: 1,
      containerCount: 0, cargoCount: 1, partnerCount: 4,
      jobOrderIds: ['ORDER-42'], bookings: [{ bkNo: 'ILOG-42', jobOrderId: 'ORDER-42', groupNo: 1, generated: true, siMainAction: 'INSERT' }],
    });
  };
  return { service: createIlogWriteback({ store, requestProvider, preview }), requests, writes, credentials,
    exposeWrittenOrder() { failedReads = false; } };
}

test('preflight validates through the iLog dry-run contract without a write or receipt', async () => {
  const { service, requests, writes } = harness();
  const result = await service.preflight({ ...input(), shippingConfirmed: false });
  assert.equal(result.counts.qtContainerCount, 1);
  assert.equal(requests.find(call => call.path === '/bookings/create').body.dryRun, true);
  assert.equal(writes.length, 0);
  assert.deepEqual(await service.list(), []);
});

test('an account preflight identifies the verified operator and binds the write to its connection revision', async () => {
  const connection = { account: 'office.user', operator: 'USER-01', verification: 'verified', revision: '71' };
  const { service, requests, writes, credentials } = harness({ connection });
  const result = await service.preflight(input());
  assert.equal(result.account, connection.account);
  assert.equal(result.operator, connection.operator);
  assert.equal(result.connectionRevision, connection.revision);
  assert.ok(!JSON.stringify(result).includes('test-secret'));
  const count = requests.length;
  await assert.rejects(service.write(input()), { code: 'CONNECTION_CHANGED' });
  const confirmed = { ...input(), connectionRevision: result.connectionRevision };
  Object.assign(credentials, { account: 'other.user', operator: 'USER-02', revision: '72' });
  await assert.rejects(service.write(confirmed), { code: 'CONNECTION_CHANGED' });
  assert.equal(requests.length, count);
  const next = await service.preflight(input());
  const written = await service.write({ ...input(), connectionRevision: next.connectionRevision });
  assert.equal(written.job.state, 'written');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].V_USR_ID, 'USER-02');
});

test('a preview account cannot be used in production before verification', async () => {
  const { service, requests } = harness({ connection: { account: 'preview.user', verification: 'untested' } });
  await assert.rejects(service.preflight(input()), /核验/);
  await assert.rejects(service.write({ ...input(), connectionRevision: '1' }), /核验/);
  await assert.rejects(service.principals({ region: 'TH', query: 'Demo' }), /核验/);
  assert.deepEqual(requests, []);
});

test('the configured department is used only in Thailand and can be overridden per ticket', async () => {
  const department = '0123456789abcdef0123';
  const { service, requests } = harness({ connection: { department } });
  const preflightDepartment = async (region, selected = '') => {
    await service.preflight({ ...input(), region, department: selected });
    return requests.at(-1).body.BOOKINGS[0].siMain.firstSalesOfficeId;
  };
  assert.equal(await preflightDepartment('TH'), department);
  assert.equal(await preflightDepartment('TH', '1123456789abcdef0123'), '1123456789abcdef0123');
  for (const region of ['HK', 'ID', 'MY']) assert.equal(await preflightDepartment(region), undefined);
  await assert.rejects(service.preflight({ ...input(), region: 'XX' }), /目标组织/);
});

test('uses selected iLog customer and Thai sales assignment in the dry run, with fallback to saved sales', async () => {
  const { service, requests, writes } = harness({ defaultSales: 'DEFAULT' });
  const result = await service.principals({ region: 'TH', query: 'Demo' });
  const { custName: principalName, sapCode: principalCode, custId: principalId } = result.customers[0];
  const fields = { ...input(), region: 'TH', principalName, principalCode, principalId };
  const department = '0123456789abcdef0123';
  await service.preflight({ ...fields, sales: 'OVERRIDE', department });
  await service.preflight({ ...fields, department: '' });
  const [custom, fallback] = requests.filter(call => call.path === '/bookings/create').map(call => call.body);
  assert.equal(custom.sales, 'OVERRIDE');
  assert.equal(fallback.sales, 'DEFAULT');
  assert.equal(custom.BOOKINGS[0].siMain.firstSalesOfficeId, department);
  assert.equal(fallback.BOOKINGS[0].siMain.firstSalesOfficeId, undefined);
  assert.deepEqual(custom.BOOKINGS[0].partners[0],
    { partnerType: 'CM', partnerCode: principalCode, partnerId: principalId, partnerName: principalName });
  assert.equal(writes.length, 0);
});

test('concurrent writes claim one receipt and send one verified create', async () => {
  const { service, writes } = harness();
  const results = await Promise.all([service.write(input()), service.write(input())]);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].officeId, 'HK-01');
  assert.equal(writes[0].V_USR_ID, 'DEMO');
  assert.equal(results.find(result => result.job.state === 'written').job.ilogId, 'ILOG-42');
});

test('an uncertain response stays blocked even if retried and can be reconciled by trusted readback', async () => {
  const { service, writes, exposeWrittenOrder } = harness({ loseResponse: true });
  const unknown = await service.write(input());
  assert.equal(unknown.job.state, 'uncertain');
  assert.equal((await service.write(input())).job.state, 'uncertain');
  assert.equal(writes.length, 1);
  exposeWrittenOrder();
  const reconciled = await service.reconcile({ id: unknown.job.id });
  assert.equal(reconciled.job.state, 'written');
  assert.equal(reconciled.job.ilogId, 'ILOG-42');
  assert.equal(writes.length, 1);
});

test('mismatched iLog detail cannot confirm the receipt even when both carrier references match', async () => {
  const { service, writes } = harness({ wrongReadback: true });
  const { job } = await service.write(input());
  assert.equal(job.state, 'uncertain');
  assert.equal((await service.reconcile({ id: job.id })).job.state, 'uncertain');
  assert.equal(writes.length, 1);
});

test('only an explicit validation rejection releases the claim for one corrected write', async () => {
  const { service, writes } = harness({ rejectFirstWrite: true });
  const rejected = await service.write(input());
  assert.equal(rejected.job.state, 'failed');
  assert.match(rejected.message, /Invalid shipper/);
  const successful = await service.write(input());
  assert.equal(successful.job.state, 'written');
  assert.equal(successful.job.id, rejected.job.id);
  assert.equal((await service.write(input())).job.state, 'written');
  assert.equal(writes.length, 2);
});

test('requires locked SITC evidence, shipping confirmation, booking permission and deployment mode', async () => {
  const { service, requests, writes } = harness({ scopes: ['booking:read'] });
  await assert.rejects(service.write({ ...input(), shippingConfirmed: false }), /确认出运/);
  const unlocked = input();
  unlocked.preview.materials.status = 'PENDING';
  await assert.rejects(service.write(unlocked), /锁定单/);
  assert.deepEqual(requests, []);
  await assert.rejects(service.write(input()), /booking:write/);
  assert.equal(writes.length, 0);

  const local = harness({ preview: true });
  assert.equal((await local.service.preflight(input())).preview, true);
  await assert.rejects(local.service.write(input()), /本地预览/);
  assert.deepEqual(local.requests, []);
});
