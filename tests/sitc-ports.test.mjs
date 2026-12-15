import test from 'node:test';
import assert from 'node:assert/strict';
import { searchSitcPorts } from '../server/sitc-ports.mjs';

test('passes a short search term to the anonymous SITC dictionary and maps the official fields', async () => {
  let requested = false;
  const requestProvider = async (url, options) => {
    requested = true;
    assert.equal(url.origin, 'https://ebusiness.sitcline.com');
    assert.equal(url.pathname, '/api/ebusiness/autocomplete/queryListPort');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      currentPage: '1', pageSize: '10', portCode: '%C%', portName: '%C%', portNameCn: '%C%',
    });
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.accept, 'application/json');
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json({
      success: true,
      data: {
        totalRecord: 287,
        records: [
          { countryCode: 'BD', portCode: 'BDCGP', portName: 'CHATTOGRAM', portNameCn: '吉大港' },
          { countryCode: 'CN', portCode: 'CNAJI', portName: 'ANJI', portNameCn: '安吉' },
          { countryCode: 'XX', portCode: '<unsupported>', portName: 'Invalid' },
        ],
      },
    });
  };

  assert.deepEqual(await searchSitcPorts(' Ｃ ', { requestProvider }), {
    total: 287,
    ports: [
      { country: 'BD', code: 'BDCGP', name: 'CHATTOGRAM', localName: '吉大港' },
      { country: 'CN', code: 'CNAJI', name: 'ANJI', localName: '安吉' },
    ],
  });
  assert.equal(requested, true);
});

test('rejects empty, oversized and wildcard search terms before making an upstream request', async () => {
  const requestProvider = async () => { throw new Error('upstream should not be called'); };
  for (const term of ['', 'A'.repeat(65), '%', 'CN_']) {
    await assert.rejects(searchSitcPorts(term, { requestProvider }), { status: 400 });
  }
});

test('distinguishes an empty dictionary result from a service failure', async () => {
  const empty = await searchSitcPorts('NO RESULTS', {
    requestProvider: async () => Response.json({ success: true, data: { records: [], totalRecord: 0 } }),
  });
  assert.deepEqual(empty, { total: 0, ports: [] });

  const invalid = [new Response(null, { status: 503 }), Response.json({ success: true, data: {} })];
  for (const response of invalid) {
    await assert.rejects(searchSitcPorts('SHA', { requestProvider: async () => response }), { status: 502 });
  }
  await assert.rejects(searchSitcPorts('SHA', {
    requestProvider: async () => { throw new DOMException('deadline reached', 'TimeoutError'); },
  }), { status: 504 });
});
