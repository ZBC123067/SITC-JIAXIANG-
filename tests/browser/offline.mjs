// Verify a real installation and an offline fetch without opening the user's browser profile or logging in.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { createIlogServer } from '../../server/index.mjs';

const read = name => readFile(new URL('../../' + name, import.meta.url), 'utf8');
const assets = new Set(['/index.html', '/admin.html', '/admin-writebacks.html']);
for (const path of assets) {
  const file = path.slice(1).split('?')[0];
  if (!/\.(js|html)$/.test(file) || file.startsWith('assets/vendor/')) continue;
  const text = await read(file);
  const links = file.endsWith('.html') ? /(?:src|href)=["'](\.\/assets\/[^"']+\.(?:js|css)(?:\?[^"']*)?)["']/g :
    /(?:\bfrom\s+|\bimport\(\s*|\bimport\s+)["'](\.\/[^"']+\.js(?:\?[^"']*)?)["']/g;
  for (const [, link] of text.matchAll(links)) {
    const url = new URL(link, 'http://localhost' + path);
    assets.add(url.pathname + url.search);
  }
}
assert.ok(assets.has('/assets/admin-fee-queue.js'));
assert.ok([...assets].some(key => key.startsWith('/assets/assistant-review.js?')));
const [, worker] = (await read('assets/mobile-v2.js')).match(/serviceWorker.register\(["'](.+?)["']/);
const [, cacheName] = (await read('service-worker.js')).match(/const CACHE_NAME = ["'](.+?)["']/);
const server = createIlogServer({ preview: true, requestProvider: async () => assert.fail('Unexpected provider request') });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch(process.env.SITC_TEST_BROWSER ? { executablePath: process.env.SITC_TEST_BROWSER }
    : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' });
  const page = await browser.newPage();
  const context = page.context();
  const failures = [];
  context.on('response', response => {
    if (!response.ok()) failures.push(response.url());
  });
  // Check the same signatures as the public deployment before installing a worker.
  await page.goto(origin + '/deploy-check.html');
  await page.waitForFunction(() => document.querySelector('#summary').textContent.includes('/'));
  assert.equal(await page.textContent('#version'), JSON.parse(await read('package.json')).version);
  assert.equal(await page.textContent('#summary'), '7/7 全部通过', await page.textContent('#checks'));
  // A text document on the same origin can install the worker without executing the app's other network code.
  await page.goto(origin + '/VERSION.txt');
  await page.evaluate(async source => { await navigator.serviceWorker.register(source); }, worker);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 15000 });
  assert.deepEqual(failures, []);
  assert.deepEqual(await page.evaluate(() => caches.keys()), [cacheName]);
  const keys = await page.evaluate(async name => (await (await caches.open(name)).keys()).map(request => {
    const url = new URL(request.url);
    return url.pathname + url.search;
  }), cacheName);
  assert.deepEqual([...assets].filter(path => !keys.includes(path)), [], 'Offline URLs must include the exact versioned scripts and styles');
  assert.ok(keys.every(url => !url.startsWith('/api/')));
  await context.setOffline(true);
  const result = await page.evaluate(async paths => {
    const read = (path, init) => fetch(path, init).then(response => response.ok, () => false);
    const loaded = await Promise.all(paths.map(path => read(path)));
    return {
      missing: paths.filter((_, index) => !loaded[index]),
      authorized: await read('/index.html', { headers: { Authorization: 'Bearer offline-test' } }),
      api: await read('/api/ebooking/session'),
    };
  }, keys);
  assert.deepEqual(result, { missing: [], authorized: false, api: false });
  console.log('Offline shell passed. Verified ' + keys.length + ' cached files and bypass of API and authorized requests.');
} finally {
  await browser?.close();
  server.close();
  server.closeAllConnections();
}
