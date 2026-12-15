import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { createIlogServer } from '../server/index.mjs';
import { createEbookingStore } from '../server/ebooking-store.mjs';
import { openIlogStore } from '../server/ilog-store.mjs';
import { companyClients } from '../server/ilog-connection.mjs';

const origin = 'https://test.example.org';
const auth = { authorization: 'Bearer admin-session' };
const login = { account: '  user.test  ', password: ' secret+for-login ' };
const apiClient = { clientId: 'test-local', clientSecret: 'company-secret' };

async function serve(t, options, identityHeaders) {
  const server = createIlogServer({ publicOrigin: origin, supabaseUrl: origin, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const path = 'http://127.0.0.1:' + server.address().port + '/api/ilog/connections';
  return async (suffix = '', body, status = 200, method = body ? 'POST' : 'GET', headers = auth) => {
    const response = await fetch(path + suffix, {
      headers: { 'content-type': 'application/json', ...identityHeaders, ...headers }, method, body: body && JSON.stringify(body),
    });
    const result = await response.text();
    assert.equal(response.status, status, result);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(result, /secret\+for-login|company-secret|provider-token|private-cookie|secret_envelope|test-local/);
    return JSON.parse(result);
  };
}

test('admin account login verifies both identities, preserves previous settings on failure and never stores a web password', async t => {
  const store = await openIlogStore({ dataDir: 'memory://', encryptionKey: randomBytes(32) });
  t.after(() => store.close());
  const ilogClients = companyClients({ ILOG_LOCAL_CLIENT_ID: apiClient.clientId, ILOG_LOCAL_CLIENT_SECRET: apiClient.clientSecret });
  const owner = 'a688e31b-1a2b-4b0f-8c15-de00535591df';
  const account = await createEbookingStore(store.query).create(owner, { sitcLoginId: 'TH.TEST', region: 'TH' });
  const scoped = store.forAccount(account.id, ['TH', 'HK']);
  let userId = owner;
  const calls = [];
  let offices = ['TH-TEST'];
  let readAccess = true;
  let scopes = ['booking:write'];
  let reply = "{success:true,result:'OP-01'}";
  let expectedClient = apiClient;
  const request = await serve(t, {
    store, preview: false, ilogClients,
    requestProvider: async (url, init) => {
      if (url === origin + '/rest/v1/rpc/is_admin') return Response.json(init.headers.authorization === auth.authorization);
      if (url === origin + '/auth/v1/user') return Response.json({ id: userId });
      const { pathname, hostname } = new URL(url);
      calls.push(pathname);
      assert.equal(init.credentials, 'omit');
      assert.equal(init.redirect, 'error');
      assert.equal(init.cache, 'no-store');
      if (hostname === 'sea.sitc.com') {
        const data = new URLSearchParams(init.body);
        assert.equal(data.get('adminUserPassword'), login.password);
        return new Response(reply, { headers: { 'set-cookie': 'sid=private-cookie' } });
      }
      assert.equal(hostname, 'logistics.sitc.com');
      if (pathname.endsWith('/auth/login')) {
        assert.deepEqual(JSON.parse(init.body), expectedClient);
        return Response.json({ code: '0', data: { officeIds: offices, token: 'provider-token', scopes } });
      }
      assert.equal(init.method, 'GET');
      assert.equal(init.headers.Authorization, 'Bearer provider-token');
      assert.equal(pathname, '/mcpapi/api/v1/bookings');
      if (!readAccess) return new Response('provider-token', { status: 403 });
      return Response.json({ code: '0', data: { items: [], totalCount: 0, hasMore: false } });
    },
  }, { 'X-Ebooking-Account': account.id });

  await request('/TH/connect', login, 401, 'POST', {});
  await request('/TH/connect', login, 403, 'POST', { authorization: 'Bearer member' });
  await request('/TH/connect', login, 403, 'POST', { ...auth, origin: 'https://outside.example.org' });
  await request('/XX/connect', login, 404);
  userId = '6a46359b-8107-4a16-b241-8f84e18da613';
  await request('', undefined, 403);
  userId = owner;
  await request('/ID/connect', login, 403);
  await request('/HK/connect', login, 409);
  for (const value of [{ operator: 'FORGED' }, { officeId: 'OTHER' }, { clientId: 'untrusted' }, { preview: true }]) {
    await request('/TH/connect', { ...login, ...value }, 422);
  }
  const invalid = await request('/HK/connect', { password: ' ', account: 5, department: 'abcdef' }, 422);
  assert.deepEqual(Object.keys(invalid.errors).sort(), ['account', 'department', 'password']);
  assert.deepEqual(calls, []);

  const department = '0123456789abcdefabcd';
  const { connection } = await request('/TH/connect', { ...login, sales: 'Test Name', department });
  assert.deepEqual(calls, ['/ilog/desktop/th/SysLogin', '/mcpapi/api/v1/auth/login', '/mcpapi/api/v1/bookings']);
  assert.equal(connection.account, 'user.test');
  assert.equal(connection.operator, 'OP-01');
  assert.equal(connection.officeId, 'TH-TEST');
  assert.equal(connection.businessType, 'OZB');
  assert.equal(connection.department, department);
  assert.equal(connection.canWrite, true);
  assert.equal(connection.enabled, true);
  assert.equal(connection.verification, 'verified');
  assert.match(connection.revision, /^[1-9]\d*$/);
  assert.equal((await scoped.getCredentials('TH')).clientSecret, apiClient.clientSecret);
  const raw = await store.query('SELECT * FROM sitc_private.ilog_connections');
  assert.doesNotMatch(JSON.stringify(raw.rows, (key, value) => typeof value === 'bigint' ? String(value) : value),
    /secret\+for-login|company-secret|provider-token|private-cookie/);

  const change = { ...login, account: 'next', revision: connection.revision };
  reply = "{success:false,msg:'secret+for-login'}";
  assert.equal((await request('/TH/connect', change, 422)).code, 'BAD_CREDENTIALS');
  reply = '<html>captcha</html>';
  assert.equal((await request('/TH/connect', change, 422)).code, 'CHALLENGE');
  reply = "{success:true,result:'OP-02'}";
  for (const bad of [[], ['TH-TEST', 'OTHER'], ['OTHER']]) {
    offices = bad;
    await request('/TH/connect', change, bad.length === 1 ? 409 : 422);
    assert.equal(calls.at(-1), '/mcpapi/api/v1/auth/login');
  }
  offices = ['TH-TEST'];
  readAccess = false;
  await request('/TH/connect', change, 422);
  assert.deepEqual((await request()).connections, [connection]);
  const beforeSettings = calls.length;
  await request('/TH', { revision: connection.revision, account: 'other' }, 422, 'PATCH');
  const updated = (await request('/TH', { revision: connection.revision, enabled: false, businessType: 'SOC' }, 200, 'PATCH')).connection;
  assert.equal(updated.enabled, false);
  assert.equal(updated.operator, 'OP-01');
  assert.equal(updated.department, department);
  assert.equal(updated.verifiedAt, connection.verifiedAt);
  await request('/TH/connect', change, 409);
  await request('/TH', { revision: connection.revision, enabled: true }, 409, 'PATCH');
  assert.equal(calls.length, beforeSettings);

  readAccess = true;
  scopes = ['booking:read'];
  const switched = (await request('/TH/connect', { ...change, revision: updated.revision, enabled: true })).connection;
  assert.equal(switched.operator, 'OP-02');
  assert.equal(switched.sales, '');
  assert.equal(switched.department, '');
  assert.equal(switched.canWrite, false);
  scopes = undefined;
  assert.equal((await request('/TH/test', {})).connection.canWrite, null);
  assert.equal(calls.at(-2), '/mcpapi/api/v1/auth/login');

  const legacy = { officeId: 'HK-TEST', clientId: 'custom-id', clientSecret: 'custom-secret',
    enabled: true, operator: 'OLD', businessType: 'OFC' };
  await store.save('HK', legacy);
  assert.deepEqual((await request()).connections.map(item => item.region), ['TH']);
  expectedClient = { clientId: legacy.clientId, clientSecret: legacy.clientSecret };
  offices = [legacy.officeId];
  const migrated = (await request('/HK/connect', login)).connection;
  assert.equal(migrated.operator, 'OP-02');
  assert.equal(migrated.businessType, 'OFC');
  assert.equal(migrated.clientId, undefined);
  assert.equal((await scoped.getCredentials('HK')).clientSecret, expectedClient.clientSecret);
  assert.equal((await store.getCredentials('HK')).operator, 'OLD');
  await request('/HK', legacy, 409, 'PUT');
});

test('preview stores an unverified draft, rejects password input and never contacts a provider', async t => {
  const store = await openIlogStore({ dataDir: 'memory://', encryptionKey: randomBytes(32) });
  t.after(() => store.close());
  const accounts = createEbookingStore(store.query);
  const session = { owner: 'sitc:my.test', loginId: 'MY.TEST' };
  const account = await accounts.create(session.owner, { sitcLoginId: session.loginId, region: 'MY' });
  const token = randomBytes(32).toString('base64url');
  const request = await serve(t, {
    store, preview: true, requestProvider: () => assert.fail('Unexpected remote call'),
    ebooking: { store: accounts, auth: { current: value => value === token ? session : null } },
  }, { 'X-Ebooking-Account': account.id, cookie: 'sitc_site_session=' + token });
  await request('/MY/connect', login, 422);
  const { connection } = await request('/MY/connect', { account: 'example.user' });
  assert.equal(connection.account, 'example.user');
  assert.equal(connection.verification, 'untested');
  assert.equal(connection.businessType, 'OFC');
  assert.equal(connection.officeId, '');
  assert.equal(connection.operator, '');
  assert.deepEqual((await request()).connections, [connection]);
  await request('/MY/test', {}, 409);
});
