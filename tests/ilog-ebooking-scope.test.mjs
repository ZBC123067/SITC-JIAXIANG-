import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { createEbookingAuth, ownerFor } from '../server/ebooking-auth.mjs';
import { createEbookingStore } from '../server/ebooking-store.mjs';
import { openIlogStore } from '../server/ilog-store.mjs';
import { createIlogServer } from '../server/index.mjs';

async function fixture(t, sessions = {}, shanghaiAccounts = new Set()) {
  const encryptionKey = randomBytes(32);
  const store = await openIlogStore({ dataDir: 'memory://', encryptionKey });
  t.after(() => store.close());
  const accounts = createEbookingStore(store.query, { encryptionKey });
  const auth = createEbookingAuth({
    sessionStore: accounts, dataDir: 'unused', createBrowser: () => assert.fail('Unexpected browser launch'),
  });
  const server = createIlogServer({
    preview: true, store, ebooking: { store: accounts, auth, sessions }, shanghaiAccounts,
    requestProvider: () => assert.fail('The preview must not contact iLog or SITC'),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;

  async function signIn(loginId, region) {
    const owner = ownerFor(loginId);
    const account = await accounts.create(owner, { sitcLoginId: loginId, region });
    await accounts.markSignedIn(owner, account.id);
    const token = randomBytes(32).toString('base64url');
    await accounts.saveSiteSession({
      loginId, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: Date.now() + 60000,
    });
    return { account, owner, cookie: 'sitc_site_session=' + token };
  }

  async function request(user, path, { body, method = body ? 'POST' : 'GET', status = 200,
    accountId = body ? user?.account.id : undefined } = {}) {
    const headers = { origin };
    if (user) headers.cookie = user.cookie;
    if (body) headers['content-type'] = 'application/json';
    if (accountId) headers['X-Ebooking-Account'] = accountId;
    const response = await fetch(origin + '/api/ebooking/ilog/' + path, {
      method, headers, body: body && JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(data));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return data;
  }
  return { store, accounts, signIn, request, origin };
}

test('local locked queue and live material preview stay in the bound session and never authorize a write', async t => {
  const references = [];
  const { request, signIn } = await fixture(t, { get(id, { loginId, ownerId }) {
    assert.equal(ownerId, ownerFor(loginId));
    return {
      lockedQueue: async () => [{ bookingNo: 'BKSIT' + loginId }],
      readLockedReference: async ({ reference }) => {
        references.push([id, reference]);
        return { ticket: { siteBookingNo: reference, status: 'LOCKED', billOfLadingNo: 'SITC123' }, materials: {} };
      },
    };
  } });
  const first = await signIn('TEST01', 'TH'), second = await signIn('TEST02', 'TH');
  for (const user of [first, second]) {
    const data = await request(user, 'writebacks');
    assert.equal(data.localRead, true);
    assert.equal(data.available, false);
    assert.equal(data.lockedQueue[0].bookingNo, 'BKSIT' + user.account.sitcLoginId);
  }
  const body = { reference: 'BKSITTEST01' };
  const preview = await request(first, 'writebacks/read', { body });
  assert.equal(preview.readOnly, true);
  assert.equal(preview.revision, undefined);
  await request(second, 'writebacks/read', { body, accountId: first.account.id, status: 409 });
  for (const action of ['preflight', 'write']) {
    await request(first, 'writebacks/' + action, { body: { bookingNo: body.reference, region: 'HK', revision: 'f'.repeat(64), shippingConfirmed: true }, status: 503 });
  }
  assert.deepEqual(references, [[first.account.id, body.reference]]);
});

test('an account without a booking region chooses one before using iLog', async t => {
  const { accounts, signIn, request } = await fixture(t);
  const user = await signIn('NEW.TEST1');
  assert.equal(user.account.region, null);
  for (const path of ['connections', 'writebacks']) {
    const blocked = await request(user, path, { status: 403 });
    assert.equal(blocked.code, 'region-required');
  }
  await accounts.update(user.owner, user.account.id, { revision: user.account.revision, region: 'MY' });
  assert.deepEqual((await request(user, 'connections')).regions, ['MY', 'HK']);
});

test('Shanghai is opt-in per account and revocation hides stored connections without deleting them', async t => {
  const authorized = new Set();
  const { signIn, request } = await fixture(t, {}, authorized);
  const first = await signIn('ID.SH1', 'ID'), second = await signIn('ID.SH2', 'ID');
  const action = 'connections/SH/connect';
  const body = { account: 'test-SH' };
  await request(first, action, { body, status: 403 });
  authorized.add(first.account.id);
  assert.deepEqual((await request(first, 'connections')).regions, ['ID', 'HK', 'SH']);
  const { connection } = await request(first, action, { body });
  assert.equal(connection.businessType, 'OFC');
  assert.deepEqual((await request(second, 'connections')).regions, ['ID', 'HK']);
  await request(second, action, { body, status: 403 });
  await request(second, 'writebacks/booking-source', { body: { region: 'SH' }, status: 403 });
  await request(first, 'writebacks/booking-source', { body: { region: 'SH' }, status: 409 });
  authorized.clear();
  assert.deepEqual((await request(first, 'connections')).connections, []);
  await request(first, action, { body, status: 403 });
  authorized.add(first.account.id);
  assert.equal((await request(first, 'connections')).connections[0].revision, connection.revision);
});

test('e-booking iLog routes require a session and restrict each account to its own region and Hong Kong', async t => {
  const { store, accounts, signIn, request } = await fixture(t);
  const user = await signIn('TH.TEST1', 'TH');
  const { id, sitcLoginId, region } = user.account;
  for (const path of ['connections', 'writebacks']) {
    await request(null, path, { status: 401 });
    const data = await request(user, path);
    assert.deepEqual(data.ebookingAccount, { id, sitcLoginId, region });
    assert.deepEqual(data.regions, ['TH', 'HK']);
    assert.deepEqual(path === 'connections' ? data.connections : data.records, []);
  }
  const body = { account: 'test-TH' };
  await request(null, 'connections/TH/connect', { body, accountId: id, status: 401 });
  const missing = await request(user, 'connections/TH/connect', { body, accountId: null, status: 409 });
  assert.equal(missing.code, 'ebooking-account-changed');
  await request(user, 'connections/ID/connect', { body, status: 403 });
  await request(user, 'connections/MY/connect', { body, status: 403 });
  await request(user, 'writebacks/principals', { body: { region: 'ID', query: 'example' }, status: 403 });
  const { connection } = await request(user, 'connections/TH/connect', { body });
  await request(user, 'connections/HK/connect', { body: { account: 'test-HK' } });
  // Seed a local receipt in memory to check both account and region filtering of the history endpoint.
  const own = store.forAccount(id, ['TH', 'HK']);
  const verified = await own.saveVerified('TH', {
    ...body, officeId: 'TH-OFFICE', operator: 'TH-USER', businessType: 'OZB', enabled: true,
    clientId: 'mock-client', clientSecret: 'mock-secret', canWrite: true,
  }, connection.revision);
  const { job } = await own.claimWriteback({
    region: 'TH', officeId: verified.officeId, connectionRevision: verified.revision,
    bookingNo: 'TEST-BK-1', masterBlNo: 'TEST-BL-1',
  });
  assert.deepEqual((await request(user, 'writebacks')).records.map(record => record.id), [job.id]);
  const other = await signIn('TH.TEST2', 'TH');
  assert.deepEqual((await request(other, 'writebacks')).records, []);
  const staleHistory = await request(other, 'writebacks', { accountId: id, status: 409 });
  assert.equal(staleHistory.code, 'ebooking-account-changed');

  const updated = await accounts.update(user.owner, id, { revision: user.account.revision, region: 'ID' });
  const filtered = await request(user, 'connections');
  assert.deepEqual(filtered.regions, ['ID', 'HK']);
  assert.equal(filtered.ebookingAccount.region, updated.region);
  assert.deepEqual(filtered.connections.map(entry => entry.account), ['test-HK']);
  assert.deepEqual((await request(user, 'writebacks')).records, []);
  await request(user, 'connections/TH/connect', { body, status: 403 });
  await request(user, 'connections/ID/connect', { body: { account: 'test-ID' } });
  await accounts.update(user.owner, id, { revision: updated.revision, region: 'MY' });
  const west = await request(user, 'connections');
  assert.deepEqual(west.regions, ['MY', 'HK']);
  assert.deepEqual(west.connections.map(entry => entry.account), ['test-HK']);
});

test('switching e-booking accounts isolates local and Hong Kong credentials even within one region', async t => {
  const { signIn, request, origin } = await fixture(t);
  const first = await signIn('TH.FIRST', 'TH');
  const second = await signIn('TH.SECOND', 'TH');
  for (const region of ['TH', 'HK']) {
    await request(first, 'connections/' + region + '/connect', { body: { account: 'first-' + region } });
  }
  const original = (await request(first, 'connections')).connections;
  assert.deepEqual(original.map(entry => entry.account).sort(), ['first-HK', 'first-TH']);
  assert.deepEqual((await request(second, 'connections')).connections, []);
  for (const { region, revision } of original) {
    const path = 'connections/' + region;
    const body = { account: 'second-' + region };
    const stale = await request(second, path + '/connect', { body, accountId: first.account.id, status: 409 });
    assert.equal(stale.code, 'ebooking-account-changed');
    const { connection } = await request(second, path + '/connect', { body });
    const patch = await request(second, path, {
      method: 'PATCH', body: { revision: connection.revision, enabled: false }, accountId: first.account.id, status: 409,
    });
    assert.equal(patch.code, 'ebooking-account-changed');
    await request(second, path, { method: 'PATCH', body: { revision, enabled: false }, status: 409 });
  }
  const current = (await request(second, 'connections')).connections;
  assert.deepEqual(current.map(entry => entry.account).sort(), ['second-HK', 'second-TH']);
  assert.ok(current.every(entry => entry.enabled));
  assert.deepEqual((await request(first, 'connections')).connections, original);
  const legacy = await fetch(origin + '/api/ilog/connections');
  assert.equal(legacy.status, 401);
  assert.doesNotMatch(await legacy.text(), /first-|second-/);
  const legacySignedIn = await fetch(origin + '/api/ilog/connections', { headers: { cookie: second.cookie } });
  assert.equal(legacySignedIn.status, 200);
  assert.deepEqual((await legacySignedIn.json()).connections, current);
  const signOut = await fetch(origin + '/api/ebooking/session', { method: 'DELETE', headers: { origin, cookie: second.cookie } });
  assert.equal(signOut.status, 200);
  await request(second, 'connections', { status: 401 });
  await request(second, 'connections/HK/connect', { body: { account: 'stale' }, status: 401 });
  assert.deepEqual((await request(first, 'connections')).connections, original);
});
