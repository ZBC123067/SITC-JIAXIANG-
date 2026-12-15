import test from 'node:test';
import assert from 'node:assert/strict';
import XLSX from '../server/vendor/sitc-materials/vendor/xlsx.full.min.cjs';
import { parseRateWorkbook } from '../server/rate-import.mjs';

// Small in-memory fixtures keep these tests independent of local tariff files.
function workbook(name, data, merges = [], format = 'xls') {
  const sheet = XLSX.utils.aoa_to_sheet(data);
  sheet['!merges'] = merges.map(XLSX.utils.decode_range);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, name);
  return XLSX.write(book, { type: 'buffer', bookType: format });
}

const header = ['航线', '班期', '港口', '', '运价', '', '', '', 'LSS', '执行日期', '备注'];

test('normal tariffs parse date serials, merged service and LSS cells, and reference port prices', () => {
  const data = [
    header,
    ['马来西亚', '周四 KCM', '巴生（西港）', '', '$1165/$2330/$2330', '', '', '', '$165/330', 46310],
    ['', '', '巴生（北港）', '', '$800/1600', '', '', '', '', 46310],
    ['', '周五 CBX2', '巴生（北港）', '', '', '', '', '', '', 46310],
    ['中转', '周四/日', 'BELAWAN 勿拉湾', '', '巴生西+$200/$600/$600', '', '', '', '$165/330', 46310],
    ['其他费用', '4、ETD8.18起，西马含皮18吨以上小柜超重费另收'],
    ['', '5、哥打基纳巴卢港目的港收取超重费'],
  ];
  const { kind, rows } = parseRateWorkbook(workbook('马来西亚', data, ['B2:B3', 'I2:I3']));
  assert.equal(kind, 'general');
  assert.equal(rows.length, 4);
  const [west, north, missing, transit] = rows;
  assert.equal(west.source, '马来西亚!E2');
  assert.equal(west.destination, 'PortKlangWest');
  assert.equal(west.rate.valid_from, '2026-10-15');
  assert.deepEqual(west.rate.of, { '20GP': 1165, '40GP': 2330, '40HC': 2330 });
  assert.match(west.rate.remark, /超重费/);
  assert.doesNotMatch(west.rate.remark, /哥打|4、/);
  assert.equal(north.destination, 'PortKlangNorth');
  assert.equal(north.rate.service, 'KCM');
  assert.deepEqual(north.rate.lss, { 20: 165, 40: 330 });
  assert.equal(missing.rate.lss_included, null);
  assert.equal(missing.rate.quote_mode, 'on_request');
  assert.equal(transit.destination, '');
  assert.equal(transit.issue, undefined);
  assert.equal(transit.rate.base_ref.destination, 'PortKlangWest');
  assert.equal(transit.rate.base_ref.service, 'KCM');
  assert.equal(transit.rate.add['40GP'], 600);
});

test('split mixed weight rules by port while preserving dates and unscoped conditions', () => {
  const { rows } = parseRateWorkbook(workbook('香港海防', [
    header,
    ...['香港', '海防', '岘港'].map(p => ['', '周二 CJV3', p, '', '100/200', '', '', '', '120/240', 46310]),
    ['其他费用', '4、ETD 2026/12/12起\n海防含皮重柜超重费 100/50\n岘港含皮轻货优惠 50'],
    ['', '另有超重费请单票确认'],
  ]));
  assert.equal(rows[0].rate.remark, '另有超重费请单票确认');
  assert.match(rows[1].rate.remark, /2026\/12\/12起 海防/);
  assert.doesNotMatch(rows[1].rate.remark, /岘港/);
  assert.match(rows[2].rate.remark, /2026\/12\/12起 岘港/);
  assert.doesNotMatch(rows[2].rate.remark, /海防/);
});

test('relative prices preserve restrictions on the named base service', () => {
  const { rows } = parseRateWorkbook(workbook('印尼', [
    header,
    ['印尼直航', '周四 CMI', '雅加达', '', '$1165/$2330/$2330', '', '', '', '$165/330', 46359],
    ['中转点', '周四', 'BITUNG 比通', '', 'CMI JKT运价+$900/1800', '', '', '', '$165/330', 46359],
  ]));
  const [base, transit] = rows.map(row => row.rate);
  assert.equal(transit.base_ref.via, 'direct');
  assert.equal(transit.base_ref.destination, 'Jakarta');
  assert.equal(transit.base_ref.service, 'CMI');
  assert.equal(transit.via, 'Jakarta');
  const quote = globalThis.SitcRates.resolveGeneralRate({
    base_rate_periods: [base, { ...transit, destination: 'Bitung' }],
  }, { destination: 'Bitung', via: 'Jakarta', etd: '2026-12-04' });
  assert.deepEqual(quote.of, { '20GP': 2065, '40GP': 4130, '40HC': 4130 });
});

test('conflicts, unsupported amount syntax and invalid dates stay out of automatic import', () => {
  const data = [header, ...[
    ['CJV6', '$310/820/620', '2026-11-25'], ['CJV6', '$300/900/650', '2026-11-25'],
    ['CJV5', '???', '2026-11-27'], ['CJV4', '$310/820/620', '2026-11-31'],
  ].map(([service, rate, date]) => ['', service, '香港', '', rate, '', '', '', '120/240', date])];
  const { rows } = parseRateWorkbook(workbook('香港海防', data));
  assert.equal(rows.length, 4);
  assert.ok(rows.every(row => row.issue));
  assert.throws(() => parseRateWorkbook(workbook('无关内容', [['标题']])));
});

test('commodity and embedded LSS stay specific to their tariff scope', () => {
  const { rows } = parseRateWorkbook(workbook('孟缅', [
    ['航线', '班期', '港口', '', '运价（含LSS）', '执行日期', '备注'],
    ['', '周五 CBX2', '吉大 纺织品', '', '$2750/$4200/$4200', '2026/12/04', '只能预付'],
    ['', '周五 CBX2', '吉大 非纺', '', '$2650/$4100/$4100', '2026/12/04', '只能预付'],
  ]));
  assert.deepEqual(rows.map(row => row.rate.commodity), ['纺织品', '非纺']);
  assert.ok(rows.every(row => row.destination === 'Chattogram' && row.rate.lss_included && !row.issue));
});

test('special bands retain restricted services, merged non-acceptance and Manila FR overrides', () => {
  const data = [
    ['执行日期：ETD 2026/12/14'],
    ['西马线', '', '马尼拉（马尼拉南港IG&OH的框架箱与OW同价，建议使用OT）'],
    ['巴生（第二档）', '古荡（第二档）', '马尼拉南（第一档）'],
    ['不超 2100/3000', '不超 2100/3000', '不超 1000/1500'],
    ['单超高 2500/3800', '单超高 2500/3800', '单超高 1200/1900'],
    ['单超宽 7800/9000（cbx2）', '不建议接载', '单超宽 7500/7500'],
    ['双超 8000/9400（cbx2）', '', '双超 8000/8000'],
    ['以上运价LSS另收'],
  ];
  const { kind, rows } = parseRateWorkbook(workbook('特种箱报价表', data, ['A2:B2', 'B6:B7']));
  assert.equal(kind, 'special');
  const [klang, pasir, manila] = rows;
  assert.equal(klang.destination, '');
  assert.equal(klang.rate.weight_tier, 2);
  assert.equal(klang.rate.valid_from, '2026-12-14');
  assert.equal(klang.rate.lss_included, false);
  assert.equal(klang.rate.bands.width[20], 7800);
  assert.deepEqual(klang.rate.band_services, { width: 'CBX2', both: 'CBX2' });
  assert.equal(pasir.destination, 'PasirGudang');
  assert.deepEqual(pasir.rate.band_status, { width: 'on_request', both: 'on_request' });
  assert.deepEqual(manila.rate.price_band_override.FR, { none: 'width', height: 'width' });
});

test('reefer weeks preserve year rollover, grouped status, inclusion text and the actual closing day', () => {
  const data = [
    ['', '执行日期：ETD 2025/12/29-04', '', '', '执行日期：ETD 2026/12/07-13'],
    ['区域', '20尺', '40尺', 'INCL', '20尺', '40尺', 'INCL'],
    ['马来西亚'],
    ['巴生/槟城/古荡', 1200, 2100, 'LSS RCS', 1700, 2600, 'LSS '],
    ['MIRI 美里', '单票单议', '', '', '单票单议'],
    ['SIBU 泗务'],
  ];
  const { kind, rows } = parseRateWorkbook(workbook('Sheet1', data, ['B5:B6', 'E5:E6'], 'xlsx'));
  assert.equal(kind, 'reefer');
  assert.equal(rows.length, 6);
  assert.deepEqual(rows[0].rate.of, { 20: 1700, 40: 2600 });
  assert.equal(rows[0].rate.valid_to, '2026-12-13');
  assert.equal(rows[0].rate.includes, 'LSS');
  assert.equal(rows[2].rate.quote_mode, 'on_request');
  assert.equal(rows.at(-1).rate.valid_to, '2026-01-04');
});
