import test from 'node:test';
import assert from 'node:assert/strict';
import { createIlogWriteback } from '../server/ilog-writeback.mjs';
import { createAssistantBackup } from '../server/assistant-backup.mjs';
import Cargo from '../server/vendor/ilog-cargo-types.cjs';

const credentials = { clientId: 'test', clientSecret: 'not-a-real-secret', officeId: 'OFFICE1', operator: 'OP',
  account: 'OP', enabled: true, businessType: 'OFC', verification: 'verified', revision: 1 };
const identity = { bkNo: 'JOB1234', jobOrderId: 'JOBID1', mblNo: 'BILL001', officeId: 'OFFICE1' };
const order = { ...identity, polCode: 'IDJKT', podCode: 'CNSHA', voyEtd: '2099-01-01', priceRemark: 'original-only',
  qtContainers: [{ containerSizeType: '40HC', quantity: 2, cargoType: '0001' }],
  shipper: { partnerName: 'DEMO EXPORT' }, consignee: { partnerName: 'DEMO IMPORT' },
  cargo: { cargoDescription: 'OLD MATERIAL', cargoGrossWeight: '1000' } };
const si = { ...identity, cargo: { cargoDescription: 'NEW MATERIAL', cargoNetWeight: '0', hsCode: '012345' } };
const options = { account: { sitcLoginId: 'demo', region: 'ID' }, region: 'HK', reference: 'BILL001', password: 'fixture-password' };
const envelope = data => Response.json({ code: '0', data });

function fixture({ rows = [identity], booking = order, instructions = si, notFound = false, switchAfter } = {}) {
  const calls = [];
  const store = { getCredentials: async () => ({ ...credentials, revision: calls.length >= switchAfter ? 2 : 1 }) };
  const requestProvider = async (url, init) => {
    const path = new URL(url).pathname.split('/api/v1')[1];
    calls.push(path);
    if (path === '/auth/login') return envelope({ token: 'test-session', officeIds: ['OFFICE1'], expiresIn: 3600 });
    assert.equal(init.method, 'GET');
    if (path === '/bookings') return notFound ? Response.json({ code: 'ILG_BKG_001' }, { status: 404 })
      : envelope({ items: rows, totalCount: rows.length, hasMore: false });
    if (path === '/bookings/info') return booking ? envelope(booking) : Response.json({ code: 'ILG_404' }, { status: 404 });
    if (path === '/shipping-instructions/info') return envelope(instructions);
    assert.fail('unexpected carrier request');
  };
  return { service: createIlogWriteback({ store, requestProvider }), calls };
}

function inbox(loginId = 'DEMO') {
  const tasks = [];
  const backup = createAssistantBackup({ loginId, prepare: async item => item, tasks: {
    snapshot: async () => ({ tasks }),
    restore: async (region, items) => { tasks.push(...items); return {}; },
  } });
  return { tasks, restore: (value, changes = {}) => backup({ action: 'restore', confirmed: true, backup: value,
    region: 'ID', password: options.password, ...changes }) };
}

test('B/L or iLog business number yields one editable encrypted task for the same account and no write', async () => {
  const { service, calls } = fixture();
  const file = await service.bookingSource(options);
  assert.deepEqual(calls, ['/auth/login', '/bookings', '/bookings/info', '/shipping-instructions/info']);
  assert.doesNotMatch(JSON.stringify(file), /BILL001|JOB1234|MATERIAL|DEMO EXPORT|original-only|fixture-password/);
  const target = inbox();
  await assert.rejects(inbox('OTHER').restore(file.backup), { status: 422 });
  await assert.rejects(target.restore(file.backup, { region: 'TH' }), { status: 422 });
  await assert.rejects(target.restore(file.backup, { password: 'not-that-secret' }), { status: 422 });
  const view = await target.restore(file.backup);
  assert.equal(view.records, 0);
  assert.equal(view.added, 1);
  const task = target.tasks[0];
  assert.match(task.title, /BILL001.*JOB1234/);
  assert.equal(task.document.fields.commodity, 'NEW MATERIAL');
  assert.equal(task.document.fields.grossWeight, '1000');
  assert.equal(task.document.fields.netWeight, '0');
  assert.equal(task.document.fields.hsCode, '012345');
  assert.equal(task.document.containers[0].quantity, '2');
  assert.equal(task.document.containers[0].cargoType, Cargo.grade('0001'));
  assert.doesNotMatch(JSON.stringify(task), /original-only/);
  const again = await service.bookingSource({ ...options, reference: identity.bkNo });
  assert.equal((await target.restore(again.backup)).skipped, 1);
  assert.equal(target.tasks.length, 1);
});

test('single unnumbered index row is checked in both details, an empty index only falls back to exact bkNo', async () => {
  for (const mblNo of ['', undefined]) {
    const { service } = fixture({ rows: [{ ...identity, mblNo }] });
    assert.equal((await service.bookingSource(options)).count, 1);
  }
  const { service } = fixture({ notFound: true });
  assert.equal((await service.bookingSource({ ...options, reference: identity.bkNo })).count, 1);
  await assert.rejects(service.bookingSource(options), /ILG_BKG_001/);
  await assert.rejects(fixture({ notFound: true, booking: null }).service.bookingSource(options), /ILG_BKG_001/);
});

test('ambiguous, inconsistent, cancelled and reassigned orders fail closed before export', async () => {
  for (const args of [
    { rows: [identity, { ...identity, bkNo: 'JOB2', jobOrderId: 'JOBID2' }] },
    { rows: [{ ...identity, mblNo: 'BILL99', mblBkNo: 'BILL001' }] },
    { booking: { ...order, statusname: 'CANCELED' } },
    { instructions: { ...si, mblNo: 'OTHER' } },
    { instructions: { ...si, officeId: 'OFFICE2' } },
    { booking: { ...order, jobOrderId: 'JOBID2' } },
    { switchAfter: 3 },
  ]) {
    await assert.rejects(fixture(args).service.bookingSource(options), { status: 409 });
  }
  const { service, calls } = fixture();
  await assert.rejects(service.bookingSource({ ...options, password: 'x' }), { status: 422 });
  assert.equal(calls.length, 0);
  await assert.rejects(createIlogWriteback({ preview: true }).bookingSource(options), { status: 409 });
});

test('four-digit EDI codes retain their cargo classification and do not silently reclassify unknown cargo', () => {
  assert.deepEqual(['0001', '0002', '0003', '0004'].map(Cargo.cargoLabel), ['普通', '冻货', '半危', '全危']);
  assert.equal(Cargo.grade('9999'), '9999');
});
