import assert from 'node:assert/strict';
import test from 'node:test';
import '../assets/rate-engine.js';
import '../assets/rate-display.js';

const { route, general, exportRows, terms } = globalThis.SitcRateView;
const input = { destination: 'PortKlangWest', etd: '2026-12-14', service: 'KCM' };
const row = {
  destination: input.destination, service: input.service, valid_from: '2026-10-15',
  of: { '20GP': 1165, '40GP': 2330, '40HC': 2330 }, lss: { 20: 165, 40: 330 }, lss_included: false,
};
const dataset = {
  ports: { Shanghai: { code: 'CNSHA' }, Busan: { code: 'KRPUS' }, PortKlangWest: { code: 'MYPKW', zh: '巴生西港' } },
  destination_groups: [{ ports: ['PortKlangWest'] }], base_rate_periods: [row],
};
const agreement = { code: 'TEST', rates: { PortKlangWest: { rate20: 800, rate40: 2000 } } };

test('booking and public schedule routes resolve only listed Shanghai export ports', () => {
  const sailing = { ...input, origin: 'Shanghai', transfers: 0 };
  assert.deepEqual(route(dataset, sailing), { ...input, via: 'direct' });
  assert.deepEqual(route(dataset, { origin: 'CNSHA', destination: '巴生西港 · MYPKW',
    etd: input.etd + 'T12:00', legs: [{ service: 'KCM', to: 'KRPUS' }, { service: 'SECOND' }] }),
    { ...input, via: 'Busan' });
  assert.equal(route(dataset, { ...sailing, origin: 'KRPUS' }), null);
  assert.equal(route(dataset, { ...sailing, destination: 'KRPUS' }), null);
  assert.equal(route(dataset, { ...sailing, destination: '' }), null);
});

test('valid two-column agreement keeps missing 40GP empty and preserves known separate LSS', () => {
  const rate = general(dataset, input, agreement);
  assert.equal(rate.locked, true);
  assert.deepEqual(rate.of, { '20GP': 800, '40GP': null, '40HC': 2000 });
  assert.deepEqual(rate.lss, row.lss);
  assert.match(terms(rate, 'zh'), /40GP 协议价待确认/);
  const included = general({ ...dataset, base_rate_periods: [{ ...row, lss_included: true }] }, input, agreement);
  assert.equal(included.lss_included, null);
  assert.equal(included.lss, null);
});

test('market fallback is labeled and never exported as an expired agreement', () => {
  const expired = { ...agreement, valid_to: '2026-12-13' };
  const result = general(dataset, input, expired);
  assert.equal(result.invalid, true);
  assert.ok(!result.locked);
  assert.deepEqual(result.of, row.of);
  assert.deepEqual(exportRows(dataset, input, expired), []);
});

test('export only the effective service price once, without relabeling a fallback', () => {
  const data = { ...dataset, base_rate_periods: [
    row, { ...row, service: 'NEW KCM', valid_from: input.etd, of: { '20GP': 925 } },
    { ...row, service: 'PAST', valid_to: '2026-12-13' }, { ...row, service: 'FUTURE', valid_from: '2026-12-15' },
  ] };
  const exported = exportRows(data, input);
  assert.equal(exported.length, 1);
  assert.equal(exported[0].rate.of['20GP'], 925);
  const fallback = { base_rates: { PortKlangWest: { rate20: 640, rate40: 1200 } } };
  assert.deepEqual(exportRows({ ...data, ...fallback }, input).map(entry => entry.service), ['KCM']);
  assert.equal(exportRows(dataset, { etd: '2026-09-30' }).length, 0);
});
