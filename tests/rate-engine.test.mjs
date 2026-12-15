import assert from 'node:assert/strict';
import test from 'node:test';
import '../assets/rate-engine.js';

const { defaultSpecs, defaultTiers, parseRateText, parseLssText, resolveGeneralRate, classifyOog, quoteSpecial } = globalThis.SitcRates;
const route = { destination: 'PortKlangWest', service: 'KCM', etd: '2026-12-14' };
const west = {
  ...parseRateText('$1165/$2330/$2330'), destination: route.destination, service: 'KCM',
  valid_from: '2026-10-15', lss: parseLssText('$165/330'), lss_included: false,
};

test('Shanghai rate strings distinguish three OF prices, size-based LSS, and explicit requests', () => {
  assert.deepEqual(west.of, { '20GP': 1165, '40GP': 2330, '40HC': 2330 });
  assert.deepEqual(parseRateText(' USD 310 / $820 / $620 ').of, { '20GP': 310, '40GP': 820, '40HC': 620 });
  assert.deepEqual(parseRateText('＄２２０／440').of, { '20GP': 220, '40GP': 440, '40HC': 440 });
  assert.deepEqual(parseRateText('$2,480/$3,960').of, { '20GP': 2480, '40GP': 3960, '40HC': 3960 });
  assert.deepEqual(parseLssText('LSS $247.5/495'), { 20: 247.5, 40: 495 });
  assert.deepEqual(parseLssText('0/0'), { 20: 0, 40: 0 });
  for (const raw of ['单票单议', '一票一议']) assert.equal(parseRateText(raw).quote_mode, 'on_request');
  for (const raw of ['', '/', '200/', 'USD 300', '1//2', '1.236/2', '-1/2', '100/200/300/400', '100/200 note']) {
    assert.equal(parseRateText(raw), null);
    assert.equal(parseLssText(raw), null);
  }
});

test('market legacy fields, partial rates and contract rates keep separate OF and LSS semantics', () => {
  const resolve = (row, agreement = false) =>
    resolveGeneralRate({ base_rates: { PortKlangWest: row } }, { ...route, agreement });
  const old = { rate20: 100, rate40: 200 };
  assert.equal(resolve(old).of['40GP'], 200);
  assert.equal(resolve(old).lss[40], null);
  assert.equal(resolve(old, true).of['40GP'], null);
  const partial = resolve({ ...old, of: { '40HC': 300 }, lss_included: true });
  assert.deepEqual(partial.of, { '20GP': null, '40GP': null, '40HC': 300 });
  assert.equal(partial.lss[40], 0);
  assert.equal(resolve({ ...old, status: 'refused' }).rate40, null);
  assert.equal(resolve({ ...old, quote_mode: 'on_request' }).rate20, null);
  assert.equal(resolve({ ...old, lss_included: null, lss: { 20: 1, 40: 2 } }).lss[20], null);
});

test('match by service and ETD without reviving replaced rates or picking arbitrary prices', () => {
  const change = { ...west, ...parseRateText('800/1200'), valid_from: '2026-12-14', valid_to: '2026-12-20' };
  const resolve = (values, rows = [west, change]) => resolveGeneralRate({ base_rate_periods: rows }, { ...route, ...values });
  assert.equal(resolve({ etd: '2026-12-13' }).rate20, 1165);
  assert.equal(resolve({ service: 'NEW KCM' }).rate20, 800);
  assert.equal(resolve({ etd: '2026-12-20' }).rate20, 800);
  assert.equal(resolve({ etd: '2026-12-21' }).rate20, null);
  assert.equal(resolve({ service: 'CBX2' }).rate20, null);
  assert.equal(resolve({ service: '' }).status, 'pending');
  assert.equal(resolve({ etd: '' }).status, 'pending');
  assert.equal(resolve({}, [west, change, { ...change, of: west.of }]).status, 'on_request');
  const rate = resolve({}, [west]);
  assert.deepEqual(Object.entries(rate.of).map(([type, price]) => price + rate.lss[type.slice(0, 2)]), [1330, 2660, 2660]);
});

test('relative prices look up base OF on the same ETD, add once, and preserve local LSS', () => {
  const transit = {
    destination: 'Belawan', ...parseRateText('巴生西+$200/$600/$600'), base_ref: { destination: route.destination, service: 'KCM' },
    lss_included: false, lss: { 20: 12.5, 40: 25 },
  };
  const prices = { base_rate_periods: [west, transit] };
  const query = { destination: 'Belawan', etd: route.etd };
  const resolved = resolveGeneralRate(prices, query);
  assert.deepEqual(resolved.of, { '20GP': 1365, '40GP': 2930, '40HC': 2930 });
  assert.deepEqual(resolved.lss, { 20: 12.5, 40: 25 });
  assert.deepEqual(parseRateText('基隆运价+$100/UNIT').add, { '20GP': 100, '40GP': 100, '40HC': 100 });
  assert.equal(parseRateText('CMI JKT运价+$900/1800').add['40HC'], 1800);
  assert.equal(resolveGeneralRate(prices, { ...query, etd: '2026-10-14' }).status, 'on_request');
  assert.equal(resolveGeneralRate({ base_rate_periods: [{ ...transit, base_ref: 'Belawan' }] }, query).status, 'on_request');
});

const destination = 'Osaka';
const bands = {
  none: { 20: 200, 40: 400 }, height: { 20: 300, 40: 600 },
  width: { 20: 2100, 40: 2500 }, both: { 20: 2150, 40: 2600 },
};
function prices(changes = {}) {
  return {
    container_specs: defaultSpecs(), special_weight_tiers: defaultTiers(),
    special_rate_periods: [{ destination, valid_from: '2026-12-14', weight_tier: 2, bands, lss_included: true, ...changes }],
  };
}
const cargo = { l: 4.4, w: 2, h: 3, weight: 12.5, variant: 'new' };
const quote = (type, change = {}, row = {}, context = {}) =>
  quoteSpecial(prices(row), { destination, etd: route.etd, ...context }, type, { ...cargo, ...change });

test('compare actual inside dimensions in integer millimetres and keep all excess amounts', () => {
  const spec = defaultSpecs()['20FR'];
  assert.equal(classifyOog(spec, spec.inner).band, 'none');
  assert.deepEqual(classifyOog(spec, { ...cargo, h: '2.211' }).over, { l: 0, w: 0, h: 0.001 });
  assert.equal(classifyOog(spec, { ...cargo, h: '2.2101' }), null);
  assert.equal(quote('20FR').band, 'height');
  assert.equal(quote('20FR').of, 300);
  assert.equal(quote('20FR', { w: 3, h: 2 }).of, 2100);
  const both = quote('20FR', { w: 3 });
  assert.deepEqual(both.over, { l: 0, w: 0.79, h: 0.79 });
  assert.equal(both.band, 'both');
  assert.equal(both.of, 2150);
  assert.equal(quote('40FR', { h: 2.1 }).over.h, 0.15);
  const long = quote('20FR', { l: 5.61 });
  assert.equal(long.status, 'on_request');
  assert.equal(long.of, null);
  assert.deepEqual(long.over, { l: 0.01, w: 0, h: 0.79 });
});

test('OT opening is advisory, overwidth suggests FR, and payload limits still apply', () => {
  const fits = quote('20OT', { l: 5.8, w: 2.3, h: 2.35, weight: 28 });
  assert.equal(fits.status, 'ok');
  assert.equal(fits.band, 'none');
  assert.equal(fits.topWarning, true);
  assert.equal(fits.weight_add, 0);
  assert.equal(quote('20OT', { w: 2.36 }).status, 'suggest_fr');
  assert.equal(quote('20OT', { w: 2.36, l: 6 }).status, 'on_request');
  assert.equal(quote('20OT', { weight: 28.1 }).of, null);
});

test('cargo payload is checked before FR gross weight tiers, with unassigned boundaries and variants', () => {
  assert.equal(quote('20FR', { weight: 29 }).of, 500);
  assert.equal(quote('20FR', { weight: 29, variant: 'old' }).of, null);
  assert.equal(quote('40FR', { variant: '', weight: 29.2 }).status, 'pending');
  assert.equal(quote('40FR', { variant: 'old', weight: 29.2 }, { weight_tier: 1 }).weight_add, 600);
  assert.equal(quote('40FR', { variant: 'new', weight: 29.2 }, { weight_tier: 1 }).weight_add, 1200);
  assert.equal(quote('40FR', { variant: '', weight: 10 }).weight_add, 0);
  const charge = gross => quote('40FR', { weight: (gross - 6000) / 1000 }).weight_add;
  for (const [threshold, lower, upper] of [[30000, 0, 400], [35000, 400, 800], [40000, 800, null]]) {
    assert.equal(charge(threshold - 1), lower);
    assert.equal(charge(threshold), null);
    assert.equal(charge(threshold + 1), upper);
  }
});

test('weight and LSS pending states distinguish a band from a complete price', () => {
  const partial = quote('20FR', { weight: '' });
  assert.equal(partial.status, 'pending');
  assert.equal(partial.band_price, 300);
  assert.equal(partial.of, null);
  const fee = quote('20FR', {}, { lss_included: false });
  assert.equal(fee.of, 300);
  assert.equal(fee.total_per_box, null);
  const config = prices({ lss_included: false, lss_source: 'general_market' });
  const market = { ...west, destination, lss: { 20: 200, 40: 400 } };
  config.base_rate_periods = [market];
  const query = () => quoteSpecial(config, { ...route, destination }, '20FR', cargo);
  assert.equal(query().total_per_box, 500);
  market.lss_included = true;
  assert.equal(query().total_per_box, null);
  assert.equal(quote('20FR', {}, {}, { etd: '2026-12-13' }).of, null);
});

test('port exceptions apply only to allowed equipment, services and bands', () => {
  const override = { price_band_override: { FR: { height: 'width' } } };
  assert.equal(quote('20FR', {}, override).of, 2100);
  assert.equal(quote('20OT', {}, override).of, 300);
  const restriction = { band_services: { both: 'CBX2' } };
  assert.equal(quote('20FR', { w: 3 }, restriction, { service: 'KCM' }).of, null);
  assert.equal(quote('20FR', { w: 3 }, restriction, { service: 'NEW CBX2' }).of, 2150);
  assert.equal(quote('20FR', { w: 3 }, { band_status: { both: 'on_request' } }).status, 'on_request');
  assert.equal(quote('20FR', { w: 3 }, { band_status: { both: 'refused' } }).status, 'refused');
  const scopes = { via: 'direct', delivery: 'CY-CY' };
  assert.equal(quote('20FR', {}, scopes).status, 'pending');
  assert.equal(quote('20FR', {}, scopes, scopes).status, 'ok');
  assert.equal(quote('20FR', {}, scopes, { ...scopes, via: 'HoChiMinh' }).of, null);
});
