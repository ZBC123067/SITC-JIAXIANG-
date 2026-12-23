import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { promisify } from 'node:util';
import { assistantVersion, siteVersion } from '../server/version.mjs';

const read = name => readFile(new URL('../' + name, import.meta.url), 'utf8');

test('the launcher, site, service worker, release notes and assistant report matching builds', async () => {
  for (const name of ['package.json', 'package-lock.json']) {
    assert.equal(JSON.parse(await read(name)).version, siteVersion, name);
  }
  for (const name of ['index.html', 'admin.html', 'deploy-check.html', 'assets/mobile-v2.js', 'assets/mobile-v2.css',
    'service-worker.js', 'VERSION.txt']) assert.ok((await read(name)).includes(siteVersion), name);
  for (const name of ['server/vendor/sitc-assistant/portal.js', 'assets/online-booking.js', 'VERSION.txt']) {
    assert.ok((await read(name)).includes(assistantVersion), name);
  }
});

test('double-click reuses a matching site and refuses to open a stale process on the same port', async t => {
  let headers = {};
  const server = createServer((req, res) => {
    assert.equal(req.url, '/api/ebooking/session');
    res.writeHead(200, { 'Content-Type': 'application/json', ...headers });
    res.end(JSON.stringify({ account: null }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const port = String(server.address().port);
  const start = () => promisify(execFile)(process.execPath,
    [fileURLToPath(new URL('../scripts/start-local.mjs', import.meta.url))],
    { env: { ...process.env, HOST: '127.0.0.1', PORT: port, SITC_LOCAL_ASSISTANT: '1' }, windowsHide: true });
  for (const [site, assistant] of [['', ''], ['0.0.0', assistantVersion], [siteVersion, '0.0.0']]) {
    headers = site ? { 'X-SITC-Site-Version': site, 'X-SITC-Assistant-Version': assistant } : {};
    await assert.rejects(start(), { stderr: /关闭原服务/ });
  }
  headers = { 'X-SITC-Site-Version': siteVersion, 'X-SITC-Assistant-Version': assistantVersion };
  assert.ok((await start()).stdout.includes('http://127.0.0.1:' + port + '/'));
});
