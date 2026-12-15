import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { openIlogStore } from '../server/ilog-store.mjs';
import { createEbookingStore } from '../server/ebooking-store.mjs';

const connection = {
  officeId: 'OFFICE-HK', clientId: 'test-client', clientSecret: 'local-secret',
  operator: 'test-operator', businessType: 'OFC', enabled: true,
};

async function seed(store, region = 'HK', override = {}) {
  await store.save(region, { ...connection, ...override });
  const credentials = await store.getCredentials(region);
  return {
    region, officeId: credentials.officeId, connectionRevision: credentials.revision,
    bookingNo: 'SITC-BK-123', masterBlNo: 'SITC-BL-456',
  };
}

test('concurrent writeback claims lock each booking number and master bill number within an office', async (t) => {
  const store = await openIlogStore({ dataDir: 'memory://', encryptionKey: randomBytes(32) });
  t.after(() => store.close());
  const fingerprint = 'a'.repeat(64);
  const request = { ...(await seed(store)), fingerprint };
  const claims = await Promise.all([
    store.claimWriteback(request), store.claimWriteback(request), store.claimWriteback(request),
  ]);
  assert.equal(claims.filter(claim => claim.claimed).length, 1);
  assert.equal(new Set(claims.map(claim => claim.job.id)).size, 1);
  const [job] = await store.listWritebacks();
  assert.deepEqual(job, await store.getWriteback(job.id));
  assert.equal(job.state, 'writing');
  assert.equal(job.officeId, request.officeId);
  assert.equal(job.ilogId, null);
  assert.doesNotMatch(JSON.stringify(job), /local-secret|test-client|payload/i);
  assert.equal(job.fingerprint, undefined);
  assert.equal((await store.getWriteback(job.id, { includeFingerprint: true })).fingerprint, fingerprint);
  assert.deepEqual(await store.findWriteback({ ...request, bookingNo: ' sitc-bk-123 ' }), job);
  assert.equal(await store.findWriteback({ ...request, masterBlNo: 'OTHER-BILL' }), null);

  await assert.rejects(store.claimWriteback({ ...request, bookingNo: 'OTHER-BOOKING' }), { code: 'WRITEBACK_IDENTITY_CONFLICT' });
  await assert.rejects(store.claimWriteback({ ...request, masterBlNo: 'OTHER-BILL' }), { code: 'WRITEBACK_IDENTITY_CONFLICT' });
  const sameOfficeOtherRegion = await seed(store, 'TH');
  await assert.rejects(store.claimWriteback(sameOfficeOtherRegion), { code: 'WRITEBACK_IDENTITY_CONFLICT' });
  const otherOffice = await seed(store, 'TH', { officeId: 'OFFICE-TH' });
  const independent = await store.claimWriteback(otherOffice);
  assert.equal(independent.claimed, true);
  assert.notEqual(independent.job.id, job.id);
});

test('writeback claims deduplicate across accounts but receipts belong to the account that claimed them', async (t) => {
  const store = await openIlogStore({ dataDir: 'memory://', encryptionKey: randomBytes(32) });
  t.after(() => store.close());
  const accounts = createEbookingStore(store.query);
  const a = await accounts.create('owner-a', { sitcLoginId: 'A123', region: 'TH' });
  const b = await accounts.create('owner-b', { sitcLoginId: 'B123', region: 'TH' });
  const first = store.forAccount(a.id, ['TH', 'HK']);
  const second = store.forAccount(b.id, ['TH', 'HK']);
  const limited = store.forAccount(a.id, ['TH']);
  const globalRequest = await seed(store);
  const own = await first.saveVerified('HK', { ...connection, account: 'operator-a' }, null);
  const other = await second.saveVerified('HK', { ...connection, account: 'operator-b' }, null);
  const request = { ...globalRequest, connectionRevision: own.revision, fingerprint: 'a'.repeat(64) };
  const otherRequest = { ...globalRequest, connectionRevision: other.revision };
  await assert.rejects(second.claimWriteback(request), { code: 'CONNECTION_CHANGED' });
  await assert.rejects(limited.claimWriteback(request), { code: 'CONNECTION_CHANGED' });
  const { job } = await first.claimWriteback(request);
  for (const inaccessible of [second, limited, store]) {
    assert.deepEqual(await inaccessible.listWritebacks(), []);
    assert.equal(await inaccessible.getWriteback(job.id, { includeFingerprint: true }), null);
    assert.equal(await inaccessible.findWriteback(globalRequest), null);
    assert.equal(await inaccessible.finishWriteback({ ...job, state: 'failed' }), null);
    assert.equal(await inaccessible.reconcileWriteback({ ...job, ilogId: 'WRONG' }), null);
  }
  assert.deepEqual(await first.getWriteback(job.id), job);
  await assert.rejects(store.claimWriteback(globalRequest), { code: 'WRITEBACK_IDENTITY_CONFLICT' });
  for (const changes of [{}, { bookingNo: 'DIFFERENT' }, { masterBlNo: 'DIFFERENT' }]) {
    await assert.rejects(second.claimWriteback({ ...otherRequest, ...changes }), { code: 'WRITEBACK_IDENTITY_CONFLICT' });
  }
  await first.finishWriteback({ ...job, state: 'failed' });
  await assert.rejects(second.claimWriteback(otherRequest), { code: 'WRITEBACK_IDENTITY_CONFLICT' });
  const retry = await first.claimWriteback(request);
  assert.equal(retry.claimed, true);
  await first.finishWriteback({ ...retry.job, state: 'uncertain' });
  await accounts.remove('owner-a', a.id);
  assert.deepEqual(await first.listWritebacks(), []);
  assert.deepEqual(await store.listWritebacks(), []);
  await assert.rejects(second.claimWriteback(otherRequest), { code: 'WRITEBACK_IDENTITY_CONFLICT' });
  assert.equal((await second.claimWriteback({ ...otherRequest, bookingNo: 'OTHER', masterBlNo: 'OTHER-BL' })).claimed, true);
});

test('ambiguous attempts stay locked and only a matching revision can record reconciliation', async (t) => {
  const store = await openIlogStore({ dataDir: 'memory://', encryptionKey: randomBytes(32) });
  t.after(() => store.close());
  const request = await seed(store);
  const { job } = await store.claimWriteback(request);
  const ambiguous = await store.finishWriteback({ id: job.id, revision: job.revision, state: 'uncertain' });
  assert.equal(ambiguous.state, 'uncertain');
  assert.equal((await store.claimWriteback(request)).claimed, false);
  assert.equal(await store.finishWriteback({ id: job.id, revision: job.revision, state: 'failed' }), null);
  assert.equal(await store.reconcileWriteback({ id: job.id, revision: job.revision, ilogId: '4231' }), null);
  const reconciled = await store.reconcileWriteback({ id: job.id, revision: ambiguous.revision, ilogId: '4231' });
  assert.equal(reconciled.state, 'written');
  assert.equal(reconciled.ilogId, '4231');
  assert.equal((await store.claimWriteback(request)).claimed, false);
});

test('known clean failures can be reclaimed once using only the current office connection', async (t) => {
  const store = await openIlogStore({ dataDir: 'memory://', encryptionKey: randomBytes(32) });
  t.after(() => store.close());
  const request = await seed(store);
  const { job } = await store.claimWriteback(request);
  const rejected = await store.finishWriteback({ id: job.id, revision: job.revision, state: 'failed' });
  assert.equal(rejected.state, 'failed');

  await seed(store, 'HK', { enabled: false });
  const disabled = await store.getCredentials('HK');
  await assert.rejects(store.claimWriteback({ ...request, connectionRevision: disabled.revision }), { code: 'CONNECTION_CHANGED' });
  const current = await seed(store);
  await assert.rejects(store.claimWriteback(request), { code: 'CONNECTION_CHANGED' });
  const retry = await Promise.all([store.claimWriteback(current), store.claimWriteback(current)]);
  assert.equal(retry.filter(claim => claim.claimed).length, 1);
  const retryJob = retry.find(claim => claim.claimed).job;
  assert.equal(retryJob.id, job.id);
  assert.notEqual(retryJob.revision, job.revision);
  const written = await store.finishWriteback({ id: retryJob.id, revision: retryJob.revision, state: 'written', ilogId: '7891' });
  assert.equal(written.ilogId, '7891');
  await seed(store, 'HK', { officeId: 'OFFICE-OTHER' });
  assert.equal((await store.getWriteback(job.id)).officeId, request.officeId);
});

test('an interrupted writeback claim stays locked after reopening the database', async (t) => {
  const tempRoot = await realpath(tmpdir());
  const dataDir = await mkdtemp(join(tempRoot, 'sitc-ilog-writeback-'));
  t.after(async () => {
    const target = await realpath(dataDir);
    if (dirname(target) === tempRoot && basename(target).startsWith('sitc-ilog-writeback-')) {
      await rm(target, { recursive: true, force: true });
    }
  });
  const options = { dataDir, encryptionKey: randomBytes(32) };
  const first = await openIlogStore(options);
  let request;
  let job;
  try {
    request = await seed(first);
    ({ job } = await first.claimWriteback(request));
  } finally {
    await first.close();
  }

  const reopened = await openIlogStore(options);
  try {
    assert.deepEqual(await reopened.claimWriteback(request), { claimed: false, job });
    const reconciled = await reopened.reconcileWriteback({ id: job.id, revision: job.revision, ilogId: '553' });
    assert.equal(reconciled.state, 'written');
  } finally {
    await reopened.close();
  }
});
