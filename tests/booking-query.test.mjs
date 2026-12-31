import assert from 'node:assert/strict';
import test from 'node:test';
import '../assets/vendor/sitc-booking-ports/sitc-ports-data.js';
import '../assets/vendor/sitc-booking-ports/sitc-ports.js';
import '../assets/booking-query.js';
import { dictionaries } from './helpers/sitc-lists.mjs';

const {
  PORTAL_URL, statusName, searchPorts, portLabel, normalizeQuery, queryIssues, formatQuery, portalUrl, voyageUrl,
} = globalThis.SitcBookingQuery;

test('suggests official ports by name, alias, or code and retains the location code in its label', () => {
  const kuching = searchPorts('古晋', 'zh')[0];
  assert.equal(kuching.code, 'MYKCH');
  assert.equal(portLabel(kuching, 'zh'), '古晋 · MYKCH');
  assert.match(portLabel(kuching, 'en'), /KUCHING.*MYKCH/);
  assert.equal(searchPorts('ｃｎｓｈａ', 'zh')[0].code, 'CNSHA');
  assert.equal(searchPorts('CN', 'en').length, 6);
  assert.deepEqual(searchPorts('  ', 'zh'), []);
});

test('normalizes explicit and uniquely recognized ports without guessing partial matches', () => {
  const query = normalizeQuery({
    origin: '上海外高桥 · CNSHA', destination: 'Manila', transit: ' ', vessel: '',
  });
  assert.deepEqual(query, {
    origin: 'CNSHA', destination: 'Manila', startDate: '', transit: '', vessel: '',
  });
  assert.equal(normalizeQuery({ origin: '未列港口' }).origin, '未列港口');
  assert.equal(normalizeQuery({ origin: '新加坡' }).origin, 'SGSIN');
});

test('validates calendar dates without moving the day across timezones or imposing an ETD', () => {
  const ports = { origin: 'MYKCH', destination: 'CNSHA' };
  for (const date of ['2028-02-29', '20280229', '２０２８年２月２９日', '2028/2/29']) {
    const query = normalizeQuery({ ...ports, startDate: date });
    assert.equal(query.startDate, '2028-02-29');
    assert.deepEqual(queryIssues(query), {});
  }
  assert.equal(queryIssues(normalizeQuery({ ...ports, startDate: '2027-02-29' })).startDate, 'invalidDate');
  assert.equal(queryIssues(normalizeQuery({ ...ports, startDate: '' })).startDate, 'required');
});

test('rejects equivalent ports or missing ports while keeping optional details optional', () => {
  const query = normalizeQuery({ origin: 'CNSHA', destination: '上海', startDate: '2028-04-10' });
  assert.deepEqual(queryIssues(query), { destination: 'samePort' });
  assert.deepEqual(queryIssues(normalizeQuery({ destination: '新加坡', startDate: '2028-04-10' })), {
    origin: 'required',
  });
});

test('prepares localized lookup details without encoding them into the fixed official URL', () => {
  const query = normalizeQuery({ origin: 'MYKCH', destination: 'CNSHA', startDate: '2028-02-29' });
  assert.equal(PORTAL_URL, 'https://ebusiness.sitcline.com/#/bookingSpace/bookingSpaceList');
  assert.equal(portalUrl({}), PORTAL_URL);
  assert.match(formatQuery(query, 'zh'), /起运港.*古晋.*MYKCH/);
  assert.match(formatQuery(query, 'en'), /Search start date.*2028-02-29/);
  assert.doesNotMatch(formatQuery(query, 'zh'), /中转|船名航次/);
  const withOptions = { ...query, transit: 'HONG KONG', vessel: 'SITC HONG KONG 2501N' };
  assert.match(formatQuery(withOptions, 'en'), /Transshipment.*HONG KONG/);
  assert.match(formatQuery(withOptions, 'en'), /Vessel \/ voyage.*SITC HONG KONG 2501N/);
});

test('prefills supported booking search fields, with an ETD window across the calendar year', () => {
  const query = { origin: '林查班 · THLCH', destination: '上海 · CNSHA', startDate: '2026-12-30',
    transit: 'HONG KONG', vessel: 'SITC DEMO 2501' };
  const link = new URL(portalUrl(query));
  const [route, parameters] = link.hash.slice(1).split('?');
  assert.equal(link.origin, 'https://ebusiness.sitcline.com');
  assert.equal(route, '/bookingSpace/bookingSpaceList');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(parameters)), {
    pol: 'THLCH', pod: 'CNSHA', por: '', porSearch: 'THLCH', delSearch: 'CNSHA',
    isTs: '0', startDate: '2026-12-30', endDate: '2027-01-13', serviceLineCode: 'ALL',
  });
  assert.equal(new URL(portalUrl({ ...query, origin: 'unknown port' })).hash, '#/bookingSpace/bookingSpaceList');
});

test('checking a THLCH to CNSHA sailing searches the next two weeks on SITC', () => {
  const query = { origin: 'THLCH', destination: 'CNSHA', startDate: '2026-12-30', mode: 'direct' };
  const sailing = { vessel: 'SITC SHUNDE', voyage: '2701N', etd: '2026-12-30' };
  const parameters = new URLSearchParams(new URL(portalUrl(query, sailing)).hash.split('?')[1]);
  assert.deepEqual(Object.fromEntries(parameters), {
    pol: 'THLCH', pod: 'CNSHA', por: '', porSearch: 'THLCH', delSearch: 'CNSHA',
    isTs: '0', startDate: '2026-12-30', endDate: '2027-01-13', serviceLineCode: 'ALL',
  });
});

test('uses the selected SITC range of one to four weeks from the effective start date', () => {
  const query = { origin: 'THLCH', destination: 'CNSHA', startDate: '2028-02-20' };
  const sailing = { etd: '2028-02-22 08:00' };
  for (const [rangeWeeks, endDate] of [[1, '2028-02-29'], ['2', '2028-03-07'], [3, '2028-03-14'], ['4', '2028-03-21']]) {
    const link = new URL(portalUrl({ ...query, rangeWeeks }, sailing));
    const params = new URLSearchParams(link.hash.split('?')[1]);
    assert.equal(params.get('startDate'), '2028-02-22');
    assert.equal(params.get('endDate'), endDate);
  }
  for (const rangeWeeks of [0, 5, '2.5', 'invalid']) {
    assert.equal(portalUrl({ ...query, rangeWeeks }), PORTAL_URL);
  }
});

test('keeps the loading and receipt ports distinct in a transfer booking deep link', () => {
  const query = { origin: 'THLCH', destination: 'CNSHA', mode: 'transfer', receiptPort: 'THBKK',
    startDate: '2026-12-09', transit: 'SGSIN' };
  const parameters = new URLSearchParams(new URL(portalUrl(query, { etd: '2026-12-12 10:00' })).hash.split('?')[1]);
  assert.equal(parameters.get('pol'), 'THLCH');
  assert.equal(parameters.get('pod'), 'CNSHA');
  assert.equal(parameters.get('por'), 'THBKK');
  assert.equal(parameters.get('porSearch'), 'THBKK');
  assert.equal(parameters.get('delSearch'), 'CNSHA');
  assert.equal(parameters.get('isTs'), '1');
  assert.equal(parameters.get('startDate'), '2026-12-12');
  assert.equal(parameters.get('endDate'), '2026-12-26');
  assert.doesNotMatch(parameters.toString(), /SGSIN/);
});

test('shows the state of a booking in the words of SITC\'s own page', () => {
  for (const { codeValue, displayValue, displayValueCn } of dictionaries.BOOKING_WEB_STATUS_COM) {
    // The list of bookings says M/F COMPLETED where SITC's dictionary has MF_COMPLETED.
    const word = displayValue.replace('MF_', 'M/F ').replace('FRT_', 'FRT ');
    assert.deepEqual([statusName(word, 'zh-CN'), statusName(word, 'en'), statusName(displayValueCn, 'en')], [displayValueCn, word, word], codeValue);
  }
  assert.deepEqual([statusName('SUBMITTED', 'zh-CN'), statusName('SUBMITTED', 'en')], ['已提交', 'SUBMITTED']);
  // A word that SITC adds later, and no word at all.
  assert.deepEqual([statusName(' On hold ', 'zh-CN'), statusName('99', 'en'), statusName(null, 'zh-CN'), statusName(undefined, 'en')],
    ['On hold', '99', '', '']);
});

test('uses SITC port names for the anonymous voyage search and keeps the code on a new port lookup', () => {
  const query = { origin: 'THLCH', destination: 'CNSHA', originName: 'LAEM CHABANG',
    destinationName: 'SHANGHAI', startDate: '2026-12-09', mode: 'transfer' };
  const [route, parameters] = new URL(voyageUrl(query)).hash.slice(1).split('?');
  assert.equal(route, '/topMenu/voyagePlanSearch');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(parameters)), {
    pol: 'LAEM CHABANG', pod: 'SHANGHAI', datefrom: '2026-12-09',
    dateto: '2026-12-23', isTs: 'true',
  });
  assert.equal(normalizeQuery({ origin: '官网新增港口 · MY0XX' }).origin, 'MY0XX');
});
