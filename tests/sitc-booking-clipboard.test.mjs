import assert from 'node:assert/strict';
import test from 'node:test';
import '../assets/sitc-booking-clipboard.js';

const { parseRows, parseText } = globalThis.SitcBookingClipboard;
const query = {
  origin: 'THLCH', originName: 'LAEM CHABANG',
  destination: 'CNSHA', destinationName: 'SHANGHAI',
  mode: 'direct', startDate: '2026-12-30',
};

const direct = [
  '2', 'VTX1', 'SITC SHUNDE\n2701N', 'POL LAEM CHABANG\nPOD SHANGHAI',
  'LAEM CHABANG INTERNATIONAL', 'POL ETD 2027-01-01\nPOD ETA 2027-01-08',
  '2026-12-30 22:00', '2026-12-28 17:00', 'Liner 7Days\nSpace', '订舱 模板订舱',
];

function row(overrides = {}, bookingEnabled = null) {
  return { cells: Object.assign([...direct], overrides), bookingEnabled };
}

test('reads current POL ETD/POD ETA, excluding no space and disabled regular booking', () => {
  const result = parseRows([
    row({}, true),
    row({ 0: '1', 2: 'SITC XIN\n2701N', 8: 'Liner 16Days\nNo Space' }, true),
    row({ 0: '4', 2: 'HF FORTUNE\n2701N', 8: 'Liner 9Days\nSpace Tight' }, false),
  ], query);
  assert.equal(result.status, 'ok');
  assert.equal(result.endDate, '2027-01-13');
  assert.deepEqual(result.sailings.map(({ vessel, voyage, etd, eta, bookable }) =>
    ({ vessel, voyage, etd, eta, bookable })), [{
    vessel: 'SITC SHUNDE', voyage: '2701N', etd: '2027-01-01', eta: '2027-01-08', bookable: true,
  }]);
});

test('pasted sailings apply the chosen week count, including the final day only', () => {
  const rows = [
    row({ 5: 'POL ETD 2027-01-06\nPOD ETA 2027-01-12' }, true),
    row({ 2: 'SITC OTHER\n2702N', 5: 'POL ETD 2027-01-07\nPOD ETA 2027-01-13' }, true),
    row({ 2: 'FULL\n2703N', 8: 'Liner 7Days No Space' }, true),
  ];
  const one = parseRows(rows, { ...query, rangeWeeks: '1' });
  assert.equal(one.endDate, '2027-01-06');
  assert.deepEqual(one.sailings.map(item => item.etd), ['2027-01-06']);
  const four = parseRows(rows, { ...query, rangeWeeks: 4 });
  assert.equal(four.endDate, '2027-01-27');
  assert.equal(four.sailings.length, 2);
  assert.equal(parseRows(rows, { ...query, rangeWeeks: 5 }).status, 'unrecognized');
});

test('positive clipboard status is not an enabled native button when clipboard omits it', () => {
  const result = parseRows([row({ 8: 'Liner 7Days Space Tight', 9: '' })], query);
  assert.equal(result.sailings[0].availability, 'space-tight');
  assert.equal(result.sailings[0].bookable, null);
  assert.deepEqual(parseRows([row({ 8: 'Liner 7Days No Space', 9: '' })], query).sailings, []);
});

test('rejects a different route, direction or date range and malformed or partial rows', () => {
  assert.equal(parseRows([row({ 3: 'POL LAEM CHABANG\nPOD NINGBO' })], query).status, 'no-match');
  assert.equal(parseRows([row({ 5: 'POL ETD 2027-01-14\nPOD ETA 2027-02-01' })], query).status, 'no-match');
  assert.equal(parseRows([row()], { ...query, mode: 'transfer' }).status, 'no-match');
  assert.equal(parseRows([row({ 5: 'POL ETD 2027-02-30\nPOD ETA 2027-03-08' })], query).status, 'unrecognized');
  assert.equal(parseRows([{ cells: direct.slice(2, 9) }], query).status, 'unrecognized');
});

test('accepts clipboard TSV with multiline cells while keeping action unconfirmed', () => {
  const header = 'No.\tService\tVessel Voyage\tPOL POD\tTerminal\tETD ETA\tOriginal ETD\tCY Cut Time\tSailing Days\tAction';
  const unavailable = Object.assign([...direct], { 0: '3', 2: 'SITC XIN\n2701N', 8: 'Liner 16Days\nNo Space', 9: '' });
  const available = Object.assign([...direct], { 9: '' });
  const { sailings } = parseText([header, available.join('\t'), unavailable.join('\t')].join('\r\n'), query);
  assert.deepEqual(sailings.map(item => [item.vessel, item.bookable]), [['SITC SHUNDE', null]]);
});

test('accepts mixed tabs and newlines from an Edge copy that omits the nonselectable action buttons', () => {
  const text = [
    'No.\tLane\tVessel & Voyage\tPOL → POD\tTerminal\tETD → ETA\tOriginal ETD\tCY Cut Time\tSailing Days\tAction',
    '1\tVTX3\t', 'SITC XIN', '2701N', 'POL LAEM CHABANG', 'POD SHANGHAI', 'LCT\t',
    'POL ETD 2027-01-01', 'POD ETA 2027-01-16', '2027-01-01 02:00\t2026-12-30 12:00\t', 'Liner 16Days', 'No Space',
    '2\tVTX1\t', 'SITC SHUNDE', '2701N', 'POL LAEM CHABANG', 'POD SHANGHAI', 'LCT\t',
    'POL ETD 2027-01-01', 'POD ETA 2027-01-08', '2026-12-30 22:00\t2026-12-28 17:00\t', 'Liner 7Days', 'Space',
  ].join('\r\n');
  const { sailings } = parseText(text, query);
  assert.deepEqual(sailings.map(item => [item.vessel, item.etd, item.eta, item.bookable]), [
    ['SITC SHUNDE', '2027-01-01', '2027-01-08', null],
  ]);
});

test('recognizes transfer rows with receipt port and keeps evidence scoped to the route', () => {
  const transfer = ['', ...direct.slice(0, 4), 'THSHT', ...direct.slice(4)];
  const criteria = { ...query, mode: 'transfer' };
  const result = parseRows([{ cells: transfer, bookingEnabled: true }], criteria);
  assert.equal(result.sailings[0].mode, 'transfer');
  assert.equal(result.sailings[0].receiptPort, 'THSHT');
  assert.equal(parseRows([{ cells: transfer, bookingEnabled: true }], { ...criteria, receiptPort: 'THLCH' }).status, 'no-match');
  assert.equal(parseRows([{ cells: transfer, bookingEnabled: true }], { ...criteria, receiptPort: 'THSHT' }).status, 'ok');
  assert.equal(parseRows([{ cells: transfer, bookingEnabled: true }], query).status, 'no-match');
  assert.equal(parseRows([{ cells: transfer, bookingEnabled: true }], { ...criteria, transit: 'SGSIN' }).status, 'no-match');
  transfer[5] = 'Unrecognized receipt location';
  assert.deepEqual(parseRows([{ cells: transfer, bookingEnabled: true }], criteria).sailings, []);
});
