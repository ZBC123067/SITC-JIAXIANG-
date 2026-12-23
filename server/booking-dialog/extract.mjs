import runtime from '../vendor/sitc-materials/runtime.cjs';
import { sitcEquipmentType, sitcPackageCode } from '../package-types.mjs';

const { core, ports, options } = runtime;
const han = /\p{Script=Han}/u;
const edit =
  /改成|改为|改到|修改|换成|换到|更正|调整|变更|改一下|\b(?:change|replace|correct|update|instead|make it|switch)\b/i;
const strip = (s) => s.replace(/^(?:修改|改为|改成|换成|改到|为|是|还是|用|to\b|is\b|[:=])\s*/i, '').trim();
const numerals = {
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
};
const count = (s) => String(numerals[s?.toLowerCase()] || s || '');
const int = '(?:\\d{1,7}|[一二两三四五六七八九十]|one|two|three|four|five)';
const sizes =
  /(?:20|40|45)\s*(?:['’尺]|[- ]?(?:ft|feet|foot)\.?)?\s*(?:high[- ]?cubes?|standard|GP|HQ|HC|RF|HR|RH|FR|OT|TK|FH|HH|OH|T1|高柜|高箱|普柜|平柜|普箱|冷柜|冷箱|框架箱|开顶柜)|大高柜|高柜|大柜|小柜/gi;
const sizeOf = (raw) => {
  const s = raw.replace(/(?:ft|feet|foot)\.?|[\s'’尺-]/gi, '').toUpperCase();
  if (['大柜', '大高柜', '高柜'].includes(s)) return '40HC';
  if (s === '小柜') return '20GP';
  return sitcEquipmentType(
    s
      .replace(/高柜|高箱|HIGHCUBES?/, 'HC')
      .replace(/普柜|平柜|普箱|STANDARD/, 'GP')
      .replace(/冷柜|冷箱|RH/, 'RF')
      .replace('框架箱', 'FR')
      .replace('开顶柜', 'OT')
  );
};
const lookup = new Map();
for (const p of ports.all) {
  for (const name of [p.name, p.localName, p.code].filter(Boolean)) lookup.set(name.toUpperCase(), name);
}
const escaped = (s) => s.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');
const portPattern = new RegExp(
  [...lookup.keys(), '巴生港', 'PORT KLANG']
    .sort((a, b) => b.length - a.length)
    .map(escaped)
    .join('|'),
  'gi'
);

export function language(raw, prior = 'zh') {
  const text = raw
    .normalize('NFKC')
    .replace(portPattern, ' ')
    .replace(sizes, ' ')
    .replace(/\b(?:HS\s*(?:CODE)?|UN|IMO|ETD)\s*\d+(?:[./-]\d+)*\b|(?<=\d)(?:KGS?|MT|CTNS|CBM|M3)\b/gi, ' ')
    .replace(
      /\b(?:POL|POD|POR|POT|ETD|ETA|HS(?:\s*CODE)?|UN|IMO|MSDS|CBM|KGS?|MT|CTNS|CY|PP|CC|DG|SOC|NOR|FT)\b/gi,
      ' '
    );
  if (
    /\b(?:please|book|from|change|cancel|confirm|need|weight|shipment|update|correct|shipper|consignee)\b/i.test(
      text
    ) &&
    !/我要|订舱|改为|改成|帮我|请问|发货人|收货人|发往|到|至|开航|起运港|目的港/.test(text)
  )
    return 'en';
  if (han.test(text) || han.test(raw)) return 'zh';
  if (/[a-zA-Z]{2,}/.test(text) && !/^[\d\s.+/-]*[A-Z]{2,}\d*[\s\d./-]*$/.test(text.trim())) return 'en';
  return /^(?:YES|OK|CONFIRM|CANCEL|BOOK|HELP|NO|ENGLISH)$/i.test(raw.trim()) ? 'en' : prior;
}

export function classify(raw) {
  const text = raw
    .trim()
    .replace(/[。!！.，,]+$/g, '')
    .trim();
  if (
    /^(?:请|麻烦|帮我|please\s+)*(?:取消(?:这[票次个]|本次|当前)?(?:订舱|申请|对话)?|不订了|算了不订了|cancel(?: (?:this |the |my )?(?:booking|request|shipment))?)[吧了]?$/i.test(
      text
    )
  )
    return 'cancel';
  if (
    /转(?:接)?人工|人工(?:客服|服务)|找(?:个)?客服|找业务员|^人工$|\b(?:human|live agent|speak to (?:an? )?agent|customer service)\b/i.test(
      text
    )
  )
    return 'human';
  if (
    /怎么又|还是不对|不满意|太差|投诉|错了|不对|不靠谱|搞错|不行|有问题|靠谱吗|认真的吗|确定吗|搞什么|为什么又|有完没完|\b(?:wrong|again\?|not right|terrible|not happy|unhappy|frustrated|incorrect|are you sure)\b/i.test(
      text
    )
  )
    return 'dissatisfied';
  if (
    /^(?:确认(?:提交|订舱)?|可以(?:提交)?|对的|没问题|是的|确认无误|confirm(?:ed)?|yes(?:,? (?:confirm|please))?|ok(?:ay)?|correct|looks good|no problem|go ahead|submit)$/i.test(
      text
    )
  )
    return 'confirm_booking';
  if (edit.test(text)) return 'modify_booking';
  return null;
}

function localDay(time, region, extra = 0) {
  return new Date(time + (region === 'MY' ? 8 : 7) * 3600000 + extra * 86400000).toISOString().slice(0, 10);
}

function dates(text, now, region) {
  const m = text.match(/(?<!\d)(\d{4})\s*[-./年]\s*(\d{1,2})\s*[-./月]\s*(\d{1,2})(?:\s*[日号])?(?!\d)|\b(\d{4})(\d\d)(\d\d)\b/);
  if (m) {
    const [year, month, day] = m.slice(m[1] ? 1 : 4);
    return [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
  }
  if (/今天|\btoday\b/i.test(text)) return localDay(now, region);
  if (/明天|\btomorrow\b/i.test(text)) return localDay(now, region, 1);
  if (/后天/i.test(text)) return localDay(now, region, 2);
  if (/最近一班|最早一班|最快一班|\b(?:earliest|next available|asap)\b/i.test(text)) return 'earliest';
  const short = text.match(/(\d{1,2})\s*月\s*(\d{1,2})[日号]?/);
  if (short) {
    const today = localDay(now, region);
    const suffix = '-' + short[1].padStart(2, '0') + '-' + short[2].padStart(2, '0');
    return String(+today.slice(0, 4) + (suffix < today.slice(4) ? 1 : 0)) + suffix;
  }
  if (/^\d{1,2}[/-]\d{1,2}[/-]\d{4}$/.test(text)) return 'ambiguous';
  const en = text.match(/\b(?:\d{1,2}\s+[A-Z]{3,9}|[A-Z]{3,9}\s+\d{1,2})\s+\d{4}\b/i)?.[0];
  if (en && /jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec/i.test(en)) {
    const parsed = Date.parse(en + ' UTC');
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString().slice(0, 10);
  }
}

function readPorts(part, asked, set, state) {
  const role = part.match(
    /起运港|起始港|装货港|装港|最终目的港|目的港|卸货港|接货地|中转港|\b(?:POL|POD|POR|POT|origin|destination|port of loading|port of discharge)\b/i
  )?.[0];
  const path = !role
    ? null
    : /接货地|^POR$/i.test(role)
      ? 'routing.providedPOR'
      : /中转港|^POT$/i.test(role)
        ? 'routing.providedPOT'
        : /起运港|起始港|装货港|装港|POL|origin|loading/i.test(role)
          ? 'fields.pol'
          : 'fields.pod';
  const matches = [...part.matchAll(portPattern)].filter(
    (m) => !/[a-z]/i.test(part[m.index - 1] || '') && !/[a-z]/i.test(part[m.index + m[0].length] || '')
  );
  const choosing = Object.keys(state.ambiguous || {}).find((key) =>
    state.ambiguous[key].some((p) => p.code === part.toUpperCase() || p.localName === part)
  );
  const port = (key, raw) => {
    if (!key || !raw) return;
    const data = ports.resolve(raw);
    if (data.status === 'exact') {
      set(key, data.port.code);
      delete state.ambiguous[key];
    } else {
      state.ambiguous[key] = data.candidates.slice(0, 3);
      set(key, '');
    }
  };
  if (path && matches.length >= 2 && (edit.test(part) || /由|从|\bfrom\b/i.test(part))) {
    const previous = core.getPath(state.slots, path);
    if (matches.length !== 2 || (previous && previous !== ports.resolve(matches[0][0]).port?.code)) {
      state.uncertain = true;
    } else port(path, matches[1][0]);
    return true;
  }
  if (
    matches.length >= 2 &&
    /到|至|发往|→|->|[-–—/]|\bto\b/i.test(part.slice(matches[0].index + matches[0][0].length, matches[1].index))
  ) {
    port('fields.pol', matches[0][0]);
    port('fields.pod', matches[1][0]);
    if (matches.length > 2) state.uncertain = true;
    return true;
  }
  if (path) {
    const raw = strip(part.slice(part.indexOf(role) + role.length).trim());
    port(path, matches.at(-1)?.[0] || raw);
    return true;
  }
  if (matches.length === 1 && (part === matches[0][0] || /^(从|到|去|发往|from |to )/i.test(part))) {
    port(
      choosing ||
        (/^(到|去|发往|to )/i.test(part)
          ? 'fields.pod'
          : asked.find((x) => ['fields.pol', 'fields.pod'].includes(x))),
      matches[0][0]
    );
    return true;
  }
  return false;
}

function containerRows(text) {
  const found = [];
  let end = 0;
  for (const m of text.matchAll(sizes)) {
    const before = text.slice(end, m.index);
    const after = text.slice(m.index + m[0].length);
    const left = before.match(
      new RegExp('(?:^|[^0-9./-])(' + int + ')\\s*(?:[x×*个只条]|containers? of)?\\s*$', 'i')
    );
    const right =
      after.match(new RegExp('^\\s*[x×*]\\s*(' + int + ')(?!\\d)', 'i')) ||
      after.match(new RegExp('^\\s*(' + int + ')\\s*(?:个|只|条|柜|containers?\\b)', 'i'));
    const qty = left?.[1] || right?.[1];
    found.push({ type: sizeOf(m[0]), quantity: count(qty) });
    end = m.index + m[0].length + (right?.[0].length || 0);
  }
  return found;
}

function addContainers(state, text, set) {
  const rows = state.slots.containers;
  const parsed = containerRows(text);
  const row = text.match(/第\s*([一二两三四五六七八九十\d]+)\s*(?:行|组|种)|\brow\s*(\d+)/i);
  const selection = state.rowChoice && text.match(/^(?:第|row\s*)?([一二两三四五六七八九十\d]+)(?:行)?$/i);
  let target = selection ? Number(count(selection[1])) - 1 : row ? Number(count(row[1] || row[2])) - 1 : null;
  if (parsed.length === 2 && edit.test(text)) {
    const [a, b] = [...text.matchAll(sizes)];
    const link = text.slice(a.index + a[0].length, b.index);
    if (/^\s*(?:改为|改成|换成|调整为|变更为|to\b|with\b)/i.test(link)) {
      const old = parsed.shift();
      const candidates = rows
        .map((r, i) => (r.type === old.type && (!old.quantity || r.quantity === old.quantity) ? i : -1))
        .filter((i) => i >= 0);
      if (candidates.length !== 1 || (target !== null && target !== candidates[0])) {
        state.uncertain = true;
        return;
      }
      target = candidates[0];
    }
  }
  if (selection && !parsed.length) parsed.push(state.rowChoice);
  const qty = text.match(
    new RegExp('(?:箱量|柜量|数量|qty|quantity|make it)\\s*(?:改为|改成|:|to)?\\s*(' + int + ')', 'i')
  );
  const units = text.match(new RegExp('(?:^|[^\\d.])(' + int + ')\\s*(?:个?柜|个集装箱|containers?\\b)', 'i'));
  const bare = text.match(new RegExp('^\\s*(' + int + ')(?:个|只|柜|箱| containers?)?\\s*$', 'i'));
  const change = text.match(
    new RegExp('(?:改成|改为|改到|换成|change to)\\s*(' + int + ')\\s*(?:个?柜|个|containers?)\\s*$', 'i')
  );
  const quantity = count(
    qty?.[1] ||
      change?.[1] ||
      units?.[1] ||
      (state.asked?.some((x) => /^containers\.\d+\.quantity$/.test(x)) ? bare?.[1] : '')
  );
  if (!parsed.length && !quantity) return;
  if (!parsed.length) parsed.push({ quantity });
  else if (parsed.length === 1 && quantity && !parsed[0].quantity) parsed[0].quantity = quantity;
  if (target !== null && (!Number.isInteger(target) || target < 0 || target >= rows.length)) {
    state.uncertain = true;
    return;
  }
  const adding = /另加|再加|再要|增加|\badd\b/i.test(text);
  const replaceAll = parsed.length > 1 && edit.test(text) && target === null;
  if (replaceAll) rows.length = 0;
  for (const box of parsed) {
    const same = rows.map((x, i) => (x.type === box.type ? i : -1)).filter((i) => i >= 0);
    let i =
      target ??
      (adding || replaceAll
        ? rows.length
        : same.length === 1
          ? same[0]
          : rows.length <= 1 && parsed.length === 1
            ? 0
            : rows.length);
    if (target === null && rows.length > 1 && parsed.length === 1 && !adding && same.length !== 1) {
      state.rowChoice = box;
      return;
    }
    if (i >= 20) {
      state.uncertain = true;
      return;
    }
    rows[i] ||= {};
    for (const key of ['type', 'quantity']) if (box[key]) set('containers.' + i + '.' + key, box[key]);
    state.rowChoice = false;
  }
}

const people =
  /^(实际发货人|发货人|收货人|通知人|通知方|订舱方|actual shipper|shipper|consignee|notify(?: party)?|booking party)(?:名称|公司全称|全称)?\s*(.*)$/i;
function party(line) {
  const m = line.match(people);
  if (!m) return;
  const k = /实际|actual/i.test(m[1])
    ? 'actualShipper'
    : /发货|shipper/i.test(m[1])
      ? 'shipper'
      : /收货|consignee/i.test(m[1])
        ? 'consignee'
        : /通知|notify/i.test(m[1])
          ? 'notify'
          : 'bookingParty';
  return [k, strip(m[2])];
}

function numberKg(raw, unit = '') {
  const n = Number(raw.replace(/,/g, ''));
  return /^(?:吨|公吨|t|mt|tonnes?|tons?)$/i.test(unit) ? String(Number((n * 1000).toFixed(6))) : String(n);
}
const packageNames = {
  纸箱: 'CTNS',
  纸箱包装: 'CTNS',
  托盘: 'PALT',
  木托盘: 'PALT',
  编织袋: 'BAGS',
  袋装: 'BAGS',
  桶装: 'DRUM',
};
const isSame = (v) =>
  /^(?:(?:同|与|和)?发货人(?:相同|一致)?|一样|相同|一致|同上|same(?: as (?:the )?shipper)?)$/i.test(v);

const compact = (s) =>
  s
    .trim()
    .replace(/^(?:请|please\s+)?(?:修改|更正|(?:change|update)\s+(?:the\s+)?)/i, '')
    .trim();
const groupFields = {
  'cargo.dg.0.': core.dgLabels,
  'cargo.special.0.': core.specialFields,
  'cargo.hanging.0.': core.hangingFields,
  'cargo.soc.0.': core.socFields,
  'cargo.reefer.': core.reeferFields,
};
function tagged(line, state, set) {
  const parts = line.match(/^([^:]{1,60})\s*:\s*(.+)$/);
  if (!parts) return false;
  let key = core.fieldFor(parts[1]),
    value = parts[2].trim();
  if (key?.startsWith('dg.')) key = 'cargo.' + key.replace('dg.', 'dg.0.');
  const wanted = state.asked?.find((p) => p.startsWith('cargo.') && p !== 'cargo.type');
  if (!key || wanted) {
    for (const [prefix, fields] of Object.entries(groupFields)) {
      if (key && !wanted?.startsWith(prefix)) continue;
      const found = Object.entries(fields).find(([, label]) =>
        [label].flat().some((s) => s.toLowerCase() === parts[1].trim().toLowerCase())
      );
      if (found) {
        key = prefix + found[0];
        break;
      }
    }
  }
  if (!key || !/^(fields|routing|cargo)\./.test(key) || /(?:approvalKey|etdRaw|testOnly)$/.test(key)) return false;
  if (key === 'fields.etd') return false;
  if (key.startsWith('fields.')) value = core.normalizeBookingCargoField(key.slice(7), value);
  set(key, options.resolve(key, value)?.value || value);
  return true;
}

const perBox = /每个?(?:集装箱|柜|箱)|\/\s*(?:个?柜|箱|集装箱|containers?|boxes?|cntr)|\b(?:each|per\s+(?:container|box|cntr))\b/i;
const perBoxNote = /^(?:按|是|指|为|算)?\s*(?:每个?(?:集装箱|柜|箱)(?:计算|算)?|each|per\s+(?:container|box|cntr))$/i;

function splitParts(text) {
  // Keep punctuation in company suffixes and English dates. Treat labelled
  // fields on one line just like separate lines in a booking instruction.
  return text
    .replace(/\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}),\s*(\d{4})\b/gi, '$1 $2')
    .replace(
      /(?:^|\s+)((?:起运港|最终目的港|目的港|开航日期|箱量|数量|箱型|货物描述|货描|货物属性|整票毛重|毛重|实际发货人|发货人|收货人|包装类型|运费付款方式|POL|POD|ETD|POR|POT|container(?: type)?|qty|quantity|cargo type|cargo description|commodity|gross weight|actual shipper|shipper|consignee|HS code|package type|pay type)\s*:)/gi,
      '\n$1'
    )
    .split(/[,，](?!\s*(?:ltd|limited|inc|corp|llc|plc|llp)\b)|[;；。\n]+/i)
    .map(compact)
    .filter(Boolean);
}

function shortDescription(parts) {
  const candidates = parts.filter(
    (p) =>
      /^[\p{L}][\p{L} \-]{0,60}$/u.test(p) &&
      !p.match(portPattern) &&
      !classify(p) &&
      !/订舱|普货|冷藏|危险品|特殊|特种|付款|预付|到付|纸箱|托盘|大柜|小柜|今天|明天|后天|天气|谢谢|你好|\b(?:book|shipment|dry|cargo|general|hazardous|reefer|special|please|cartons?|pallets?|prepaid|collect|today|tomorrow|thanks|hello|joke)\b/i.test(
        p
      )
  );
  if (candidates.length === 1) return candidates[0];
}

export function extract(state, raw, now) {
  const s = state.slots;
  const text = core
    .sanitizeText(raw.normalize('NFKC'))
    .replace(/(\d),(?=\d{3}(?:\D|$))/g, '$1')
    .trim();
  const parts = splitParts(text);
  // A unit qualifier can be a separate clause, including a correction in a later message.
  const unitCorrection = parts.some((part) => perBoxNote.test(part));
  const old = structuredClone(s);
  const written = new Set();
  const set = (path, value) => {
    if (value === undefined) return;
    if (written.has(path) && core.getPath(s, path) !== value && !edit.test(text)) state.uncertain = true;
    core.setPath(s, path, value);
    written.add(path);
    if (path.startsWith('fields.')) delete state.defaults[path.slice(7)];
  };
  const asked = [...(state.asked || ['fields.pol', 'fields.pod', 'requested_etd'])];
  const dateParts = [];
  let same = false;
  const cat = (type) => set('cargo.type', type);
  if (/测试资料|DO NOT SUBMIT|\bTEST ONLY\b|仅供测试/i.test(text)) state.testOnly = true;
  for (const p of parts) {
    const person = party(p);
    if (person) {
      const [key, name] = person;
      if (key === 'actualShipper' && isSame(name)) same = true;
      else if (name) set('fields.' + key, name);
      continue;
    }
    if (isSame(p) && (asked.includes('fields.actualShipper') || /发货人|shipper/i.test(p))) {
      same = true;
      continue;
    }
    readPorts(
      p,
      asked.filter((k) => !written.has(k)),
      set,
      state
    );
    const hs = p.match(/(?:hs(?:\s*code)?|海关编码|商品编码)\s*[:为]?\s*([\d.]+)/i);
    const bareHs = asked.includes('fields.hsCode') && /^\d{4,10}$/.test(p);
    if (!bareHs) dateParts.push(hs ? p.replace(hs[0], '') : p);
    const mode = /直达|\bdirect\b/i.test(p) ? 'direct' : /中转|\btrans(?:fer|shipment)\b/i.test(p) ? 'transfer' : '';
    if (mode) set('routing.hint', mode);
    const feeder = p.match(/^(?:服务|service)?\s*:?\s*(SHT|PAT|TPT|LKB)$/i);
    if (feeder) set('routing.service', feeder[1].toUpperCase());
    const weight =
      p.match(
        /(?:毛重|净重|重量|货重|gross(?: weight)?|net weight|weight|g\.?w\.?)\s*(?:改为|改成|还是|为|是|:|to|is)?\s*(-?\d+(?:\.\d+)?)\s*(公斤|千克|吨|公吨|kgs?|kilograms?|mt|tonnes?|tons?|t\b)?/i
      ) || p.match(/(?:^|\s)(-?\d+(?:\.\d+)?)\s*(公斤|千克|吨|公吨|kgs?|kilograms?|mt|tonnes?|tons?|t\b)/i);
    const boxWeight = perBox.test(p) && (weight || /\d+(?:\.\d+)?\s*(?:公斤|千克|公?吨|kg|mt|tons?|t\b)/i.test(p));
    if (boxWeight || (weight && unitCorrection) || perBoxNote.test(p)) {
      state.perBox = true;
    } else if (weight) {
      const net =
        /净重|net weight/i.test(p) ||
        (asked.length === 1 && asked[0] === 'fields.netWeight' && !/毛重|gross|g\.?w\.?/i.test(p));
      set(net ? 'fields.netWeight' : 'fields.grossWeight', numberKg(weight[1], weight[2]));
      if (!net) state.perBox = false;
    }
    const volume =
      p.match(/(?:总体积|体积|(?:total\s+)?volume)\s*(?:改为|改成|:|to|is)?\s*(\d+(?:\.\d+)?)/i) ||
      p.match(/^(\d+(?:\.\d+)?)\s*(?:立方米|方|m\^?3|cbm|cubic met(?:er|re)s?)$/i);
    if (volume) set('fields.volume', volume[1]);
    const commodity = p.match(
      /^(?:货描|货物描述|货物名称|货物|品名|commodity(?: name)?|cargo desc(?:ription)?|goods)\s*(.+)$/i
    );
    const simple = p.match(/^([\p{Script=Han}]{1,15})普货$/u);
    if (commodity) {
      const value = strip(commodity[1]).replace(/^(?:普货|dry cargo)\s*/i, '');
      if (value && !/^(?:属性|类型)/.test(value)) {
        if (/^commodity name|^品名/i.test(p)) set('fields.commodityName', value);
        if (!/^commodity name|^品名/i.test(p) || !s.fields.commodity) set('fields.commodity', value);
      }
    } else if (simple) set('fields.commodity', simple[1]);
    if (hs || bareHs) set('fields.hsCode', (hs?.[1] || p).replaceAll('.', ''));
    const pay = /预付|\b(?:freight prepaid|prepaid|PP)\b/i.test(p)
      ? 'PP'
      : /到付|\b(?:collect|CC)\b/i.test(p)
        ? 'CC'
        : '';
    if (pay) set('fields.payType', pay);
    const packages =
      p.match(/(\d+)\s*(?:件|纸箱|托盘|cartons?|ctns?|pallets?|pkgs?|packages?)(?![a-z])/i) ||
      p.match(/^(?:总?件数|(?:number of )?packages?|package count)\s*(?:[:为是]|is)?\s*(\d+)$/i);
    if (packages) set('fields.packages', packages[1]);
    const pack = p.match(
      /纸箱|木?托盘|编织袋|袋装|桶装|\b(?:cartons?|ctns?|pallets?|palt|pkgs?|drums?|bags?)\b/i
    )?.[0];
    if (pack) set('fields.packageType', packageNames[pack] || sitcPackageCode(pack));
    const dry = /普货|普通货物|非危险品|\b(?:dry|general cargo|non[- ]hazardous)\b/i.test(p);
    const hazardous = /危险品|危品|\b(?:dg|hazardous|dangerous goods)\b/i.test(
      p.replace(/非危险品|non[- ]hazardous/gi, '')
    );
    if (dry && hazardous) state.uncertain = true;
    if (dry) cat('DRY');
    else if (hazardous) cat('DG');
    if (/特种箱|\bspecial (?:equipment|cargo)\b/i.test(p)) cat('SPECIAL');
    const cold = /冷[冻藏柜箱]|运行制冷|\breefer\b/i.test(p);
    if (core.norDeclaration(p) || cold) {
      const nor = core.norDeclaration(p);
      if (s.cargo.type !== 'DG' || nor) cat('REEFER');
      set('cargo.reeferMode', nor ? 'NOR' : 'OPERATING');
      if (nor) delete s.cargo.reefer;
    }
    const temperature = p.match(/(-?\d+(?:\.\d+)?)\s*(?:°\s*([CF])|([CF])\b|摄氏度|华氏度)/i);
    if (temperature) {
      const flash = /闪点|flash point/i.test(p);
      const prefix = flash ? 'cargo.dg.0.flashPoint' : 'cargo.reefer.temperature';
      set(prefix, temperature[1]);
      set(
        prefix + (flash ? 'Unit' : 'Degree'),
        (temperature[2] || temperature[3] || (/华氏/.test(p) ? 'F' : 'C')).toUpperCase()
      );
    }
    const vent = p.match(/(?:通风口?|vent(?:ilation)?)\s*(?:为|:)?\s*(关闭|closed|\d+(?:\.\d+)?\s*(?:%|cbm\/h))/i);
    if (vent) set('cargo.reefer.ventilation', vent[1] === '关闭' ? 'CLOSED' : vent[1].toUpperCase());
    if (/\bSOC\b|自备箱/i.test(p)) set('cargo.sections.soc', true);
    if (/挂衣箱|挂衣柜|garment on hanger/i.test(p)) set('cargo.sections.hanging', true);
    if (/双程|单程|round trip|one way/i.test(p)) set('cargo.soc.0.direction', /双程|round trip/i.test(p) ? '1' : '0');
    const un = [...p.matchAll(/\bUN\s*(?:No\.?)?\s*:?\s*(\d{4})\b/gi)];
    for (const [index, m] of un.entries()) set('cargo.dg.' + index + '.unNo', m[1]);
    const cls = p.match(/(?:IMO\s*(?:Class)?|危险品等级|Class)\s*:?\s*([1-9](?:\.\d)?[A-Z]?)/i);
    if (cls) set('cargo.dg.0.imoClass', cls[1]);
    if (
      !person &&
      !commodity &&
      !weight &&
      !volume &&
      !hs &&
      !temperature &&
      !vent &&
      !pay &&
      !pack &&
      !un.length &&
      !cls &&
      !/^(?:pol|pod|起运港|目的港|最终目的港|接货地|中转港|por|pot|箱型|container|数量|qty|etd)\s*:/i.test(p)
    )
      tagged(p, state, set);
  }
  const region = ports.resolve(s.fields.pol).port?.country || s.region;
  if (state.perBox && !written.has('fields.grossWeight') && !/^\d+(?:\.\d+)?$/.test(text)) {
    set('fields.grossWeight', '');
  }
  for (const part of dateParts) {
    const day = dates(part, now, region);
    if (!day) continue;
    if ((part.match(/\d{4}\s*[-./年]\s*\d{1,2}\s*[-./月]\s*\d{1,2}/g) || []).length > 1) state.uncertain = true;
    set('requested_etd', day);
  }
  addContainers(state, text, set);
  if (!s.fields.commodity && written.has('cargo.type') && written.has('fields.grossWeight')) {
    set('fields.commodity', shortDescription(parts));
  }
  if (same && s.fields.shipper) set('fields.actualShipper', s.fields.shipper);
  if (s.cargo.dg?.length && (!s.cargo.type || s.cargo.type === 'DRY') && !written.has('cargo.type')) cat('DG');
  if (s.containers.some((row) => /FR$/.test(row.type)) && !s.cargo.type) cat('SPECIAL');
  if (s.containers.some((row) => /RF$|HR$/.test(row.type)) && !s.cargo.type) cat('REEFER');
  if (
    !written.size &&
    !classify(text) &&
    parts.length === 1 &&
    !/[?？]|聊天|天气|讲笑话|几点|不用|不要|不想|不提交|早上好|你好|\b(?:tell me|weather|joke|hello|hi|don't|do not|please|no|not yet)\b/i.test(
      text
    )
  ) {
    const [path] = asked;
    if (['fields.grossWeight', 'fields.netWeight', 'fields.volume'].includes(path) && /^\d+(?:\.\d+)?$/.test(text)) {
      set(path, text);
      if (path === 'fields.grossWeight') state.perBox = false;
    }
    if (path === 'fields.packages' && /^\d+$/.test(text)) set(path, text);
    if (
      path === 'fields.commodity' &&
      text.length <= 100 &&
      !/订舱|book|确认|不对|谢谢|thanks|don't|cancel/i.test(text)
    )
      set(path, text);
    if (
      ['fields.shipper', 'fields.actualShipper', 'fields.consignee'].includes(path) &&
      asked.length === 1 &&
      /^[\p{L}][\p{L}\d\s.&'-]{1,160}$/u.test(text)
    )
      set(path, text);
  }
  return { paths: [...written], changed: [...written].filter((k) => core.getPath(old, k) !== core.getPath(s, k)) };
}

export { localDay };
