// SITC's code lists as its booking page received them on 2026-12-24. A row is the code, the English and the local name;
// a name left out repeats the one before it. The package types are those the booking assistant recorded, which are the same.
import { createRequire } from 'node:module';

const loaded = createRequire(import.meta.url)('../../server/vendor/sitc-assistant/package-options.js');
const packages = Array.isArray(loaded) ? loaded : globalThis.SitcPackageOptions;
const named = (rows, ...fields) => rows.map(([code, name = code, local = name]) => ({ [fields[0]]: code, [fields[1]]: name, [fields[2]]: local }));
const packageRows = rows => named(rows, 'packageCode', 'packageName', 'packageNameCn');
const options = rows => named(rows, 'codeValue', 'displayValue', 'displayValueCn');

export const packageTypes = packageRows(packages.map(({ value, label, localName }) => [value, label, localName || null]));
export const dgPackageTypes = packageRows([
  ['BAGS', 'BAG(S)', '包'], ['BALE', 'BALE(S)', '包,捆'], ['BOX', 'BOX(ES)'], ['BUKETS', 'BUKETS', '桶'], ['BUNDLE', 'BUNDLE(S)'],
  ['CASE', 'CASE(S)', 'CASE'], ['CR', 'CRATE', '板条箱'], ['CTNS', 'CARTON(S)', '纸箱'], ['CY', 'CYLINDER', '钢瓶'], ['DRUM', 'DRUM(S)', '桶装'],
  ['IT', 'ISO TANK(S)', 'ISO罐'], ['JERRICANS', 'JERRICANS', '油桶'], ['PAILS', 'PAIL(S)'], ['PALT', 'PALLET(S)', '塑料托盘'],
  ['PC', 'PLASTIC CASES', '塑料箱'], ['PKGS', 'PACKAGE(S)'], ['TANK', 'TANK(S)', 'TANK'], ['UNIT', 'UNIT(S)'],
  ['UP', 'UNPACKED OR UNPACKAGED', '未包装或未包装'], ['WA', 'INTERMEDIATE BULK CONTAINER (IBC)'], ['WDCA', 'WOODEN CASE(S)', '木箱'],
  ['WP', 'WOODEN PALLETS', '木托盘'],
]);
export const containerTypes = Object.entries({
  '20FR': 2800, '20GP': 2250, '20HC': 2340, '20HH': 2560, '20HR': 3250, '20OT': 2180, '20RF': 3000, '20TK': 4200, '40FH': 5240,
  '40FR': 5100, '40GP': 3730, '40HC': 3900, '40HH': 4700, '40HR': 4720, '40OH': 4060, '40OT': 3980, '40RF': 3180, '40T1': 17200,
  '40TK': 12670, '45HC': 4700, '45HR': 6050, '45TK': 5000,
}).map(([equipmentCode, tareWeight]) => ({ equipmentCode, tareWeight }));
export const equipment = containerTypes.map(item => item.equipmentCode);
export const transportTerms = [
  'CFS-CFS', 'CFS-CY', 'CFS-DOOR', 'CY-CFS', 'CY-CY', 'CY-DOOR', 'CY-FO', 'CY-TKL', 'DOOR-CFS', 'DOOR-CY', 'DOOR-DOOR', 'DOOR-FO', 'FI-CY',
  'FI-FO', 'FI-TKL', 'TKL-CY', 'TKL-FO', 'TKL-TKL',
];
export const cargoTypes = named([
  ['0015', 'DOOR OPEN', '半开门'], ['0001', 'DRY', '普通'], ['0014', 'EMPTY', '空箱'], ['0022', 'EMPTY&DG', '空箱半危'],
  ['0018', 'FR(FV)', 'FR超高和超宽'], ['0020', 'FR(OH)', 'FR超高'], ['0017', 'FR(OW)', 'FR超宽'],
  ['0023', 'FR-4(OL)', 'FR(OL)[FR超长]'], ['0024', 'FR-5(OL AND OW)', 'FR-5[FR超长和超宽]'],
  ['0025', 'FR-6(OL AND OW AND OH)', 'FR-6[FR超长超宽超高]'], ['0026', 'FR-7(OL AND OH)', 'FR-7[FR超长和超高]'],
  ['0004', 'HAZARDOUS', '全危'], ['0005', 'HG-1(ONE BAR)', '单挂衣'], ['0006', 'HG-2(TWO BARS)', '双挂衣'],
  ['0019', 'OT(OH)', 'OT超高'], ['0002', 'REEFER', '冻货'], ['0016', 'SCRAPS', '废品'], ['0003', 'SEMI-HAZ', '半危'],
  ['0021', 'WASTE PAPER', '废纸'],
], 'code', 'name', 'nameCn');
export const dictionaries = {
  DELIVERY_DOCMENT_METHOD: options([
    ['1', 'BILL OF LADING', '提单'], ['2', 'SEA WAYBILL', '海运提单'], ['3', 'TELEX RELEASE BL', '电放提单'],
    ['4', 'ORIGINAL BL', '正本提单'],
  ]),
  BOOKING_WEB_STATUS_COM: options([
    ['0', 'PENDING', '等待订舱'], ['1', 'ACCEPTED', '确认订舱'], ['2', 'WAITING', 'WAITING'], ['3', 'CANCELED', '取消订舱'],
    ['4', 'BKG LOCKED', '锁定'], ['5', 'BKG UNLOCKED', '解锁'], ['6', 'MF_COMPLETED', '完船确认'], ['7', 'FRT_COMPLETED', '费用确认'],
    ['8', 'CHANGING', '修改申请'], ['9', 'CANCELING', '取消申请'], ['10', 'DRAFT', '草稿'], ['11', 'APPLYING', '申请'],
    ['12', 'M/F LOCKED', '结算部锁船'], ['13', 'S/I APPLYING', '补录申请'], ['14', 'S/I DRAFT', '补录草稿'],
    ['15', 'SPLIT COMBINE APPLYING', '拆并单申请'], ['16', 'SPLIT COMBINE CANCEL', '拆并单取消'], ['17', 'SUB REPORT APPLYING', '分报分出申请'],
    ['18', 'SUB REPORT CANCEL', '分报分出取消'], ['19', 'SPLIT APPLYING', '拆单申请'], ['20', 'SPLIT CANCEL APPLYING', '拆单取消申请'],
    ['21', 'COMBINE APPLYING', '并单申请'], ['22', 'COMBINE CANCEL APPLYING', '并单取消申请'],
  ]),
  PAID_TYPE: options([['0', 'PP'], ['1', 'CC']]),
  DOC_DG_DIVISION_PACKAGING_GROUP: options([['II', 'Ⅱ'], ['III', 'Ⅲ'], ['I', 'Ⅰ'], ['-']]),
  MKT_SOC_FULL_EMPTY: options([
    ['0', 'FULL OUT, FULL IN', '重去重回'], ['1', 'FULL OUT, EMPTY IN', '重去空回'], ['2', 'EMPTY OUT, FULL IN', '空去重回'],
    ['3', 'EMPTY OUT, EMPTY IN', '空去空回'],
  ]),
  SOC_CONTAINER_SIZE: options([['BZ', 'GENERAL SIZE', '标准集装箱尺寸'], ['NBZ', 'NOT GENERAL SIZE', '非标准集装箱尺寸']]),
  DOC_SOCRETURN: options([['0', 'ONE WAY', '单程'], ['1', 'ROUNDTRIP', '双程']]),
  DOC_DG_UN_TEMPERATURE: options((
    '3088 3101 3102 3103 3104 3105 3106 3107 3108 3109 3110 3111 3112 3113 3114 3115 3116 3117 3118 3119 3120 3126 3127 3128 ' +
    '3183 3184 3185 3186 3187 3188 3190 3191 3192 3221 3222 3223 3224 3225 3226 3227 3228 3229 3230 3231 3232 3233 3234 3235 ' +
    '3236 3237 3238 3239 3240 3531 3532 3533 3534 3545').split(' ').map(un => [un])),
};
