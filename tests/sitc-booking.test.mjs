import assert from 'node:assert/strict';
import test from 'node:test';
import { createSitcBookingProvider, SitcBookingError } from '../server/sitc-booking.mjs';

const criteria = { origin: 'THLCH', destination: 'CNSHA', mode: 'direct', startDate: '2026-12-09' };
const account = { userId: 'booking-test-user' };
const config = { baseUrl: 'https://integration.example/api/sitc', apiKey: 'test-integration-key' };
const first = {
  id: 'sitc-voyage-1', origin: 'THLCH', destination: 'CNSHA', mode: 'direct',
  vessel: 'SITC FUJIAN', voyage: '2629N', etd: '2026-12-11 12:00:00', eta: '2026-12-17',
  service: 'VTX1', status: '3', bookingEnabled: true,
};

test('uses the authenticated search dates and the regular booking action to establish bookability', async () => {
  const rows = [first,
    { ...first, voyage: '2639N', status: 'No Space', bookingEnabled: true },
    { ...first, voyage: '2640N', status: 'Space Tight', bookingEnabled: undefined },
    { ...first, voyage: '2641N', status: '2', bookingEnabled: true },
    { ...first, voyage: '2642N', status: 'Space', bookingEnabled: false },
    { ...first, voyage: '2643N', status: 'N/A', bookingEnabled: true },
  ];
  const provider = createSitcBookingProvider({ ...config, requestProvider: async (url, options) => {
    assert.equal(String(url), `${config.baseUrl}/availability`);
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(new Headers(options.headers).get('authorization'), `Bearer ${config.apiKey}`);
    assert.deepEqual(JSON.parse(options.body), { ...criteria, endDate: '2026-12-23', ...account });
    return Response.json({ sailings: rows });
  } });
  const result = await provider.search({ ...criteria, accountSecret: 'ignore' }, account);
  assert.equal(result.endDate, '2026-12-23');
  assert.equal(result.sailings[0].etd, '2026-12-11 12:00:00');
  assert.deepEqual(result.sailings.map(({ bookable, availability }) => [bookable, availability]), [
    [true, 'space'], [false, 'no-space'], [null, 'unknown'], [true, 'space-tight'], [false, 'unavailable'], [null, 'unknown'],
  ]);
});

test('uses an inclusive 1–4 week availability window across year boundaries', async () => {
  const requests = [];
  const provider = createSitcBookingProvider({ ...config, requestProvider: async (_url, init) => {
    requests.push(JSON.parse(init.body).endDate);
    return Response.json({ sailings: ['2026-12-16', '2026-12-17', '2027-01-06', '2027-01-07']
      .map((etd, index) => ({ ...first, id: String(index), voyage: '270' + index + 'N', etd, eta: '2027-01-09' })) });
  } });
  for (const [rangeWeeks, count] of [['1', 1], [2, 2], ['3', 2], [4, 3]]) {
    const result = await provider.search({ ...criteria, rangeWeeks }, account);
    assert.equal(result.sailings.length, count);
  }
  for (const rangeWeeks of [0, 5, [1], '2.5', true]) {
    await assert.rejects(provider.search({ ...criteria, rangeWeeks }, account), { code: 'invalid-range' });
  }
  assert.deepEqual(requests, ['2026-12-16', '2026-12-23', '2026-12-30', '2027-01-06']);
});

test('requires the requested official routing and filters dates beyond the ETD window', async () => {
  const transfer = { ...criteria, mode: 'transfer', receiptPort: 'THSHT', transitPort: 'SGSIN' };
  const valid = { ...first, mode: 'transfer', receiptPort: 'THSHT', viaCodes: ['SGSIN'] };
  const provider = createSitcBookingProvider({ ...config, requestProvider: async (_url, options) => {
    assert.equal(JSON.parse(options.body).receiptPort, 'THSHT');
    assert.equal(JSON.parse(options.body).transitPort, 'SGSIN');
    return Response.json({ sailings: [
      valid, { ...valid, receiptPort: 'THTPT' }, { ...valid, viaCodes: ['HKHKG'] },
      { ...valid, etd: '2026-12-24' }, { ...valid, destination: 'CNSHK' },
    ] });
  } });
  const { sailings } = await provider.search(transfer, account);
  assert.equal(sailings.length, 1);
  assert.deepEqual(sailings[0].viaCodes, ['SGSIN']);
});

test('fails closed when tools are unconfigured, account evidence is missing, or gateway rejects access', async () => {
  const unconfigured = createSitcBookingProvider();
  assert.equal(unconfigured.configured, false);
  await assert.rejects(unconfigured.search(criteria, account), { code: 'sitc-integration-unconfigured', status: 503 });
  assert.throws(() => createSitcBookingProvider({ ...config, baseUrl: 'http://integration.example' }), TypeError);
  const provider = createSitcBookingProvider({ ...config, requestProvider: async () => new Response('', { status: 403 }) });
  assert.equal(provider.configured, true);
  await assert.rejects(provider.search(criteria), { code: 'sitc-account-required', status: 401 });
  await assert.rejects(provider.search(criteria, account), { code: 'sitc-account-required', status: 403 });
});

test('rejects invalid calendar and port inputs before calling the integration', async () => {
  const provider = createSitcBookingProvider({ ...config, requestProvider: async () => assert.fail('unexpected request') });
  await assert.rejects(provider.search({ ...criteria, origin: ['THLCH'] }, account), { code: 'invalid-port' });
  await assert.rejects(provider.search({ ...criteria, startDate: ['2026-12-09'] }, account), { code: 'invalid-date' });
  await assert.rejects(provider.search({ ...criteria, startDate: '2027-02-29' }, account), { code: 'invalid-date' });
});

function lockedFixture() {
  const observedAt = new Date().toISOString();
  const url = 'https://ebusiness.sitcline.com/#/bookingSpace/bookingSpaceMy';
  const evidence = { url, observedAt, verified: true };
  const references = { siteBookingNo: 'BKSIT-42', billOfLadingNo: 'SITC-42' };
  return {
    ticket: { ...references, status: 'BKG LOCKED', source: { ...evidence, kind: 'sitc-visible' } },
    materials: {
      ...references, bookingNo: 'BKSIT-42', status: '已锁定', source: { ...evidence, kind: 'sitc-materials' },
      shipment: { pol: 'THLCH', pod: 'CNSHA' },
    },
  };
}

test('reads matching locked SITC booking and materials for the authenticated request', async () => {
  const fixture = lockedFixture();
  const provider = createSitcBookingProvider({ ...config, requestProvider: async (url, options) => {
    assert.equal(String(url), `${config.baseUrl}/locked-booking`);
    assert.deepEqual(JSON.parse(options.body), { bookingNo: 'BKSIT-42', ...account });
    return Response.json(fixture);
  } });
  assert.deepEqual(await provider.readLocked({ bookingNo: 'bksit-42' }, account), fixture);
});

test('resolves a master bill to the same locked booking and rejects a different bill', async () => {
  const fixture = lockedFixture();
  const provider = createSitcBookingProvider({ ...config, requestProvider: async (url, options) => {
    assert.equal(url.pathname, '/api/sitc/locked-booking-by-bill');
    assert.deepEqual(JSON.parse(options.body), { billNo: 'SITC-42', ...account });
    return Response.json(fixture);
  } });
  assert.deepEqual(await provider.readReference({ reference: 'sitc-42' }, account), fixture);
  fixture.ticket.billOfLadingNo = fixture.materials.billOfLadingNo = 'SITC-43';
  await assert.rejects(provider.readReference({ reference: 'sitc-42' }, account), { code: 'sitc-booking-unverified' });
});

test('voyage search exposes only matching records and distinguishes unverified materials', async () => {
  const fixture = lockedFixture();
  Object.assign(fixture.ticket, { vesselName: 'SITC TEST', voyage: '2627N' });
  Object.assign(fixture.materials.shipment, { vessel: 'SITC TEST', voyage: '2627' });
  const pending = structuredClone(fixture);
  Object.assign(pending.ticket, { siteBookingNo: 'BKSIT-43', billOfLadingNo: 'SITC-43', status: 'SUBMITTED' });
  delete pending.materials;
  const stale = structuredClone(fixture);
  Object.assign(stale.ticket, { siteBookingNo: 'BKSIT-44', billOfLadingNo: 'SITC-44' });
  const differentSailing = structuredClone(fixture);
  differentSailing.ticket.siteBookingNo = differentSailing.materials.siteBookingNo = differentSailing.materials.bookingNo = 'BKSIT-45';
  differentSailing.ticket.billOfLadingNo = differentSailing.materials.billOfLadingNo = 'SITC-45';
  differentSailing.materials.shipment.voyage = '2627S';
  const unrelated = structuredClone(fixture);
  unrelated.ticket.voyage = '2627S';
  const input = { vesselName: 'sitc test', voyage: '2627N', leg: '' };
  const provider = createSitcBookingProvider({ ...config, voyageSearch: true, requestProvider: async (url, options) => {
    assert.equal(url.pathname, '/api/sitc/locked-bookings-by-voyage');
    assert.deepEqual(JSON.parse(options.body), { vesselName: 'SITC TEST', voyage: '2627', leg: 'N', ...account });
    return Response.json({ bookings: [fixture, pending, stale, differentSailing, unrelated] });
  } });
  assert.equal(provider.voyageConfigured, true);
  const rows = await provider.searchLockedVoyage(input, account);
  assert.deepEqual(rows.map(({ ticket }) => ticket.siteBookingNo), ['BKSIT-42', 'BKSIT-43', 'BKSIT-44', 'BKSIT-45']);
  assert.deepEqual(rows[0], fixture);
  assert.match(rows[1].error, /锁定/);
  assert.match(rows[2].error, /核对|重新/);
  assert.match(rows[3].error, /船名航次不一致/);
  const disabled = createSitcBookingProvider({ ...config, requestProvider: async () => assert.fail('unexpected request') });
  assert.equal(disabled.voyageConfigured, false);
  await assert.rejects(disabled.searchLockedVoyage(input, account), { status: 503 });
});

test('keeps stale, unlocked, incomplete or differently identified materials out of iLog writeback', async () => {
  for (const change of [
    fixture => { fixture.materials.billOfLadingNo = 'SITC-54'; },
    fixture => { fixture.materials.bookingNo = 'BKSIT-45'; },
    fixture => { fixture.materials.status = 'SUBMITTED'; },
    fixture => { fixture.materials.source.readOnly = true; },
    fixture => { fixture.ticket.source.observedAt = new Date(Date.now() - 3600_000).toISOString(); },
    fixture => { fixture.ticket.source.url = 'https://example.org/'; },
  ]) {
    const fixture = lockedFixture();
    change(fixture);
    const provider = createSitcBookingProvider({ ...config, requestProvider: async () => Response.json(fixture) });
    await assert.rejects(provider.readLocked({ bookingNo: 'BKSIT-42' }, account), error =>
      error instanceof SitcBookingError && error.code === 'sitc-booking-unverified');
  }
});
