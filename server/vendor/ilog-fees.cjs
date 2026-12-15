// iLog 费用录入 (0.8.0): reads a month's export workbook, applies the handling-fee rules and builds the
// iLog fee-import groups. Pure logic only; the API calls live in ilog-fee-api.js and the page in ilog-fees-ui.js.
(function (root) {
  'use strict';

  // Customers in 香港 iLog, verified through /base-data/customers on 2026-12-11.
  const CUSTOMERS = Object.freeze({
    '1101': Object.freeze({ code: '1101', custId: '0D5U0ZAAYE514', custName: 'SITC LINES HKH' }),
    '2766': Object.freeze({ code: '2766', custId: '000192f572bace2748', custName: 'SITC JIAXIANG (THAI)' })
  });
  const CATEGORIES = Object.freeze(['dry', 'reefer', 'special', 'dg']);
  const CATEGORY_NAMES = Object.freeze({ dry: '干柜', reefer: '冻柜', special: '特种箱', dg: '危险品' });
  const REEFER = /(RF|HR|RH)$/;
  const SPECIAL = /(OT|FR|FH|OH|FV|PL)$/;
  const MAX_GROUPS = 50, MAX_ITEMS = 500;

  // Default rule versions. 泰国: user's 2026-12-10 standard; 印尼: export to non-China, every box type at the dry price.
  const DEFAULT_RULES = Object.freeze([
    {
      id: 'TH-2026-01', region: 'TH', effectiveFrom: '2026-01', frtName: 'HANDLING FEE', currency: 'USD', payTerm: 'PPD',
      receivable: '1101', payable: '2766', nearCountries: ['CN', 'VN'], skipCountries: [],
      categories: {
        dry: { mode: 'fixed', near: { r20: 5, r40: 10, p20: 3, p40: 6 }, far: { r20: 10, r40: 20, p20: 6, p40: 12 } },
        reefer: { mode: 'percent', r: 10, p: 5 },
        special: { mode: 'percent', r: 20, p: 10 },
        dg: { mode: 'percent', r: 10, p: 5 }
      }
    },
    {
      id: 'ID-2026-01', region: 'ID', effectiveFrom: '2026-01', frtName: 'HANDLING CHARGE', currency: 'USD', payTerm: 'PPD',
      receivable: '1101', payable: '', nearCountries: [], skipCountries: ['CN'],
      categories: {
        dry: { mode: 'fixed', near: null, far: { r20: 10, r40: 10, p20: 0, p40: 0 } },
        reefer: { mode: 'fixed', near: null, far: { r20: 10, r40: 10, p20: 0, p40: 0 } },
        special: { mode: 'fixed', near: null, far: { r20: 10, r40: 10, p20: 0, p40: 0 } },
        dg: { mode: 'fixed', near: null, far: { r20: 10, r40: 10, p20: 0, p40: 0 } }
      }
    }
  ].map(rule => JSON.parse(JSON.stringify(rule))));

  const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const upper = value => clean(value).toUpperCase();
  const round2 = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
  const numberOf = value => {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    const text = clean(value).replace(/,/g, '');
    return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : null;
  };

  // --- reading the workbook ----------------------------------------------------------------------------------

  const LAYOUTS = Object.freeze({
    TH: { bl: ['提单号'], boxes: ['箱型代码*数量'], sales: ['业务员'], of: ['OF'], etd: ['ETD'], atd: ['ATD'],
      dest: ['目的地'], cargoType: ['CARGO TYPE'], dg: ['危险品等级'], payType: ['付费方式'], vessel: ['船舶代码'],
      voyage: ['航次/航段'], pol: ['装货港'], status: ['STATUS(SOC/CFS/CONSOLE)'] },
    ID: { bl: ['B/L No.'], boxes: ['Size/Type*Qty'], sales: ['Sales'], of: [], etd: ['ETD'], atd: ['ATD'],
      dest: ['DEL', 'POD'], cargoType: ['CARGO TYPE'], dg: ['IMO Class'], payType: ['Paid Type'], vessel: ['Vessel'],
      voyage: ['Voyage No Leg'], pol: ['POL'], status: ['STATUS(SOC/CFS/CONSOLE)'] }
  });

  function headerIndex(header, names) {
    const wanted = names.map(name => upper(name));
    for (const name of wanted) {
      const index = header.findIndex(cell => upper(cell) === name);
      if (index >= 0) return index;
    }
    return -1;
  }

  // Finds the main sheet and its layout from the header row; returns null when none matches.
  function detectSheet(sheets) {
    for (const [name, rows] of sheets) {
      for (let r = 0; r < Math.min(rows.length, 5); r++) {
        const header = (rows[r] || []).map(clean);
        for (const region of ['TH', 'ID']) {
          const layout = LAYOUTS[region];
          if (headerIndex(header, layout.bl) >= 0 && headerIndex(header, layout.boxes) >= 0) return { name, region, headerRow: r, header };
        }
      }
    }
    return null;
  }

  function parseBoxes(value) {
    const boxes = [];
    let unknown = false;
    for (const part of clean(value).split(/[,，;；+]/).map(clean).filter(Boolean)) {
      const match = /^([0-9]{2}[A-Z]{2,3})\s*\*\s*(\d+)$/i.exec(part.replace(/\s+/g, ''));
      if (!match) { unknown = true; continue; }
      boxes.push({ type: match[1].toUpperCase(), qty: Number(match[2]) });
    }
    return { boxes, unknown };
  }

  function dateText(value) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      const date = new Date(Math.round((value - 25569) * 86400000));
      return date.toISOString().slice(0, 10);
    }
    const match = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(clean(value));
    return match ? match[1] + '-' + match[2].padStart(2, '0') + '-' + match[3].padStart(2, '0') : '';
  }

  // Finance sheet (泰国「财务数据」): USD freight per B/L, summed over invoices.
  function financeFreight(sheets) {
    const freight = new Map();
    for (const [, rows] of sheets) {
      const header = (rows[0] || []).map(clean);
      const doc = headerIndex(header, ['DOCUMENT NO.']), usd = headerIndex(header, ['OF(USD)']);
      if (doc < 0 || usd < 0) continue;
      for (const row of rows.slice(1)) {
        const bl = upper(row[doc]), amount = numberOf(row[usd]);
        if (!bl || amount == null) continue;
        freight.set(bl, round2((freight.get(bl) || 0) + amount));
      }
    }
    return freight;
  }

  // sheets: [[sheetName, rows (array of arrays)]], e.g. from XLSX.utils.sheet_to_json(ws, {header: 1, defval: ''}).
  function readWorkbook(sheets, fileName = '') {
    const found = detectSheet(sheets);
    if (!found) throw Error('没有找到费用数据表：需要「提单号 + 箱型代码*数量」（泰国）或「B/L No. + Size/Type*Qty」（印尼）列。');
    const layout = LAYOUTS[found.region];
    const column = {};
    for (const [key, names] of Object.entries(layout)) column[key] = names.length ? headerIndex(found.header, names) : -1;
    const rows = sheets.find(([name]) => name === found.name)[1];
    const cell = (row, key) => column[key] >= 0 ? row[column[key]] : '';
    const records = [];
    for (let r = found.headerRow + 1; r < rows.length; r++) {
      const row = rows[r] || [];
      const bl = upper(cell(row, 'bl'));
      if (!bl || !/^[A-Z0-9-]{6,}$/.test(bl)) continue;
      const parsed = parseBoxes(cell(row, 'boxes'));
      const ofRaw = cell(row, 'of');
      records.push({
        bl, row: r + 1, sales: clean(cell(row, 'sales')), of: numberOf(ofRaw), ofText: clean(ofRaw),
        etd: dateText(cell(row, 'etd')), atd: dateText(cell(row, 'atd')), dest: upper(cell(row, 'dest')),
        boxes: parsed.boxes, unknownBoxes: parsed.unknown, cargoType: upper(cell(row, 'cargoType')),
        dgClass: clean(cell(row, 'dg')), payType: upper(cell(row, 'payType')), vessel: upper(cell(row, 'vessel')),
        voyage: upper(cell(row, 'voyage')), pol: upper(cell(row, 'pol')), status: upper(cell(row, 'status'))
      });
    }
    return { region: found.region, sheet: found.name, fileName, records, finance: financeFreight(sheets) };
  }

  // --- grouping split bills ------------------------------------------------------------------------------------

  // 分单 A/B/C… share the master's base number; boxes sit on the master, freight may sit on any part.
  const baseOf = bl => /\d[A-Z]$/.test(bl) ? bl.slice(0, -1) : bl;

  function groupShipments(book) {
    const groups = new Map();
    for (const record of book.records) {
      const key = baseOf(record.bl);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(record);
    }
    const shipments = [];
    for (const [key, parts] of groups) {
      const master = parts.find(part => part.bl === key) || parts.find(part => part.boxes.length) || parts[0];
      const boxes = new Map();
      for (const part of parts) for (const box of part.boxes) boxes.set(box.type, (boxes.get(box.type) || 0) + box.qty);
      const exportOf = parts.filter(part => part.of != null);
      const financeParts = parts.map(part => book.finance.get(part.bl)).filter(value => value != null);
      let of = null, ofSource = '';
      if (exportOf.length) { of = round2(exportOf.reduce((sum, part) => sum + part.of, 0)); ofSource = '出口数据'; }
      else if (financeParts.length) { of = round2(financeParts.reduce((sum, value) => sum + value, 0)); ofSource = '财务数据'; }
      shipments.push({
        key, bl: master.bl, parts: parts.map(part => part.bl), rows: parts.map(part => part.row), sales: master.sales,
        etd: master.etd || parts.map(part => part.etd).find(Boolean) || '', atd: master.atd || parts.map(part => part.atd).find(Boolean) || '',
        dest: master.dest || parts.map(part => part.dest).find(Boolean) || '', country: '',
        boxes: [...boxes].map(([type, qty]) => ({ type, qty })),
        unknownBoxes: parts.some(part => part.unknownBoxes), cargoType: master.cargoType,
        dgClass: parts.map(part => part.dgClass).find(Boolean) || '', payType: master.payType,
        vessel: master.vessel, voyage: master.voyage, pol: master.pol, status: master.status, of, ofSource
      });
    }
    for (const shipment of shipments) shipment.country = /^[A-Z]{2}/.test(shipment.dest) ? shipment.dest.slice(0, 2) : '';
    return shipments;
  }

  // --- scope ---------------------------------------------------------------------------------------------------

  const normalSales = value => upper(value).replace(/\s*-\s*/g, '-');

  // 泰国 default: 业务员 containing ZHONG, without ZHONG itself and LOGI-ZHONG. 印尼: everyone.
  function defaultSales(region, sales) {
    if (region !== 'TH') return true;
    const name = normalSales(sales);
    return name.includes('ZHONG') && name !== 'ZHONG' && name !== 'LOGI-ZHONG';
  }

  function salesSummary(shipments) {
    const counts = new Map();
    for (const shipment of shipments) {
      const name = normalSales(shipment.sales) || '（空）';
      counts.set(name, (counts.get(name) || 0) + 1);
    }
    return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
  }

  // --- rules ---------------------------------------------------------------------------------------------------

  const monthOf = shipment => (shipment.atd || shipment.etd || '').slice(0, 7);

  function ruleFor(rules, region, month) {
    const candidates = rules.filter(rule => rule.region === region && (!month || rule.effectiveFrom <= month))
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
    return candidates[0] || rules.filter(rule => rule.region === region).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))[0] || null;
  }

  function validateRule(rule) {
    const problems = [];
    if (!rule || typeof rule !== 'object') return ['规则无效'];
    if (!['TH', 'ID'].includes(rule.region)) problems.push('地区');
    if (!/^\d{4}-\d{2}$/.test(rule.effectiveFrom || '')) problems.push('生效月份');
    if (!clean(rule.frtName)) problems.push('费用名称');
    if (!CUSTOMERS[rule.receivable]) problems.push('应收客户');
    if (rule.payable && !CUSTOMERS[rule.payable]) problems.push('应付客户');
    if (!/^[A-Z]{3}$/.test(rule.currency || '')) problems.push('币种');
    for (const category of CATEGORIES) {
      const value = rule.categories?.[category];
      if (!value) { problems.push(CATEGORY_NAMES[category]); continue; }
      if (value.mode === 'percent') {
        if (!(value.r >= 0 && value.r <= 100) || !(value.p >= 0 && value.p <= 100)) problems.push(CATEGORY_NAMES[category] + '比例');
      } else if (value.mode === 'fixed') {
        for (const band of ['near', 'far']) {
          const prices = value[band];
          if (prices && ['r20', 'r40', 'p20', 'p40'].some(k => !(Number(prices[k]) >= 0))) problems.push(CATEGORY_NAMES[category] + '单价');
        }
        if (!value.near && !value.far) problems.push(CATEGORY_NAMES[category] + '单价');
      } else problems.push(CATEGORY_NAMES[category] + '计价方式');
    }
    return problems;
  }

  const categoryOf = (shipment, type) => shipment.dgClass ? 'dg' : REEFER.test(type) ? 'reefer' : SPECIAL.test(type) ? 'special' : 'dry';
  const sizeOf = type => type.startsWith('20') ? '20' : '40';

  // Computes the fee lines of one shipment. ofOverride: the freight the operator entered for this shipment.
  function computeShipment(shipment, rule, { ofOverride = null, receivableOnly = false } = {}) {
    const result = { lines: [], issues: [], skip: '', categories: [], receivable: 0, payable: 0, of: shipment.of, ofSource: shipment.ofSource };
    if (ofOverride != null) { result.of = ofOverride; result.ofSource = '人工'; }
    if (!rule) { result.issues.push('没有适用的费用规则'); return result; }
    if (!shipment.boxes.length) { result.skip = '没有箱量'; return result; }
    if (!shipment.country) { result.issues.push('目的地国家无法识别'); return result; }
    if (rule.skipCountries.includes(shipment.country)) { result.skip = '目的地 ' + shipment.country + ' 不收费'; return result; }
    if (shipment.unknownBoxes) result.issues.push('箱型箱量有无法识别的部分');
    const near = rule.nearCountries.includes(shipment.country);
    const categories = [...new Set(shipment.boxes.map(box => categoryOf(shipment, box.type)))];
    result.categories = categories;
    const percentCategories = categories.filter(category => rule.categories[category].mode === 'percent');
    const totalQty = shipment.boxes.reduce((sum, box) => sum + box.qty, 0);
    if (percentCategories.length && categories.length > 1) {
      result.issues.push(categories.map(category => CATEGORY_NAMES[category]).join('与') + '混在一票，运费无法拆分，请人工确定');
      return result;
    }
    if (percentCategories.length && result.of == null) {
      result.issues.push(CATEGORY_NAMES[percentCategories[0]] + '需要运费 OF，表里没有，请补录');
      return result;
    }
    const sides = rule.payable && !receivableOnly ? ['R', 'P'] : ['R'];
    for (const box of shipment.boxes) {
      const category = categoryOf(shipment, box.type);
      const spec = rule.categories[category];
      for (const side of sides) {
        let unit;
        if (spec.mode === 'percent') unit = round2(result.of / totalQty * (side === 'R' ? spec.r : spec.p) / 100);
        else {
          const band = near ? spec.near : spec.far;
          if (!band) { result.skip = '目的地 ' + shipment.country + ' 不在收费范围'; result.lines = []; return result; }
          unit = Number(band[(side === 'R' ? 'r' : 'p') + sizeOf(box.type)]);
        }
        if (!(unit > 0)) continue;
        const amount = round2(unit * box.qty);
        result.lines.push({ side, type: box.type, qty: box.qty, unitPrice: unit, amount, category });
        if (side === 'R') result.receivable = round2(result.receivable + amount); else result.payable = round2(result.payable + amount);
      }
    }
    if (!result.lines.length && !result.skip) result.skip = '按规则金额为 0';
    return result;
  }

  // --- iLog import payload -------------------------------------------------------------------------------------

  // groups: [{ bkNo, items }] → request bodies of at most 50 bookings and 500 fee lines each.
  function chunkRequests(groups, { settleOffice, user }) {
    if (!settleOffice || !user) throw Error('缺少结算公司或操作员。');
    const requests = [];
    let batch = [], count = 0;
    const flush = () => { if (batch.length) requests.push({ SettleOffice: settleOffice, user, importMode: 'APPEND', groups: batch }); batch = []; count = 0; };
    for (const group of groups) {
      if (!group.items.length) continue;
      if (group.items.length > MAX_ITEMS) throw Error(group.bkNo + ' 的费用超过 ' + MAX_ITEMS + ' 行。');
      if (batch.length >= MAX_GROUPS || count + group.items.length > MAX_ITEMS) flush();
      batch.push({ bkNo: group.bkNo, items: group.items });
      count += group.items.length;
    }
    flush();
    return requests;
  }

  // The import lines of one booking under a rule. sides: which of 'R'/'P' to write.
  function ruleItems(lines, sides, rule) {
    const receivable = CUSTOMERS[rule.receivable], payable = rule.payable ? CUSTOMERS[rule.payable] : null;
    const rows = [];
    const receivableRow = new Map();
    for (const line of lines.filter(line => line.side === 'R' && sides.includes('R'))) {
      rows.push(itemOf(line, rows.length + 1, rule, receivable));
      receivableRow.set(line.type, rows.length);
    }
    for (const line of lines.filter(line => line.side === 'P' && sides.includes('P'))) {
      if (!payable) continue;
      const item = itemOf(line, rows.length + 1, rule, payable);
      if (receivableRow.has(line.type)) item.relatedArRowNo = receivableRow.get(line.type);
      rows.push(item);
    }
    return rows;
  }

  // plan: [{ bkNo, lines, sides }]. Returns request bodies (≤50 groups, ≤500 items each).
  function buildImportRequests(plan, rule, options) {
    return chunkRequests(plan.map(entry => ({ bkNo: entry.bkNo, items: ruleItems(entry.lines, entry.sides, rule) })), options);
  }

  function itemOf(line, rowNo, rule, customer) {
    return {
      rowNo, rpId: line.side, frtName: rule.frtName, custId: customer.custId, quantity: line.qty, unitPrice: line.unitPrice,
      chargeWeight: 1, quoteAmount: line.amount, quoteCurrency: rule.currency, settleCurrency: rule.currency, settlePlace: '0',
      ctnSizeType: line.type, payTerm: rule.payTerm
    };
  }

  // --- duplicate check -------------------------------------------------------------------------------------------

  // Which sides of this rule's fee already exist on the iLog booking (records from /reconciliations/freights/get).
  function existingSides(records, rule) {
    const name = upper(rule.frtName);
    const sides = new Set();
    for (const record of records || []) {
      if (upper(record.frtName) !== name) continue;
      const customer = record.rpId === 'R' ? CUSTOMERS[rule.receivable] : rule.payable ? CUSTOMERS[rule.payable] : null;
      if (!customer) continue;
      if (record.custId === customer.custId || upper(record.custName) === upper(customer.custName)) sides.add(record.rpId);
    }
    return sides;
  }

  // Compares what iLog holds after a write with the lines that were sent.
  function verifyWritten(records, lines, sides, rule) {
    const name = upper(rule.frtName);
    const missing = [];
    for (const line of lines.filter(line => sides.includes(line.side))) {
      const customer = line.side === 'R' ? CUSTOMERS[rule.receivable] : CUSTOMERS[rule.payable];
      const hit = (records || []).some(record => record.rpId === line.side && upper(record.frtName) === name &&
        (record.custId === customer.custId || upper(record.custName) === upper(customer.custName)) &&
        upper(record.ctnSizeType) === line.type && Number(record.quantity) === line.qty && Math.abs(Number(record.quoteAmount) - line.amount) < 0.01);
      if (!hit) missing.push(line);
    }
    return missing;
  }

  // ETD window for /reconciliations/freights/get: the fee date is the booking ETD.
  function etdWindow(date, days = 3) {
    const base = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? new Date(date + 'T00:00:00Z') : null;
    if (!base) return null;
    const shift = n => new Date(base.getTime() + n * 86400000).toISOString().slice(0, 10);
    return { from: shift(-days), to: shift(days) };
  }

  const api = {
    CUSTOMERS, CATEGORIES, CATEGORY_NAMES, DEFAULT_RULES, MAX_GROUPS, MAX_ITEMS,
    readWorkbook, groupShipments, parseBoxes, defaultSales, normalSales, salesSummary, monthOf, ruleFor, validateRule,
    computeShipment, buildImportRequests, chunkRequests, ruleItems, existingSides, verifyWritten, etdWindow, baseOf
  };
  if (typeof module === 'object' && module.exports) module.exports = api;

})(typeof globalThis !== 'undefined' ? globalThis : this);
