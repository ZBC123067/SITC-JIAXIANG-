import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createIlogServer } from '../server/index.mjs';

async function fixture(t, preview, assistantBrowser) {
  const server = createIlogServer({ preview, assistantBrowser, publicOrigin: 'https://app.example.test' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const base = origin + '/api/sitc/assistant';
  return {
    open: () => fetch(base),
    send: (action, data, site = origin) => fetch(`${base}/${action}`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: site }, body: JSON.stringify(data),
    }),
  };
}

test('the local assistant routes import and review before an explicitly confirmed submission', async t => {
  const calls = [];
  const endpoint = await fixture(t, true, {
    async open() { calls.push('connect'); return { ready: true }; },
    async search(input) { calls.push(input); return { sailings: [{ id: 'id', bookable: true }] }; },
    async prepare(input) { calls.push(input); return { prepared: true }; },
    async importMaterials(input) { calls.push(input); return { readyToSubmit: false }; },
    async review(input) { calls.push(input); return { readyToSubmit: true }; },
    async submit(input) { calls.push(input); return { status: 'submitted', receipt: { applicationNo: 'EGBKTEST1000' } }; },
  });
  const search = { origin: 'THLCH', destination: 'CNSHA', startDate: '2026-12-09', mode: 'auto' };
  const pick = { id: 'id' };
  const materials = { id: 'id', customerText: 'THLCH-CNSHA', files: [] };
  const settings = await endpoint.open();
  assert.equal(settings.headers.get('x-sitc-assistant-version'), '0.8.47');
  assert.deepEqual(await settings.json(), { enabled: true });
  assert.equal(calls.length, 0);
  assert.equal((await endpoint.send('connect', {}, 'https://other.example.test')).status, 403);
  assert.equal((await endpoint.send('connect', {})).status, 200);
  assert.equal((await endpoint.send('search', search)).status, 200);
  assert.equal((await endpoint.send('prepare', pick)).status, 200);
  assert.equal((await endpoint.send('import', materials)).status, 200);
  assert.equal((await endpoint.send('review', pick)).status, 200);
  assert.equal((await endpoint.send('submit', pick)).status, 422);
  assert.equal((await endpoint.send('submit', { ...pick, confirmed: true }, 'https://other.example.test')).status, 403);
  assert.deepEqual(await (await endpoint.send('submit', { ...pick, confirmed: true })).json(), {
    status: 'submitted', receipt: { applicationNo: 'EGBKTEST1000' },
  });
  assert.deepEqual(calls, ['connect', search, pick, materials, pick, { ...pick, confirmed: true }]);
});

test('production never exposes the single-user browser session', async t => {
  const endpoint = await fixture(t, false, { open: () => assert.fail('Browser started by production request') });
  assert.deepEqual(await (await endpoint.open()).json(), { enabled: false });
  assert.equal((await endpoint.send('connect', {}, 'https://app.example.test')).status, 404);
  assert.equal((await endpoint.send('submit', { id: 'id', confirmed: true }, 'https://app.example.test')).status, 404);
});
