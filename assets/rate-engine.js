(function (root) {
  'use strict';

  const BOXES = ['20GP', '40GP', '40HC'];
  const originPorts = Object.freeze({
    CNSHA: { zh: '上海', en: 'Shanghai' }, MYBKI: { zh: '亚庇', en: 'Kota Kinabalu' },
    MYBTU: { zh: '民都鲁', en: 'Bintulu' }, MYKCH: { zh: '古晋', en: 'Kuching' }
  });
  // Port codes in the source sheets that differ from the ones SITC books and answers with.
  const oldCodes = {
    CNTSN: 'CNTXG', CNSHG: 'CNSHA', CNBJO: 'CNBJA', CNSSH: 'CNSSN', CNSSU: 'CNSAS', CNTOL: 'CNTLG', TWTAO: 'TWTYN',
    JPSEN: 'JPSDJ', IDBTH: 'IDBAT', IDBTM: 'IDBAT', IDSEM: 'IDSRG', MYPKW: 'MYWSP', THBMT: 'THBKK', THLKR: 'THLKB',
    KHSIH: 'KHSHV', KHPNH: 'KHPPH', PHCGY: 'PHCDO', PHMNL: 'PHMNS',
    INHLD: 'INHAL', INDGP: 'INDUR', INSLG: 'INSIL', NPBRG: 'NPBSI'
  };
  const samePort = code => oldCodes[code] || code;
  // Legacy rows and agreements have Shanghai as their implicit origin.
  const originCode = row => String(row?.origin_code || 'CNSHA').trim().toUpperCase();
  function ratePorts(dataset, origin) {
    if (origin === 'CNSHA') return dataset.ports || {};
    const result = {};
    for (const port of Object.values(dataset.ports || {})) {
      if (port.code && port.code !== origin) result[samePort(port.code)] = port;
    }
    Object.assign(result, dataset.rate_ports);
    delete result[origin];
    return result;
  }
  // Prices and sailings follow the calendar in China. The UTC date is still yesterday until 08:00 there.
  const chinaDay = (time = Date.now()) => new Date(new Date(time).getTime() + 8 * 3600e3).toISOString().slice(0, 10);
  const SCOPE = ['service', 'via', 'delivery', 'commodity'];
  const text = value => String(value ?? '').normalize('NFKC').trim();
  const message = (context, zh, en) => context.lang === 'en' ? en : zh;

  function defaultSpecs() {
    return {
      '20FR': {
        family: 'FR', size: 20, inner: { l: 5.6, w: 2.21, h: 2.21 }, mgw_kg: 34000,
        variants: { old: { tare_kg: null, payload_kg: 27400 }, new: { tare_kg: 2600, payload_kg: 31200 } },
      },
      '40FR': {
        family: 'FR', size: 40, inner: { l: 11.7, w: 2.36, h: 1.95 }, mgw_kg: 50000,
        variants: { old: { tare_kg: 5300, payload_kg: 39700 }, new: { tare_kg: 6000, payload_kg: 44900 } },
      },
      '20OT': {
        family: 'OT', size: 20, inner: { l: 5.9, w: 2.35, h: 2.35 },
        top_opening: { l: 5.78, w: 2.25 }, tare_kg: 2300, payload_kg: 28080, mgw_kg: 30480,
      },
      '40OT': {
        family: 'OT', size: 40, inner: { l: 12, w: 2.35, h: 2.35 },
        top_opening: { l: 11.9, w: 2.25 }, tare_kg: 3980, payload_kg: 26500, mgw_kg: 30480,
      },
    };
  }

  function defaultTiers() {
    const tier = amount => [
      { min_exclusive_kg: 0, max_exclusive_kg: 30000, add: { 20: 0, 40: 0 } },
      { min_exclusive_kg: 30000, max_exclusive_kg: 35000, add: { 20: amount, 40: amount * 2 } },
      { min_exclusive_kg: 35000, max_exclusive_kg: 40000, add: { 20: amount * 2, 40: amount * 4 } },
    ];
    return { 1: tier(300), 2: tier(200), unmatched: 'on_request' };
  }

  // Keep an explicit zero distinct from a blank, dash, or unrecognized amount.
  function amount(value) {
    const raw = text(value).replace(/^(?:USD\s*)?\$?\s*/i, '');
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw)) return null;
    const n = Number(raw.replaceAll(',', ''));
    return Number.isSafeInteger(Math.round(n * 100)) ? n : null;
  }

  function sum(a, b) {
    if (a == null || b == null) return null;
    return (Math.round(a * 100) + Math.round(b * 100)) / 100;
  }

  function parseLssText(value) {
    const parts = text(value).replace(/^LSS\s*:?\s*/i, '').split('/').map(amount);
    return parts.length === 2 && !parts.includes(null) ? { 20: parts[0], 40: parts[1] } : null;
  }

  function parseRateText(value) {
    const raw = text(value);
    if (/^(一票一议|单票单议|单票确认)$/.test(raw)) return { quote_mode: 'on_request' };
    const relative = raw.match(/^([^+]+)\+\s*(?:INIHC\s*)?(.+)$/i);
    const base = relative?.[1].trim().replace(/运价$/, '').trim();
    if (relative && (!base || !/\p{L}/u.test(base) || /[$/]/.test(base))) return null;
    const prices = (relative?.[2] ?? raw).split('/').map(text);
    if (relative && prices.length === 2 && /^UNIT$/i.test(prices[1])) prices[1] = prices[0];
    const amounts = prices.map(amount);
    if (![2, 3].includes(amounts.length) || amounts.includes(null)) return null;
    const rates = { '20GP': amounts[0], '40GP': amounts[1], '40HC': amounts[2] ?? amounts[1] };
    return relative ? { quote_mode: 'relative', base_label: base, add: rates } : { quote_mode: 'fixed', of: rates };
  }

  function condition(field, value) {
    const normalized = text(value).toUpperCase().replace(/\s+/g, ' ');
    return field === 'service' ? normalized.replace(/^NEW[ -]+/, '') : normalized;
  }

  function date(value) {
    const day = text(value).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return '';
    const d = new Date(day + 'T00:00:00Z');
    return Number.isFinite(d.getTime()) && d.toISOString().startsWith(day) ? day : '';
  }

  // One history per exact set of transport conditions. A later effective date
  // supersedes an open-ended predecessor even after the newer price expires.
  function selectRate(periods, context, fallback, family) {
    const etd = date(context.etd);
    const available = new Map();
    const fields = {
      service: ['航线', 'service'], via: ['运输路径', 'route'], delivery: ['交付方式', 'delivery'],
      commodity: ['货类', 'commodity'], etd: ['预计开船日', 'ETD'],
    };
    const rows = Array.isArray(periods) ? periods : [];
    for (const row of rows) {
      if (!row?.destination || row.destination !== context.destination || originCode(row) !== originCode(context)) continue;
      if (family && row.applies_to && !row.applies_to.includes(family)) continue;
      const scope = SCOPE.filter(key => text(row[key]));
      if (scope.some(key => text(context[key]) && condition(key, row[key]) !== condition(key, context[key]))) continue;
      const start = row.valid_from ?? row.validFrom;
      const end = row.valid_to ?? row.validTo;
      const from = date(start), to = date(end);
      if ((start && !from) || (end && !to) || (from && to && from > to)) continue;
      if (etd && from > etd) continue;
      const key = JSON.stringify(scope.map(k => [k, condition(k, row[k])]));
      const latest = available.get(key);
      if (latest && latest.from > from) continue;
      const current = latest?.from === from ? latest : { scope, from, rows: [] };
      available.set(key, current);
      if (!etd || !to || to >= etd) current.rows.push({ row, dated: !!(from || to) });
    }
    const candidates = [...available.values()].filter(group => group.rows.length);
    const missing = new Set();
    for (const group of candidates) {
      if (!etd && group.rows.some(item => item.dated)) missing.add('etd');
      for (const key of group.scope) if (!text(context[key])) missing.add(key);
    }
    if (missing.size) {
      const names = [...missing].map(key => message(context, ...fields[key]));
      return { status: 'pending', notes: [message(context, '请补充' + names.join('、'), 'Select ' + names.join(', '))] };
    }
    // A service-only rule and a delivery-only rule cannot override each other.
    const matches = candidates.filter(a => !candidates.some(b =>
      a.scope.length < b.scope.length && a.scope.every(k => b.scope.includes(k))));
    if (matches.length > 1 || matches[0]?.rows.length > 1) {
      return { status: 'on_request', notes: [message(context, '匹配到多条运价，请单票确认', 'Multiple matching rates. Please request a quote.')] };
    }
    if (matches.length) return { row: matches[0].rows[0].row };
    if (fallback && originCode(fallback) === originCode(context)) return selectRate([{ ...fallback, destination: context.destination }], context);
    return { status: 'on_request', notes: [message(context, '暂无适用运价，请单票确认', 'No applicable rate. Please request a quote.')] };
  }

  function blocked(row, context, mode = row.quote_mode) {
    if (row.status === 'refused' || mode === 'refused') {
      return { status: 'refused', notes: [message(context, '暂停接载', 'Not accepting cargo')] };
    }
    if (row.status === 'on_request' || mode === 'on_request') {
      return { status: 'on_request', notes: [message(context, '单票确认', 'Please request a quote.')] };
    }
    return null;
  }

  function lssNote(included, context) {
    return included === false
      ? message(context, 'LSS 另收，金额待确认', 'LSS is extra. Amount pending confirmation.')
      : message(context, 'LSS 待确认', 'LSS pending confirmation.');
  }

  function generalResult(row, status, notes, of = {}, lss = {}) {
    const prices = Object.fromEntries(BOXES.map(key => [key, of[key] ?? null]));
    return {
      includes: '', remark: '', ft: '', ...row, status, notes, of: prices,
      rate20: prices['20GP'], rate40: prices['40HC'],
      lss: { 20: lss[20] ?? null, 40: lss[40] ?? null }, lss_included: row?.lss_included ?? null,
    };
  }

  function resolveGeneralRate(dataset, context, visited = new Set()) {
    const port = context.destination;
    const fail = (zh, en) => generalResult(null, 'on_request', [message(context, zh, en)]);
    if (visited.has(port)) return fail('基港循环引用，请单票确认', 'Circular base rate reference. Please request a quote.');
    visited.add(port);
    const match = selectRate(dataset.base_rate_periods, context, dataset.base_rates?.[port]);
    const row = match.row;
    if (!row) return generalResult(null, match.status, match.notes);
    const stop = blocked(row, context);
    if (stop) return generalResult(row, stop.status, stop.notes);
    let of;
    if (row.quote_mode === 'relative') {
      const ref = typeof row.base_ref === 'string' ? { destination: row.base_ref } : row.base_ref;
      if (!ref?.destination) return fail('请确认基港', 'Please confirm the base port.');
      const base = resolveGeneralRate(dataset, {
        ...ref, origin_code: originCode(context), etd: context.etd, lang: context.lang, agreement: context.agreement,
      }, visited);
      if (BOXES.every(key => base.of[key] == null)) {
        return generalResult(row, 'on_request', [message(context, '基港价格待确认', 'Base rate unavailable.'), ...base.notes]);
      }
      of = Object.fromEntries(BOXES.map(key => [key, sum(base.of[key], amount(row.add?.[key]))]));
    } else {
      const prices = row.of ?? {
        '20GP': row.rate20, '40GP': context.agreement ? null : row.rate40, '40HC': row.rate40,
      };
      of = Object.fromEntries(BOXES.map(key => [key, amount(prices[key])]));
    }
    const available = BOXES.filter(key => of[key] != null);
    if (!available.length) {
      return generalResult(row, 'on_request', [message(context, '暂无适用运价，请单票确认', 'No applicable rate. Please request a quote.')]);
    }
    const included = row.lss_included;
    const lss = {};
    for (const size of [20, 40]) lss[size] = included === true ? 0 : included === false ? amount(row.lss?.[size]) : null;
    const missingFees = [...new Set(available.map(key => key.slice(0, 2)).filter(size => lss[size] == null))];
    const prefix = missingFees.length === 1 ? missingFees[0] + '′ ' : '';
    const notes = missingFees.length ? [prefix + lssNote(included, context)] : [];
    return generalResult(row, notes.length || available.length < BOXES.length ? 'pending' : 'ok', notes, of, lss);
  }

  // Dimensions in metres and cargo weight in tonnes both convert by 1,000.
  // Compare integer millimetres / kilograms before any display rounding.
  function thousandths(value) {
    const raw = text(value);
    if (!/^(?:\d+\.?\d{0,3}|\.\d{1,3})$/.test(raw)) return null;
    const [whole, fraction = ''] = raw.split('.');
    const result = Number(whole + fraction.padEnd(3, '0'));
    return Number.isSafeInteger(result) && result > 0 ? result : null;
  }

  function classifyOog(spec, cargo) {
    const over = {};
    for (const axis of ['l', 'w', 'h']) {
      const measurement = thousandths(cargo?.[axis]);
      const capacity = thousandths(spec?.inner?.[axis]);
      if (!measurement || !capacity) return null;
      over[axis] = Math.max(0, measurement - capacity) / 1000;
    }
    const band = over.w ? (over.h ? 'both' : 'width') : (over.h ? 'height' : 'none');
    const topWarning = spec.family === 'OT' && ['l', 'w'].some(key => {
      const opening = thousandths(spec.top_opening?.[key]);
      return opening && thousandths(cargo[key]) > opening;
    });
    return { band, over, topWarning };
  }

  function weightCharge(spec, version, row, kg, tiers, context) {
    const tare = Number(version?.tare_kg);
    const payload = Number(version?.payload_kg);
    const maximum = Number(version?.mgw_kg ?? spec.mgw_kg);
    const details = {};
    const stop = (zh, en, status = 'on_request') => ({ ...details, status, note: message(context, zh, en) });
    if (payload > 0 && kg > payload) {
      return stop('货重超过最大载重，请核对箱型及接载条件', 'Cargo exceeds payload. Confirm equipment and acceptance.');
    }
    if (![tare, payload, maximum].every(n => Number.isSafeInteger(n) && n > 0)) {
      return stop('请核对实际柜型的箱皮和限重', 'Confirm container tare and weight limits.', 'pending');
    }
    const gross = kg + tare;
    Object.assign(details, { tare_kg: tare, gross_kg: gross });
    if (gross > maximum) {
      return stop('带皮总重超过最大总重，请核对箱型及接载条件', 'Maximum gross weight exceeded. Confirm equipment and acceptance.');
    }
    if (row.max_gross_kg > 0 && gross > row.max_gross_kg) {
      return stop('带皮总重超过港口作业限制，请单票确认', 'Port gross weight limit exceeded. Please request a quote.');
    }
    if (spec.family === 'OT') return { ...details, weight_add: 0 };
    if (gross > 40000) return stop('带皮总重超过 40 吨，请单票确认', 'Gross weight exceeds 40 t. Please request a quote.');
    const rules = tiers?.[row.weight_tier];
    const matched = Array.isArray(rules) ? rules.filter(tier =>
      gross > tier.min_exclusive_kg && gross < tier.max_exclusive_kg) : [];
    const extra = matched.length === 1 ? amount(matched[0].add?.[spec.size]) : null;
    if (extra == null) return stop('带皮总重未匹配唯一的重量加价档，请单票确认', 'No unique gross weight tier. Please request a quote.');
    return { ...details, weight_add: extra };
  }

  function resolveWeight(spec, variant, row, kg, tiers, context) {
    const check = version => weightCharge(spec, version, row, kg, tiers, context);
    if (!spec.variants) return check(spec);
    if (variant) return check(spec.variants[variant]);
    const { old, new: current } = spec.variants;
    const fresh = check(current);
    // The old 20FR tare is absent in the source. Only use the reference tare
    // within the common payload range and never for an explicitly old unit.
    if (spec.size === 20 && old?.tare_kg == null && kg <= old?.payload_kg && !fresh.status) {
      return { ...fresh, note: message(context, '按 20FR 参考箱皮试算，请核对实际柜型', 'Estimated with the 20FR reference tare. Confirm actual equipment.') };
    }
    const prior = check(old);
    if (fresh.status === prior.status && fresh.weight_add === prior.weight_add && fresh.note === prior.note) {
      if (fresh.tare_kg === prior.tare_kg) return fresh;
      // Both variants give the same charge, but their actual weights differ.
      return {
        ...fresh, gross_kg: null, tare_kg: null,
        note: fresh.note || message(context, '新旧柜重量附加相同', 'Both equipment variants have the same weight surcharge.'),
      };
    }
    return { status: 'pending', note: message(context, '柜型影响限重或加价，请确认新柜或旧柜', 'Select new or old equipment to verify weight limits and charges.') };
  }

  function quoteSpecial(dataset, context, type, cargo = {}) {
    const notes = [];
    const result = {
      band: null, price_band: null, over: null, band_price: null, weight_add: null,
      tare_kg: null, gross_kg: null, of: null, lss: null, lss_included: null,
      total_per_box: null, notes,
    };
    function finish(status, zh, en) {
      if (zh) notes.push(message(context, zh, en));
      return { ...result, status };
    }
    const configured = dataset.container_specs?.[type];
    const spec = configured ?? defaultSpecs()[type];
    if (!spec || !['FR', 'OT'].includes(spec.family)) {
      return finish('on_request', '请确认特种箱箱型', 'Confirm the special equipment type.');
    }
    const dimensions = classifyOog(spec, cargo);
    if (!dimensions) return finish('pending', '请填写有效的长、宽、高', 'Enter valid length, width and height.');
    const { band, over, topWarning } = dimensions;
    Object.assign(result, { band, over, topWarning });
    if (topWarning) notes.push(message(context, '请确认能否从顶部吊装', 'Check whether loading through the roof opening is possible.'));
    if (over.l) return finish('on_request', '超长需单票确认', 'Overlength cargo requires a separate quote.');
    if (spec.family === 'OT' && over.w) {
      return finish('suggest_fr', '超宽请改用框架箱 FR', 'Choose a flat rack (FR) for overwidth cargo.');
    }
    if (!configured) return finish('on_request', '箱型参数待确认', 'Container specifications pending confirmation.');
    const match = selectRate(dataset.special_rate_periods, context, null, spec.family);
    if (!match.row) {
      notes.push(...match.notes);
      return finish(match.status);
    }
    const row = match.row;
    const priceBand = row.price_band_override?.[spec.family]?.[band] ?? band;
    Object.assign(result, {
      price_band: priceBand, weight_tier: row.weight_tier, source: row.source,
      valid_from: row.valid_from, valid_to: row.valid_to, lss_included: row.lss_included ?? null,
    });
    notes.push(...[row.includes, row.remark].filter(Boolean));
    // Both the actual cargo and the charged band must be allowed on this service.
    for (const key of new Set([band, priceBand])) {
      const stop = blocked(row, context, row.band_status?.[key]);
      if (stop) {
        notes.push(...stop.notes);
        return finish(stop.status);
      }
      const services = row.band_services?.[key];
      const list = Array.isArray(services) ? services : text(services).split(/[,，/]/).filter(Boolean);
      if (list.length && !list.some(s => condition('service', s) === condition('service', context.service))) {
        return finish('on_request', '该档仅适用 ' + list.join('/') + '，请单票确认',
          'This band is limited to ' + list.join('/') + '. Please request a quote.');
      }
    }
    const addition = row.band_add?.[priceBand];
    result.band_price = sum(amount(row.bands?.[priceBand]?.[spec.size]), addition ? amount(addition[spec.size]) : 0);
    if (result.band_price == null) return finish('on_request', '该档暂无运价，请单票确认', 'No price for this band. Please request a quote.');
    const kg = thousandths(cargo.weight);
    if (!kg) return finish('pending', '填写每箱货重后核算', 'Enter cargo weight per container to calculate.');
    const { note, status, ...weights } = resolveWeight(spec, cargo.variant, row, kg, dataset.special_weight_tiers, context);
    Object.assign(result, weights);
    if (note) notes.push(note);
    if (status) return finish(status);

    result.of = sum(result.band_price, result.weight_add);
    if (row.lss_included === true) result.lss = 0;
    if (row.lss_included === false) {
      if (row.lss_source === 'general_market') {
        const market = resolveGeneralRate(dataset, { ...context, agreement: false });
        if (market.lss_included === false) result.lss = market.lss[spec.size];
      } else result.lss = amount(row.lss?.[spec.size]);
    }
    if (result.lss == null) {
      notes.push(lssNote(row.lss_included, context));
      return finish('pending');
    }
    result.total_per_box = sum(result.of, result.lss);
    return finish('ok');
  }

  root.SitcRates = Object.freeze({
    defaultSpecs, defaultTiers, parseRateText, parseLssText, resolveGeneralRate, classifyOog, quoteSpecial,
    normalizeCondition: condition, originCode, originPorts, ratePorts, samePort, chinaDay,
  });
})(globalThis);
