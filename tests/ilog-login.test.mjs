import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createIlogSessions, receiveWith } from '../server/ilog-api.mjs';
import { openIlogStore } from '../server/ilog-store.mjs';
import IlogApi from '../server/vendor/ilog-api-client.cjs';

const day = 86400000;
const credentials = { clientId: 'mock-id', clientSecret: 'mock-secret', officeId: 'HK1', operator: 'OP', account: 'demo' };
const jwt = claims => 'test.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.sig';
const ok = data => Response.json({ code: '0', data });
const expired = () => Response.json({ code: 'ILG_401' });
const empty = () => ok({ items: [], totalCount: 0, hasMore: false });

function fixture({ issue, request, vault } = {}) {
  let now = Math.ceil(Date.now() / 1000) * 1000;
  const calls = [];
  const sessions = createIlogSessions(vault);
  const send = receiveWith(async (url, init) => {
    const path = new URL(url).pathname.split('/v1')[1];
    calls.push({ path, token: init.headers.Authorization });
    if (path === '/auth/login') return ok({ token: 'mock-token-' + calls.length, officeIds: ['HK1'], ...await issue?.(now) });
    return request ? request(path, init) : empty();
  });
  const client = ({ owner = 'A', authorization = 'Bearer first', manager = sessions, change, cachedOnly } = {}) =>
    IlogApi.createClient({ send, now: () => now, cachedOnly, loginScope: manager.get(owner, authorization),
      credentials: () => ({ ...credentials, ...change }) });
  return { client, calls, sessions, advance(ms) { now += ms; },
    logins: () => calls.filter(call => call.path === '/auth/login').length };
}

test('the earliest of expiresIn, JWT exp and 24 hours is honored to the last millisecond', async () => {
  for (const [expiresIn, jwtSeconds, ttl] of [
    [undefined, undefined, day], ['', undefined, day], [172800, undefined, day],
    [undefined, 7200, 7200000], [86400, 3600, 3600000], ['2', 3600, 2000],
  ]) {
    const { client, advance, logins } = fixture({ issue: now => ({ expiresIn,
      ...(jwtSeconds ? { token: jwt({ exp: now / 1000 + jwtSeconds }) } : {}) }) });
    await client().execute('hk');
    advance(ttl - 1);
    await client({ cachedOnly: true }).execute('hk');
    assert.equal(logins(), 1);
    advance(1);
    await assert.rejects(client({ cachedOnly: true }).execute('hk'), { code: 'ILOG_LOGIN_REQUIRED' });
    assert.equal(logins(), 1);
    await Promise.all([client().execute('hk'), client().execute('hk')]);
    assert.equal(logins(), 2);
  }
});

test('a malformed lifetime or already expired token never reaches a business operation', async () => {
  for (const reply of [{ expiresIn: 'bad' }, { expiresIn: 0 }, { expiresIn: 86400, token: jwt({ exp: 1 }) }]) {
    const { client, calls } = fixture({ issue: () => reply });
    await assert.rejects(client().execute('hk'), /已过期|有效期无效/);
    assert.equal(calls.length, 1);
  }
});

test('reading retries a 200 ILG_401 only once, while creation and SI submission are never replayed', async () => {
  for (const operation of ['read', 'create', 'submit']) {
    const { client, calls, logins } = fixture({ request: expired });
    const api = client();
    if (operation === 'read') await assert.rejects(api.execute('hk'));
    else {
      const session = await api.prepareSubmit('hk', 'HK1');
      if (operation === 'create') await assert.rejects(api.create({ ...session, createBody: '{}' }));
      else await assert.rejects(api.submit(session, 'BK1', 'JOB1', {}));
    }
    await assert.rejects(client({ cachedOnly: true }).execute('hk'), { code: 'ILOG_LOGIN_REQUIRED' });
    assert.equal(logins(), operation === 'read' ? 2 : 1);
    assert.equal(calls.length - logins(), operation === 'read' ? 2 : 1);
  }
});

test('the encrypted login survives a restart only for the original session, account, region and connection', async t => {
  const store = await openIlogStore({ dataDir: 'memory://', encryptionKey: randomBytes(32) });
  t.after(() => store.close());
  const { client, sessions, calls, logins, advance } = fixture({ vault: store.loginVault });
  const authorization = 'Bearer ' + jwt({ session_id: 'site-session', iat: 1 });
  await Promise.all([client({ authorization }).execute('hk'), client({ authorization }).execute('hk')]);
  assert.equal(logins(), 1);
  const sql = 'SELECT * FROM sitc_private.ilog_login_sessions';
  const [row] = (await store.query(sql)).rows;
  assert.ok(row.ciphertext);
  assert.doesNotMatch(JSON.stringify(row), /mock-token|mock-secret|site-session|mock-id|demo/);
  const fresh = { manager: createIlogSessions(store.loginVault), cachedOnly: true,
    authorization: 'Bearer ' + jwt({ session_id: 'site-session', iat: 2 }) };
  advance(day - 1);
  await client(fresh).execute('hk');
  assert.equal(calls.at(-1).token, 'Bearer mock-token-1');
  for (const change of [{ operator: 'OP2' }, { account: 'someone-else' }, { officeId: 'HK2' },
    { clientId: 'id2' }, { clientSecret: 'rotated' }]) {
    await assert.rejects(client({ ...fresh, change }).execute('hk'), { code: 'ILOG_LOGIN_REQUIRED' });
  }
  await assert.rejects(client({ ...fresh, owner: 'B' }).execute('hk'), { code: 'ILOG_LOGIN_REQUIRED' });
  await assert.rejects(client({ ...fresh, authorization: 'Bearer other' }).execute('hk'), { code: 'ILOG_LOGIN_REQUIRED' });
  await assert.rejects(client(fresh).execute('th'), { code: 'ILOG_LOGIN_REQUIRED' });
  advance(1);
  await assert.rejects(client(fresh).execute('hk'), { code: 'ILOG_LOGIN_REQUIRED' });
  assert.equal(logins(), 1);
  // Simulate the server clock reaching the same deadline. A scheduled read
  // removes the expired row without reserving another slot or issuing a token.
  await store.query("UPDATE sitc_private.ilog_login_sessions SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second'");
  await assert.rejects(client(fresh).execute('hk'), { code: 'ILOG_LOGIN_REQUIRED' });
  assert.equal((await store.query(sql)).rows.length, 0);
  await sessions.clear('A', authorization);
  assert.equal((await store.query(sql)).rows.length, 0);
});

test('sign-out removes the sealed token and prevents pending logins or prepared writes from restoring it', async t => {
  const store = await openIlogStore({ dataDir: 'memory://', encryptionKey: randomBytes(32) });
  t.after(() => store.close());
  const vault = store.loginVault;
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const pending = fixture({ vault, issue: () => { started.resolve(); return finish.promise; } });
  const active = pending.client().execute('hk');
  await started.promise;
  await createIlogSessions(vault).clear('A', 'Bearer first');
  finish.resolve();
  await assert.rejects(active, /切换或退出/);
  assert.equal(pending.calls.length, 1);

  const reading = Promise.withResolvers(), respond = Promise.withResolvers();
  const pendingRead = fixture({ vault, request: () => { reading.resolve(); return respond.promise; } });
  const read = pendingRead.client().execute('hk');
  await reading.promise;
  await createIlogSessions(vault).clear('A', 'Bearer first');
  respond.resolve(expired());
  await assert.rejects(read, /切换或退出/);
  assert.equal(pendingRead.logins(), 1);

  const { client, sessions, calls } = fixture({ vault });
  const api = client();
  const write = await api.prepareSubmit('hk', 'HK1');
  await sessions.clear('A', 'Bearer first');
  await assert.rejects(api.submit(write, 'BK1', 'JOB1', {}), /切换或退出/);
  await assert.rejects(api.execute('hk'), /切换或退出/);
  await assert.rejects(client({ cachedOnly: true }).execute('hk'), { code: 'ILOG_LOGIN_REQUIRED' });
  assert.equal(calls.length, 1);
});
