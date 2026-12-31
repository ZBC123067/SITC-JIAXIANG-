import runtime from '../vendor/sitc-materials/runtime.cjs';
import { reviewCatalog } from '../assistant-cargo.mjs';
import { letterTransit } from '../assistant-booking-rules.mjs';

const { core, ports } = runtime;
const titles = {
  pol: ['起运港', 'Port of loading'],
  pod: ['最终目的港', 'Final destination port'],
  requested_etd: ['希望开航日期', 'Preferred departure date'],
  route: ['可订航次', 'Available sailing'],
  container_row: ['要修改的箱行', 'Container row to change'],
  type: ['箱型', 'Container type'],
  quantity: ['箱量', 'Container count'],
  cargoType: ['箱内货类', 'Cargo class'],
  'cargo.type': ['货物属性', 'Cargo category'],
  reeferMode: ['冷柜运行方式', 'Reefer operation'],
  shipper: ['发货人公司全称', 'Shipper’s full company name'],
  consignee: ['收货人公司全称', 'Consignee’s full company name'],
  actualShipper: ['实际发货人全称', 'Actual shipper’s full name'],
  bookingParty: ['订舱方', 'Booking party'],
  notify: ['通知人', 'Notify party'],
  commodity: ['货物描述', 'Description of goods'],
  commodityName: ['品名', 'Commodity name'],
  grossWeight: ['整票毛重（公斤）', 'Total gross weight (kg)'],
  netWeight: ['净重（公斤）', 'Net weight (kg)'],
  packageType: ['包装类型', 'Package type'],
  packageDesc: ['包装描述', 'Package description'],
  packages: ['总件数', 'Number of packages'],
  volume: ['总体积（立方米）', 'Total volume (m³)'],
  remark: ['备注', 'Remarks'],
  hsCode: ['HS Code', 'HS code'],
  shippingMark: ['唛头', 'Shipping marks'],
  priceRemark: ['价格备注', 'Rate notes'],
  payType: ['运费付款方式', 'Freight payment'],
  transportTerms: ['运输条款', 'Transport terms'],
  freeTime: ['F/T 审批号', 'F/T approval number'],
  billType: ['提单类型', 'Bill of lading type'],
  vessel: ['指定船名航次', 'Requested vessel and voyage'],
  hint: ['运输路径', 'Routing'],
  providedPOT: ['中转港', 'Transshipment port'],
  providedPOR: ['接货地', 'Place of receipt'],
  service: ['服务', 'Service'],
  msds: ['覆盖全部 UN 号的 MSDS 原件', 'MSDS covering all UN numbers'],
};
const hints = {
  actualShipper: ['（相同可回“同发货人”）', ' (or “same as shipper”)'],
  payType: ['（预付或到付）', ' (prepaid or collect)'],
  packageType: ['（如纸箱、托盘）', ' (cartons, pallets, etc.)'],
  hsCode: ['（至少 6 位数字）', ' (at least 6 digits)'],
  'cargo.type': ['（普货、冷藏、危险品或特种货）', ' (dry, reefer, dangerous or special)'],
  type: ['（如 20GP、40HC）', ' (e.g. 20GP or 40HC)'],
  quantity: ['（正整数）', ' (positive integer)'],
  ventilation: ['（关闭、百分比或 CBM/H）', ' (closed, % or CBM/H)'],
};
const choices = {
  PP: ['预付', 'Prepaid'],
  CC: ['到付', 'Collect'],
  DRY: ['普货', 'Dry cargo'],
  REEFER: ['冷藏', 'Reefer'],
  DG: ['危险品', 'Dangerous goods'],
  SPECIAL: ['特种货', 'Special cargo'],
  NOR: ['冻代干', 'Non-operating reefer'],
  OPERATING: ['运行制冷', 'Operating'],
  direct: ['直达', 'Direct'],
  transfer: ['中转', 'Transfer'],
  earliest: ['最近一班', 'Earliest available'],
  CLOSED: ['关闭', 'Closed'],
  'SEMI-HAZ': ['半危', 'Semi-hazardous'],
  HAZARDOUS: ['全危', 'Hazardous'],
};
export const t = (lang, zh, en) => (lang === 'en' ? en : zh);
const pick = (lang, pair) => pair?.[lang === 'en' ? 1 : 0];
export function label(path, lang, ask = false) {
  const [scope, group, index] = path.split('.');
  const key = path.split('.').at(-1);
  const def = scope === 'cargo' ? reviewCatalog.groups[group] : undefined;
  const name = pick(lang, def?.fields[key] || titles[path] || titles[key]);
  const row = def && /^\d+$/.test(index) ? Number(index) + 1 : null;
  const prefix = def
    ? pick(lang, def.name) + (row ? ' ' + row : '') + ' · '
    : scope === 'containers' && +group
      ? t(lang, '第 ' + (+group + 1) + ' 行 · ', 'Row ' + (+group + 1) + ' · ')
      : '';
  const hint = ask && (!def || key === 'ventilation') ? pick(lang, hints[path] || hints[key]) : '';
  return prefix + (name || t(lang, '请核对相关资料', 'Details to verify')) + (hint || '');
}
function portName(code, lang, short = false) {
  const p = ports.resolve(code).port;
  return p ? (lang === 'en' ? p.name : p.localName || p.name) + (short ? '' : ' (' + code + ')') : code;
}
function value(path, v, lang) {
  if (['fields.pol', 'fields.pod', 'routing.providedPOR', 'routing.providedPOT'].includes(path))
    return portName(v, lang);
  if (path === 'fields.grossWeight') return Number(v).toLocaleString('en-US', { maximumFractionDigits: 6 }) + ' kg';
  if (path.endsWith('.direction')) return v === '1' ? t(lang, '双程', 'Round trip') : t(lang, '单程', 'One way');
  if (/^(cargo\.|routing\.hint|fields\.payType|requested_etd)/.test(path)) return pick(lang, choices[v]) || v;
  return v;
}
const boxes = (s, lang, short = false) =>
  s.containers
    .map((row) =>
      [
        row.quantity && row.type
          ? row.quantity + ' × ' + row.type
          : row.type || (row.quantity && row.quantity + t(lang, ' 个柜', ' containers')),
        !short && row.cargoType && (pick(lang, choices[row.cargoType]) || row.cargoType),
      ]
        .filter(Boolean)
        .join(' ')
    )
    .filter(Boolean)
    .join(' + ');
export function summary(slots, lang) {
  return [portName(slots.fields.pol, lang) + ' → ' + portName(slots.fields.pod, lang), boxes(slots, lang)].join(
    ' · '
  );
}
function routeText(r, lang) {
  return [
    r.vessel,
    r.voyage,
    r.etd,
    pick(lang, choices[r.mode]),
    r.service,
    r.terminal,
    r.eta ? 'ETA ' + r.eta : '',
    r.receiptPort,
    ...(r.viaCodes || []),
    ...(r.legs || []).map((x) => [x.vessel, x.voyage].filter(Boolean).join(' ')),
  ]
    .filter(Boolean)
    .join(' ');
}
function item(state, path) {
  const lang = state.lang;
  if (path === 'container_row')
    return (
      label(path, lang) +
      t(lang, '（1–' + state.slots.containers.length + '）', ' (1–' + state.slots.containers.length + ')')
    );
  if (state.ambiguous[path]?.length)
    return label(path, lang) + ' · ' + state.ambiguous[path].map((p) => portName(p.code, lang)).join(' / ');
  if (path === 'route')
    return state.choices?.length
      ? t(lang, '请选择航次（回复序号）', 'Choose a sailing by number')
      : t(lang, '未找到可订航次，请另选开航日期', 'No bookable sailing. Please give another date');
  if (state.perBox && path === 'fields.grossWeight')
    return t(lang, '整票总毛重（公斤），请勿只填每柜重量', 'Total gross weight in kg for all containers');
  const reason = state.extra?.[path]?.reason;
  const note = typeof reason === 'string' ? reason : reason?.[lang];
  return label(path, lang, true) + (note ? ' — ' + note : '');
}

function recap(state, changed) {
  const { slots: s, lang, missing } = state;
  const keys = new Set(
    changed
      .filter((k) => !missing.includes(k) && !k.startsWith('cargo.sections.'))
      .map((k) => (k.startsWith('containers.') ? 'containers' : k))
  );
  if (keys.size < 2 && !changed.some((k) => k.startsWith('containers.'))) return '';
  const known = [];
  if (keys.has('fields.pol') && keys.has('fields.pod')) {
    known.push(portName(s.fields.pol, lang, true) + ' → ' + portName(s.fields.pod, lang, true));
    keys.delete('fields.pol');
    keys.delete('fields.pod');
  }
  if (keys.delete('requested_etd')) known.push(value('requested_etd', s.requested_etd, lang));
  if (keys.delete('containers')) known.push(boxes(s, lang, true));
  if (keys.has('fields.commodity') && s.fields.commodityName === s.fields.commodity)
    keys.delete('fields.commodityName');
  for (const k of keys) {
    const v = core.getPath(s, k);
    if (!v) continue;
    const name = ['cargo.type', 'fields.commodity', 'fields.grossWeight'].includes(k) ? '' : label(k, lang) + ' ';
    known.push(name + value(k, v, lang));
  }
  const text = known.filter(Boolean).join(' · ');
  if (text.length > 150) return t(lang, '已记下 ' + known.length + ' 项信息', 'Noted ' + known.length + ' details');
  return text && t(lang, '已记下 ', 'Noted ') + text;
}

export function prompt(state, changed = []) {
  const { slots: s, lang, missing } = state;
  const ask = missing.filter(
    (k) =>
      !(k === 'fields.packageDesc' && missing.includes('fields.packageType')) &&
      !(k === 'fields.commodityName' && missing.includes('fields.commodity')) &&
      !(k.endsWith('.cargoType') && missing.includes('cargo.type'))
  );
  state.asked = ask[0] === 'route' && state.choices?.length ? ['route'] : ask.slice(0, 3);
  const reply = [];
  const known = recap(state, changed);
  if (known) reply.push(known);
  reply.push(
    pick(
      lang,
      [
        ['请补充以下信息', 'Please provide'],
        ['还缺以下信息', 'Still needed'],
        ['为完成订舱，请补充', 'To complete your booking, please provide'],
      ][(state.revision - 1) % 3]
    )
  );
  for (const [i, key] of state.asked.entries()) reply.push(i + 1 + '. ' + item(state, key));
  if (state.asked.includes('route') && state.choices?.length) {
    for (const [i, row] of state.choices.entries()) reply.push('  [' + (i + 1) + '] ' + routeText(row, lang));
  }
  return reply.join('\n');
}

export function review(state) {
  const { slots: s, lang } = state;
  const lines = [t(lang, '请核对本次订舱', 'Review your booking')];
  if (state.original) lines.push(t(lang, '补充原申请 ', 'Supplement for ') + state.original.reference);
  const push = (key, v) => {
    if (!v || key.startsWith('cargo.sections.')) return;
    const derived = key.startsWith('fields.') && state.defaults[key.slice(7)];
    lines.push(
      '• ' +
        label(key, lang) +
        '  ' +
        value(key, v, lang) +
        (derived ? t(lang, '（自动带出）', ' (auto-filled)') : '')
    );
  };
  push('fields.pol', s.fields.pol);
  push('fields.pod', s.fields.pod);
  push('requested_etd', s.requested_etd);
  lines.push('• ' + t(lang, '所选航次  ', 'Selected sailing  ') + routeText(s.route, lang));
  lines.push('• ' + t(lang, '箱型箱量  ', 'Containers  ') + boxes(s, lang));
  function details(prefix, data) {
    for (const [k, v] of Object.entries(data)) {
      const path = prefix + '.' + k;
      if (['fields.pol', 'fields.pod', 'cargo.sections'].includes(path)) continue;
      if (v && typeof v === 'object') details(path, v);
      else push(path, v);
    }
  }
  details('routing', { ...s.routing, providedPOT: letterTransit(s) });
  details('cargo', s.cargo);
  details('fields', s.fields);
  lines.push(
    t(
      lang,
      '以上是本次订舱的完整信息，请回复‘确认’提交；如需修改，请直接指出要改的项。',
      'Please review all the booking details above. Reply ‘Confirm’ to submit, or tell me what to change.'
    )
  );
  return lines.join('\n');
}
