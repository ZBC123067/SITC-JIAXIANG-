import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { createEbookingStore } from '../server/ebooking-store.mjs';
import { openIlogStore } from '../server/ilog-store.mjs';

const options = {
  officeId: 'HK-TEST',
  clientId: 'test-id',
  operator: 'test-operator',
  businessType: 'OFC',
  sales: '',
  enabled: true,
};

test('stores each iLog configuration independently and protects verification from stale responses', async (t) => {
  const store = await openIlogStore({ dataDir: 'memory://', encryptionKey: randomBytes(32) });
  t.after(() => store.close());

  assert.deepEqual(await store.list(), []);
  await assert.rejects(store.save('HK', options), { code: 'SECRET_REQUIRED' });
  const saved = await store.save('HK', { ...options, clientSecret: 'local-test-secret' });
  assert.equal(saved.hasSecret, true);
  assert.equal(saved.verification, 'untested');
  assert.equal(saved.verifiedAt, null);
  assert.equal(Object.hasOwn(saved, 'clientSecret'), false);
  assert.equal(await store.get('TH'), null);

  const credentials = await store.getCredentials('HK');
  const verified = await store.setVerification('HK', credentials.revision, 'verified');
  assert.equal(verified.verification, 'verified');
  assert.ok(verified.verifiedAt);

  const updated = await store.save('HK', { ...options, sales: 'test-sales' });
  assert.equal(updated.verification, 'untested');
  assert.equal(await store.setVerification('HK', credentials.revision, 'failed'), null);
  assert.equal((await store.getCredentials('HK')).clientSecret, 'local-test-secret');
  await assert.rejects(store.save('HK', { ...options, clientId: 'new-id' }), { code: 'SECRET_REQUIRED' });

  await store.save('TH', { ...options, officeId: 'TH-TEST', businessType: 'OZB', clientSecret: 'th-example' });
  assert.deepEqual((await store.list()).map((record) => record.region), ['HK', 'TH']);
  assert.equal((await store.getCredentials('TH')).clientSecret, 'th-example');
  assert.equal((await store.get('HK')).officeId, 'HK-TEST');
});

test('binding and changing an iLog account requires the same connection revision that was verified', async (t) => {
  const store = await openIlogStore({ dataDir: 'memory://', encryptionKey: randomBytes(32) });
  t.after(() => store.close());
  const input = {
    ...options, account: 'test.login', operator: '123456', clientSecret: 'test-api-secret',
    password: 'never-persist-me', officeId: 'TH-TEST', department: '1234567890abcdef0123', canWrite: true,
  };
  assert.equal(await store.saveVerified('TH', input, '1'), null);
  const attempts = await Promise.all([store.saveVerified('TH', input, null), store.saveVerified('TH', input, null)]);
  assert.equal(attempts.filter(Boolean).length, 1);
  const bound = attempts.find(Boolean);
  assert.equal(bound.revision, '1');
  assert.equal(bound.verification, 'verified');
  assert.ok(bound.verifiedAt);
  assert.equal(bound.account, input.account);
  assert.equal(bound.department, input.department);
  assert.equal(bound.canWrite, true);
  assert.deepEqual(await store.list(), [bound]);
  assert.doesNotMatch(JSON.stringify(bound), /password|secret_envelope|clientSecret|test-api-secret|never-persist-me/);
  const raw = (await store.query('SELECT * FROM sitc_private.ilog_connections')).rows[0];
  assert.doesNotMatch(JSON.stringify(raw), /test-api-secret|never-persist-me/);
  assert.equal((await store.getCredentials('TH')).clientSecret, input.clientSecret);
  for (const clientSecret of ['', 'legacy-secret']) {
    await assert.rejects(store.save('TH', { ...options, clientSecret }), { code: 'ACCOUNT_BOUND' });
  }
  const settings = { ...input, enabled: false, sales: 'user2', businessType: 'OZB', department: '',
    account: 'ignore', operator: 'ignore', canWrite: false, clientSecret: 'ignore' };
  const updated = await store.updateSettings('TH', settings, bound.revision);
  assert.deepEqual(updated, { ...bound, enabled: false, sales: 'user2', businessType: 'OZB', department: '',
    revision: '2', updatedAt: updated.updatedAt });
  assert.equal((await store.getCredentials('TH')).clientSecret, input.clientSecret);
  assert.equal(await store.saveVerified('TH', input, bound.revision), null);
  assert.equal(await store.setVerification('TH', bound.revision, 'failed'), null);
  assert.equal(await store.updateSettings('TH', input, bound.revision), null);
  const changes = await Promise.all(['a', 'b'].map(account => store.saveVerified('TH', {
    ...input, account, operator: account + '-id', clientSecret: account + '-secret', canWrite: false,
  }, updated.revision)));
  assert.equal(changes.filter(Boolean).length, 1);
  const changed = await store.getCredentials('TH');
  assert.equal(changed.revision, '3');
  assert.equal(changed.operator, changed.account + '-id');
  assert.equal(changed.clientSecret, changed.account + '-secret');
  assert.equal(changed.canWrite, false);
  assert.equal((await store.setVerification('TH', changed.revision, 'verified', true)).canWrite, true);
  assert.equal((await store.setVerification('TH', changed.revision, 'failed')).canWrite, null);
});

test('preview accounts carry no verification or write permission', async (t) => {
  const store = await openIlogStore({ dataDir: 'memory://', encryptionKey: randomBytes(32) });
  t.after(() => store.close());
  const preview = await store.saveVerified('HK', {
    ...options, account: 'test-preview', clientSecret: 'test-preview-secret', canWrite: true, preview: true,
  }, null);
  assert.equal(preview.verification, 'untested');
  assert.equal(preview.verifiedAt, null);
  assert.equal(preview.canWrite, null);
});

test('same-region e-booking accounts cannot share connections, settings, checks or encrypted secrets', async (t) => {
  const store = await openIlogStore({ dataDir: 'memory://', encryptionKey: randomBytes(32) });
  t.after(() => store.close());
  const accounts = createEbookingStore(store.query);
  const a = await accounts.create('owner-a', { sitcLoginId: 'A123', region: 'TH' });
  const b = await accounts.create('owner-b', { sitcLoginId: 'B123', region: 'TH' });
  const regions = ['TH', 'HK'];
  const first = store.forAccount(a.id, regions);
  const second = store.forAccount(b.id, regions);
  assert.throws(() => store.forAccount(null, regions), TypeError);
  assert.throws(() => store.forAccount('invalid', regions), TypeError);
  for (const method of ['query', 'forAccount', 'close', 'save']) assert.equal(first[method], undefined);
  const legacy = await store.save('HK', { ...options, clientSecret: 'legacy-api' });
  const input = { ...options, account: 'first', clientSecret: 'api-a', sales: 'sales-a' };
  const hk = await first.saveVerified('HK', input, null);
  const th = await first.saveVerified('TH', { ...input, department: '1234567890abcdef0123' }, null);
  assert.deepEqual(await first.list(), [hk, th]);
  assert.deepEqual(await second.list(), []);
  assert.equal(await second.getCredentials('HK'), null);
  assert.deepEqual(await store.list(), [legacy]);
  assert.equal((await store.getCredentials('HK')).clientSecret, 'legacy-api');
  const other = await second.saveVerified('HK', {
    ...input, account: 'second', operator: 'second-id', clientSecret: 'api-b', sales: 'sales-b',
  }, null);
  assert.notEqual(other.revision, hk.revision);
  assert.equal(await second.updateSettings('HK', input, hk.revision), null);
  assert.equal(await second.saveVerified('HK', input, hk.revision), null);
  assert.equal(await second.setVerification('HK', hk.revision, 'failed'), null);
  assert.deepEqual(await second.get('HK'), other);
  assert.deepEqual(await first.get('HK'), hk);
  assert.equal((await store.forAccount(b.id.toUpperCase(), regions).getCredentials('HK')).clientSecret, 'api-b');
  const limited = store.forAccount(a.id, ['HK']);
  assert.deepEqual(await limited.list(), [hk]);
  assert.equal(await limited.get('TH'), null);
  assert.equal(await limited.updateSettings('TH', input, th.revision), null);
  assert.equal(await limited.setVerification('TH', th.revision, 'failed'), null);
  assert.equal(await limited.saveVerified('TH', input, th.revision), null);
  assert.equal(await store.forAccount(a.id, ['ID']).saveVerified('ID', input, null), null);
  const changed = await accounts.update('owner-a', a.id, { revision: a.revision, region: 'ID' });
  assert.equal(await first.getCredentials('TH'), null);
  assert.deepEqual(await first.list(), [hk]);
  regions.push('ID');
  assert.equal(await first.saveVerified('ID', input, null), null);
  assert.ok(await store.forAccount(changed.id, ['ID', 'HK']).saveVerified('ID', input, null));
  // Even an accidental copy of a sealed credential to the same client and region cannot decrypt there.
  await store.query(`UPDATE sitc_private.ilog_connections SET secret_envelope = (
      SELECT secret_envelope FROM sitc_private.ilog_connections WHERE ebooking_account_id = $1 AND region = 'HK')
      WHERE ebooking_account_id = $2 AND region = 'HK'`, [a.id, b.id]);
  await assert.rejects(second.getCredentials('HK'));
  assert.equal((await first.getCredentials('HK')).clientSecret, 'api-a');
  await accounts.remove('owner-a', a.id);
  assert.deepEqual(await first.list(), []);
  assert.equal(await first.saveVerified('HK', input, null), null);
  assert.equal((await store.query('SELECT 1 FROM sitc_private.ilog_connections WHERE ebooking_account_id = $1', [a.id])).rows.length, 0);
  const newAccount = await accounts.create('owner-c', { sitcLoginId: 'A123', region: 'TH' });
  assert.deepEqual(await store.forAccount(newAccount.id, ['TH', 'HK']).list(), []);
});

test('upgrades two-region databases without losing credentials or existing writeback claims', async (t) => {
  const tempRoot = await realpath(tmpdir());
  const dataDir = await mkdtemp(join(tempRoot, 'sitc-ilog-store-'));
  t.after(async () => {
    const target = await realpath(dataDir);
    if (dirname(target) === tempRoot && basename(target).startsWith('sitc-ilog-store-')) {
      await rm(target, { recursive: true, force: true });
    }
  });
  const encryptionKey = randomBytes(32);

  const store = await openIlogStore({ dataDir, encryptionKey });
  const request = { officeId: options.officeId, region: 'HK', connectionRevision: '1',
    bookingNo: 'BOOKING-1', masterBlNo: 'BILL-1' };
  const prior = { ...request, bookingNo: 'BOOKING-2', masterBlNo: 'BILL-2', fingerprint: 'e'.repeat(64) };
  let job;
  try {
    await store.save('HK', { ...options, clientSecret: 'persistence-test-secret' });
    ({ job } = await store.claimWriteback(request));
    const written = (await store.claimWriteback(prior)).job;
    await store.finishWriteback({ ...written, state: 'written', ilogId: 'ILOG-2' });
    // Recreate the old constraints and remove new fields before reopening the database.
    await store.query(`ALTER TABLE sitc_private.ilog_connections
      DROP COLUMN account, DROP COLUMN department, DROP COLUMN can_write,
      DROP COLUMN ebooking_account_id, ADD PRIMARY KEY (region),
      DROP CONSTRAINT ilog_connections_supported_region, ADD CHECK (region IN ('HK', 'TH'))`);
    await store.query(`ALTER TABLE sitc_private.ilog_writebacks
      DROP COLUMN ebooking_account_id, DROP COLUMN record_no, DROP COLUMN job_order_id,
      DROP COLUMN expected_ports, DROP COLUMN si_state, DROP COLUMN si_digest,
      DROP CONSTRAINT ilog_writebacks_supported_region, ADD CHECK (region IN ('HK', 'TH'))`);
    await store.query('DROP TABLE sitc_private.ilog_fee_workspaces, sitc_private.ilog_fee_attempts');
  } finally {
    await store.close();
  }

  const wrongKeyStore = await openIlogStore({ dataDir, encryptionKey: randomBytes(32) });
  try {
    assert.equal((await wrongKeyStore.get('HK')).hasSecret, true);
    await assert.rejects(wrongKeyStore.getCredentials('HK'));
  } finally {
    await wrongKeyStore.close();
  }

  const reopened = await openIlogStore({ dataDir, encryptionKey });
  try {
    assert.equal((await reopened.getCredentials('HK')).clientSecret, 'persistence-test-secret');
    const legacy = await reopened.get('HK');
    assert.equal(legacy.account, '');
    assert.equal(legacy.department, '');
    assert.equal(legacy.canWrite, null);
    assert.deepEqual(await reopened.claimWriteback(request), { claimed: false, job });
    const previous = await reopened.claimWriteback(prior);
    assert.equal(previous.claimed, false);
    assert.equal(previous.job.state, 'written');
    assert.equal(previous.job.recordNo, 'ILOG-2');
    assert.equal(previous.job.jobOrderId, null);
    const row = await reopened.getWriteback(previous.job.id, { includeFingerprint: true });
    assert.equal(row.fingerprint, prior.fingerprint);
    assert.equal(row.ports, null);
    assert.equal(row.instructionsState, null);
    assert.equal(await reopened.reconcileWriteback({ ...row, ilogId: 'WRONG', jobOrderId: 'JOB-2' }), null);
    const updated = await reopened.reconcileWriteback({ ...row, jobOrderId: 'JOB-2' });
    assert.equal(updated.jobOrderId, 'JOB-2');
    assert.equal(updated.recordNo, 'ILOG-2');
    for (const table of ['ilog_fee_workspaces', 'ilog_fee_attempts']) {
      assert.deepEqual((await reopened.query('SELECT * FROM sitc_private.' + table)).rows, []);
    }
    const login = await createEbookingStore(reopened.query).create('new', { sitcLoginId: 'NEW', region: 'TH' });
    const scoped = reopened.forAccount(login.id, ['TH', 'HK']);
    assert.deepEqual(await scoped.list(), []);
    assert.deepEqual(await scoped.listWritebacks(), []);
    assert.ok(await scoped.saveVerified('HK', { ...options, account: 'new', clientSecret: 'new-test-secret' }, null));
    assert.equal((await reopened.getCredentials('HK')).clientSecret, 'persistence-test-secret');
    for (const region of ['ID', 'MY', 'SH']) {
      const officeId = region + '-TEST';
      await reopened.saveVerified(region, { ...options, officeId, account: 'test', clientSecret: 'example' }, null);
      assert.equal((await reopened.claimWriteback({ ...request, region, officeId })).claimed, true);
    }
    await assert.rejects(reopened.save('XX', { ...options, clientSecret: 'example' }), { code: '23514' });
    await assert.rejects(reopened.query("UPDATE sitc_private.ilog_writebacks SET region = 'XX'"), { code: '23514' });
  } finally {
    await reopened.close();
  }
});

test('a four-region database gains Shanghai once and preserves the previous connection and writeback lock', async t => {
  const parent = await realpath(tmpdir());
  const dataDir = await mkdtemp(join(parent, 'sitc-ilog-upgrade-'));
  t.after(async () => {
    const target = await realpath(dataDir);
    assert.equal(dirname(target), parent);
    assert.ok(basename(target).startsWith('sitc-ilog-upgrade-'));
    await rm(target, { recursive: true, force: true });
  });
  const config = { dataDir, encryptionKey: randomBytes(32) };
  const request = { officeId: 'ID-DEMO', region: 'ID', connectionRevision: '1', bookingNo: 'OLD-1', masterBlNo: 'BL-1' };
  let before, constraints, shanghai;
  const legacy = await openIlogStore(config);
  try {
    for (const table of ['ilog_connections', 'ilog_writebacks']) {
      await legacy.query(`ALTER TABLE sitc_private.${table}
        DROP CONSTRAINT ${table}_supported_region,
        ADD CONSTRAINT ${table}_supported_region CHECK (region IN ('HK','TH','ID','MY'))`);
    }
    await legacy.save('ID', { ...options, officeId: request.officeId, clientSecret: 'old-demo-value' });
    before = (await legacy.claimWriteback(request)).job;
    await assert.rejects(legacy.save('SH', { ...options, clientSecret: 'demo' }), { code: '23514' });
  } finally { await legacy.close(); }

  for (const first of [true, false]) {
    const db = await openIlogStore(config);
    try {
      const checks = (await db.query(`SELECT oid, conname FROM pg_constraint
        WHERE conname IN ('ilog_connections_supported_region','ilog_writebacks_supported_region') ORDER BY conname`)).rows;
      assert.equal(checks.length, 2);
      assert.equal((await db.getCredentials('ID')).clientSecret, 'old-demo-value');
      assert.deepEqual(await db.claimWriteback(request), { claimed: false, job: before });
      const next = { ...request, region: 'SH', officeId: 'SH-DEMO' };
      if (first) {
        constraints = checks;
        await db.save('SH', { ...options, officeId: next.officeId, clientId: 'sh-demo', clientSecret: 'sh-demo-value' });
        const claim = await db.claimWriteback(next);
        assert.equal(claim.claimed, true);
        shanghai = claim.job;
      } else {
        assert.deepEqual(checks, constraints);
        assert.equal((await db.getCredentials('SH')).clientSecret, 'sh-demo-value');
        assert.deepEqual(await db.claimWriteback(next), { claimed: false, job: shanghai });
      }
    } finally { await db.close(); }
  }
});
