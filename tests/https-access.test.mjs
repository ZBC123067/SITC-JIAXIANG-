import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import test from 'node:test';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { createAccessServer, publicOrigin } from '../server/https-access.mjs';

const host = '203.0.113.42';
const origin = 'https://' + host;
const api = '/api/ebooking/session';

test('the HTTPS origin must be an exact origin supplied by the operator', () => {
  for (const value of [undefined, '', 'http://example.test', 'https://example.test/path',
    'https://example.test/?x=y', 'https://example.test#fragment', 'https://guest@example.test']) {
    assert.throws(() => publicOrigin(value), { code: 'HTTPS_ORIGIN' });
  }
  assert.equal(publicOrigin('https://site.example.test').origin, 'https://site.example.test');
});

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return server.address().port;
}

async function fixture(t, hostname = host, operators = []) {
  const origin = 'https://' + hostname;
  const forwarded = [];
  const upstreamPort = await listen(t, createServer((req, res) => {
    forwarded.push({ path: req.url, headers: req.headers });
    if (req.url === api && req.headers.cookie?.startsWith('sitc_site_session=test-')) {
      const id = req.headers.cookie.split('=test-')[1];
      if (id === 'offline') return res.writeHead(500).end();
      return res.writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ account: { id: 'a1', sitcLoginId: id } }));
    }
    if (req.url.startsWith('/admin')) {
      return res.writeHead(200, { 'Content-Type': 'text/html' })
        .end('<head></head><body><a href="./admin.html">后台</a></body>');
    }
    if (req.url.startsWith('/assets/mobile-v2.js') || req.url.startsWith('/assets/assistant-receipts.js')) {
      res.writeHead(200, { 'Content-Type': 'application/javascript' });
      return res.end(req.url.includes('mobile-v2')
        ? 'function init() { buildShell(); registerServiceWorker(); }'
        : 'if (item.locked && ids.carrierBookingNo) actions.append(button("View iLog queue"));');
    }
    if (/^\/api\/sitc\/(live\/)?network/.test(req.url)) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end('{"ok":true,"preview":true,"ports":["CNSHA"]}');
    }
    if (req.url === '/' || req.url === '/assets/app.js') {
      const file = req.url === '/' ? '<head></head><body>主页</body>' : 'window.loaded=true;';
      res.writeHead(200, { 'Content-Type': req.url === '/' ? 'text/html' : 'text/javascript',
        'Content-Length': Buffer.byteLength(file) });
      return res.end(file);
    }
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Set-Cookie': ['sitc_site_session=active; HttpOnly', 'sitc_login_attempt=; Max-Age=0'],
    });
    res.end('{"account":null}');
  }));
  const port = await listen(t, createAccessServer({ origin, upstreamPort, operators }));
  // Set the external Host explicitly while connecting only to the loopback listener.
  const send = (path, headers = {}, body) => new Promise((resolve, reject) => {
    const method = body === undefined ? 'GET' : 'POST';
    const req = request({ hostname: '127.0.0.1', port, path, method, headers: { host: hostname, ...headers } }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, raw, text: raw.toString() });
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(body);
  });
  return { send, forwarded, upstreamPort };
}

test('a fresh visitor sees the site, with no gateway login or cookie', async t => {
  const { send, forwarded } = await fixture(t);
  const page = await send('/');
  assert.equal(page.status, 200);
  assert.equal(page.headers['set-cookie'], undefined);
  assert.match(page.text, /sitc-public.*主页/);
  assert.doesNotMatch(page.text, /_access|访问码/);
  assert.equal((await send('/index.html')).status, 200);
  assert.equal((await send('/data/fallback-public.json')).status, 200);
  assert.equal((await send('/assets/config/quick-ports.json')).status, 200);
  assert.equal((await send('/api/sitc/live/network?compact=1')).status, 200);
  assert.equal((await send('/api/tracking/query', { origin }, '{}')).status, 200);
  assert.equal((await send('/api/sitc/assistant')).status, 200);
  assert.equal((await send(api)).status, 200);
  assert.equal(forwarded.length, 8);
});

test('public controls remain visible without publishing the private source workbook', async t => {
  const { send } = await fixture(t);
  const page = (await send('/')).text;
  assert.doesNotMatch(page, /display:\s*none\s*!important/);
  assert.match(page, /meta name="sitc-public"/);
  for (const path of ['/api/sitc/live/network?compact=1', '/api/sitc/network']) {
    const network = await send(path);
    assert.equal(network.status, 200);
    assert.deepEqual(JSON.parse(network.text), { ok: true, preview: false, ports: ['CNSHA'] });
  }
});

test('the SITC session is checked for every protected page, permission check and iLog operation', async t => {
  const { send, forwarded } = await fixture(t, host, ['DEMO-OP']);
  const signed = { cookie: 'sitc_site_session=test-DEMO-OP' };
  const wrong = { cookie: 'sitc_site_session=test-OTHER', 'x-ebooking-account': 'DEMO-OP' };
  const paths = ['/api/ebooking/operator', '/api/ebooking/admin.html',
    '/api/ebooking/admin-writebacks.html?embed=1', '/api/ebooking/ilog/connections',
    '/api/ebooking/ilog/writebacks', '/api/ebooking/ilog/fees'];
  for (const path of paths) {
    assert.equal((await send(path)).status, 401, path);
    assert.equal((await send(path, wrong)).status, 403, path);
    const reply = await send(path, signed);
    assert.equal(reply.status, 200, path);
    assert.match(reply.headers['cache-control'], /no-store/);
    if (path.includes('.html')) assert.match(reply.text, /<base href="\/">/);
    assert.equal((await send(path)).status, 401, path);
  }
  assert.equal((await send(paths[1], { cookie: 'sitc_site_session=test-offline' })).status, 503);
  for (const path of ['/admin.html', '/admin-writebacks.html', '/api/ilog/connections', '/api/rates/east-my',
    '/api/ebooking/ilog/other', '/api/agreements/lookup']) assert.equal((await send(path, signed)).status, 404, path);
  const write = '/api/ebooking/ilog/connections/TH/connect';
  assert.equal((await send(write, { ...wrong, origin }, '{}')).status, 403);
  assert.equal((await send(write, signed, '{}')).status, 403);
  assert.equal((await send(write, { ...signed, origin, 'x-ebooking-account': 'a1' }, '{}')).status, 200);
  assert.equal(forwarded.filter(req => req.path === write).length, 1);
  assert.equal(forwarded.at(-1).headers['x-ebooking-account'], 'a1');
  assert.equal(forwarded.at(-1).headers.cookie, signed.cookie);
});

test('local admin, unscoped assistant, source prices, offline cache and obsolete code routes stay private', async t => {
  const { send, forwarded } = await fixture(t);
  for (const path of ['/admin.html?mode=cloud', '/admin-ilog.html', '/admin-writebacks.html',
    '/api/ilog/connections', '/api/ebooking/ilog/writebacks', '/api/ebooking/ilog/fees',
    '/api/agreements', '/api/agreements/lookup', '/api/rates', '/api/rates/east-my',
    '/api/rates/east-my/template-xlsx', '/api/sitc/assistant/tasks', '/api/ebooking/session/',
    '/_access', '/_access/login', '/_access/logout', '/service-worker.js', '/server/index.mjs',
    '/.local-data/storage.key', '/.env', '/other']) {
    assert.equal((await send(path)).status, 404, path);
    assert.equal((await send(path, { origin }, '{}')).status, 404, path);
  }
  assert.equal((await send('/assets/app.js', { 'service-worker': 'script' })).status, 404);
  assert.equal((await send('/api/sitc/assistant', { origin }, '{}')).status, 404);
  assert.equal(forwarded.length, 0);
});

test('compress public files but leave account responses unchanged', async t => {
  const { send } = await fixture(t);
  const accept = { 'accept-encoding': 'gzip, deflate, br' };
  const page = await send('/', accept);
  assert.equal(page.headers['content-encoding'], 'br');
  assert.equal(page.headers['content-length'], undefined);
  assert.match(page.headers.vary, /Accept-Encoding/i);
  assert.match(brotliDecompressSync(page.raw).toString(), /sitc-public.*主页/);
  const script = await send('/assets/app.js', { 'accept-encoding': 'br;q=0, gzip' });
  assert.equal(script.headers['content-encoding'], 'gzip');
  assert.equal(gunzipSync(script.raw).toString(), 'window.loaded=true;');
  const plain = await send('/assets/app.js', { 'accept-encoding': 'gzip;q=0, br;q=0' });
  assert.equal(plain.text, 'window.loaded=true;');
  assert.equal((await send(api, accept)).headers['content-encoding'], undefined);
});

test('Funnel accepts a link to the home page but rejects foreign hosts and cross-site API calls', async t => {
  const name = 'funnel.example.test';
  const { send, forwarded } = await fixture(t, name);
  const landing = await send('/', { host: name + ':443', 'sec-fetch-mode': 'navigate', 'sec-fetch-site': 'cross-site' });
  assert.equal(landing.status, 200);
  assert.match(landing.text, /主页/);
  assert.equal((await send('/', { host: name + '.invalid' })).status, 403);
  assert.equal((await send('/', { host: '127.0.0.1:4174', 'x-forwarded-host': name })).status, 403);
  assert.equal((await send(api, { origin: 'https://elsewhere.invalid' }, '{}')).status, 403);
  assert.equal((await send(api, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await send(api, {}, '{}')).status, 403);
  assert.equal(forwarded.length, 1);
});

test('business login retains a rate limit independent of ordinary queries', async t => {
  const { send, forwarded } = await fixture(t);
  for (let n = 1; n <= 9; n++) {
    const attempt = await send(api, {
      origin, 'content-type': 'application/json',
      'x-forwarded-for': '192.0.2.' + n + ', 198.51.100.11',
    }, '{}');
    assert.equal(attempt.status, n <= 8 ? 200 : 429);
  }
  assert.equal(forwarded.length, 8);
  assert.equal((await send('/')).status, 200);
  assert.equal((await send(api)).status, 200);
});

test('only secure SITC business cookies are forwarded to account routes', async t => {
  const { send, forwarded, upstreamPort } = await fixture(t);
  const cookie = '__Host-sitc_access=old; unrelated=abc; sitc_site_session=active; sitc_login_attempt=xyz';
  const result = await send(api, { cookie, origin });
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(result.text), { account: null });
  const [sent] = forwarded;
  assert.equal(sent.path, api);
  assert.equal(sent.headers.host, '127.0.0.1:' + upstreamPort);
  assert.equal(sent.headers.origin, 'http://' + sent.headers.host);
  assert.equal(sent.headers.cookie, 'sitc_site_session=active; sitc_login_attempt=xyz');
  assert.deepEqual(result.headers['set-cookie'], [
    'sitc_site_session=active; HttpOnly; Secure', 'sitc_login_attempt=; Max-Age=0; Secure',
  ]);
  await send('/api/ebooking/accounts', { cookie });
  assert.equal(forwarded[1].headers.cookie, sent.headers.cookie);
  await send('/api/sitc/live/network', { cookie });
  assert.equal(forwarded[2].headers.cookie, undefined);
});
