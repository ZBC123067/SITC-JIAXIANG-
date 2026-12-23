import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { companyClients } from '../server/ilog-connection.mjs';
import IlogAccount from '../server/vendor/ilog-account.cjs';

test('iLog checks each account at its own branch without cookies or redirects', async () => {
  const password = ' +a&b=中%#? ';
  for (const [target, branch] of Object.entries({ hk: 'jiy', th: 'th', id: 'jiy', my: 'jiy' })) {
    let request;
    const result = await IlogAccount.verify(target, '  test+user  ', password, async (url, options) => {
      request = { url, ...options };
      return target === 'th' ? Response.json({ success: true, result: 9876 })
        : new Response("{success:true,result:' OP_1.test-2 '}");
    });
    assert.equal(request.url, 'https://sea.sitc.com/ilog/desktop/' + branch + '/SysLogin');
    assert.equal(request.method, 'POST');
    assert.equal(request.credentials, 'omit');
    assert.equal(request.redirect, 'error');
    assert.equal(request.cache, 'no-store');
    assert.ok(request.signal instanceof AbortSignal);
    const headers = new Headers(request.headers);
    assert.equal(headers.has('cookie'), false);
    assert.equal(headers.get('x-requested-with'), 'XMLHttpRequest');
    assert.match(headers.get('content-type'), /^application\/x-www-form-urlencoded/);
    assert.deepEqual(Object.fromEntries(new URLSearchParams(request.body)), {
      adminUserName: 'test+user', adminUserPassword: password, language: 'cn',
    });
    assert.deepEqual(result, { target, account: 'test+user', id: target === 'th' ? '9876' : 'OP_1.test-2' });
  }
});

test('unknown branches and missing credentials are rejected before contacting iLog', async () => {
  let calls = 0;
  const fetcher = async () => { calls++; return new Response(''); };
  for (const target of ['xx', 'constructor', '__proto__']) {
    await assert.rejects(IlogAccount.verify(target, 'user', 'password', fetcher), /有效的 iLog 公司/);
  }
  await assert.rejects(IlogAccount.verify('hk', '  ', 'password', fetcher), /账号和密码/);
  await assert.rejects(IlogAccount.verify('hk', 'user', '', fetcher), /账号和密码/);
  assert.equal(calls, 0);
});

test('login failures distinguish credentials, challenges, upstream changes and network errors without echoes', async () => {
  for (const [code, fetcher] of [
    ['BAD_CREDENTIALS', async () => new Response("{success:false,result:'test-user test-password'}")],
    ['CHALLENGE', async () => Response.json({ success: false, msg: '请输入验证码' })],
    ['CHALLENGE', async () => new Response('<html>OTP required</html>')],
    ['CHANGED', async () => new Response('<html>login</html>')],
    ['CHANGED', async () => Response.json({ success: 'true', result: 'user-id' })],
    ['NETWORK', async () => new Response('test-password', { status: 502 })],
    ['NETWORK', async () => { throw new TypeError('test-password'); }],
  ]) {
    await assert.rejects(IlogAccount.verify('hk', 'test-user', 'test-password', fetcher), error => {
      assert.equal(error.code, code);
      assert.doesNotMatch(error.message, /test-user|test-password/);
      return true;
    });
  }
});

test('a successful login still requires a valid operator ID distinct from the password', async () => {
  for (const result of [undefined, null, '', {}, 'not an id', 'x'.repeat(129), 'test-password', 1.5]) {
    const fetcher = async () => Response.json({ success: true, result });
    await assert.rejects(IlogAccount.verify('my', 'user', ' test-password ', fetcher), { code: 'CHANGED' });
  }
});

test('iLog login enforces the 64 KiB response limit across chunks in bytes', async () => {
  const reply = JSON.stringify({ success: true, result: 'valid-id', note: '中' });
  const padded = Buffer.from(reply + ' '.repeat(65536 - Buffer.byteLength(reply)));
  const verify = fetcher => IlogAccount.verify('id', 'user', 'password', fetcher);
  assert.equal((await verify(async () => new Response(padded))).id, 'valid-id');
  const oversized = new ReadableStream({
    start(controller) {
      controller.enqueue(padded);
      controller.enqueue(Buffer.from(' '));
      controller.close();
    },
  });
  await assert.rejects(verify(async () => new Response(oversized)), { code: 'CHANGED' });
});

test('company clients prefer regional settings, then shared local settings outside Hong Kong, then defaults', async t => {
  const file = join(tmpdir(), 'ilog-test-' + randomUUID() + '.cjs');
  await writeFile(file, "exports.clientFor = target => ({ clientId: target, clientSecret: 'mock' });", { flag: 'wx' });
  t.after(() => unlink(file));
  const env = { ILOG_API_DEFAULTS_FILE: file };
  assert.equal(companyClients(env).MY.clientId, 'my');
  const clients = companyClients({
    ...env, ILOG_LOCAL_CLIENT_ID: ' local ', ILOG_LOCAL_CLIENT_SECRET: ' local-secret ',
    ILOG_ID_CLIENT_ID: 'indonesia', ILOG_ID_CLIENT_SECRET: 'id-secret',
  });
  assert.deepEqual(clients.HK, { clientId: 'hk', clientSecret: 'mock' });
  assert.deepEqual(clients.TH, { clientId: 'local', clientSecret: ' local-secret ' });
  assert.deepEqual(clients.MY, clients.TH);
  assert.deepEqual(clients.ID, { clientId: 'indonesia', clientSecret: 'id-secret' });
});

test('company clients never fill a partial configuration from another source', () => {
  const local = { ILOG_LOCAL_CLIENT_ID: 'local', ILOG_LOCAL_CLIENT_SECRET: 'local-secret' };
  assert.equal(companyClients(local).HK, undefined);
  assert.equal(companyClients(local).SH, undefined);
  assert.equal(companyClients({ ...local, ILOG_SH_CLIENT_ID: 'sh', ILOG_SH_CLIENT_SECRET: 'mock' }).SH.clientId, 'sh');
  assert.throws(() => companyClients({ ...local, ILOG_SH_CLIENT_ID: 'local', ILOG_SH_CLIENT_SECRET: 'mock' }), /上海专用/);
  assert.throws(() => companyClients({ ...local, ILOG_SH_CLIENT_ID: 'sh' }), /ILOG_SH_CLIENT_SECRET/);
  assert.throws(() => companyClients({ ...local, ILOG_MY_CLIENT_ID: 'my' }), /ILOG_MY_CLIENT_SECRET/);
  assert.throws(() => companyClients({ ILOG_HK_CLIENT_SECRET: 'mock' }), /ILOG_HK_CLIENT_ID/);
  assert.throws(() => companyClients({ ...local, ILOG_LOCAL_CLIENT_SECRET: ' ' }), /ILOG_LOCAL_CLIENT_SECRET/);
});
