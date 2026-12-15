// iLog 费用模板 (0.8.1): fee templates kept by the assistant, one list per 香港 iLog account (iLog has no template API).
// A template is captured from a booking's fees or typed in, and applied to other bookings by their box counts.
(function (root) {
  'use strict';
  const common = typeof module === 'object' && module.exports;
  const F = common ? require('./ilog-fees.cjs') : root.ShipmentIlogFees;

  const COUNT_STYLES = Object.freeze({ BILL: '按票', QUANTITY: '按柜', TEU: '按 TEU' });
  const PAY_TERMS = Object.freeze(['PPD', 'CLL', 'OTHER']);
  const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const upper = value => clean(value).toUpperCase();
  const round2 = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
  const stamp = () => new Date().toISOString();

  // iLog 箱量 text, "1*40HC" or "2*20GP,1*40HC" (also "40HC*1").
  function parseCtnTotal(text) {
    const boxes = new Map();
    for (const part of clean(text).split(/[,，;；+\s]+/).filter(Boolean)) {
      const match = /^(\d+)\*([0-9]{2}[A-Z]{2,3})$/i.exec(part) || /^([0-9]{2}[A-Z]{2,3})\*(\d+)$/i.exec(part);
      if (!match) continue;
      const [qty, type] = /^\d+$/.test(match[1]) ? [Number(match[1]), match[2]] : [Number(match[2]), match[1]];
      boxes.set(type.toUpperCase(), (boxes.get(type.toUpperCase()) || 0) + qty);
    }
    return [...boxes].map(([type, qty]) => ({ type, qty }));
  }

  const teuOf = type => type.startsWith('20') ? 1 : 2;
  const boxMatches = (filter, type) => !filter || (/^\d{2}$/.test(filter) ? type.startsWith(filter) : type === filter);

  function normalizeItem(item) {
    return {
      rpId: item.rpId === 'P' ? 'P' : 'R', frtName: upper(item.frtName), custId: clean(item.custId), custName: clean(item.custName),
      countStyle: COUNT_STYLES[item.countStyle] ? item.countStyle : 'BILL', boxType: upper(item.boxType),
      quantity: item.countStyle === 'BILL' || !COUNT_STYLES[item.countStyle] ? Number(item.quantity) || 1 : 1,
      unitPrice: round2(item.unitPrice), currency: upper(item.currency) || 'USD', payTerm: PAY_TERMS.includes(item.payTerm) ? item.payTerm : 'PPD'
    };
  }

  function validateTemplate(template) {
    const problems = [];
    if (!clean(template?.name)) problems.push('模板名称');
    if (!Array.isArray(template?.items) || !template.items.length) problems.push('至少一行费用');
    (template?.items || []).forEach((item, index) => {
      const row = '第 ' + (index + 1) + ' 行';
      if (!['R', 'P'].includes(item.rpId)) problems.push(row + '收付');
      if (!clean(item.frtName)) problems.push(row + '费用名称');
      if (item.rpId === 'P' && !clean(item.custId)) problems.push(row + '应付需要客户');
      if (!COUNT_STYLES[item.countStyle]) problems.push(row + '计费方式');
      if (!(Number(item.unitPrice) > 0)) problems.push(row + '单价');
      if (item.countStyle === 'BILL' && !(Number(item.quantity) > 0)) problems.push(row + '数量');
      if (!/^[A-Z]{3}$/.test(item.currency || '')) problems.push(row + '币种');
      if (!PAY_TERMS.includes(item.payTerm)) problems.push(row + '付费方式');
      if (item.boxType && !/^(\d{2}|\d{2}[A-Z]{2,3})$/.test(item.boxType)) problems.push(row + '箱型');
    });
    return problems;
  }

  // A template from the fees iLog holds on a booking (records of /reconciliations/freights/get).
  function fromRecords(records, { name = '', bkNo = '', account = '' } = {}) {
    const items = [], seen = new Set();
    for (const record of records || []) {
      if (!['R', 'P'].includes(record.rpId) || !clean(record.frtName)) continue;
      const type = upper(record.ctnSizeType);
      const quantity = Number(record.quantity) || 1;
      const unitPrice = Number(record.unitPrice) > 0 ? Number(record.unitPrice) : round2(Number(record.quoteAmount) / quantity);
      if (!(unitPrice > 0)) continue;
      const item = normalizeItem({
        rpId: record.rpId, frtName: record.frtNameEn || record.frtName, custId: record.custId, custName: record.custName,
        countStyle: type ? 'QUANTITY' : 'BILL', boxType: type, quantity: type ? 1 : quantity, unitPrice,
        currency: record.settleCurrency, payTerm: record.payTerm === 'OTHERS' ? 'OTHER' : record.payTerm
      });
      const key = JSON.stringify(item);
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(item);
    }
    items.sort((a, b) => a.rpId.localeCompare(b.rpId));
    return { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: clean(name) || (bkNo ? bkNo + ' 的费用' : '新模板'),
      account, source: bkNo, createdAt: stamp(), updatedAt: stamp(), items };
  }

  // The fee lines of a template on a booking with these boxes. Warnings name box types no 按柜 row covers.
  function linesFor(template, boxes) {
    const lines = [], warnings = [];
    template.items.forEach((item, index) => {
      const base = { side: item.rpId, frtName: item.frtName, custId: item.custId, custName: item.custName, unitPrice: item.unitPrice,
        currency: item.currency, payTerm: item.payTerm, item: index };
      if (item.countStyle === 'QUANTITY') {
        for (const box of boxes.filter(box => boxMatches(item.boxType, box.type))) lines.push({ ...base, type: box.type, qty: box.qty });
      } else if (item.countStyle === 'TEU') {
        const teu = boxes.filter(box => boxMatches(item.boxType, box.type)).reduce((sum, box) => sum + box.qty * teuOf(box.type), 0);
        if (teu) lines.push({ ...base, type: '', qty: teu });
      } else lines.push({ ...base, type: '', qty: item.quantity });
    });
    for (const line of lines) line.amount = round2(line.unitPrice * line.qty);
    const perBox = template.items.filter(item => item.countStyle === 'QUANTITY');
    for (const name of new Set(perBox.map(item => item.rpId + '|' + item.frtName))) {
      const [side, frtName] = name.split('|');
      const uncovered = boxes.filter(box => !lines.some(line => line.side === side && line.frtName === frtName && line.type === box.type));
      if (uncovered.length) warnings.push((side === 'R' ? '应收 ' : '应付 ') + frtName + ' 没有 ' + uncovered.map(box => box.type).join('、') + ' 的单价');
    }
    if (!boxes.length && perBox.length) warnings.push('iLog 订舱没有箱量，按柜的费用无法计算');
    return { lines, warnings };
  }

  // Whether iLog already holds this line. strict: same quantity and amount too (used to confirm a write).
  function holds(records, line, strict) {
    return (records || []).some(record => record.rpId === line.side && upper(record.frtName) === line.frtName &&
      (!line.custId || record.custId === line.custId || (line.custName && upper(record.custName) === upper(line.custName))) &&
      (!line.type || upper(record.ctnSizeType) === line.type) &&
      (!strict || (Number(record.quantity) === line.qty && Math.abs(Number(record.quoteAmount) - line.amount) < 0.01)));
  }

  function importItems(lines) {
    return lines.map((line, index) => {
      const item = { rowNo: index + 1, rpId: line.side, frtName: line.frtName, quantity: line.qty, unitPrice: line.unitPrice, chargeWeight: 1,
        quoteAmount: line.amount, quoteCurrency: line.currency, settleCurrency: line.currency, settlePlace: '0', payTerm: line.payTerm };
      if (line.custId) item.custId = line.custId;
      if (line.type) item.ctnSizeType = line.type;
      return item;
    });
  }

  // --- applying a template to bookings (entry: { ref, state, match, lines, toWrite, message }) ---------------------

  const pendingLines = entry => (entry.toWrite || []).map(index => entry.lines[index]);

  async function matchTemplateEntry(api, entry, template) {
    entry.checkedAt = stamp();
    entry.message = '';
    entry.lines = []; entry.toWrite = [];
    const bookings = await api.findBookings(entry.ref);
    if (!bookings.length) { entry.state = 'nomatch'; entry.match = null; return entry; }
    if (bookings.length > 1) { entry.state = 'multiple'; entry.match = null; entry.message = bookings.map(b => b.bkNo).join('、'); return entry; }
    const [booking] = bookings;
    const boxes = parseCtnTotal(booking.boxes);
    entry.match = { bkNo: booking.bkNo, jobOrderId: booking.jobOrderId, etd: booking.etd, lockState: booking.lockState, boxes };
    if (booking.lockState && booking.lockState !== 'U') { entry.state = 'locked'; return entry; }
    const { lines, warnings } = linesFor(template, boxes);
    entry.lines = lines;
    if (!lines.length) { entry.state = 'error'; entry.message = warnings.join('；') || '模板在这票上算不出费用'; return entry; }
    const records = await api.readFees(booking.bkNo, F.etdWindow(booking.etd));
    entry.toWrite = lines.map((line, index) => holds(records, line, false) ? -1 : index).filter(index => index >= 0);
    entry.state = entry.toWrite.length ? 'matched' : 'done';
    const notes = [...warnings];
    if (entry.toWrite.length && entry.toWrite.length < lines.length) notes.push('iLog 已有 ' + (lines.length - entry.toWrite.length) + ' 行，只写 ' + entry.toWrite.length + ' 行');
    entry.message = notes.join('；');
    return entry;
  }

  // For ShipmentIlogFeeRunner.writeEntries(…, { groupFor }).
  function groupFor({ entry }) {
    const lines = pendingLines(entry);
    return { items: importItems(lines), sides: [...new Set(lines.map(line => line.side))] };
  }

  async function recheckTemplateEntry(api, entry, template) {
    if (!entry.match) return matchTemplateEntry(api, entry, template);
    const records = await api.readFees(entry.match.bkNo, F.etdWindow(entry.match.etd));
    const lines = pendingLines(entry);
    entry.checkedAt = stamp();
    if (lines.every(line => holds(records, line, true))) { entry.state = 'written'; entry.message = ''; entry.written = entry.written || { at: stamp(), freightIds: [] }; }
    else if (!lines.some(line => holds(records, line, false))) { entry.state = 'matched'; entry.message = '复查：iLog 没有这次的费用，可以重新写入'; }
    else { entry.state = 'error'; entry.message = '复查：iLog 里只有部分费用，请在 iLog 核对后处理'; }
    return entry;
  }

  const api = {
    COUNT_STYLES, PAY_TERMS, parseCtnTotal, normalizeItem, validateTemplate, fromRecords, linesFor, holds, importItems,
    matchTemplateEntry, groupFor, recheckTemplateEntry, pendingLines
  };
  if (common) module.exports = api;

})(typeof globalThis !== 'undefined' ? globalThis : this);
