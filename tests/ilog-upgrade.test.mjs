import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { openIlogStore } from '../server/ilog-store.mjs';
import { createIlogWriteback } from '../server/ilog-writeback.mjs';
import { createIlogSessions, receiveWith } from '../server/ilog-api.mjs';
import { reviewSummary } from '../server/ilog-review.mjs';
import IlogApi from '../server/vendor/ilog-api-client.cjs';

const credentials = { clientId: 'demo', clientSecret: 'private', officeId: 'HK1', operator: 'OP', enabled: true, businessType: 'OFC' };
const response = data => Response.json({ code: '0', data });
const token = value => response({ token: value, officeIds: ['HK1'], expiresIn: 86400 });
const page = items => response({ items, totalCount: items.length, hasMore: false });
const makeInput = () => ({
  region: 'HK', principalName: 'Sample', shippingConfirmed: true,
  preview: {
    ticket: { siteBookingNo: 'BKSIT1', billOfLadingNo: 'SITC1001', status: 'LOCKED', source: { kind: 'sitc-visible', verified: true } },
    materials: { bookingNo: 'BKSIT1', billOfLadingNo: 'SITC1001', status: 'LOCKED', source: { kind: 'sitc-materials', verified: true },
      shipment: { pol: 'THLCH', pod: 'KRPUS', del: 'KRPUS', vessel: 'SITC SAMPLE', voyage: '2620S', etd: '2026-12-30' },
      cargo: { description: 'SAMPLE' }, containers: [{ type: '40HC', quantity: '1' }],
      parties: { shipper: { name: 'A' }, consignee: { name: 'B' }, notify: { name: 'C' } },
      equipment: [], routing: [], specialCargo: [] },
  },
});

test('iLog sessions coalesce concurrent logins, honor expiry, refresh only reads, and isolate account and operator', async () => {
  const sessions = createIlogSessions();
  let now = 0, logins = 0, expired = false;
  const send = receiveWith(async (url, init) => {
    if (url.endsWith('login')) return token('token-' + ++logins);
    if (expired && init.headers.Authorization === 'Bearer token-1') return new Response(null, { status: 401 });
    return page([]);
  });
  const client = (owner = 'A', operator = 'OP') => IlogApi.createClient({ send, isolateOffice: true, now: () => now,
    loginScope: sessions.get(owner, 'Bearer session'), credentials: () => ({ ...credentials, operator }) });
  await Promise.all([client().execute('hk', 'BK1'), client().execute('hk', 'BK2')]);
  now = 90 * 60_000;
  await client().execute('hk', 'BK3');
  assert.equal(logins, 1);
  expired = true;
  await client().execute('hk', 'BK3');
  assert.equal(logins, 2);
  await client('B').execute('hk', 'BK3');
  await client('A', 'OP2').execute('hk', 'BK3');
  assert.equal(logins, 4);
  now += 86400_000;
  await client('A', 'OP2').execute('hk', 'BK3');
  sessions.clear('A', 'Bearer session');
  await client('A', 'OP2').execute('hk', 'BK3');
  assert.equal(logins, 6);
});

test('quota with no server delay allows immediate manual retry, while a supplied retry time and normal 429 pause login', async () => {
  for (const [quota, retry, ms] of [[true, '', 0], [true, '7', 7000], [false, '', 60000]]) {
    const scope = {};
    let count = 0, now = 0;
    const api = () => IlogApi.createClient({ loginScope: scope, credentials: () => credentials, now: () => now,
      send: receiveWith(async url => {
        if (!url.endsWith('login')) return page([]);
        if (++count > 1) return token('ok');
        return Response.json({ code: 'ILG_429', message: quota ? '敏感标识 24 小时内可获取的 token 数已达上限 50' : 'slow' },
          { status: quota ? 200 : 429, headers: { 'Retry-After': retry } });
      }) });
    const results = await Promise.allSettled([api().execute('hk'), api().execute('hk')]);
    assert.equal(count, 1);
    for (const { reason } of results) {
      assert.equal(reason.code, 'ILOG_LOGIN_RATE_LIMIT');
      assert.equal(reason.retryAfterMs, ms);
      assert.doesNotMatch(reason.message, /敏感标识/);
    }
    if (ms) {
      now = 1000;
      await assert.rejects(api().execute('hk'), { retryAfterMs: ms - 1000 });
      assert.equal(count, 1);
      now = ms;
    }
    await api().execute('hk');
    assert.equal(count, 2);
  }
});

test('manual review displays transshipment, reefer, and missing terms, with no automatic write or login', async () => {
  const input = makeInput();
  const m = input.preview.materials;
  m.specialCargo = ['冷箱信息'];
  m.reefer = ['温度 -18°C'];
  m.containers[0].type = '40HR';
  m.shipment.paymentTerm = 'UNKNOWN';
  m.routing = [{ from: 'THLCH', to: 'CNSHA', vessel: 'DEMO', voyage: '101', leg: 'S' }, { from: 'CNSHA', to: 'KRPUS', vessel: 'SITC SAMPLE' }];
  const summary = reviewSummary(input.preview);
  assert.equal(summary.manualReasons.length, 2);
  assert.match(summary.notes.join(''), /付款方式/);
  assert.match(JSON.stringify(summary.details), /REEF/);
  assert.match(JSON.stringify(summary.details), /-18°C/);
  assert.match(JSON.stringify(summary.details), /101S/);
  const service = createIlogWriteback({ store: { getCredentials: async () => credentials }, requestProvider: () => assert.fail() });
  await assert.rejects(service.write(input), { code: 'MANUAL_REVIEW' });
  await assert.rejects(service.preflight(input), { code: 'MANUAL_REVIEW' });
});

test('receipt retains order ids and checks Busan against the same order, then allows one versioned SI submission', async t => {
  const store = await openIlogStore({ dataDir: 'memory://', encryptionKey: randomBytes(32) });
  t.after(() => store.close());
  await store.save('HK', { ...credentials, sales: '' });
  const input = makeInput();
  let detail, byId, creates = 0, submissions = 0, logins = 0, dryCount = 0;
  const requestProvider = async (url, init) => {
    const path = new URL(url).pathname.split('/v1')[1];
    const body = init.body && JSON.parse(init.body);
    if (path === '/auth/login') { logins++; return token('SECRET'); }
    if (path === '/base-data/cities' || path === '/bookings') return page([]);
    if (path === '/bookings/create') {
      if (!body.dryRun) {
        creates++;
        const { siMain, cargo, partners } = body.BOOKINGS[0];
        assert.equal(siMain.podCode, 'KRPUS');
        assert.equal(siMain.delCode, 'KRPUS');
        detail = { ...siMain, cargo, businessType: 'OFC', bkNo: 'ORDER1', jobOrderId: 'JOB1',
          customer: {}, shipper: partners[1], consignee: partners[2], notifier: partners[3] };
        delete detail.delCode;
        byId = { ...detail, delCode: 'CNSHA' };
      }
      return response({ dryRun: body.dryRun, businessType: 'OFC', importMode: 'APPEND', groupCount: 1,
        siMainCount: 1, deletedCount: 0, qtContainerCount: 1, containerCount: 0, cargoCount: 1,
        partnerCount: body.dryRun ? dryCount : 4, jobOrderIds: ['JOB1'],
        bookings: [{ bkNo: 'ORDER1', jobOrderId: 'JOB1', groupNo: 1, generated: true, siMainAction: 'INSERT' }] });
    }
    if (path === '/bookings/info') return response(detail);
    if (path === '/bookings/JOB1') return response(byId);
    if (path === '/shipping-instructions/submit-by-bkno') {
      submissions++;
      assert.equal(body.bkNo, 'ORDER1');
      detail.cargo = body.cargo;
      return response({ jobOrderId: 'JOB1', status: 'SUBMITTED' });
    }
    assert.fail('Unexpected path ' + path);
  };
  const service = createIlogWriteback({ store, requestProvider });
  await assert.rejects(service.write(input), /数量/);
  assert.equal(creates, 0);
  dryCount = 4;
  const initial = await service.write(input);
  assert.equal(initial.job.state, 'uncertain');
  assert.match(initial.message, /CNSHA/);
  assert.equal(initial.job.recordNo, 'ORDER1');
  assert.equal(initial.job.jobOrderId, 'JOB1');
  assert.equal(initial.job.ilogId, null);
  assert.equal((await service.write(input)).job.state, 'uncertain');
  const { id } = initial.job;
  byId.delCode = 'KRPUS';
  detail.delCode = '';
  assert.match((await service.reconcile({ id })).message, /不一致/);
  delete detail.delCode;
  const verified = await service.reconcile({ id });
  assert.equal(verified.job.state, 'written');
  assert.equal(verified.verified, true);
  assert.equal((await service.reconcile({ id })).verified, true);
  assert.equal(creates, 1);
  const review = { ...input, id, action: 'review-instructions', revision: 'v1' };
  input.preview.materials.cargo.description = 'NEW SAMPLE';
  const comparison = await service.instructions(review);
  assert.equal(comparison.differences[0].sent, 'NEW SAMPLE');
  const submit = { ...review, confirmed: true, approval: comparison.approval, action: 'submit-instructions' };
  await assert.rejects(service.instructions({ ...submit, confirmed: false }), /确认/);
  await assert.rejects(service.instructions({ ...submit, revision: 'v2' }), /确认/);
  byId.delCode = '';
  await assert.rejects(service.instructions(submit), /（空）/);
  byId.delCode = 'KRPUS';
  const outcomes = await Promise.allSettled([service.instructions(submit), service.instructions(submit)]);
  assert.equal(outcomes.filter(item => item.value?.verified).length, 1, JSON.stringify(outcomes));
  await assert.rejects(service.instructions(submit), /已提交/);
  assert.equal(submissions, 1);
  assert.equal((await store.getWriteback(id)).instructionsState, 'submitted');
  assert.equal(logins, 1);
});
