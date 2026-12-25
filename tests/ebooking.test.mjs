import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, stat, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { openIlogStore } from '../server/ilog-store.mjs';
import { createEbookingStore } from '../server/ebooking-store.mjs';
import { createEbookingSessions } from '../server/ebooking-sessions.mjs';
import { createEbookingAuth } from '../server/ebooking-auth.mjs';
import { createIlogServer } from '../server/index.mjs';
import { runtimeFiles } from '../server/vendor/sitc-assistant/runtime.mjs';

const owner = 'preview';

async function memoryStore(t) {
  const store = await openIlogStore({ dataDir: 'memory://', encryptionKey: randomBytes(32) });
  t.after(() => store.close());
  return createEbookingStore(store.query);
}

test('binds, edits and deletes e-booking accounts without storing a password', async t => {
  const store = await memoryStore(t);
  assert.deepEqual(await store.list(owner), []);
  await assert.rejects(store.create(owner, { sitcLoginId: '', region: 'TH' }), { status: 422, errors: { sitcLoginId: '请填写 SITC 登录 ID。' } });
  await assert.rejects(store.create(owner, { sitcLoginId: 'TEST01', region: 'CN' }), { status: 422 });

  const account = await store.create(owner, { sitcLoginId: ' test.user01 ', displayName: '泰国出口', region: 'TH', password: 'ignored' });
  assert.equal(account.sitcLoginId, 'TEST.USER01');
  assert.equal(account.displayName, '泰国出口');
  assert.equal(account.lastSignedInAt, null);
  assert.equal(Object.keys(account).some(key => /password|secret/i.test(key)), false);
  await assert.rejects(store.create(owner, { sitcLoginId: 'OTHER01', region: 'MY' }), { status: 409, code: 'account-limit' });
  await assert.rejects(store.create('someone-else', { sitcLoginId: 'test.user01', region: 'MY' }), { status: 409, code: 'account-exists' });

  await assert.rejects(store.update(owner, account.id, { sitcLoginId: 'OTHER', revision: account.revision }), { status: 422 });
  const edited = await store.update(owner, account.id, { displayName: 'TH export', region: 'MY', revision: account.revision });
  assert.equal(edited.region, 'MY');
  assert.equal(edited.revision, '2');
  await assert.rejects(store.update(owner, account.id, { displayName: 'stale', revision: account.revision }), { status: 409, code: 'account-changed' });
  await assert.rejects(store.get('someone-else', account.id), { status: 404 });

  assert.ok((await store.markSignedIn(owner, account.id)).lastSignedInAt);
  await store.remove(owner, account.id);
  assert.deepEqual(await store.list(owner), []);
  await assert.rejects(store.remove(owner, account.id), { status: 404 });
});

test('a new account may wait for its booking region, which is then chosen as an edit', async t => {
  const store = await memoryStore(t);
  const account = await store.create(owner, { sitcLoginId: 'NOREGION01' });
  assert.equal(account.region, null);
  assert.equal((await store.claim('second-owner', 'NOREGION02')).region, null, 'Signing in binds the account without a region.');
  for (const region of ['', null, 'CN']) {
    await assert.rejects(store.update(owner, account.id, { region, revision: account.revision }),
      { status: 422, errors: { region: '请选择订舱地区。' } });
  }
  const chosen = await store.update(owner, account.id, { region: 'ID', revision: account.revision });
  assert.equal(chosen.region, 'ID');
  assert.equal((await store.update(owner, account.id, { displayName: 'Jakarta', revision: chosen.revision })).region, 'ID',
    'Renaming keeps the chosen region.');
});

test('an existing database lets accounts wait for their booking region', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ebooking-region-'));
  const encryptionKey = randomBytes(32);
  let db;
  t.after(async () => {
    await db?.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  db = await openIlogStore({ dataDir, encryptionKey });
  // Databases created while registration asked for a region hold the column as NOT NULL.
  await db.query('ALTER TABLE sitc_private.ebooking_accounts ALTER COLUMN region SET NOT NULL');
  await db.close();
  db = await openIlogStore({ dataDir, encryptionKey });
  const { rows } = await db.query(`SELECT attnotnull FROM pg_attribute
    WHERE attrelid = 'sitc_private.ebooking_accounts'::regclass AND attname = 'region'`);
  assert.equal(rows[0].attnotnull, false);
  assert.equal((await createEbookingStore(db.query).create(owner, { sitcLoginId: 'NOREGION01' })).region, null);
});

test('binds only the SITC login ID given at registration, once per user', async t => {
  const store = await memoryStore(t);
  await assert.rejects(store.create('user-a', { sitcLoginId: 'OTHER01', region: 'TH' }, { sitcLoginId: 'own01' }),
    { status: 403, code: 'account-not-own' });
  const account = await store.create('user-a', { sitcLoginId: 'own01', region: 'TH' }, { sitcLoginId: 'OWN01' });
  assert.equal(account.verified, false, 'Binding alone is not an official-site sign-in.');
  assert.equal((await store.markSignedIn('user-a', account.id)).verified, true);
  assert.equal((await store.own('user-a')).id, account.id);
  assert.equal(await store.own('user-b'), null);
});

test('gives each account its own browser profile and clears it on delete', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ebooking-sessions-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const created = [];
  const sessions = createEbookingSessions({ dataDir, createBrowser: options => {
    const session = { options, closed: false, async close() { this.closed = true; } };
    created.push(session);
    return session;
  } });
  const first = '11111111-1111-4111-8111-111111111111';
  const second = '22222222-2222-4222-8222-222222222222';
  assert.equal(sessions.get(first), sessions.get(first));
  assert.notEqual(sessions.get(first).options.dataDir, sessions.get(second).options.dataDir);
  await mkdir(created[0].options.dataDir, { recursive: true });
  await sessions.remove(first);
  assert.equal(created[0].closed, true);
  await assert.rejects(stat(created[0].options.dataDir), { code: 'ENOENT' });
  assert.equal(sessions.has(first), false);
  assert.throws(() => sessions.get('../escape'), TypeError);
});

// A sign-in browser for the SITC official site: the right password signs in at once, 'slider' needs the slider check.
function signInBrowser(record) {
  return options => {
    const browser = { options, closed: false, signedIn: false, signedInAs: options.expectedLoginId,
      async viewerLogin({ loginId, password }) {
        record.push({ loginId, password });
        if (password === 'right') {
          browser.signedIn = true;
          await options.saveSession({ cookies: [{ name: 'Booking-Token', value: `token-${loginId}`, domain: 'ebusiness.sitcline.com', path: '/' }], origins: [] });
        }
        return { signedIn: browser.signedIn };
      },
      async status() { return { open: true, signedIn: browser.signedIn }; },
      async viewerFrame() { return { image: '', width: 1, height: 1 }; },
      async close() { browser.closed = true; } };
    record.browsers = [...(record.browsers || []), browser];
    return browser;
  };
}

async function routes(t, browserFor, { store = null, now = Date.now } = {}) {
  store ??= await memoryStore(t);
  const browsers = new Map();
  const sessions = {
    get: (id, extra) => browsers.get(id) || browsers.set(id, browserFor(id, extra)).get(id),
    has: id => browsers.has(id),
    async reset(id) { browsers.delete(id); },
    async remove(id) { browsers.delete(id); },
  };
  const dataDir = await mkdtemp(join(tmpdir(), 'ebooking-auth-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const signIns = [];
  const auth = createEbookingAuth({ dataDir, createBrowser: signInBrowser(signIns), sessionStore: store, now });
  const server = createIlogServer({ preview: true, ebooking: { store, sessions, auth } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let stopped;
  const close = () => stopped ??= new Promise(resolve => server.close(resolve)).then(() => auth.closeAll());
  t.after(close);
  const origin = `http://127.0.0.1:${server.address().port}`;
  const jar = new Map();
  const send = async (path, { method = 'GET', body, site = origin, cookies = true } = {}) => {
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
    const response = await fetch(`${origin}/api/ebooking${path}`, {
      method, headers: { origin: site, ...(cookies && cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(';');
      const [name, value] = pair.split('=');
      if (value) jar.set(name, value); else jar.delete(name);
    }
    return response;
  };
  send.signIn = async (loginId, password = 'right') => (await send('/session', {
    method: 'POST', body: { loginId, password, intent: 'register', region: 'TH' },
  })).json();
  send.jar = jar;
  send.close = close;
  send.store = store;
  send.signIns = signIns;
  return send;
}

test('a verified remembered site session survives a server and database restart', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'ebooking-remembered-session-'));
  const encryptionKey = randomBytes(32);
  let db;
  let service;
  let now = Date.parse('2026-12-11T08:45:00.000Z');
  async function restart() {
    await service?.close();
    await db?.close();
    db = await openIlogStore({ dataDir, encryptionKey });
    service = await routes(t, () => ({}), { store: createEbookingStore(db.query, { encryptionKey }), now: () => now });
  }

  try {
    await restart();
    const signIn = await service('/session', { method: 'POST', body: { loginId: 'PERSIST01', password: 'right', remember: true, intent: 'register', region: 'TH' } });
    const result = await signIn.json();
    assert.equal(result.signedIn, true);
    const token = service.jar.get('sitc_site_session');
    assert.ok(token);
    await service.signIn('PERSIST01', 'slider');
    const unfinished = service.jar.get('sitc_login_attempt');
    assert.ok(unfinished);
    await restart();
    service.jar.set('sitc_site_session', token);
    service.jar.set('sitc_login_attempt', unfinished);
    assert.equal((await service('/session/status')).status, 409);
    assert.equal((await (await service('/session')).json()).account?.sitcLoginId, 'PERSIST01');
    assert.equal((await service('/accounts')).status, 200);

    const refreshed = await service.signIn('PERSIST01');
    assert.equal(refreshed.signedIn, true);
    const newToken = service.jar.get('sitc_site_session');
    assert.notEqual(newToken, token);
    service.jar.set('sitc_site_session', token);
    assert.equal((await service('/accounts')).status, 401);
    service.jar.set('sitc_site_session', newToken);
    await service('/session', { method: 'DELETE' });
    await restart();
    service.jar.set('sitc_site_session', newToken);
    assert.equal((await service('/accounts')).status, 401);

    await service.signIn('PERSIST01');
    now += 12 * 60 * 60 * 1000;
    assert.equal((await (await service('/session')).json()).account, null);
  } finally {
    await service?.close();
    await db?.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('first use registers after a verified SITC login, without asking for a booking region', async t => {
  const send = await routes(t, () => ({}));
  const login = { loginId: 'test-new', password: 'right', remember: true, intent: 'login' };
  const post = body => send('/session', { method: 'POST', body });
  assert.deepEqual(await (await post(login)).json(), { registrationRequired: true, loginId: 'TEST-NEW' });
  // A region sent by an older page must still be one of the booking regions.
  assert.equal((await post({ ...login, intent: 'register', region: 'invalid' })).status, 422);
  assert.equal(send.signIns.length, 0);
  assert.equal(send.jar.size, 0);
  assert.equal((await post({ ...login, intent: 'register', password: 'slider' })).status, 200);
  assert.equal(await send.store.hasLogin('TEST-NEW'), false);
  send.signIns.browsers.at(-1).signedIn = true;
  const verified = await (await send('/session/status')).json();
  assert.equal(verified.account.region, null, 'The region is chosen after registration.');
  const chosen = await (await send(`/accounts/${verified.account.id}`, {
    method: 'PATCH', body: { region: 'ID', revision: verified.account.revision },
  })).json();
  assert.equal(chosen.account.region, 'ID');
  await send('/session', { method: 'DELETE' });
  const existing = await (await post(login)).json();
  assert.equal(existing.signedIn, true);
  assert.equal(existing.account.id, verified.account.id);
  assert.equal(existing.account.region, 'ID');
  assert.equal((await (await post({ ...login, intent: 'register', region: 'TH' })).json()).account.region, 'ID');
});

test('an account chooses its booking region before searching sailings or reading customer material', async t => {
  const calls = [];
  const send = await routes(t, () => ({
    async status() { return { open: true, signedIn: true }; },
    async bookings() { calls.push('bookings'); return { page: 1, pageSize: 20, total: 0, bookings: [] }; },
    async search(input) { calls.push(['search', input.region]); return { sailings: [] }; },
    async readMaterials(input) { calls.push(['read', input.region]); return { document: {} }; },
  }));
  const { account } = await (await send('/session', {
    method: 'POST', body: { loginId: 'TEST01', password: 'right', intent: 'register' },
  })).json();
  assert.equal(account.region, null);
  assert.equal((await send(`/accounts/${account.id}/bookings`, { method: 'POST', body: { page: 1 } })).status, 200,
    'Bookings do not depend on the region.');
  for (const step of ['search', 'read']) {
    const blocked = await send(`/accounts/${account.id}/assistant/${step}`, { method: 'POST', body: { origin: 'IDJKT', destination: 'CNSHA' } });
    assert.equal(blocked.status, 409);
    assert.equal((await blocked.json()).code, 'region-required');
  }
  const { account: named } = await (await send(`/accounts/${account.id}`, {
    method: 'PATCH', body: { displayName: 'Alias', revision: account.revision },
  })).json();
  assert.deepEqual([named.displayName, named.region], ['Alias', null], 'An alias can be saved without a region.');
  await send(`/accounts/${account.id}`, { method: 'PATCH', body: { region: 'ID', revision: named.revision } });
  await send(`/accounts/${account.id}/assistant/search`, { method: 'POST', body: { origin: 'IDJKT', destination: 'CNSHA' } });
  assert.deepEqual(calls, ['bookings', ['search', 'ID']]);
});

test('customers sign in with the SITC account and password, which binds that account', async t => {
  const send = await routes(t, () => ({}));
  assert.equal((await send('/accounts')).status, 401, 'Bookings need a signed-in SITC account.');
  const invalid = await send('/session', { method: 'POST', body: { loginId: 'bad id', password: '' } });
  assert.equal(invalid.status, 422);
  assert.deepEqual(Object.keys((await invalid.json()).errors).sort(), ['loginId', 'password']);

  const wrong = await send.signIn('heerozhong0222', 'wrong');
  assert.deepEqual(wrong, { signedIn: false, verification: true, loginId: 'HEEROZHONG0222' }, 'SITC asks for its slider check.');
  assert.equal((await send('/accounts')).status, 401, 'Nothing is bound before SITC confirms the sign-in.');
  assert.equal((await send('/session/status')).status, 200);
  assert.deepEqual(await send.store.list('sitc:HEEROZHONG0222'), []);

  const result = await send.signIn('heerozhong0222');
  assert.equal(result.signedIn, true);
  assert.equal(result.account.sitcLoginId, 'HEEROZHONG0222');
  assert.equal(result.account.verified, true);
  assert.ok(send.jar.has('sitc_site_session') && !send.jar.has('sitc_login_attempt'));
  assert.equal(send.signIns.browsers.every(browser => browser.closed), true, 'Sign-in browsers are closed after use.');
  assert.equal(send.signIns.browsers.every(browser => browser.options.expectedLoginId === 'HEEROZHONG0222'), true);

  assert.deepEqual((await (await send('/accounts')).json()).accounts.map(account => account.sitcLoginId), ['HEEROZHONG0222']);
  assert.deepEqual((await (await send('/session')).json()).account.sitcLoginId, 'HEEROZHONG0222');
  const bind = await send('/accounts', { method: 'POST', body: { sitcLoginId: 'OTHER01', region: 'TH' } });
  assert.equal(bind.status, 403, 'Only the signed-in SITC account is bound.');

  await send('/session', { method: 'DELETE' });
  assert.equal((await send('/accounts')).status, 401);
  assert.equal((await (await send('/session')).json()).account, null);
});

test('the slider check finishes the same sign-in, and an expired attempt is refused', async t => {
  const send = await routes(t, () => ({}));
  await send.signIn('OWN01', 'slider');
  const browser = send.signIns.browsers.at(-1);
  assert.equal((await send('/session/viewer/frame')).status, 200);
  browser.signedIn = true;
  const status = await (await send('/session/status')).json();
  assert.equal(status.signedIn, true);
  assert.equal(status.account.sitcLoginId, 'OWN01');
  assert.equal((await send('/session/status')).status, 409, 'The finished attempt cannot be reused.');
});

test('remembering customer sign-in sets a bounded HttpOnly cookie and sign-out revokes it', async t => {
  const send = await routes(t, () => ({}));
  const cookie = response => response.headers.getSetCookie().find(header => header.startsWith('sitc_site_session='));
  const once = await send('/session', { method: 'POST', body: { loginId: 'OWN01', password: 'right', remember: false, intent: 'register', region: 'TH' } });
  assert.equal(once.status, 200);
  assert.match(cookie(once), /Path=\/api\/ebooking; HttpOnly; SameSite=Strict$/);

  const challenge = await send('/session', { method: 'POST', body: { loginId: 'OWN01', password: 'slider', remember: true } });
  assert.equal((await challenge.json()).verification, true);
  assert.equal(cookie(challenge), undefined, 'A challenge may not set a signed-in cookie.');
  send.signIns.browsers.at(-1).signedIn = true;
  const verified = await send('/session/status');
  assert.equal((await verified.json()).signedIn, true);
  assert.match(cookie(verified), /HttpOnly; SameSite=Strict; Max-Age=43200$/);
  const previous = send.jar.get('sitc_site_session');

  const signOut = await send('/session', { method: 'DELETE' });
  assert.match(cookie(signOut), /^sitc_site_session=; .*Max-Age=0$/);
  send.jar.set('sitc_site_session', previous);
  assert.equal((await (await send('/session')).json()).account, null);
});

test('e-booking routes keep bookings, details and booking steps on the signed-in account', async t => {
  const calls = [];
  const send = await routes(t, id => ({
    async status() { return { open: true, signedIn: true }; },
    async bookings(input) { calls.push(['bookings', id, input]); return { page: 1, pageSize: 20, total: 1, bookings: [{ id: '42', bookingNo: 'BKSIT0001' }] }; },
    async bookingDetail(input) { calls.push(['detail', id, input]); return { detail: { id: input.id, bookingNo: 'BKSIT0001' } }; },
    async search(input) { calls.push(['search', id, input]); return { sailings: [] }; },
    async submit(input) { calls.push(['submit', id, input]); return { status: 'submitted' }; },
  }));
  assert.deepEqual(await (await send('')).json(), { enabled: true, regions: ['TH', 'ID', 'MY'] });
  assert.equal((await send('/session', { method: 'POST', body: { loginId: 'TEST01', password: 'right' }, site: 'https://other.example.test' })).status, 403);
  const { account } = await send.signIn('TEST01');

  const list = await (await send(`/accounts/${account.id}/bookings`, { method: 'POST', body: { page: 1 } })).json();
  assert.equal(list.bookings[0].bookingNo, 'BKSIT0001');
  assert.equal((await (await send(`/accounts/${account.id}/bookings/42`)).json()).detail.id, '42');
  assert.equal((await (await send(`/accounts/${account.id}/status`)).json()).account.lastSignedInAt !== null, true);

  await send(`/accounts/${account.id}/assistant/search`, { method: 'POST', body: { origin: 'THLCH', destination: 'CNSHA', region: 'MY' } });
  assert.equal(calls.at(-1)[2].region, 'TH', 'The bound region cannot be switched by the request.');
  assert.equal((await send(`/accounts/${account.id}/assistant/submit`, { method: 'POST', body: { id: 'x' } })).status, 422);
  assert.equal((await send(`/accounts/${account.id}/assistant/submit`, { method: 'POST', body: { id: 'x', confirmed: true } })).status, 200);

  const edited = await send(`/accounts/${account.id}`, { method: 'PATCH', body: { region: 'ID', revision: account.revision } });
  assert.equal((await edited.json()).account.region, 'ID');
  assert.equal((await send(`/accounts/${account.id}`, { method: 'PATCH', body: { region: 'MY', revision: account.revision } })).status, 409);
  assert.ok(calls.every(([, id]) => id === account.id));
});

test('a customer sees only the SITC account signed in with, never another one', async t => {
  const created = [];
  const send = await routes(t, (id, extra) => {
    created.push(extra);
    return { async bookings() { return { page: 1, pageSize: 20, total: 0, bookings: [] }; } };
  });
  const { account: other } = await send.signIn('OTHER01');
  await send('/session', { method: 'DELETE' });
  const { account } = await send.signIn('OWN01');
  assert.equal((await send(`/accounts/${other.id}/bookings`, { method: 'POST', body: {} })).status, 404);
  assert.equal((await send('/accounts/33333333-3333-4333-8333-333333333333/bookings', { method: 'POST', body: {} })).status, 404);
  await send(`/accounts/${account.id}/bookings`, { method: 'POST', body: {} });
  assert.deepEqual(created, [{ ownerId: 'sitc:OWN01', loginId: 'OWN01' }], 'The browser only accepts the signed-in SITC user.');
});

test('a SITC account bound earlier moves to the customer who signs in with it', async t => {
  const store = await memoryStore(t);
  const old = await store.create('preview', { sitcLoginId: 'OWN01', region: 'MY' });
  const claimed = await store.claim('sitc:OWN01', 'own01');
  assert.equal(claimed.id, old.id);
  assert.equal(claimed.region, 'MY');
  assert.deepEqual(await store.list('preview'), []);
  assert.equal((await store.claim('sitc:NEW01', 'NEW01')).sitcLoginId, 'NEW01');
});

test('production does not expose e-booking sessions', async t => {
  const server = createIlogServer({ preview: false, publicOrigin: 'https://app.example.test',
    ebooking: { store: { list: () => assert.fail('store used') }, sessions: {} } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/ebooking`;
  const headers = { origin: 'https://app.example.test' };
  assert.deepEqual(await (await fetch(base, { headers })).json(), { enabled: false, regions: ['TH', 'ID', 'MY'] });
  assert.equal((await fetch(`${base}/accounts`, { headers })).status, 404);
});

async function carrierPage(fetchImpl) {
  const page = 'https://ebusiness.sitcline.com/#/bookingSpace/bookingSpaceMy';
  const sandbox = vm.createContext({ URL, URLSearchParams, AbortSignal,
    location: { href: page, origin: new URL(page).origin },
    document: { cookie: 'Booking-Token=fixture', querySelectorAll() { return []; } }, fetch: fetchImpl });
  for (const file of runtimeFiles) {
    vm.runInContext(await readFile(new URL(`../server/vendor/sitc-assistant/${file}`, import.meta.url), 'utf8'), sandbox, { filename: file });
  }
  return sandbox.SitcMyBooking;
}

test('reads the SITC booking list and booking detail through read-only requests', async () => {
  const requests = [];
  const reader = await carrierPage(async (path, init = {}) => {
    requests.push({ path, method: init.method || 'GET', body: init.body && JSON.parse(init.body) });
    if (path.endsWith('/searhBookingHeadWebComHistory')) {
      return { ok: true, json: async () => ({ success: true, data: { totalRecord: 21, records: [{
        bookingHeadWebComId: 42, bkNo: 'BKSIT0001', blNo: 'SITTH0001', status: '4', vesselName: 'SITC TEST', voyageNo: '2601', voyageLeg: 'N',
        pol: 'THLCH', pod: 'CNSHA', etdLatest: '2027-01-02', crnt: '2*40HQ', createTime: '2026-12-01 10:00',
      }] } }) };
    }
    if (path.includes('/loadBookingHeadWebInitProps/42')) {
      return { ok: true, json: async () => ({ success: true, data: {
        bookingHeadWebComId: 42, bkNo: 'BKSIT0001', blNo: 'SITTH0001', status: '1', vesselName: 'SITC TEST', voyageNo: '2601', voyageLeg: 'N',
        pol: 'THLCH', pod: 'CNSHA', etd: '2027-01-02', paidType: '0', cargoDesc: 'FURNITURE', cargoGrossWeight: '12000', docCommodity: 'FURNITURE',
        webBkPreContainerComs: [{ containerType: '40HQ', quantity: 2 }], webBkContainerComs: [],
        webBkCustomerComs: [{ customerType: 0, webBkCusCatalogComs: [{ sequence: 1, catalogContent: 'TEST SHIPPER CO' }] }],
        webBkRoutingComs: [{ tripNumber: 1, vesselName: 'SITC TEST', voyageNo: '2601', voyageLeg: 'N', portFrom: 'THLCH', portTo: 'CNSHA' }],
      } }) };
    }
    return { ok: false };
  });
  const list = await reader.listBookings({ page: 2, pageSize: 20, bookingNo: 'bksit', etdFrom: '', etdTo: 'bad' });
  assert.equal(list.ok, true, list.error);
  assert.equal(list.total, 21);
  assert.deepEqual({ ...list.bookings[0] }, {
    id: '42', bookingNo: 'BKSIT0001', billNo: 'SITTH0001', status: 'BKG LOCKED', vessel: 'SITC TEST', voyage: '2601N', lane: '',
    pol: 'THLCH', pod: 'CNSHA', del: '', etd: '2027-01-02', originalEtd: '', containers: '2*40HQ', remark: '', createdAt: '2026-12-01 10:00',
  });
  assert.equal(requests[0].method, 'POST');
  assert.equal(requests[0].body.currentPage, 2);
  assert.equal(requests[0].body.bkNo, 'BKSIT');
  assert.equal(requests[0].body.etdTo, '');

  const detail = await reader.readBookingDetail({ id: '42' });
  assert.equal(detail.ok, true, detail.error);
  assert.equal(detail.detail.status, 'ACCEPTED');
  assert.equal(detail.detail.shipment.paymentTerm, 'PP');
  assert.equal(detail.detail.parties.shipper.name, 'TEST SHIPPER CO');
  assert.equal(detail.detail.containers[0].type, '40HQ');
  assert.equal(detail.detail.routing[0].voyage, '2601N');
  assert.ok(requests.slice(1).every(request => request.method === 'GET'));

  assert.equal((await reader.readBookingDetail({ id: '../1' })).ok, false);
  const signedOut = await (await carrierPage(async () => ({ ok: false }))).listBookings({});
  assert.equal(signedOut.code, 'SITC_READ_FAILED');
});

test('filters bookings by the ETD the list shows, on every SITC page', async () => {
  // SITC's own date filter leaves out bookings whose latest ETD is inside the range, so it is never asked to filter.
  const booking = (id, etdLatest, planned = '2026-11-30 08:48:00.0') => ({ bookingHeadWebComId: id, bkNo: 'BKSIT' + id, status: '4',
    etdLatest, latestEtdPol: planned });
  const records = Array.from({ length: 130 }, (_, index) => booking(index + 1, index % 10 ? '2026-10-05' : '2026-12-08'));
  records[1] = booking(2, '2026-12-01');
  records[2] = booking(3, '2026-12-15');
  records[3] = booking(4, '2026-12-16');
  records[4] = booking(5, '', '2026-12-10 07:00:00.0');
  records[5] = booking(6, '', '');
  records[128] = booking(129, '2026/12/02');
  let requests = [], reply = body => ({ totalRecord: records.length, records: records.slice((body.currentPage - 1) * body.pageSize, body.currentPage * body.pageSize) });
  const reader = await carrierPage(async (path, init) => {
    const body = JSON.parse(init.body);
    requests.push(body);
    const data = reply(body);
    return { ok: Boolean(data), json: async () => ({ success: true, data }) };
  });
  const read = async input => { requests = []; return reader.listBookings({ pageSize: 10, ...input }); };
  const ids = list => Array.from(list.bookings, item => Number(item.id));

  const first = await read({ etdFrom: '2026-12-01', etdTo: '2026-12-15', bookingNo: 'bksit' });
  assert.equal(first.ok, true, first.error);
  assert.equal(first.total, 17);
  assert.deepEqual(ids(first), [1, 2, 3, 5, 11, 21, 31, 41, 51, 61]);
  assert.equal(first.bookings[3].etd, '2026-12-10 07:00:00.0');
  assert.deepEqual(requests.map(body => [body.currentPage, body.pageSize, body.etd, body.etdTo, body.bkNo]),
    [[1, 100, '', '', 'BKSIT'], [2, 100, '', '', 'BKSIT']]);
  const second = await read({ etdFrom: '2026-12-01', etdTo: '2026-12-15', page: 2 });
  assert.deepEqual([second.page, second.total, ids(second)], [2, 17, [71, 81, 91, 101, 111, 121, 129]]);
  assert.deepEqual(ids(await read({ etdFrom: '2026-12-15' })), [3, 4]);
  assert.equal((await read({ etdTo: '2026-10-05' })).total, 111);
  assert.equal((await read({ etdFrom: '2027-01-01' })).total, 0);

  // A list that could not be read completely is reported, never shown as the whole result.
  const all = reply;
  reply = body => body.currentPage === 1 ? all(body) : null;
  assert.equal((await read({ etdFrom: '2026-12-01' })).code, 'SITC_READ_FAILED');
  reply = body => ({ totalRecord: 130, records: body.currentPage === 1 ? records.slice(0, 100) : [] });
  assert.match((await read({ etdFrom: '2026-12-01' })).error, /分页数据不完整/);
  reply = () => ({ totalRecord: 6001, records: records.slice(0, 100) });
  assert.match((await read({ etdFrom: '2026-12-01' })).error, /最多读取 6000 票/);
  assert.equal(requests.length, 1);
});

test('keeps an account sign-in encrypted and only for its own account', async t => {
  const db = await openIlogStore({ dataDir: 'memory://', encryptionKey: randomBytes(32) });
  t.after(() => db.close());
  const store = createEbookingStore(db.query, { encryptionKey: randomBytes(32) });
  const first = await store.create(owner, { sitcLoginId: 'TEST01', region: 'TH' });
  const second = await store.create('second-owner', { sitcLoginId: 'TEST02', region: 'TH' });
  const session = { cookies: [{ name: 'Booking-Token', value: 'fixture-token', domain: 'ebusiness.sitcline.com', path: '/' }], origins: [] };
  await store.saveSession(owner, first.id, session);
  assert.deepEqual(await store.loadSession(owner, first.id), session);
  assert.equal(await store.loadSession('second-owner', second.id), null);
  const { rows } = await db.query('SELECT session_envelope FROM sitc_private.ebooking_accounts WHERE id = $1', [first.id]);
  assert.equal(rows[0].session_envelope.includes('fixture-token'), false);
  assert.equal((await store.get(owner, first.id)).sessionSaved, true);
  await store.clearSession(owner, first.id);
  assert.equal(await store.loadSession(owner, first.id), null);
});

test('reads a pasted single booking whole and writes SITC package and container codes', async () => {
  const { importAssistantMaterials } = await import('../server/assistant-materials.mjs');
  const { document } = await importAssistantMaterials({ region: 'TH', customerText: [
    'SHIPPER: SAMPLE SHIPPER CO LTD', '99 SAMPLE ROAD, CHONBURI', 'CONSIGNEE: SAMPLE CONSIGNEE CO LTD',
    'POL: LAEM CHABANG', 'POD: SHANGHAI', 'COMMODITY: FURNITURE', 'No. of Packages: 120', 'Package Type: CARTONS',
    'GROSS WEIGHT: 12500', 'CONTAINER: 1 X 40HQ',
  ].join('\n') });
  assert.equal(document.fields.shipper, 'SAMPLE SHIPPER CO LTD\n99 SAMPLE ROAD, CHONBURI');
  assert.equal(document.fields.consignee, 'SAMPLE CONSIGNEE CO LTD');
  assert.equal(document.fields.packageType, 'CTNS');
  assert.deepEqual(document.containers.map(({ type, quantity }) => ({ type, quantity })), [{ type: '40HC', quantity: '1' }]);
});

test('booking templates are no longer offered', async t => {
  const send = await routes(t, () => ({}));
  assert.equal((await send('/templates')).status, 404);
  assert.equal((await send('/templates', { method: 'POST', body: { name: 'ABC', region: 'TH', customerText: 'x' } })).status, 404);
});

test('booking through the shared local assistant needs a signed-in customer and then uses that account instead', async t => {
  const store = await memoryStore(t);
  const dataDir = await mkdtemp(join(tmpdir(), 'ebooking-gate-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const auth = createEbookingAuth({ dataDir, createBrowser: signInBrowser([]), sessionStore: store });
  const shared = { async search() { assert.fail('The shared browser is not used for customer bookings.'); } };
  const sessions = { get: () => ({}), has: () => false, async reset() {}, async remove() {} };
  const server = createIlogServer({ preview: true, assistantBrowser: shared, ebooking: { store, sessions, auth } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (path, cookie) => fetch(`${origin}${path}`, { method: 'POST',
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify({ loginId: 'OWN01', password: 'right', intent: 'register', region: 'TH' }) });
  assert.equal((await (await fetch(`${origin}/api/sitc/assistant`, { headers: { origin } })).json()).enabled, true);
  const signedOut = await post('/api/sitc/assistant/search');
  assert.equal(signedOut.status, 401);
  assert.equal((await signedOut.json()).code, 'sign-in-required');
  const signIn = await post('/api/ebooking/session');
  const cookie = signIn.headers.getSetCookie().map(header => header.split(';')[0]).join('; ');
  assert.equal((await post('/api/sitc/assistant/search', cookie)).status, 403);
});
