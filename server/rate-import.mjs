import XLSX from './vendor/sitc-materials/vendor/xlsx.full.min.cjs';
import directory from '../data/fallback-public.json' with { type: 'json' };
import '../assets/rate-engine.js';

const { parseRateText, parseLssText } = globalThis.SitcRates;
const clean = raw => String(raw ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');
const key = raw => clean(raw).toUpperCase().replace(/\s+/g, '');
const cell = (r, c) => XLSX.utils.encode_cell({ r, c });
const shortNames = {
  Kawasaki: ['KAWASAKI 川崎'], Sakaisenboku: ['界泉北'], Sendai: ['仙台（Sendai）'],
  HaiPhong: ['HPH'], DaNang: ['DAD'], Bangkok: ['曼谷'], HoChiMinh: ['胡志明', 'HCM', 'CAT LAI'],
  PortKlangWest: ['巴生（西港）', '巴生西', '巴生（西）'], PortKlangNorth: ['巴生（北港）', '巴生北'],
  PasirGudang: ['古荡'], Subic: ['苏比克(SUBIC)'], Batangas: ['PHBTG 八打雁'], Iloilo: ['ILOILO伊洛伊洛'],
  Davao: ['达沃'], CagayanDeOro: ['卡加延'], ManilaNorth: ['马尼拉北'], ManilaSouth: ['马尼拉南'],
  Cebu: ['CEB'], Jakarta: ['JKT'], Surabaya: ['SUB'], Batam: ['Batam 巴淡岛', '巴淡岛'],
  Makassar: ['MAKASSAR/孟加锡', '孟加锡'], Chattogram: ['吉大'], Yangon: ['仰光', '仰光(MMRGN)'],
  Chennai: ['钦奈'], Visakhapatnam: ['维沙', '纬纱'],
};
const portNames = new Map();
for (const dest of directory.destination_groups.flatMap(group => group.ports)) {
  const port = directory.ports[dest];
  for (const alias of [dest, port.zh, port.en, port.code, ...(shortNames[dest] || [])]) {
    portNames.set(key(alias), dest);
  }
}
const port = label => portNames.get(key(label)) || '';

// Never walk !ref: the legacy special tariff declares all 65,536 rows used.
// Index only populated cells and propagate values inside actual merges.
function sheetValues(name, sheet) {
  const entries = Object.keys(sheet).filter(id => /^[A-Z]+\d+$/.test(id) && clean(sheet[id]?.v))
    .map(id => ({ ...XLSX.utils.decode_cell(id), value: clean(sheet[id].v), id }));
  if (entries.length > 80000 || entries.some(({ r, c }) => r >= 3000 || c >= 1024)) {
    throw new Error('运价表范围过大');
  }
  const merges = new Map();
  for (const { s, e } of sheet['!merges'] || []) {
    const first = cell(s.r, s.c);
    if (!sheet[first]) continue;
    if ((1 + e.c - s.c) * (1 + e.r - s.r) + merges.size > 100000) throw new Error('合并范围过大');
    for (let r = s.r; r <= e.r; r++) {
      for (let c = s.c; c <= e.c; c++) merges.set(cell(r, c), first);
    }
  }
  const get = (r, c, merged = true) => {
    if (c == null || c < 0 || r < 0) return '';
    const id = cell(r, c);
    return sheet[merged && merges.get(id) || id]?.v ?? '';
  };
  const at = (r, c, merged) => clean(get(r, c, merged));
  return { name, entries, get, at };
}

function iso(year, month, day) {
  const date = new Date(Date.UTC(+year, month - 1, +day));
  return date.getUTCFullYear() === +year && date.getUTCMonth() === month - 1 && date.getUTCDate() === +day
    ? date.toISOString().slice(0, 10) : '';
}

function dateOf(raw, date1904 = false) {
  if (typeof raw === 'number') {
    const value = XLSX.SSF.parse_date_code(raw, { date1904 });
    return value ? iso(value.y, value.m, value.d) : '';
  }
  const parts = clean(raw).match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  return parts ? iso(...parts.slice(1)) : '';
}

function item(label, destination, rate, issue = '') {
  return { label, source: rate.source, destination, rate: { ...rate, destination }, ...(issue && { issue }) };
}

function baseRef(raw) {
  const commodity = raw.match(/(纺织品|非纺)$/)?.[1] || '';
  const name = raw.replace(/(纺织品|非纺)$/, '').trim();
  const service = name.match(/^([A-Z0-9]+)\s+([A-Z]{3})$/i)?.[1] || (name === '巴生西' ? 'KCM' : '');
  const destination = port(service && name.includes(' ') ? name.split(' ').at(-1) : name);
  return { destination, service, commodity };
}

// A named base service can itself be marked "direct". Preserve that restriction
// on the reference instead of reusing the transit leg's different routing.
function completeReferences(rows) {
  const bases = new Map();
  for (const { rate } of rows) {
    if (!rate.destination || rate.quote_mode !== 'fixed') continue;
    if (!bases.has(rate.destination)) bases.set(rate.destination, []);
    bases.get(rate.destination).push(rate);
  }
  for (const { rate } of rows) {
    const ref = rate.base_ref;
    if (!ref?.destination) continue;
    const options = (bases.get(ref.destination) || []).filter(candidate =>
      (!ref.service || ref.service === candidate.service) && ref.commodity === candidate.commodity);
    for (const field of ['service', 'via']) {
      const values = new Set(options.map(option => option[field]));
      if (!ref[field] && values.size === 1) ref[field] = options[0][field];
    }
  }
}

// The master tariffs put several ports' weight notes in a single footer.
// Keep a shared effective date, then apply only explicit scope restrictions.
function chargeNotes(raw, destination, label, commodity) {
  const lines = String(raw).trim().replace(/^\d+、/, '').split(/\r?\n|(?<=。)(?=ETD)/).map(clean).filter(Boolean);
  const prefix = lines.length > 1 && /^ETD.*起$/i.test(lines[0]) ? lines.shift() + ' ' : '';
  return lines.filter(note => {
    if (note.startsWith('海防含皮')) return destination === 'HaiPhong';
    if (note.startsWith('岘港含皮')) return destination === 'DaNang';
    if (note.includes('哥打基纳巴卢港')) return label.includes('哥打基纳巴卢');
    if (note.includes('西马含皮')) {
      return ['PortKlangWest', 'PortKlangNorth', 'PasirGudang'].includes(destination) || label.includes('关丹');
    }
    if (note.includes('吉大港') && note.includes('非纺')) return destination === 'Chattogram' && commodity !== '纺织品';
    if (note.includes('巴淡除外')) return destination !== 'Batam';
    if (note.includes('柬埔寨不包含在内')) return destination !== 'Sihanoukville' && !/金边|柴桢/.test(label);
    return true;
  }).map(line => prefix + line);
}

function generalRows({ name, entries, get, at }, header, date1904) {
  const result = [];
  const columns = entries.filter(p => p.r === header);
  const col = regex => columns.find(p => regex.test(p.value))?.c;
  const pod = col(/^(目的港|港口)$/), begin = col(/^执行日期/), price = col(/^(运价|20GP)/);
  const terms = col(/^备注/), lss = col(/^LSS$/i), sailing = col(/^(班期|船期)$/);
  if (pod == null || begin == null || price == null) throw new Error('缺少运价表表头');
  const includesLss = /含\s*LSS/i.test(at(header, price));
  const charges = entries.filter(p => p.r > header && p.c === 1 && /超重费|轻货|优惠/.test(p.value))
    .map(p => get(p.r, p.c));
  const end = Math.max(...entries.map(p => p.r));
  for (let r = header + 1; r <= end; r++) {
    const line = at(r, 0);
    if (/^其他费用|^以上均为|^询价/.test(line)) break;
    const label = String(get(r, pod)).trim();
    if (!label || (!at(r, begin) && !at(r, price))) continue;
    const commodity = label.match(/(纺织品|非纺)$/)?.[1] || '';
    const destination = port(label.replace(/(纺织品|非纺)$/, ''));
    const schedule = at(r, sailing);
    const service = schedule.match(/(?:^|\s)([A-Z][A-Z0-9]+)$/)?.[1] || (name === '日韩' ? schedule : '');
    const remarks = [at(r, terms), terms != null && at(r, terms + 1) !== at(r, terms) ? at(r, terms + 1) : ''].filter(Boolean).join(' ');
    const mode = at(r, price);
    const owner = /^(COC|SOC)$/i.test(mode) ? mode : '';
    const sourceCol = owner ? price + 1 : price;
    let raw = at(r, sourceCol);
    if (!owner && at(header, price) === '20GP') {
      const gp = at(r, col(/^40GP$/), false), hc = at(r, col(/^40H[QC]$/), false);
      if (gp || hc) raw = [raw, gp, hc].join('/');
    }
    const prices = parseRateText(raw);
    const fees = at(r, lss);
    const amounts = parseLssText(fees);
    const included = includesLss || /(?:^|[^不])含\s*LSS|LSS已含/i.test(remarks);
    const from = dateOf(get(r, begin), date1904);
    const via = remarks.match(/VIA\s*([^\s,()]+)/i)?.[1];
    const rate = {
      source: name + '!' + cell(r, sourceCol), valid_from: from, valid_to: null,
      service, commodity: commodity || owner,
      delivery: /TO\s*DOOR/i.test(remarks) ? 'CY-DOOR' : /TO\s*CY/i.test(remarks) ? 'CY-CY' : '',
      via: via ? port(via) : /直航|直达/.test(line) ? 'direct' : '',
      ...prices, lss_included: included ? true : amounts ? false : null, lss: included ? null : amounts,
      remark: [schedule && !service ? schedule : '', remarks,
        ...charges.flatMap(raw => chargeNotes(raw, destination, label, commodity))].filter(Boolean).join(' '),
    };
    if (!raw) rate.quote_mode = 'on_request';
    if (prices?.quote_mode === 'relative') {
      rate.base_ref = baseRef(prices.base_label);
      rate.via ||= rate.base_ref.destination;
    }
    if (prices?.of) {
      rate.rate20 = prices.of['20GP'];
      rate.rate40 = prices.of['40HC'];
    }
    if (/暂停接[货载]|不接载/.test(remarks) && !/DG\s*暂停/.test(remarks)) rate.status = 'refused';
    if (/单票确认接载/.test(remarks)) rate.status = 'on_request';
    let issue = '';
    if (!from) issue = '执行日期待确认';
    else if (raw && !prices) issue = '无法解析运价 ' + raw;
    else if (fees && fees !== '/' && !amounts) issue = '无法解析 LSS ' + fees;
    else if (included && amounts) issue = '已含 LSS 与另收金额冲突';
    result.push(item(label, destination, rate, issue));
  }
  return result;
}

// Grouped rates share a source cell. Port Klang is deliberately not split:
// only the operator can associate the special tariff with a specific terminal.
const groups = new Map([
  ['日基港(关西+九洲)', ['Osaka', 'Kobe', 'Moji', 'Hakata']],
  ['日基港(关东+NGO)', ['Tokyo', 'Yokohama', 'Nagoya']],
  ['仙台/常陆那珂', ['Sendai', 'Hitachinaka']],
  ['四/川/清/德', ['Yokkaichi', 'Kawasaki', 'Shimizu', 'Tokuyama']],
  ['高雄/台中', ['Kaohsiung', 'Taichung']],
  ['雅加达/泗水', ['Jakarta', 'Surabaya']],
  ['台中/基隆/高雄', ['Taichung', 'Keelung', 'Kaohsiung']],
  ['清水&四日', ['Shimizu', 'Yokkaichi']],
]);

function specialRows({ name, at, entries }, portLimit) {
  const from = dateOf(entries.find(p => /ETD/i.test(p.value))?.value);
  if (!from) throw new Error('缺少特种箱报价执行日期');
  const footer = entries.find(p => /以上运价\s*LSS/i.test(p.value))?.value || '';
  const doors = footer.match(/TO\s*DOOR运费含([^,]+)/i)?.[1];
  const rows = [];
  for (const { r, c, id, value } of entries) {
    const tier = value.match(/\(第([一二])档\)/);
    if (!tier) continue;
    const group = at(r - 1, c);
    const label = value.replace(tier[0], '').trim();
    const portName = label.replace(/\(.*$/, '').trim();
    const targets = groups.get(label) || [port(portName)];
    const both = group + ' ' + label;
    const delivery = label.match(/CY-(CY|DOOR)/i)?.[0].toUpperCase() || '';
    const included = /(?:^|[^不])含\s*LSS|同含/i.test(both);
    const rate = {
      source: name + '!' + id, valid_from: from, valid_to: null,
      service: label.match(/\(([A-Z]+\d*)\)$/)?.[1] || '',
      via: /HCM转|胡志明中转/.test(both) ? 'HoChiMinh' : /HPH转/.test(both) ? 'HaiPhong' : /直达/.test(both) ? 'direct' : '',
      applies_to: ['FR', 'OT'], weight_tier: tier[1] === '一' ? 1 : 2, delivery,
      lss_included: included ? true : /LSS另收/i.test(footer) ? false : null, lss: null,
      includes: delivery === 'CY-DOOR' ? doors || group : delivery === 'CY-CY' ? 'LSS' : '',
      remark: delivery ? label : group,
      bands: {}, band_status: {}, band_services: {}, price_band_override: {},
    };
    if (portName === '马尼拉南' && /马尼拉南港IG&OH的框架箱与OW同价/i.test(group)) {
      rate.price_band_override.FR = { none: 'width', height: 'width' };
    }
    if (portName === '马尼拉北' && group.includes('马尼拉南港')) rate.remark = '';
    if (portName !== '香港' && group.includes('香港码头超限')) rate.remark = '';
    if (portLimit && portName === portLimit[1]) {
      rate.max_gross_kg = Number(portLimit[2]) * 1000;
      rate.remark += ' ' + portLimit[0];
    }
    const errors = [];
    for (const [index, [band, title]] of Object.entries({ none: '不超', height: '单超高', width: '单超宽', both: '双超' }).entries()) {
      const source = at(r + index + 1, c);
      if (!source || /不建议接载|单票|一票一议/.test(source)) {
        rate.band_status[band] = 'on_request';
        if (source) rate.remark += ' ' + title + source;
        continue;
      }
      if (/不接载|暂停接载/.test(source)) {
        rate.band_status[band] = 'refused';
        continue;
      }
      const restriction = source.match(/\(([a-z]+\d+)\)$/i);
      const pair = source.startsWith(title) && parseLssText(source.slice(title.length).replace(/\([a-z]+\d+\)$/i, ''));
      if (!pair) {
        errors.push(title + '价格待核对');
        rate.band_status[band] = 'on_request';
        continue;
      }
      rate.bands[band] = pair;
      if (restriction) rate.band_services[band] = restriction[1].toUpperCase();
    }
    for (const dest of targets) rows.push(item(label, dest, rate, errors.join('，')));
  }
  return rows;
}

function reeferRows({ name, entries, at }) {
  const rows = [];
  const periods = entries.filter(p => p.r === 0 && /ETD/i.test(p.value)).sort((a, b) => b.c - a.c);
  const labels = entries.filter(p => p.c === 0 && p.r > 1);
  if (periods.length * labels.length > 30000) throw new Error('冷箱报价表范围过大');
  // A merged "单票单议" or suspension may cover several labelled ports.
  // Drop section headings which have no price or status in any period.
  const data = labels.filter(({ r }) => periods.some(({ c }) => at(r, c) || at(r, c + 1)));
  for (const { value, c } of periods) {
    const from = dateOf(value);
    const last = value.match(/-(\d{1,2})$/);
    if (!from || !last || at(1, c) !== '20尺' || at(1, c + 1) !== '40尺' || at(1, c + 2) !== 'INCL') {
      throw new Error('冷箱价格期或表头无效');
    }
    const [y, m, d] = from.split('-').map(Number);
    const next = Number(last[1]) < d;
    const to = iso(y + (next && m === 12 ? 1 : 0), next ? (m % 12) + 1 : m, last[1]);
    if (!to) throw new Error('冷箱截止日无效');
    for (const { r } of data) {
      const label = at(r, 0);
      if (!label) continue;
      const raw = at(r, c), second = at(r, c + 1);
      const numbers = [raw, second].map(v => /^\d+(?:\.\d{1,2})?$/.test(v) ? Number(v) : null);
      const includes = at(r, c + 2);
      const unavailable = /不接载|暂停接/.test(raw);
      const noPrice = unavailable || /单票|一票一议/.test(raw) || (!raw && !second);
      const delivery = label.match(/CY-(CY|DOOR)/i)?.[0].toUpperCase() || '';
      const targets = groups.get(label) || [port(delivery ? label.split(' ')[0] : label)];
      const rate = {
        source: name + '!' + cell(r, c), valid_from: from, valid_to: to, delivery, includes,
        lss_included: /LSS/i.test(includes) ? true : null,
        quote_mode: noPrice ? 'on_request' : 'fixed',
        of: { 20: numbers[0], 40: numbers[1] },
        ...(unavailable && { status: 'refused', remark: raw }),
      };
      const issue = !noPrice && numbers.includes(null) ? '冷箱金额待核对' : '';
      for (const dest of targets) rows.push(item(label, dest, rate, issue));
    }
  }
  return rows;
}

export function parseRateWorkbook(buffer) {
  const workbook = XLSX.read(buffer, { type: 'buffer', cellFormula: false, cellHTML: false, cellText: false });
  const rows = [];
  let kind;
  for (const name of workbook.SheetNames) {
    const values = sheetValues(name, workbook.Sheets[name]);
    const header = values.entries.find(p => /^执行日期$/.test(p.value))?.r;
    let current, parsed;
    if (name === '特种箱报价表') {
      current = 'special';
      const limit = clean(workbook.Sheets['箱尺寸']?.A15?.v).match(/^([^:]+):\s*超过(\d+(?:\.\d+)?)吨总重量.*/);
      parsed = specialRows(values, limit);
    } else if (values.at(1, 1) === '20尺' && values.at(1, 3) === 'INCL') {
      current = 'reefer';
      parsed = reeferRows(values);
    } else if (header != null) {
      current = 'general';
      parsed = generalRows(values, header, workbook.Workbook?.WBProps?.date1904);
    } else continue;
    if (kind && kind !== current) throw new Error('请按报价类型分别上传工作簿');
    kind = current;
    rows.push(...parsed);
  }
  if (!rows.length) throw new Error('未识别到运价记录');
  if (kind === 'general') completeReferences(rows);
  const seen = new Map();
  for (const row of rows) {
    if (!row.destination) continue;
    const { destination, valid_from, service, via, delivery, commodity } = row.rate;
    const id = JSON.stringify([destination, valid_from, service, via, delivery, commodity]);
    const previous = seen.get(id);
    if (previous) row.issue = previous.issue = '相同日期及条件有多条运价，请核对';
    else seen.set(id, row);
  }
  return { kind, rows };
}
