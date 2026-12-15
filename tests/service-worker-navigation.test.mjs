import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../service-worker.js', import.meta.url), 'utf8');
const origin = 'http://127.0.0.1:4173';
const homepage = new Response('Cached homepage');

async function navigate(path, fetch) {
  const handlers = new Map();
  runInNewContext(source, {
    self: {
      location: new URL('/service-worker.js', origin),
      addEventListener: (name, handler) => handlers.set(name, handler),
    },
    URL, Response, fetch,
    caches: { match: async request => request === './index.html' ? homepage : undefined },
  });
  let response;
  handlers.get('fetch')({
    request: { method: 'GET', url: origin + path, mode: 'navigate', headers: new Headers() },
    respondWith: value => { response = value; },
  });
  return response;
}

test('navigation keeps the server 404 and lets the browser follow settings redirects', async () => {
  const missing = new Response('找不到页面。', { status: 404 });
  const redirect = { type: 'opaqueredirect', status: 0, ok: false };
  assert.equal(await navigate('/admin-writebacks.html', async () => missing), missing);
  assert.equal(await navigate('/admin-writebacks.html/admin.html', async () => redirect), redirect);
});

test('offline navigation uses the cached homepage at the homepage URL', async () => {
  const offline = async () => { throw new TypeError('offline'); };
  assert.equal(await navigate('/', offline), homepage);
  assert.equal((await navigate('/admin-writebacks.html', offline)).type, 'error');
});
