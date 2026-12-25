import Receipts from './vendor/sitc-assistant/receipts.cjs';
import runtime from './vendor/sitc-materials/runtime.cjs';

const official = 'https://ebusiness.sitcline.com';
const trim = (value, length = 120) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, length) : '';
const norm = value => trim(value).normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
const keys = ['applicationNo', 'carrierBookingNo', 'siteBookingNo', 'billOfLadingNo'];
const draft = status => ['DRAFT', '草稿'].includes(status);
const reference = (value, re) => typeof value === 'string' && re.test(value.trim()) ? value.trim() : '';
const formats = {
  siteBookingNo: /^(?!(?:NULL|NIL|NONE|N\/?A|PENDING|TBA|UNKNOWN)$)[A-Z0-9][A-Z0-9_/-]{1,63}$/i,
  applicationNo: /^EGBK(?=-*[A-Z0-9])[A-Z0-9-]{1,60}$/i,
  carrierBookingNo: /^BKSIT(?=-*[A-Z0-9])[A-Z0-9-]{1,59}$/i,
  billOfLadingNo: /^(?!BKSIT|EGBK|UNKNOWN$|PENDING$|NONE$|NULL$)[A-Z0-9][A-Z0-9/-]{3,39}$/i,
};
const invalid = message => { throw Object.assign(new Error(message), { status: 422, code: 'assistant-receipt-invalid' }); };

export function lookupReference(value) {
  const number = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!Object.values(formats).some(re => re.test(number))) invalid('请填写一个有效的 EGBK 申请号、BKSIT 订舱号或提单号。');
  return number;
}

function manualBoxes(value) {
  if (!value) return [];
  const entries = value.normalize('NFKC').toUpperCase().split(/\s*[,，、+;；]\s*/);
  if (entries.length > 20) invalid('箱型箱量最多 20 行。');
  return entries.map(part => {
    const match = /^([1-9]\d{0,3})\s*[X×*]\s*(\d{2}[A-Z0-9]{2,4})$/.exec(part);
    const type = match && runtime.core.normalizeContainerType(match[2]);
    if (!runtime.core.SITC_EQUIPMENT_TYPES.includes(type)) invalid('请按 2×40HC + 1×20GP 格式填写已核实的箱型箱量。');
    return { quantity: match[1], type };
  });
}

// An operator's file is useful for a customer receipt, but is never a
// source for automatic matching, unlock, carrier status, or the iLog queue.
export function recordManualReceipt(saved, input) {
  const { proof } = saved;
  if (!proof?.taskId || proof.operation === 'draft' || ['draft', 'cancelled'].includes(saved.status)) {
    invalid('本票没有可补录的正式提交记录。');
  }
  if (input?.verified !== true) invalid('请先确认已与本票船公司资料核对。');
  function read(key, limit = 120) {
    if (input[key] == null) return '';
    const raw = input[key];
    if (typeof raw !== 'string' || raw.length > limit || /[\x00-\x1f\x7f]/.test(raw) ||
        /(?:password|cookie|authorization|token|密[码钥])\s*[:=]|bearer\s+/i.test(raw)) invalid('请检查字段长度，移除凭据及控制字符。');
    return raw.trim();
  }
  // Legacy clients can still send a file reference. New clients only confirm
  // the numbers and the server records exactly what was verified and when.
  const source = read('reference', 160);
  if (/[?#]|:\/\/.*@/.test(source)) invalid('资料引用不能包含凭据或网址参数。');
  const ids = {};
  const known = saved.receipt || {};
  for (const [key, pattern] of Object.entries(formats)) {
    const value = read(key, 64).toUpperCase();
    if (value && !pattern.test(value)) invalid('请分别核对网站订舱号、EGBK 申请号、BKSIT 订舱号和提单号。');
    if (value && known[key] && known[key].toUpperCase() !== value) invalid('补录号码与本票已记录的编号不一致。');
    if (value) ids[key] = value;
  }
  if (!Object.keys(ids).length) invalid('请至少填写一个已核实的真实编号。');
  if (ids.billOfLadingNo && ids.billOfLadingNo === (ids.siteBookingNo || known.siteBookingNo?.toUpperCase()))
    invalid('提单号不得使用网站订舱号。');
  for (const [prefix, key] of [['EGBK', 'applicationNo'], ['BKSIT', 'carrierBookingNo']]) {
    const typed = ids[key] || known[key]?.toUpperCase();
    if (ids.siteBookingNo?.startsWith(prefix) && (!formats[key].test(ids.siteBookingNo) ||
        (typed && typed !== ids.siteBookingNo))) invalid('网站订舱号与同票申请号或正式订舱号冲突。');
  }
  const vessel = read('vessel'), etd = read('etd', 10), eta = read('eta', 10);
  const knownNumbers = keys.filter(key => known[key]);
  if (knownNumbers.length && !knownNumbers.some(key => ids[key] === known[key].toUpperCase())) {
    invalid('请同时填写本票已取得的原始编号以核对关联。');
  }
  if (!knownNumbers.length && (!vessel || !etd || norm(vessel) !== norm(proof.route.vessel) || etd !== proof.route.etd.slice(0, 10))) {
    invalid('原号码尚未取得，请核实本票船名航次和 ETD。');
  }
  for (const day of [etd, eta]) {
    if (day && (!/^\d{4}-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day)) {
      invalid('ETD 与最终 ETA 应为有效日期。');
    }
  }
  if (etd && eta && eta < etd) invalid('最终 ETA 不能早于 ETD。');
  const status = read('status', 64).toUpperCase();
  const record = { ...ids, vessel, etd, eta, status, routeName: read('routeName'),
    containers: manualBoxes(read('containers', 300)), confirmationVerified: Receipts.confirmedStatuses.has(status),
    source: { kind: 'operator-confirmed', verified: true, reference: source || [...new Set(Object.values(ids))].join(' / '),
      observedAt: new Date().toISOString(), recordIdentity: ids } };
  const prior = proof.operator;
  if (prior?.record && Object.keys(formats).some(key => prior.record[key] && prior.record[key] !== ids[key])) {
    invalid('请保留本票已补录的原始编号。');
  }
  const operator = Receipts.apply({ id: proof.taskId, receipts: prior?.receipts || [] }, record, { allowInitialLink: true });
  if (operator.receipts.length > 100) invalid('本票已达人工回执版本上限，请核对已保存的回执。');
  return { ...saved, proof: { ...proof, operator } };
}

export function officialReceipt(record) {
  if (record?.source?.verified !== true) return undefined;
  const applicationNo = reference(record.applicationNo, /^EGBK[A-Z0-9-]{1,60}$/i);
  const carrierBookingNo = reference(record.carrierBookingNo, /^BKSIT[A-Z0-9-]{1,59}$/i);
  const siteBookingNo = reference(record.siteBookingNo, formats.siteBookingNo);
  const bill = reference(record.billOfLadingNo, /^(?!BKSIT|EGBK)[A-Z0-9][A-Z0-9/-]{3,39}$/i);
  const billOfLadingNo = bill.toUpperCase() === siteBookingNo.toUpperCase() ? '' : bill;
  const status = trim(record.status, 64);
  const draftId = draft(status.toUpperCase()) && reference(record.draftId, /^\d{15,22}$/);
  const result = { applicationNo, carrierBookingNo, siteBookingNo, billOfLadingNo, status,
    ...(draftId ? { draftId } : {}), ...(record.siteCreatedAt ? { siteCreatedAt: trim(record.siteCreatedAt, 48) } : {}) };
  return keys.some(key => result[key]) || draftId ? result : undefined;
}

// Store just what the receipt needs. Never persist page queries, cookies, remarks or a whole carrier response.
function verifiedRecord(input) {
  const source = input?.source;
  const receipt = officialReceipt(input);
  const url = URL.parse(source?.url);
  if (!receipt || url?.origin !== official || url.username || url.password || url.pathname !== '/' ||
      source.kind !== 'sitc-visible' || !Receipts.verifiedSiteRecord({ ...receipt, source })) return null;
  const recordIdentity = typeof source.recordIdentity === 'string' ? trim(source.recordIdentity, 64) :
    Object.fromEntries([...keys, 'draftId'].filter(key => source.recordIdentity?.[key]).map(key => [key, trim(source.recordIdentity[key], 64)]));
  const record = {
    ...receipt, routeName: trim(input.routeName || input.lane), vessel: trim(input.vessel), etd: trim(input.etd, 48),
    eta: trim(input.eta, 48), confirmationVerified: input.confirmationVerified === true,
    containers: Array.isArray(input.containers) && input.containers.length <= 100
      ? input.containers.map(item => ({ type: trim(item?.type || item?.containerType, 30), quantity: trim(String(item?.quantity ?? ''), 10) })) : [],
    source: { kind: 'sitc-visible', verified: true, url: official + '/', observedAt: trim(source.observedAt, 40),
      recordIdentity, taskMarker: trim(source.taskMarker, 160) },
  };
  // Numbers passed into the search but absent from the actual matching row are not evidence.
  for (const key of keys) if (Array.isArray(source.lookupOnlyIdentifiers) && source.lookupOnlyIdentifiers.includes(key)) record[key] = '';
  if (record.siteBookingNo && ((/^EGBK/i.test(record.siteBookingNo) && record.applicationNo && record.applicationNo !== record.siteBookingNo) ||
      (/^BKSIT/i.test(record.siteBookingNo) && record.carrierBookingNo && record.carrierBookingNo !== record.siteBookingNo))) return null;
  return Receipts.verifiedSiteRecord(record) ? record : null;
}

export function receiptResult(saved, id = saved?.id, { summary = false } = {}) {
  if (!saved) return null;
  const { proof, ...output } = saved;
  if (output.status === 'attempting') {
    output.status = 'pending-verification';
    output.message = 'SITC 保存结果待核对。请在「网上订舱 → 我的订舱」核实，避免重复建单。';
  }
  if (!proof) return { ...output, id };
  const history = [...(proof.operator?.receipts || []), ...(proof.receipts || [])];
  const archived = proof.archived || [];
  const status = output.receipt?.status?.toUpperCase() || '';
  const locked = !proof.imported && ['BKG LOCKED', 'LOCKED', '锁定', '已锁定'].includes(status) && !!output.receipt.carrierBookingNo;
  const carrierConfirmed = !proof.imported && proof.record?.confirmationVerified === true &&
    proof.record.source?.kind === 'sitc-visible' && Receipts.confirmedStatuses.has(status);
  const finished = locked || ['draft', 'cancelled'].includes(output.status);
  const manual = proof.operator?.record;
  const canSupplement = Boolean(proof.taskId) && proof.operation !== 'draft' && !['draft', 'cancelled'].includes(output.status);
  return { ...output, id, ...(proof.operation === 'draft' ? { operation: 'draft' } : {}),
    attemptedAt: proof.at, vessel: proof.route?.vessel, etd: proof.route?.etd,
    ...(proof.imported ? { imported: true, canTrack: Boolean(proof.taskId) } : {}),
    paused: !finished && proof.paused === true, tracking: Boolean(proof.taskId) && !finished && !proof.paused, locked,
    carrierConfirmed, canSupplement, hasManual: Boolean(manual),
    lastCheckedAt: proof.lastCheckedAt, checkMessage: proof.checkMessage,
    ...(summary ? { versions: history.length + archived.length } : {
      ...(manual ? { manual: { ...Receipts.identifiers(manual), status: manual.status, vessel: manual.vessel,
        routeName: manual.routeName, etd: manual.etd, eta: manual.eta, reference: manual.source.reference,
        containers: manual.containers.map(row => row.quantity + '×' + row.type).join(' + '),
        observedAt: manual.source.observedAt, pending: Receipts.check(manual).map(item => item.path) } } :
        proof.archivedOperator ? { archivedOperator: proof.archivedOperator } : {}),
      receipts: history.slice().reverse().map(item => ({
        stage: item.stage, version: item.version, createdAt: item.createdAt,
        ...(item.data.source?.kind === 'operator-confirmed' ? { manual: true } : {}),
        zh: Receipts.format(item, 'zh'), en: Receipts.format(item, 'en'),
      })).concat(archived),
    }),
  };
}

export function trackingRequest(saved, reference) {
  const { proof } = saved;
  const siteNumber = [saved.receipt?.siteBookingNo, proof.operator?.record?.siteBookingNo].includes(reference);
  return { taskId: proof.taskId, identifiers: Receipts.identifiers(saved.receipt || {}), trackingMode: 'until-lock',
    ...(reference ? { lookupReference: reference, ...(siteNumber ? { lookupWebsite: true } : {}) } : {}),
    referenceDay: proof.at, route: { ...proof.route, delCode: proof.delCode } };
}

// "direct" is reserved for the bound form's own fresh success dialog or exact task capture.
// Queries from My Bookings must match a real identifier or the unique marker for the original form.
export function reconcileReceipt(saved, input, { direct = false, reference } = {}) {
  const { proof } = saved;
  const incoming = verifiedRecord(input);
  const status = incoming?.status.toUpperCase();
  const waiting = ['WAITING', 'WAITING FOR BOOKING', '等待订舱', '待订舱'].includes(status) &&
    proof?.operation !== 'draft' && saved.status !== 'cancelled' && !saved.receipt?.carrierBookingNo &&
    !incoming.carrierBookingNo && Boolean(incoming.billOfLadingNo);
  if (!proof?.taskId || !incoming || (!Receipts.submittedStatuses.has(status) && !Receipts.cancelledStatuses.has(status) &&
      !waiting && !(proof.operation === 'draft' && draft(status)))) return null;
  const marker = incoming.source.taskMarker.toUpperCase();
  if (reference) {
    const identity = incoming.source.recordIdentity;
    if (!keys.some(key => incoming[key]?.toUpperCase() === reference &&
        (typeof identity === 'string' ? identity : identity?.[key])?.toUpperCase() === reference)) return null;
  }
  if (marker && marker !== proof.taskId.toUpperCase()) return null;
  const old = proof.record || saved.receipt || {};
  const numberMatch = keys.some(key => old[key] && old[key] === incoming[key]);
  const renumbered = marker && /^EGBK/i.test(old.siteBookingNo || old.applicationNo) &&
    /^BKSIT/i.test(incoming.siteBookingNo) && incoming.source.recordIdentity?.siteBookingNo === incoming.siteBookingNo;
  if (keys.some(key => old[key] && incoming[key] && old[key] !== incoming[key] && !(key === 'siteBookingNo' && renumbered))) return null;
  if (!numberMatch && !direct && !renumbered && (!marker || keys.some(key => old[key]))) return null;
  if (!numberMatch && !renumbered && (norm(incoming.vessel) !== norm(proof.route.vessel) ||
      incoming.etd.slice(0, 10) !== proof.route.etd.slice(0, 10))) return null;
  if (proof.record && Date.parse(incoming.source.observedAt) < Date.parse(proof.record.source.observedAt)) return null;
  if (draft(status) && saved.status === 'submitted') return null;
  if (proof.operation === 'draft' && !draft(status) && !numberMatch) return null;
  // SITC's list repeats the arrival of the header. Where that belongs to another ship, the last leg tells when the cargo arrives.
  if (proof.route.finalEta) incoming.eta = proof.route.finalEta;
  if (renumbered && !incoming.applicationNo && old.applicationNo) incoming.applicationNo = old.applicationNo;
  let next;
  try {
    next = Receipts.apply({ id: proof.taskId, route: proof.route, record: proof.record, receipts: proof.receipts || [] }, incoming,
      { allowInitialLink: true, siteReceiptsOnly: true });
  } catch {
    return null;
  }
  const receipt = officialReceipt(next.record);
  if (!receipt) return null;
  const state = waiting ? saved.status : draft(status) ? 'draft' : Receipts.cancelledStatuses.has(status) ? 'cancelled' : 'submitted';
  return { id: saved.id, status: state, receipt,
    message: waiting ? '已核实提单号，仍在等待正式订舱号。' :
      state === 'draft' ? '已核实 SITC 官网草稿。' : state === 'cancelled' ? 'SITC 已取消本票订舱。' : 'SITC 已受理本票订舱申请。',
    proof: { ...proof, imported: false, record: next.record, receipts: next.receipts, checkMessage: '', lastCheckedAt: incoming.source.observedAt } };
}
