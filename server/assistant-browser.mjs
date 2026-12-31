import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { letterTransit, pickAssistantSailing, planAssistantQuery, searchAssistantSailings } from './assistant-booking-rules.mjs';
import { createAssistantSubmissionStore, submissionFingerprint } from './assistant-submission-store.mjs';
import { lookupReference, officialReceipt, receiptResult, reconcileReceipt, recordManualReceipt, trackingRequest } from './assistant-receipts.mjs';
import { createAssistantTasks } from './assistant-tasks.mjs';
import { chinaDay } from './lib/china-day.mjs';
import { association, createAttachmentStore, requiredNumbers, validUpload } from './assistant-attachments.mjs';
import { createAssistantBackup } from './assistant-backup.mjs';
import { createMaterialAI } from './assistant-ai.mjs';
import { importAssistantDG } from './assistant-materials.mjs';
import materialRuntime from './vendor/sitc-materials/runtime.cjs';
import { sitcEquipmentType, sitcPackageCode } from './package-types.mjs';
import { lockedRecord, verifiedVoyageRecords, voyageQuery } from './sitc-booking.mjs';
import { editCargo, editGeneralField, normalizeUNs, reviewCargo, reviewCatalog, reviewIssues, saveEvidence } from './assistant-cargo.mjs';
import '../assets/booking-query.js';

const { statusName } = globalThis.SitcBookingQuery;
const origin = 'https://ebusiness.sitcline.com';
const listURL = `${origin}/#/bookingSpace/bookingSpaceList`;
const myBookingsURL = origin + '/#/bookingSpace/bookingSpaceMy';
const formHash = '#/bookingSpace/bookingSpaceDetail';
const listHash = '#/bookingSpace/bookingSpaceList';
const vendor = new URL('./vendor/sitc-assistant/', import.meta.url);
const searchLifetime = 10 * 60 * 1000;
// A sign-in that SITC confirmed is taken as valid for this long. If it ends sooner, the next search or list says so.
const recheckAfter = 10 * 60 * 1000;
// The page asks every few seconds while a person signs in. SITC itself is asked this often when it wanted its slider.
const askAgainAfter = 30 * 1000;
const clean = (value, limit = 160) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, limit) : '';
const portPattern = /^[A-Z]{2}[A-Z0-9]{3}$/;
const readDay = value => clean(value).slice(0, 10);

export class AssistantBrowserError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'AssistantBrowserError';
    this.status = status;
    this.code = code;
  }
}

const loginRequired = () => new AssistantBrowserError(409, 'assistant-login-required', '请先完成 SITC 官网登录和验证，然后重试。');
// SITC wants a person to drag its slider. That takes its own page, so the person signs in there again.
const verificationRequired = message => /^SITC 要求完成人工验证/.test(clean(message))
  ? new AssistantBrowserError(409, 'assistant-verification-required', clean(message, 360)) : undefined;
const unverifiedIdentity = message => verificationRequired(message) ||
  new AssistantBrowserError(502, 'ebooking-identity-unverified', clean(message, 360) || '暂时无法向 SITC 核实当前登录账号，请稍后重试。');
const refreshRequired = () => new AssistantBrowserError(409, 'assistant-refresh-required', '所选航次已变化、不可订或无法唯一核实，请重新查询。');
// SITC can end a sign-in in the middle of a booking. The person then signs in again instead of repeating the step.
const lookupError = message => /^SITC 登录已失效/.test(clean(message))
  ? new AssistantBrowserError(409, 'assistant-login-required', clean(message, 360))
  : verificationRequired(message) ||
    new AssistantBrowserError(502, 'assistant-site-unverified', clean(message, 360) || 'SITC 暂未能核实当前操作，请稍后重试。');

function trustedURL(value) {
  const url = URL.parse(value);
  return url?.origin === origin && !url.username && !url.password && url.pathname === '/' ? url : null;
}

function isListURL(value) {
  return trustedURL(value)?.hash.split('?')[0] === listHash;
}

async function defaultRuntime() {
  const { runtimeFiles } = await import(new URL('runtime.mjs', vendor));
  const scripts = await Promise.all(runtimeFiles.map(name => readFile(new URL(name, vendor), 'utf8')));
  return scripts.join('\n;\n');
}

async function defaultImport(input) {
  const { importAssistantMaterials } = await import('./assistant-materials.mjs');
  return importAssistantMaterials(input);
}

async function defaultPortLookup(term) {
  const { searchSitcPorts } = await import('./sitc-ports.mjs');
  return searchSitcPorts(term);
}

// This function runs in Chromium's isolated world in the official first-party page.
export async function browserOperation(action, payload) {
  if (location.origin !== 'https://ebusiness.sitcline.com' || location.pathname !== '/') {
    throw new Error('SITC 页面已切换。');
  }
  const portal = globalThis.SitcPortal;
  const core = globalThis.ShipmentCore;
  const workflow = globalThis.ShipmentWorkflow;
  if (!portal || !core || !workflow) throw new Error('订舱适配器未就绪。');
  const resolvePort = value => {
    const match = globalThis.SitcPorts.resolve(value, 1);
    return match.status === 'exact' ? match.port.code : value;
  };
  const normalizePorts = booking => {
    for (const key of ['pol', 'pod']) booking.fields[key] = resolvePort(booking.fields[key]);
    booking.routing.providedPOR = resolvePort(booking.routing.providedPOR);
    booking.routing.providedPOT = core.transferPortNames(booking.routing.providedPOT).map(resolvePort).join(' / ');
    return booking;
  };
  if (action === 'inspect') {
    const signedOut = [...document.querySelectorAll('a,button,span')].some(node =>
      !node.children.length && node.getClientRects().length && /^(Not Login|未登录)$/i.test(node.textContent.trim()));
    return signedOut ? { kind: 'LOGIN_REQUIRED' } : { kind: portal.inspectPage().kind };
  }
  if (action === 'document') {
    return normalizePorts(core.parseText(payload.customerText, { region: payload.region }));
  }
  if (action === 'normalize') return normalizePorts(payload.document);
  if (action === 'merge') {
    const incoming = normalizePorts(payload.incoming);
    const base = payload.keepExisting ? payload.document : core.emptyDocument(incoming.region);
    if (!payload.keepExisting) {
      base.fields.pol = payload.document.fields.pol;
      base.fields.pod = payload.document.fields.pod;
    }
    // These identity values have already been checked against the selected official row by the bridge.
    // Aliases in the material cannot replace the route evidence applied by ShipmentWorkflow below.
    for (const key of ['pol', 'pod', 'vessel', 'etd', 'etdRaw']) delete incoming.fields[key];
    for (const key of ['providedPOR', 'providedPOT']) delete incoming.routing[key];
    return core.mergeDocument(base, incoming);
  }
  if (action === 'identity') {
    // The signed-in SITC user, as SITC's own session endpoint reports it for this page's Booking-Token.
    const token = decodeURIComponent((String(document.cookie || '').split(/;\s*/).find(part => part.startsWith('Booking-Token=')) || '').slice(14));
    if (!token) return { ids: [], signedOut: true };
    const reply = await fetch(`/api/sitceb-authentication/system/security/getSessionAttrsAndNoPermits?pageUrl=%2Findex.html&t=${Date.now()}`, {
      credentials: 'include', headers: { Authorization: token }, signal: AbortSignal.timeout(15000) });
    const answer = await reply.json().catch(() => null);
    // SITC answers with code 429 when it wants a person to drag its slider first.
    if (String(answer?.code) === '429') return { ids: [], message: 'SITC 要求完成人工验证，请在 SITC 官网登录同一账号，完成滑块验证后重试。' };
    const body = reply.ok ? answer : null;
    const attributes = body?.sessionAttrs || body?.data?.sessionAttrs;
    // SITC reports an expired sign-in with HTTP 200 and errorCode 10000.
    if (reply.status === 401 || String(body?.code) === '401' || String(body?.errorCode) === '10000' ||
        (body?.success === true && attributes?.loginUser === null)) return { ids: [], signedOut: true };
    const user = attributes?.loginUser;
    const ids = new Set();
    if (user && typeof user === 'object') {
      for (const key of ['accountNo', 'userCode', 'loginName', 'loginId', 'loginAccount', 'username', 'account']) {
        if (typeof user[key] === 'string' && user[key].trim()) ids.add(user[key].trim().toUpperCase());
      }
    }
    return { ids: [...ids] };
  }
  if (action === 'receipt-lookup') return globalThis.SitcMyBooking.lookup(payload);
  if (action === 'locked-reference') {
    const options = { includeMaterials: true, backgroundRead: true };
    if (payload.byBill) Object.assign(options, { searchBill: true, billOfLadingNo: payload.reference });
    return globalThis.SitcMyBooking.verifyLockedForIlog(payload.byBill ? '' : payload.reference, options);
  }
  if (action === 'locked-voyage') return globalThis.SitcMyBooking.searchSailingForIlog({
    vessel: payload.vesselName, voyage: payload.voyage, direction: payload.leg, includeMaterials: true,
  });
  if (action === 'bookings') return globalThis.SitcMyBooking.listBookings(payload);
  if (action === 'booking-detail') return globalThis.SitcMyBooking.readBookingDetail(payload);
  if (action === 'same-cargo') return globalThis.SitcMyBooking.findSameCargo(payload);
  if (action === 'search' || action === 'prepare-schedule-link') {
    if (location.hash.split('?')[0] !== '#/bookingSpace/bookingSpaceList' ||
        (payload.linked && location.href !== payload.linked.url)) throw new Error('SITC 船期查询页已切换，请重新查询。');
    if (action === 'prepare-schedule-link') return portal.prepareScheduleLink(payload.document, payload.query);
    return portal.search(payload.document, payload.query, payload.linked);
  }
  if (action === 'select') return portal.selectSchedule(payload.route, payload.taskId, payload.firstLegOnly === true);
  if (action === 'prepare-connection') {
    if (payload.review === 'header') return portal.reviewFirstLegHeader(payload);
    if (payload.review === 'feeder') return portal.reviewFirstLegFeeder(payload);
    return portal.prepareFirstLegTransfer(payload);
  }
  if (action === 'capture') return portal.capture(payload);
  if (['fill', 'review', 'submit', 'upload-msds'].includes(action)) {
    const context = portal.inspectPage();
    const base = {
      id: payload.taskId, document: payload.document,
      // Verify the query already run on SITC without recomputing defaults from the letter.
      scheduleQuery: { ...payload.query, manualStart: true, rangeManual: true, vesselManual: true, potManual: true },
      customerSchedule: payload.customerSchedule, execution: { state: 'idle' }, logs: [],
    };
    const firstLeg = payload.route.evidence?.firstLeg;
    const task = firstLeg ? workflow.applyFirstLegSchedule(base, firstLeg, context, 0)
      : workflow.applySchedule(base, payload.route, context, 0);
    if (firstLeg && JSON.stringify(task.route.legs) !== JSON.stringify(payload.route.legs))
      throw new Error('中转航段发生变化，请重新核对本票。');
    const verified = { taskId: payload.taskId, document: task.document, route: task.route,
      requireExactLetterVessel: payload.requireExactLetterVessel, letterVessel: payload.letterVessel,
      letterEtd: payload.customerSchedule?.etd, allowFirstLegDateShift: payload.allowFirstLegDateShift };
    if (action === 'upload-msds') return portal.uploadPrepared(verified, payload.attachment);
    if (action === 'review') return portal.reviewPrepared(verified);
    if (action === 'submit') return portal.submitPrepared(verified);
    if (!payload.fillCustomerText) {
      return { ok: true, beforeSave: true, filledCount: 0, pending: [], context: task.context };
    }
    return portal.fill({ ...verified, mode: 'fill', fillAvailable: true, replaceOwn: payload.replaceOwn === true });
  }
  throw new Error('不支持此操作。');
}

function routeConflict(document, request) {
  const { fields, routing } = document;
  const { route, query } = request;
  const matchesPort = (value, code, evidence) => [code, evidence?.code, evidence?.name, evidence?.localName]
    .some(allowed => Boolean(clean(allowed)) && clean(value).toUpperCase() === clean(allowed).toUpperCase());
  const destination = route.delCode || route.podCode;
  const portFields = [
    [fields.pol, route.polCode, route.evidence.query?.pol, '起运港'],
    [fields.pod, destination, route.evidence.query?.pod, '最终目的港'],
    // A direct sailing has no place of receipt of its own. The cargo is received where it is loaded.
    [routing.providedPOR, route.porCode || route.polCode, route.evidence.query?.por || route.evidence.query?.pol, '接货地 POR'],
    [letterTransit(document, { origin: route.polCode, destination }), request.document.routing?.providedPOT || query.pot,
      route.evidence.query?.pot, '中转港 POT'],
  ];
  const mismatch = portFields.find(([value, code, evidence]) => clean(value) && !matchesPort(value, code, evidence));
  if (mismatch) return mismatch[3];
  const hint = clean(routing.hint).toUpperCase();
  if (['DIRECT', 'TRANSFER'].includes(hint) && hint !== route.mode) return '运输方式';
  return '';
}

// Values read from the carrier page are passed on as plain, bounded data only.
function plain(value, depth = 0) {
  if (typeof value === 'string') return clean(value, 600);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
  if (depth > 4) return null;
  if (Array.isArray(value)) return value.slice(0, 500).map(item => plain(item, depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).slice(0, 80)
      .filter(([key]) => /^[A-Za-z][A-Za-z0-9]{0,40}$/.test(key)).map(([key, item]) => [key, plain(item, depth + 1)]));
  }
  return null;
}

function siteRead(result) {
  if (result?.ok === true) return result;
  if (result?.code === 'SITC_READ_FAILED') throw new AssistantBrowserError(409, 'assistant-login-required', clean(result.error, 360));
  throw lookupError(result?.error);
}

// Booking fields shown and edited on the customer-details screen, as in the booking assistant's review tab.
export const reviewFieldKeys = Object.freeze(['actualShipper', 'transportTerms', 'payType', 'freeTime', 'shipper', 'consignee',
  'notify', 'commodity', 'commodityName', 'grossWeight', 'netWeight', 'volume', 'packages', 'packageType', 'packageDesc',
  'hsCode', 'shippingMark', 'remark', 'bookingParty', 'billType', 'priceRemark']);

// A different route or voyage requires a new lookup. Never resolve it by editing a field on an open form.
function checkRouteConflicts(document) {
  const names = { 'fields.pol': '起运港', 'fields.pod': '目的港', 'fields.vessel': '船名航次',
    'fields.etd': '开航日', 'fields.etdRaw': '原始日期', 'routing.service': '服务',
    'routing.hint': '运输方式', 'routing.providedPOR': '接货地', 'routing.providedPOT': '中转港' };
  const mismatch = document.conflicts?.find(item => Object.hasOwn(names, item.path));
  if (mismatch) throw new AssistantBrowserError(422, 'assistant-material-route-conflict',
    '客户资料中有不同的' + names[mismatch.path] + '（' + clean(mismatch.previous, 70) + ' / ' +
    clean(mismatch.next, 70) + '），请核对后只导入同一票的资料。');
}

// What the material says and no field took, so that a person can decide about it. No other line of the material is shown.
function reviewUnused(document) {
  const safe = (value, limit) => clean(materialRuntime.core.sanitizeText(clean(value, limit + 20)), limit);
  const rows = new Map();
  for (const row of Array.isArray(document?.evidence?.unused) ? document.evidence.unused : []) {
    const item = { text: safe(row?.raw, 200), source: safe(row?.source, 160), locator: safe(row?.locator, 160) };
    if (item.text) rows.set(JSON.stringify(item), item);
  }
  return { rows: [...rows.values()].slice(0, 60), total: rows.size };
}

// Expose locators for editable fields, never the lines they were read from or the whole uploaded document.
function reviewSources(document) {
  const safe = value => clean(materialRuntime.core.sanitizeText(clean(value, 180)), 160);
  const entries = [];
  for (const [path, rows] of Object.entries(document?.evidence || {})) {
    if (entries.length >= 500) break;
    if (!Array.isArray(rows) || !/^(?:fields|cargo|containers)(?:\.[a-zA-Z0-9_]+){1,4}$/.test(path)) continue;
    const refs = [];
    for (const row of rows.slice(-4)) {
      const source = safe(row?.source), locator = safe(row?.locator);
      if ((source || locator) && !refs.some(ref => ref.source === source && ref.locator === locator)) refs.push({ source, locator });
    }
    if (refs.length) entries.push([path, refs]);
  }
  return Object.fromEntries(entries);
}

function reviewDocument(document) {
  const fields = document?.fields || {};
  return {
    region: clean(document?.region, 16), cargoType: clean(document?.cargo?.type, 32),
    cargo: reviewCargo(document),
    fields: Object.fromEntries(reviewFieldKeys.map(key => [key, typeof fields[key] === 'string' ? fields[key].slice(0, 4000) : ''])),
    containers: (Array.isArray(document?.containers) ? document.containers : []).slice(0, 20).map(row => ({
      type: clean(row?.type, 16), quantity: clean(String(row?.quantity ?? ''), 8), cargoType: clean(row?.cargoType, 40),
      ...(row?.thaiDgGrade ? { thaiDgGrade: clean(row.thaiDgGrade, 20) } : {}),
      ...(Array.isArray(row?.unNos) && row.unNos.length ? { unNos: row.unNos.join(', ') } : {}),
    })),
  };
}

function editedText(value, limit) {
  if (value == null) return '';
  if (typeof value !== 'string' || value.length > limit || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) {
    throw new AssistantBrowserError(422, 'assistant-edit-invalid', '订舱资料格式有误，请检查后重试。');
  }
  return value.trim();
}

function pendingFrom(value) {
  return [...new Set((Array.isArray(value?.pending) ? value.pending : []).slice(0, 50)
    .map(item => clean(typeof item === 'string' ? item : item?.message || item?.label, 160)).filter(Boolean))];
}

// What SITC's form did with the letter instead of taking it as written: its own locked choice, or another form of the value.
function fillNotes(filled) {
  return (Array.isArray(filled?.logs) ? filled.logs : []).filter(item => ['网站锁定', 'SITC 字段格式'].includes(item?.stage))
    .slice(0, 20).map(item => clean(item.message, 360)).filter(Boolean);
}

// What SITC's new form holds for the chosen sailing before anything is filled in.
function siteDefaults(context) {
  const number = clean(context?.defaults?.freeTime, 100);
  return { 'fields.freeTime': /^NIL$/i.test(number) ? '' : number, 'fields.billType': clean(context?.defaults?.billType, 60),
    billTypeLocked: context?.defaults?.billTypeLocked === true };
}

// SITC supplies the free-time approval number of the contract behind a sailing, and its own page books with that number. A letter
// that names none keeps it here as well. The number belongs to the sailing, so it is never stored as one of the customer's details.
function withSiteFreeTime(document, number = '') {
  if (!document.defaultedFields?.freeTime) return document;
  const evidence = { ...document.evidence };
  delete evidence['fields.freeTime'];
  if (number) evidence['fields.freeTime'] = [{ raw: number, source: 'sitc-default' }];
  return { ...document, evidence, fields: { ...document.fields, freeTime: number || 'NIL' } };
}

function acceptedStatus(status) {
  return /^(?:APPLYING|SUBMITTED|BKG LOCKED|LOCKED|ACCEPTED|CONFIRMED|BOOKING CONFIRMED|已提交|申请中|锁定|订舱已确认|确认订舱|已确认)$/i.test(clean(status));
}

function submittedResult(id, receipt) {
  return { id, status: 'submitted', ...(receipt ? { receipt } : {}),
    message: receipt ? 'SITC 已受理本票订舱申请。' : 'SITC 已受理本票申请，申请号尚未回读，请在本站「网上订舱 → 我的订舱」查看。' };
}

function checkedReply(reply) {
  if (reply.exceptionDetails) {
    const details = reply.exceptionDetails;
    const message = details.exception?.description?.split('\n')[0]?.replace(/^Error:\s*/, '') || details.text;
    throw lookupError(message);
  }
  return reply.result?.value;
}

function sameVessel(left, right) {
  const key = value => clean(value).normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
  return Boolean(key(left)) && key(left) === key(right);
}

function asCandidate(route, step, query, startedAt) {
  const evidence = route?.evidence;
  const observed = Date.parse(evidence?.observedAt);
  const captured = evidence?.scheduleQuery;
  const ports = evidence?.query;
  if (evidence?.source !== 'sitc-visible' || !isListURL(evidence.url) || !clean(evidence.rowSignature, 4000) ||
    !Number.isFinite(observed) || observed < startedAt || observed > Date.now() ||
    !captured || ['startDate', 'rangeWeeks', 'mode', 'vessel', 'por', 'pot'].some(key => (captured[key] ?? '') !== (query[key] ?? '')) ||
    ports?.pol?.code !== step.origin || ports?.pod?.code !== step.destination ||
    route.polCode !== step.origin || (route.delCode || route.podCode) !== step.destination ||
    route.mode !== query.mode || (step.mode === 'transfer' && (route.porCode !== query.por || ports.por?.code !== query.por)) ||
    (ports.pot?.code || '') !== (query.pot || '')) return null;
  const potCodes = Array.isArray(route.potCodes) ? route.potCodes.filter(code => portPattern.test(code)) : [];
  if (step.transitPort && potCodes.length && !potCodes.includes(step.transitPort)) return null;
  const name = clean(route.vessel);
  const split = /^(.*?)\s+([A-Z0-9/-]*\d[A-Z0-9/-]*)$/i.exec(name);
  const day = readDay(route.etd);
  if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < step.startDate || day > dateWindow(step.startDate, step.rangeWeeks || 2) ||
      !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) return null;
  const summary = clean(evidence.summary, 4000).replace(/\s+/g, ' ');
  if (route.bookable !== true || /\bNo Space\b|无舱/i.test(summary)) return null;
  let availability;
  if (evidence.via === 'sitc-api') {
    if (!['2', '3'].includes(route.spaceStatus)) return null;
    availability = route.spaceStatus === '2' ? 'space-tight' : 'space';
  } else {
    const status = /(?:^|\s|\|)(Space Tight|Space|舱位紧张|有舱位?)\s*(?:\||$)/i.exec(summary)?.[1];
    if (!status) return null;
    availability = /tight|紧张/i.test(status) ? 'space-tight' : 'space';
  }
  return { route, vessel: split?.[1] || name, voyage: split?.[2] || '',
    etd: day, etdTime: clean(route.etdTime || route.etd), eta: clean(route.eta), podEta: clean(route.podEta),
    origin: route.polCode, destination: route.delCode || route.podCode, dischargePort: clean(route.podCode),
    mode: step.mode, receiptPort: clean(route.porCode), terminal: clean(route.terminal), service: clean(route.lane),
    bookable: true, availability, viaCodes: (route.viaCodes?.length ? route.viaCodes : potCodes.length ? potCodes
      : (Array.isArray(route.legs) ? route.legs.slice(0, -1) : []).map(leg => leg.to)).map(code => clean(code)).filter(code => portPattern.test(code)),
  };
}

function sameRoute(left, right) {
  return left.evidence.rowSignature === right.evidence.rowSignature &&
    ['mode', 'polCode', 'podCode', 'delCode', 'porCode', 'vessel', 'etd', 'etdTime', 'eta', 'podEta', 'lane', 'terminal', 'spaceStatus']
      .every(key => (left[key] || '') === (right[key] || ''));
}

// Keep the exact itinerary read from the same unsaved form, including its actual
// discharge port. The original final delivery port is never replaced.
function withLegVessel(request, filled) {
  const vessel = clean(filled?.potVessel, 80);
  if (!vessel) return request;
  const legs = Array.isArray(filled.potLegs) ? filled.potLegs : [];
  const etd = readDay(filled.potEtd) || request.route.etd;
  if (etd !== request.route.etd && (!request.allowFirstLegDateShift || request.customerSchedule?.etd)) throw refreshRequired();
  const itinerary = legs.length ? { legs, eta: legs.at(-1).eta,
    podCode: filled.potPodCode || request.route.podCode, podEta: filled.potPodEta || request.route.podEta } : {};
  return { ...request, route: { ...request.route, vessel, etd, ...itinerary },
    document: { ...request.document, fields: { ...request.document.fields, vessel, etd } } };
}

function checkedBooking(selection, route) {
  if (selection?.kind !== 'NEW_BOOKING' || selection.newBooking !== true ||
      Object.values(selection.identifiers || {}).some(Boolean) ||
      selection.pol !== route.polCode || selection.del !== (route.delCode || route.podCode) ||
      (route.mode === 'DIRECT' && selection.pod !== route.podCode) ||
      (route.mode === 'TRANSFER' && selection.por && selection.por !== route.porCode) ||
      (typeof selection.transfer === 'boolean' && selection.transfer !== (route.mode === 'TRANSFER')) ||
      readDay(selection.etd) !== readDay(route.etd) || !sameVessel(selection.vessel, route.vessel)) throw refreshRequired();
  // Without transfer ports in the letter, the legs are the ones on the opened form.
  const legs = route.legs?.length ? route.legs : selection.transferLegs, header = selection.headerArrival;
  return { vessel: clean(selection.vessel), etd: clean(selection.etd), eta: clean(selection.eta),
    pol: clean(selection.pol), pod: clean(selection.pod), por: clean(selection.por), del: clean(selection.del),
    mode: route.mode === 'TRANSFER' ? 'transfer' : 'direct',
    ...(route.legs?.at(-1)?.estimatedDates ? { estimatedFeederEta: true } : {}),
    ...(route.mode === 'TRANSFER' && legs?.length ? { legs: legs.slice(0, 12).map(leg => ({
      from: clean(leg.from, 5), to: clean(leg.to, 5), vessel: clean(leg.vessel, 80), etd: readDay(leg.etd),
      eta: readDay(leg.eta), estimatedDates: leg.estimatedDates === true })) } : {}),
    ...(route.mode === 'TRANSFER' && legs?.length && header
      ? { headerArrival: { port: clean(header.port, 5), date: readDay(header.date), leg: readDay(header.leg) } } : {}) };
}

// SITC also books connections whose dates cannot hold, and a header that keeps the arrival of another ship. The person has to know
// before confirming.
function dateWarnings({ legs = [], headerArrival: header } = {}) {
  return [...(header ? [`SITC 表头的 ${header.port} 抵港日为 ${header.date}，与航段的 ${header.leg} 不一致。` +
    '表头日期由 SITC 锁定，会随本票提交。实际抵港日请看中转航段。'] : []),
  ...legs.flatMap(({ from, to, etd, eta }, index) => {
    const arrived = legs[index - 1]?.eta, problem = etd && eta && eta < etd ? `抵港日 ${eta} 早于开航日 ${etd}`
      : etd && arrived && etd < arrived ? `开航日 ${etd} 早于前一程抵港日 ${arrived}` : '';
    return problem ? [`SITC 中转第 ${index + 1} 程 ${from}→${to} 的${problem}，请先向 SITC 核对。`] : [];
  })];
}

// The letter's cargo for finding it in 我的订舱. There is nothing to look for until boxes, weight and a name are known.
function cargoToFind({ document: { fields = {}, containers = [] }, route }) {
  const { shipper, consignee, commodity, packages, grossWeight, volume } = fields;
  const boxes = containers.map(({ type, quantity }) => ({ type, quantity }));
  if (!grossWeight || !(shipper || commodity) || !boxes.length || boxes.some(box => !box.type || !box.quantity)) return undefined;
  return { pol: route.polCode, del: route.delCode || route.podCode, containers: boxes, shipper, consignee, commodity, packages, grossWeight, volume };
}

function sameCargoText({ ok, bookings = [], compared, unread } = {}) {
  if (ok !== true) return '暂时无法读取「我的订舱」，未能核对是否已有货物资料相同的订舱，提交前请先查看「我的订舱」。';
  const partly = unread ? `同航线、同箱量的订舱较多，只比对了最近创建的 ${compared} 票` : '';
  if (!bookings.length) return partly && `「我的订舱」中${partly}，未见货物资料相同的订舱。`;
  const rows = bookings.slice(0, 3).map(({ vessel, voyage, etd, createdAt, status, bookingNo, otherCommodity }) => [
    clean(`${vessel} ${voyage}`, 80), etd && `${readDay(etd)} 开航`, `${readDay(createdAt)} 创建`, status && `状态 ${statusName(clean(status, 40), 'zh')}`,
    bookingNo && `订舱号 ${clean(bookingNo, 40)}`, otherCommodity && '货描不同'].filter(Boolean).join('，'));
  const alike = [bookings.some(row => !row.otherCommodity) && '相同', bookings.some(row => row.otherCommodity) && '相近'].filter(Boolean).join('或');
  const latest = bookings.length > rows.length ? `，以下为最近创建的 ${rows.length} 票` : '';
  return `「我的订舱」已有 ${bookings.length} 票货物资料${alike}的订舱，请核对是否同一票${latest}：${rows.join('；')}。${partly && `${partly}。`}`;
}

function dateWindow(start, weeks = 2) {
  const end = new Date(`${start}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 7 * weeks);
  return end.getUTCFullYear() > 9999 ? '9999-12-31' : end.toISOString().slice(0, 10);
}

const viewport = Object.freeze({ width: 1280, height: 800 });
// How far back 我的订舱 is searched for the same cargo.
const sameCargoDays = 60;
const viewerKeys = new Set(['Enter', 'Tab', 'Backspace', 'Delete', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
  'Home', 'End', 'PageUp', 'PageDown', 'Shift+Tab', 'Control+a', 'Control+c', 'Control+v', 'Control+x', 'Control+z']);
const sitcHost = host => host === 'sitcline.com' || host.endsWith('.sitcline.com');

// Only the carrier's own cookies and storage are kept for an account's sign-in.
function carrierSession(state) {
  const cookies = (Array.isArray(state?.cookies) ? state.cookies : [])
    .filter(cookie => typeof cookie?.domain === 'string' && sitcHost(cookie.domain.replace(/^\./, '')))
    .slice(0, 100);
  const origins = (Array.isArray(state?.origins) ? state.origins : []).filter(entry => entry?.origin === origin)
    .map(entry => ({ origin, localStorage: (Array.isArray(entry.localStorage) ? entry.localStorage : []).slice(0, 200) }));
  return { cookies, origins };
}

export function createAssistantBrowser({ dataDir, browserType, channel = process.platform === 'win32' ? 'msedge' : undefined,
  headless = false, resumeProfile = false, loadSession, saveSession, clearSession, expectedLoginId, taskKey, aiConfig,
  loadRuntime = defaultRuntime, importMaterial = defaultImport, lookupPort = defaultPortLookup,
  ledgerDir = dataDir ? join(dataDir, 'assistant-submissions') : undefined,
  submissionStore = createAssistantSubmissionStore(ledgerDir) } = {}) {
  let context, page, queue = Promise.resolve(), runtime, busy = 0;
  // The bound SITC login ID; this browser only reads SITC data while SITC reports that same user signed in.
  const boundLogin = clean(expectedLoginId, 64).toUpperCase();
  const tasks = createAssistantTasks({ directory: dataDir, key: taskKey, loginId: boundLogin,
    // What became of a submitted task, with the numbers it can be found by.
    async receipt(id) {
      const saved = receiptResult(await submissionStore.get(id), id);
      if (!saved) return undefined;
      const { status, operation, imported, locked, carrierConfirmed, receipt, manual } = saved;
      const numbers = Object.fromEntries(['carrierBookingNo', 'siteBookingNo', 'applicationNo', 'billOfLadingNo']
        .map(key => [key, receipt?.[key] || manual?.[key]]).filter(([, value]) => value));
      return { status, operation, imported, locked, carrierConfirmed, ...numbers };
    } });
  const attachments = createAttachmentStore({ directory: dataDir, key: taskKey, loginId: boundLogin });
  const backup = createAssistantBackup({ loginId: boundLogin, tasks, attachments, submissions: submissionStore,
    prepare: item => prepareMaterial(item, new Map(), true) });
  let verifiedToken, savedFallback;
  // What SITC last said about a sign-in. It is not asked again within moments.
  let confirmed = {}, refused = {};
  let queryResults = new Map();
  // Customer material read before the sailing search, kept for that search and the form it opens.
  const materials = new Map();
  const materialAI = createMaterialAI({ config: boundLogin ? aiConfig : undefined,
    async resolve({ materialId, customerText, region, dateOrder }) {
      if (materialId) {
        const material = materials.get(materialId) || await tasks.get(region, materialId);
        if (material.region !== region || material.expires < Date.now()) throw refreshRequired();
        return material;
      }
      if (typeof customerText !== 'string' || !customerText.trim() || customerText.length > 10000) {
        throw new AssistantBrowserError(422, 'assistant-ai-source', '请先载入本票任务或填写客户资料。');
      }
      const document = materialRuntime.core.parseText(customerText, { region: region === 'MY' ? 'MY_WEST' : region, dateOrder });
      return { document: structuredClone(document), fileNames: [], warnings: [] };
    },
    async apply({ region, materialId, source, document }) {
      const item = await prepareMaterial({ document, fileNames: source.fileNames, warnings: source.warnings }, new Map(), true);
      if (source.materialId) await tasks.update(region, materialId, document, item);
      else {
        materialId ||= randomUUID();
        rememberMaterial(materialId, region, item);
      }
      queryResults.clear();
      lastPrepared = undefined;
      return { materialId, ...publicMaterial(item), ...(source.materialId ? await tasks.list(region) : {}) };
    },
  });
  let lastPrepared;
  const tabs = new WeakMap();

  function serial(operation) {
    const result = queue.then(async () => {
      busy += 1;
      try {
        return await operation();
      } catch (error) {
        if (['assistant-login-required', 'assistant-verification-required'].includes(error?.code)) confirmed = {};
        if (error?.code === 'assistant-verification-required') refused = { token: verifiedToken, until: Date.now() + askAgainAfter };
        throw error;
      } finally {
        busy -= 1;
      }
    });
    queue = result.catch(() => {});
    return result;
  }

  async function savedSession() {
    try {
      return carrierSession(await loadSession?.());
    } catch {
      throw unverifiedIdentity();
    }
  }

  async function ensureContext(saved) {
    if (context) return;
    if (!dataDir) throw new AssistantBrowserError(503, 'assistant-browser-unavailable', '助手浏览器尚未配置独立的本地目录。');
    saved ??= await savedSession();
    try {
      const chromium = browserType || (await import('playwright-core')).chromium;
      const opened = await chromium.launchPersistentContext(dataDir, { channel, headless, viewport, acceptDownloads: false });
      context = opened;
      opened.on('close', () => {
        if (context !== opened) return;
        context = undefined;
        verifiedToken = savedFallback = undefined;
        page = undefined;
        lastPrepared = undefined;
        attachments.clear();
        queryResults.clear();
      });
      // An Edge profile can contain a newer sign-in than the account's saved snapshot.
      const token = resumeProfile && boundLogin && await siteToken();
      if (!token) await restoreSession(opened, saved);
      else if (saved.cookies.some(cookie => cookie.name === 'Booking-Token' && cookie.value !== token)) savedFallback = saved;
    } catch {
      await context?.close().catch(() => {});
      context = undefined;
      throw new AssistantBrowserError(503, 'assistant-browser-unavailable', '无法打开独立的助手浏览器，请检查本机 Edge 或 Chromium 的安装。');
    }
  }

  // Starts the account's browser again from a saved sign-in, e.g. after the server restarted.
  async function resume() {
    if (context) return true;
    const saved = await savedSession();
    if (!saved.cookies.length) {
      if (!resumeProfile || !boundLogin || !dataDir) return false;
      // Check for Chromium profile markers only. Never open the cookie database ourselves.
      const files = ['Local State', 'Default/Network/Cookies', 'Default/Cookies'];
      const present = await Promise.all(files.map(name => stat(join(dataDir, name)).then(info => info.isFile(), () => false)));
      if (!present.some(Boolean)) return false;
    }
    await ensureContext(saved);
    return true;
  }

  async function restoreSession(target, saved) {
    if (saved.cookies.length) await target.addCookies(saved.cookies);
    const entries = saved.origins[0]?.localStorage || [];
    if (entries.length) {
      await target.addInitScript(({ home, items }) => {
        if (location.origin !== home) return;
        for (const { name, value } of items) if (localStorage.getItem(name) === null) localStorage.setItem(name, value);
      }, { home: origin, items: entries.map(({ name, value }) => ({ name: String(name), value: String(value) })) });
    }
  }

  async function persistSession() {
    if (!context || !saveSession) return;
    try {
      const saved = carrierSession(await context.storageState());
      if (boundLogin && !saved.cookies.some(cookie => cookie.name === 'Booking-Token' && cookie.value === verifiedToken)) return;
      await saveSession(saved);
    } catch {
      // A sign-in that cannot be saved only means the account signs in again next time.
    }
  }

  function viewerPage() {
    if (!context) throw loginRequired();
    if (!page || page.isClosed()) page = context.pages().find(tab => !tab.isClosed());
    if (!page) throw loginRequired();
    return page;
  }

  async function openListPage() {
    await page.goto(listURL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    return page;
  }

  async function newQueryPage() {
    page = await context.newPage();
    await page.goto(listURL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    return page;
  }

  async function invoke(action, payload = {}, target = page) {
    if (!target || target.isClosed() || !trustedURL(target.url())) throw loginRequired();
    let tab = tabs.get(target);
    if (!tab) {
      tab = { session: await context.newCDPSession(target) };
      tabs.set(target, tab);
    }
    const { frameTree } = await tab.session.send('Page.getFrameTree');
    const { id: frameId, loaderId, url } = frameTree.frame;
    if (!trustedURL(url)) throw loginRequired();
    if (tab.loaderId !== loaderId || !tab.executionContextId) {
      const { executionContextId } = await tab.session.send('Page.createIsolatedWorld', {
        frameId, worldName: 'sitc-jiaxiang-booking',
      });
      runtime ||= await loadRuntime();
      checkedReply(await tab.session.send('Runtime.evaluate', { expression: runtime, contextId: executionContextId }));
      Object.assign(tab, { loaderId, executionContextId });
    }
    return checkedReply(await tab.session.send('Runtime.callFunctionOn', {
      functionDeclaration: browserOperation.toString(), executionContextId: tab.executionContextId,
      arguments: [{ value: action }, { value: payload }], awaitPromise: true, returnByValue: true,
    }));
  }

  async function ensureSearchPage() {
    if (!await resume()) throw loginRequired();
    if (!page || page.isClosed() || !trustedURL(page.url())) await newQueryPage();
    // Searches run from the booking list page; after sign-in SITC usually shows the home or user centre page instead.
    const hash = trustedURL(page.url())?.hash || '';
    if (hash.startsWith(formHash)) await newQueryPage();
    else if (!isListURL(page.url())) await openListPage();
    const target = page;
    await target.bringToFront();
    await target.waitForLoadState('domcontentloaded', { timeout: 30000 });
    const expires = Date.now() + 10000;
    do {
      const state = await invoke('inspect');
      if (state?.kind === 'LOGIN_REQUIRED') throw loginRequired();
      if (state?.kind === 'SCHEDULE_SEARCH' && isListURL(page.url())) return verifyIdentity();
      if (state?.kind === 'NEW_BOOKING' || state?.kind === 'EXISTING_BOOKING' || state?.kind === 'BOOKING_LIST') {
        await newQueryPage();
      } else {
        await new Promise(resolve => setTimeout(resolve, 250));
      }
    } while (Date.now() < expires);
    throw loginRequired();
  }

  async function searchSchedule(document, query, step) {
    const target = page;
    const previous = target.url();
    const current = trustedURL(previous);
    if (!isListURL(previous)) throw refreshRequired();
    const checkPage = expected => {
      if (target !== page || target.isClosed() || target.url() !== expected) throw refreshRequired();
    };
    // Local preview can have no configured login ID. Keep its original session
    // across the redirect instead of accepting a replacement sign-in.
    const localToken = !boundLogin && context.cookies ? await siteToken() : undefined;
    const checkAccount = async () => {
      if (localToken !== undefined && await siteToken() !== localToken) throw loginRequired();
      await verifyIdentity();
    };
    // A linked page keeps its original date range until SITC mounts a new document.
    if (!current.searchParams.has('bookingQuery') || !current.hash.startsWith(listHash + '?')) {
      const result = await invoke('search', { document, query }, target);
      if (result?.context?.kind === 'LOGIN_REQUIRED') throw loginRequired();
      if (localToken !== undefined) await checkAccount();
      checkPage(previous);
      if (result?.ok !== false || result.dictionaryFailure !== true) return result;
    }

    const linked = await invoke('prepare-schedule-link', { document, query }, target);
    const url = trustedURL(linked?.url);
    const params = new URLSearchParams(url?.hash.slice(listHash.length + 1));
    const expected = { pol: step.origin, pod: step.destination, delSearch: step.destination,
      por: query.por, porSearch: query.por || step.origin, isTs: query.mode === 'TRANSFER' ? '1' : '0',
      startDate: query.startDate, endDate: dateWindow(query.startDate, query.rangeWeeks), serviceLineCode: 'ALL' };
    if (!url || !isListURL(url.href) || !/^\?bookingQuery=\d+$/.test(url.search) || url.href === previous ||
        params.size !== Object.keys(expected).length || Object.entries(expected).some(([key, value]) => params.get(key) !== value) ||
        linked.queryPorts?.pol?.code !== step.origin || linked.queryPorts?.pod?.code !== step.destination ||
        (linked.queryPorts?.por?.code || '') !== query.por) {
      throw lookupError('SITC 港口字典返回的船期入口与查询条件不一致，请重新查询。');
    }
    checkPage(previous);
    await checkAccount();
    const before = await invoke('inspect', {}, target);
    if (before?.kind === 'LOGIN_REQUIRED') throw loginRequired();
    if (before?.kind !== 'SCHEDULE_SEARCH') throw refreshRequired();
    checkPage(previous);
    await target.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 30000 });
    const expires = Date.now() + 45000;
    do {
      checkPage(url.href);
      const state = await invoke('inspect', {}, target);
      if (state?.kind === 'LOGIN_REQUIRED') throw loginRequired();
      if (state?.kind === 'SCHEDULE_SEARCH') {
        checkPage(url.href);
        verifiedToken = undefined;
        await checkAccount();
        checkPage(url.href);
        // SITC sets an explicit POT on the linked form and reads it back in portal.search.
        const result = await invoke('search', { document, query, linked }, target);
        if (localToken !== undefined) await checkAccount();
        checkPage(url.href);
        return result;
      }
      if (['NEW_BOOKING', 'EXISTING_BOOKING', 'BOOKING_LIST'].includes(state?.kind)) throw refreshRequired();
      await new Promise(resolve => setTimeout(resolve, 250));
    } while (Date.now() < expires);
    throw lookupError('SITC 船期查询页加载超时，请稍后重试。');
  }

  async function querySite(document, step) {
    if (!isListURL(page.url())) throw refreshRequired();
    await verifyIdentity();
    const startedAt = Date.now();
    const query = { startDate: step.startDate, rangeWeeks: step.rangeWeeks || 2, mode: step.mode.toUpperCase(), por: step.receiptPort || '',
      pot: step.manualPot || '', vessel: step.firstVessel || '' };
    const result = await searchSchedule(document, query, step);
    if (result?.context?.kind === 'LOGIN_REQUIRED') throw loginRequired();
    if (!result?.ok || !Array.isArray(result.candidates)) throw lookupError(result?.error);
    await verifyIdentity();
    if (!isListURL(page.url())) throw refreshRequired();
    const permissionDenied = result.summary?.permissionDenied === true;
    const sailings = permissionDenied ? [] : result.candidates.map(route => asCandidate(route, step, query, startedAt)).filter(Boolean);
    return { sailings, permissionDenied, queriedAt: new Date().toISOString(), endDate: dateWindow(step.startDate, step.rangeWeeks || 2),
      completed: Boolean(result.summary) && !result.incompleteVesselSearch, query };
  }

  function preparedForm(id) {
    if (typeof id !== 'string' || lastPrepared?.id !== id || !page || page.isClosed() ||
      !trustedURL(page.url()) || lastPrepared.url !== page.url()) throw refreshRequired();
    return lastPrepared;
  }

  // Cargo that is booked already is shown and never stops anything: a regular shipment looks just the same. One answer serves the
  // same cargo until the person asks for another check, and a confirmed submission looks nothing up.
  async function sameCargoNotice(selection, submitting) {
    const cargo = cargoToFind(selection.request), key = JSON.stringify(cargo), known = selection.sameCargo;
    if (!cargo) return '';
    if (submitting || (known?.key === key && known.ok)) return known?.key === key ? known.text : '';
    const createdFrom = chinaDay(Date.now() - sameCargoDays * 86400000);
    const found = await invoke('same-cargo', { ...cargo, createdFrom }).catch(() => undefined);
    selection.sameCargo = { key, ok: found?.ok === true, text: sameCargoText(found) };
    return selection.sameCargo.text;
  }

  async function reviewForm(selection, submitting = false) {
    await verifyIdentity();
    const reviewed = await invoke('review', selection.request);
    const { document, route } = selection.request;
    const uploaded = validUpload(selection.upload, document);
    const issues = reviewIssues(document, route, uploaded ? [selection.upload] : []);
    const pendingUpload = Boolean(selection.upload && !uploaded);
    if (pendingUpload) issues.push({ code: 'msds-unverified', level: 'error', path: 'attachment',
      message: '本票 MSDS 结果待核实或危险品明细已改变，请核对官网附件窗口，勿重复上传。',
      messageEn: 'Check the original file on SITC. The upload is unconfirmed or the declaration has changed. Do not upload again.' });
    // Nothing is filled in while a question is open, so what SITC's form misses then says nothing about the letter.
    const open = Boolean(document.conflicts?.length), missing = !open && Array.isArray(reviewed?.pending) ? reviewed.pending : [];
    for (const item of missing.slice(0, 50)) {
      if (!item?.path || !item.message) continue;
      issues.push({ code: 'site-required', level: 'error', path: clean(item.path, 120), message: clean(item.message, 160) });
    }
    const refill = Boolean(open || selection.skipped?.length || selection.fillFailed ||
      /回读不一致/.test(reviewed?.error || ''));
    const readyToSubmit = !refill && reviewed?.ok === true && reviewed.readyToSubmit === true && reviewed.beforeSave === true &&
      !issues.some(issue => issue.level === 'error');
    const pending = [...new Set([...pendingFrom({ pending: missing }), ...(selection.skipped || [])])];
    if (!readyToSubmit && !pending.length && reviewed?.error) pending.push(clean(reviewed.error, 360));
    const booking = reviewed?.context?.kind === 'NEW_BOOKING'
      ? checkedBooking(reviewed.context, selection.request.route) : selection.output.booking;
    const duplicate = readyToSubmit ? await submissionStore.duplicate(submissionFingerprint(selection.request)) : undefined;
    selection.output = { ...selection.output, booking, pending, readyToSubmit: readyToSubmit && !duplicate,
      duplicate, readyForRepeat: readyToSubmit && duplicate?.canRepeat === true, refill, issues, catalog: reviewCatalog,
      attachment: { file: selection.attachment, uploaded, pending: pendingUpload, unNos: requiredNumbers(document),
        time: uploaded ? selection.upload.time : undefined },
      siteDefaults: selection.defaults,
      sources: reviewSources(document), unused: reviewUnused(document), document: reviewDocument(document) };
    // What SITC's own page would ask in a dialog before it saves. It is shown beside the form and not kept with it.
    const notices = [...selection.notes || [], await sameCargoNotice(selection, submitting), ...dateWarnings(booking),
      ...(Array.isArray(reviewed?.notices) ? reviewed.notices : []).slice(0, 20).map(item => clean(item, 700))].filter(Boolean);
    return notices.length ? { ...selection.output, warnings: [...selection.output.warnings || [], ...notices] } : selection.output;
  }

  // Read-only use of any open SITC tab of this account; the tab is not brought to the front.
  // Sign-in is judged by SITC's own reply to the read (siteRead), not by the page on screen:
  // SITC pages such as the user centre show a password field while signed in.
  async function ensureSitePage() {
    if (!await resume()) throw loginRequired();
    if (!page || page.isClosed() || !trustedURL(page.url())) {
      page = context.pages().find(tab => trustedURL(tab.url())) || await newQueryPage();
    }
    await page.waitForLoadState('domcontentloaded', { timeout: 30000 });
    await verifyIdentity();
  }

  function scheduleWarnings(request, customerSchedule) {
    const selectedVessel = request.route.vessel.replace(/\s+[A-Z0-9/-]*\d[A-Z0-9/-]*$/i, '');
    return [
      customerSchedule.etd && readDay(customerSchedule.etd) !== readDay(request.route.etd)
        ? `客户要求开航日 ${customerSchedule.etd}，本次按已选官网航次 ${request.route.etd} 填写。` : '',
      customerSchedule.vessel && !sameVessel(customerSchedule.vessel, request.route.vessel) && !sameVessel(customerSchedule.vessel, selectedVessel)
        ? `客户指定 ${customerSchedule.vessel}，本次按已选官网航次 ${request.route.vessel} 填写。` : '',
    ].filter(Boolean);
  }

  function firstLegMatch(result, task) {
    if (!result.completed || result.permissionDenied) return null;
    const matches = result.sailings.filter(({ route }) => materialRuntime.workflow.isFirstLegCandidate(task, route));
    return matches.length === 1 ? matches[0] : null;
  }

  async function findConnection(result, document, plan, via, taskId) {
    if (!via.length || plan.mode !== 'transfer' || result.permissionDenied || !result.completed ||
        result.hasExactMatch || !plan.requestedVessel || !sameVessel(plan.vessel, plan.requestedVessel)) return result;
    const scheduleQuery = { ...result.query, vessel: plan.vessel, manualStart: true, rangeManual: true,
      vesselManual: true, potManual: true };
    const task = { id: taskId, document, scheduleQuery, execution: { state: 'idle' }, logs: [],
      customerSchedule: { etd: plan.requestedEtd, vessel: plan.requestedVessel } };
    const search = materialRuntime.workflow.firstLegSearch(task);
    if (!search) return result;
    const step = { origin: plan.origin, destination: search.firstCode, mode: 'direct', firstVessel: plan.vessel,
      startDate: search.scheduleQuery.startDate, rangeWeeks: search.scheduleQuery.rangeWeeks };
    const first = await querySite(search.document, step);
    const match = firstLegMatch(first, task);
    if (!match) return result;
    // The actual direct row is only retained in this account's short-lived selection.
    // Until every leg has been read back the first ETA must not be shown as the final ETA.
    const candidate = { ...match, mode: 'transfer', firstLegOnly: true, destination: plan.destination,
      receiptPort: plan.receiptPort, dischargePort: '', eta: '', podEta: '', viaCodes: via };
    return { ...result, autoPick: candidate, unmatchedVessel: '', sailings: [candidate],
      connection: { task, step, search }, queriedAt: first.queriedAt };
  }

  async function prepareConnection(entry, request) {
    const { task, search } = entry.connection;
    const selected = await invoke('prepare-connection', { taskId: entry.taskId, document: entry.document,
      route: request.route, letterVessel: request.letterVessel, letterEtd: entry.customerSchedule.etd,
      porCode: search.porCode, delCode: search.delCode, review: entry.pending?.review });
    await verifyIdentity();
    const live = selected?.context;
    if (!selected?.ok) {
      const review = live?.pendingHeaderId === request.route.id ? 'header'
        : live?.pendingFeederId === request.route.id ? 'feeder' : '';
      if (review && live.newBooking && live.openedTaskId === entry.taskId && trustedURL(page.url())?.hash.startsWith(formHash)) {
        entry.pending = { url: page.url(), review, request };
        await page.bringToFront();
        throw new AssistantBrowserError(409, 'assistant-check-transfer', clean(selected.error, 320) ||
          '请在原 SITC 表单核对中转航段和表头日期，再点同一航次复核。');
      }
      throw lookupError(selected?.error);
    }
    delete entry.pending;
    try {
      const verified = materialRuntime.workflow.applyFirstLegSchedule({ ...task, id: entry.taskId, document: entry.document },
        request.route, live, 0);
      request.route = structuredClone(verified.route);
    } catch (error) {
      throw lookupError(error.message);
    }
    return selected;
  }

  async function openCandidate(id, entry, staged) {
    const connection = entry.connection;
    let request, selected;
    if (connection && entry.pending) {
      if (entry.pending.url !== page.url()) throw refreshRequired();
      request = entry.pending.request;
    } else {
      if ((await invoke('inspect'))?.kind !== 'SCHEDULE_SEARCH') throw refreshRequired();
      const fresh = await querySite(connection?.search.document || entry.document, connection?.step || entry.step);
      const matches = fresh.sailings.filter(row => row.bookable && sameRoute(row.route, entry.route));
      if (matches.length !== 1 || !fresh.completed || fresh.permissionDenied || (connection
        ? firstLegMatch(fresh, connection.task) !== matches[0]
        : entry.autoCriteria && pickAssistantSailing(fresh.sailings, entry.autoCriteria).autoPick !== matches[0])) {
        queryResults.clear();
        throw refreshRequired();
      }
      const [match] = matches;
      const exact = connection || (entry.autoCriteria?.letterPot && match.route.mode === 'TRANSFER');
      request = { document: entry.document, query: connection?.task.scheduleQuery || fresh.query, route: match.route, taskId: entry.taskId,
        ...(exact ? { requireExactLetterVessel: true, letterVessel: materialRuntime.core.completeVesselVoyage(entry.customerSchedule.vessel),
          allowFirstLegDateShift: !connection && !entry.customerSchedule.etd && !entry.document.fields.etdRaw } : {}),
        customerSchedule: entry.customerSchedule, fillCustomerText: entry.filled };
      selected = await invoke('select', { route: request.route, taskId: request.taskId, firstLegOnly: Boolean(connection) });
      if (selected?.needsFreshSearch) throw refreshRequired();
      if (!selected?.ok || !trustedURL(page.url())?.hash.startsWith(formHash)) throw lookupError(selected?.error);
      await verifyIdentity();
    }
    if (connection) selected = await prepareConnection(entry, request);
    checkedBooking(selected.context, request.route);
    const defaults = siteDefaults(selected.context);
    request = { ...request, document: withSiteFreeTime(request.document, defaults['fields.freeTime']) };
    const filled = request.document.conflicts?.length
      ? { ok: true, beforeSave: true, context: selected.context } : await invoke('fill', request);
    if (!filled?.ok || filled.beforeSave !== true) throw lookupError(filled?.error);
    request = withLegVessel(request, filled);
    const booking = checkedBooking(filled.context, request.route);
    const output = { id, prepared: true, booking, filledCount: Number.isSafeInteger(filled.filledCount) ? filled.filledCount : 0,
      pending: pendingFrom(filled), readyToSubmit: false, warnings: scheduleWarnings(request, request.customerSchedule) };
    const selection = { id, url: page.url(), request, output, task: entry.task, materialId: entry.materialId, attachment: staged?.attachment,
      defaults, notes: fillNotes(filled), skipped: pendingFrom({ pending: filled.skipped }) };
    await page.bringToFront();
    const result = await reviewForm(selection);
    lastPrepared = selection;
    return result;
  }

  async function applyIncoming(selection, { document: incoming, warnings, fileNames }, declarationCount) {
    const { request, output } = selection;
    checkRouteConflicts(incoming);
    // DG-only imports already matched and merged with the original before this step.
    const mismatch = !declarationCount && routeConflict(incoming, request);
    if (mismatch) throw new AssistantBrowserError(422, 'assistant-material-route-conflict',
      `导入资料的${mismatch}与官网当前所选船期不一致，请核对后重新导入。`);
    const merged = declarationCount ? incoming
      : await invoke('merge', { document: withSiteFreeTime(request.document), incoming, keepExisting: request.fillCustomerText });
    if (!merged?.fields) throw lookupError();
    const document = withSiteFreeTime(merged, selection.defaults['fields.freeTime']);
    checkRouteConflicts(document);
    checkDeclaration(selection, document);
    const customerSchedule = declarationCount ? request.customerSchedule : { etd: clean(incoming.fields.etd) || request.customerSchedule.etd,
      vessel: clean(incoming.fields.vessel) || request.customerSchedule.vessel };
    // Questions about the material are listed one by one on the review page, so the general note about them is left out.
    const notes = [...scheduleWarnings(request, customerSchedule), ...(warnings || []).filter(item => item?.code !== 'MATERIAL_CONFLICT').slice(0, 30)
      .map(item => clean(typeof item === 'string' ? item : item?.message, 200)).filter(Boolean)];
    // SITC turns the Remark into capitals, and the assistant reads the Remark back exactly.
    if (typeof document.fields.remark === 'string') document.fields.remark = document.fields.remark.toUpperCase();
    const next = { ...request, document, customerSchedule, fillCustomerText: true };
    selection.request = next;
    selection.fillFailed = true;
    // Expose both source values for review. No conflicting material is filled
    // until the operator has selected the correct values and saved the edit.
    selection.notes = [];
    if (document.conflicts?.length) {
      selection.output = { ...output, readyToSubmit: false, warnings: notes };
      return reviewForm(selection);
    }
    const filled = await invoke('fill', next);
    if (!filled?.ok || filled.beforeSave !== true) {
      selection.output = { ...output, readyToSubmit: false, pending: pendingFrom(filled) };
      throw lookupError(filled?.error);
    }
    selection.request = withLegVessel(next, filled);
    selection.fillFailed = false;
    selection.notes = fillNotes(filled);
    selection.skipped = pendingFrom({ pending: filled.skipped });
    selection.output = { ...output, booking: checkedBooking(filled.context, selection.request.route), filledCount: filled.filledCount || 0,
      pending: pendingFrom(filled), readyToSubmit: false, warnings: notes,
      fileNames: (fileNames || []).slice(0, 10).map(name => clean(name, 160)).filter(Boolean) };
    if (!headless) await page.bringToFront();
    return reviewForm(selection);
  }

  async function siteToken() {
    const cookies = await context?.cookies(origin).catch(() => { throw unverifiedIdentity(); }) || [];
    return cookies.find(cookie => cookie.name === 'Booking-Token')?.value || '';
  }

  // Signs this account's browser out of SITC and forgets the saved sign-in.
  async function signOut() {
    verifiedToken = savedFallback = undefined;
    await context?.clearCookies().catch(() => {});
    for (const tab of context?.pages() || []) {
      if (trustedURL(tab.url())) await tab.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }).catch(() => {});
    }
    try {
      await clearSession?.();
    } catch {
      // The cookies are already gone, so a stale saved sign-in cannot be resumed as a valid one.
    }
    if (page && !page.isClosed()) await page.goto(`${origin}/#/home`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
  }

  // Only the bound SITC user may be signed in. Another user's sign-in is ended before any of its data is read.
  async function verifyIdentity(refresh = false) {
    if (!boundLogin) return;
    const token = await siteToken();
    if (!token) throw loginRequired();
    if (!refresh && token === verifiedToken) return;
    verifiedToken = undefined;
    const identity = await invoke('identity').catch(() => null);
    if (await siteToken() !== token) throw unverifiedIdentity();
    if (identity?.signedOut === true) throw loginRequired();
    const ids = Array.isArray(identity?.ids) ? identity.ids.map(id => clean(id, 64).toUpperCase()).filter(Boolean) : [];
    if (!ids.length) throw unverifiedIdentity(identity?.message);
    if (!ids.includes(boundLogin)) {
      await signOut();
      throw new AssistantBrowserError(403, 'ebooking-account-mismatch',
        `SITC 当前登录的不是绑定账号 ${boundLogin}，已退出该登录。请用 ${boundLogin} 在 SITC 官网登录。`);
    }
    verifiedToken = token;
    savedFallback = undefined;
  }

  // Keep any in-progress verification on its original tab for the account holder.
  async function awaitingVerification() {
    assertSignInPage();
    if (!boundLogin) return false;
    return page.evaluate(() => {
      const visible = node => node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden';
      const controls = '[class*="captcha" i],[class*="verify" i],[class*="slider" i],[id*="captcha" i],iframe[src*="captcha" i]';
      if ([...document.querySelectorAll(controls)].some(visible)) return true;
      return [...document.querySelectorAll('span,a,div,p,button')].some(node =>
        !node.children.length && visible(node) && /验证码|安全验证|拖动滑块|短信验证|verification code|slide to verify/i.test(node.textContent));
    }).catch(() => { throw unverifiedIdentity(); });
  }

  // A network failure is not evidence of a signed-out account. Only a missing or
  // explicitly rejected sign-in may lead to opening the official login form.
  async function checkSignIn() {
    if (!page || page.isClosed() || !trustedURL(page.url())) {
      page = context.pages().find(tab => trustedURL(tab.url()));
      if (!page) {
        page = await context.newPage();
        await page.goto(myBookingsURL, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => { throw unverifiedIdentity(); });
      }
    }
    await page.waitForLoadState('domcontentloaded', { timeout: 30000 }).catch(() => { throw unverifiedIdentity(); });
    if (await awaitingVerification()) return { signedIn: false, verification: true };
    const current = boundLogin && await siteToken();
    if (current && refused.token === current && Date.now() < refused.until) return { signedIn: false, verification: true };
    if (current && confirmed.token === current && current === verifiedToken && Date.now() < confirmed.until) return { signedIn: true };
    const sliderWanted = () => {
      refused = { token: current, until: Date.now() + askAgainAfter };
      return { signedIn: false, verification: true };
    };
    try {
      await verifyIdentity(true);
    } catch (error) {
      if (error?.code === 'assistant-verification-required') return sliderWanted();
      if (error?.code !== 'assistant-login-required') throw error;
      if (!savedFallback) return { signedIn: false };
      // A recent sign-in in a separate, temporary browser can supersede an expired profile.
      const saved = savedFallback;
      savedFallback = undefined;
      await context.clearCookies({ name: 'Booking-Token' });
      await restoreSession(context, saved);
      return checkSignIn();
    }
    // SITC naming the user is enough for a sign-in whose booking list was read before.
    if (!boundLogin || confirmed.token !== verifiedToken) {
      const result = await invoke('bookings', { page: 1, pageSize: 10 }).catch(() => null);
      if (!result?.ok || (boundLogin && await siteToken() !== verifiedToken)) {
        const problem = unverifiedIdentity(result?.error);
        if (boundLogin && problem.code === 'assistant-verification-required') return sliderWanted();
        throw problem;
      }
    }
    confirmed = { token: verifiedToken, until: Date.now() + recheckAfter };
    await persistSession();
    return { signedIn: true };
  }

  function assertSignInPage() {
    if (!page || page.isClosed() || !trustedURL(page.url())) {
      throw lookupError('暂时无法打开 SITC 官网登录页，请稍后重试。');
    }
  }

  // Opens SITC's own sign-in box. Password-change fields in the user centre are unrelated.
  async function openSignInBox() {
    assertSignInPage();
    const form = page.locator('form.login-form').filter({ visible: true });
    if (!await form.count().catch(() => 0)) {
      const trigger = page.getByText(/^\s*(Not Login|未登录)\s*$/).filter({ visible: true }).first();
      await trigger.or(form).first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
      if (await awaitingVerification()) return null;
      if (!await form.count()) {
        await trigger.click({ timeout: 5000 }).catch(() => {});
        await form.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
      }
      // SITC resets its sign-in form while the box opens.
      await page.waitForTimeout(1200);
    }
    assertSignInPage();
    return await form.count().catch(() => 0) === 1 ? form : null;
  }

  async function startSignIn(loginId) {
    const id = clean(loginId, 64);
    if (boundLogin && id.toUpperCase() !== boundLogin) {
      throw new AssistantBrowserError(403, 'ebooking-account-mismatch', '请使用当前绑定的 SITC 账号登录。');
    }
    await ensureContext();
    const previousToken = boundLogin && context.cookies ? await siteToken() : '';
    const state = await checkSignIn();
    if (state.signedIn || state.verification) return { state };
    const form = await openSignInBox();
    // The user can complete sign-in in Edge while the dialog opens or a secret is being loaded.
    const changed = async () => {
      if (await awaitingVerification()) return { signedIn: false, verification: true };
      if (boundLogin && await siteToken() !== previousToken) return checkSignIn();
    };
    const account = form?.locator('input[name="username"]').filter({ visible: true });
    return { id, form, account, changed, state: await changed() };
  }

  // Types a value into a field unless it already holds it, and reports whether the value stayed.
  async function typeInto(field, value) {
    const read = () => field.inputValue({ timeout: 3000 }).catch(() => '');
    if ((await read()).trim().toUpperCase() !== value.toUpperCase()) {
      await field.fill('', { timeout: 3000 }).catch(() => {});
      await field.click({ timeout: 3000 }).catch(() => {});
      await field.pressSequentially(value, { delay: 30, timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(400);
    }
    return (await read()).trim().toUpperCase() === value.toUpperCase();
  }

  const blocked = output => ({ ...output, status: 'blocked', readyToSubmit: false,
    message: '请先核对官网订舱表单的待补项目。' });

  async function prepareMaterial(imported, cache = new Map(), localOnly = false) {
    const document = imported.document;
    const named = ({ code, name, localName, country }) => ({ code, name, localName, country });
    const unplaced = [];
    const port = async (value, place) => {
      const text = clean(value, 64).toUpperCase();
      if (!text) return null;
      // SITC's port list comes with this project. BATAM and TOKYO have the five letters of a port code, and so has KLANG, which is
      // part of a name. Names go first, and only letters that name nothing are taken for the code of a port the list does not have yet.
      const known = materialRuntime.ports.resolve(text, 5);
      if (known.status === 'exact') return named(known.port);
      if (portPattern.test(text) && known.status === 'none') return { code: text };
      const wrongCountry = known.status === 'conflict';
      let ports = known.candidates;
      if (!localOnly && !wrongCountry) {
        if (!cache.has(text)) cache.set(text, lookupPort(text).then(result => result?.ports || []).catch(() => []));
        const listed = await cache.get(text);
        const exact = listed.filter(item => item.code === text || item.name?.toUpperCase() === text || item.localName === clean(value, 64));
        const found = exact.length === 1 ? exact[0] : listed.length === 1 ? listed[0] : null;
        if (found) return named(found);
        if (!ports.length) ports = listed.slice(0, 5);
      }
      // With no port or several of them, the person is told what the letter says and chooses.
      unplaced.push({ place, text, wrongCountry, candidates: Array.from(ports, named) });
      return null;
    };
    const stops = materialRuntime.core.transferPortNames(document.routing?.providedPOT);
    if (stops.length > 10) throw new AssistantBrowserError(422, 'assistant-port-conflict', '托书中转港数量过多，请分段核对。');
    const [pol, pod, por, ...via] = await Promise.all([port(document.fields?.pol, 'origin'), port(document.fields?.pod, 'destination'),
      port(document.routing?.providedPOR, 'receipt'), ...stops.map(name => port(name, 'transit'))]);
    const pot = via[0] || null;
    if (pol) document.fields.pol = pol.code;
    if (pod) document.fields.pod = pod.code;
    if (por) document.routing.providedPOR = por.code;
    if (via.length && via.every(Boolean)) document.routing.providedPOT = via.map(item => item.code).join(' / ');
    const hint = clean(document.routing?.hint).toLowerCase();
    return { document, route: {
      origin: pol, destination: pod, receiptPort: por, transitPort: pot,
      ...(via.length > 1 ? { transitPorts: via } : {}), ...(unplaced.length ? { unplaced } : {}),
      etd: clean(document.fields?.etd, 10), etdRaw: clean(document.fields?.etdRaw, 40), vessel: clean(document.fields?.vessel, 80),
      mode: ['direct', 'transfer'].includes(hint) ? hint : '',
    },
    fileNames: (imported.fileNames || []).slice(0, 10).map(name => clean(name, 160)).filter(Boolean),
    warnings: (imported.warnings || []).slice(0, 30).map(item => clean(typeof item === 'string' ? item : item?.message, 200)).filter(Boolean) };
  }
  // Tasks saved before the assistant's 0.8.49 rule still hold a repeated port as their transshipment port, so it is judged here.
  const publicMaterial = ({ document, route: { transitPort, transitPorts, ...route }, fileNames, warnings }) => {
    const stops = (transitPorts || [transitPort]).filter(Boolean), repeated = stops.length > 0 && !letterTransit(document);
    return { route: repeated ? { ...route, repeatedPorts: stops } : { ...route, transitPort, ...(transitPorts ? { transitPorts } : {}) },
      document: reviewDocument(document), fileNames, warnings };
  };
  function rememberMaterial(materialId, region, item) {
    const now = Date.now();
    for (const [key, entry] of materials) if (key === materialId || entry.expires < now) materials.delete(key);
    while (materials.size >= 20) materials.delete(materials.keys().next().value);
    materials.set(materialId, { ...item, region, expires: now + searchLifetime * 3 });
  }
  async function saveTask(selection) {
    const document = withSiteFreeTime(selection.request.document);
    if (selection.task) await tasks.update(selection.task.region, selection.task.materialId, document);
    else if (selection.materialId && materials.has(selection.materialId)) {
      const old = materials.get(selection.materialId);
      rememberMaterial(selection.materialId, old.region, { ...old, document: structuredClone(document) });
    }
  }

  function checkDeclaration(selection, document) {
    if (selection.upload && !validUpload(selection.upload, document)) {
      throw new AssistantBrowserError(409, 'assistant-attachment-locked', 'MSDS 已发起上传。请先核对官网附件，变更 UN 或申报信息须重新选择航次并核对原件。');
    }
  }

  async function manageAttachment(input) {
    const { id, action, attachmentId } = input;
    const selection = preparedForm(id);
    if (await submissionStore.get(id)) throw refreshRequired();
    await verifyIdentity();
    const { request, task, attachment: file } = selection;
    if (task) await tasks.get(task.region, task.materialId);
    if (action !== 'add' && (!file || attachmentId !== file.id)) throw refreshRequired();
    if (action === 'download') return { ...file, base64: await attachments.read(task, file) };
    if (selection.upload) throw new AssistantBrowserError(409, 'assistant-attachment-locked', '本票已发起 MSDS 上传，请先核对官网附件窗口，勿重复上传。');
    if (action === 'add') {
      if (file || !reviewCargo(request.document)?.groups.dg.enabled || !input.file) {
        throw new AssistantBrowserError(422, 'assistant-attachment-invalid', '请先启用危险品并保存。每票仅可关联一份覆盖全部 UN 的 MSDS 原件。');
      }
      const original = await attachments.add(task, input.file);
      try { if (task) await tasks.setAttachment(task.region, task.materialId, original); }
      catch (error) { await attachments.remove(task, original); throw error; }
      selection.attachment = original;
    } else if (action === 'remove') {
      if (task) await tasks.setAttachment(task.region, task.materialId);
      selection.attachment = undefined;
      await attachments.remove(task, file);
    } else if (action === 'upload') {
      const plan = association(file, request.document, input);
      const base64 = await attachments.read(task, file);
      // Until a positive readback arrives, no second upload or booking attempt may use this form.
      selection.upload = plan;
      let result;
      try { result = await invoke('upload-msds', { ...request, attachment: { ...plan, base64 } }); }
      catch { /* The connection can fail after dispatch. A fresh review reports the uncertainty. */ }
      if (result?.ok === true && result.uploaded?.id === file.id && result.uploaded.name === file.name) {
        selection.upload = { ...plan, verified: true, time: clean(result.uploaded.time, 40) };
      } else if (result?.beforeUpload === true) {
        selection.upload = undefined;
        throw new AssistantBrowserError(422, 'assistant-attachment-blocked', clean(result.error, 360) || '请核对 SITC 危险品明细与附件。');
      }
    } else throw new AssistantBrowserError(422, 'assistant-attachment-invalid', '请选择有效的附件操作。');
    return reviewForm(selection);
  }

  async function submitBooking({ id, confirmed, repeatOf, separateConfirmed } = {}) {
    if (confirmed !== true) throw new AssistantBrowserError(422, 'assistant-confirm-required', '请核对本票已选航次与资料并确认提交。');
    const previous = receiptResult(await submissionStore.get(id));
    if (previous) return previous;
    const selection = preparedForm(id);
    await page.bringToFront();
    const checked = await reviewForm(selection, true);
    const repeat = checked.readyForRepeat && separateConfirmed === true && repeatOf === checked.duplicate.id;
    if (checked.duplicate && !repeat) return { ...blocked(checked), message: checked.duplicate.canRepeat
      ? '同一航次已有相同资料的订舱，请核对原回执及客户另订一票的要求。'
      : '相同资料已有结果待核对的提交，请先在「我的订舱」核实，勿重复提交。' };
    if (!checked.readyToSubmit && !repeat) return blocked(checked);
    const { route, taskId } = selection.request, { headerArrival, legs } = checked.booking;
    const proof = { taskId, operation: 'submit', at: new Date().toISOString(),
      documentDigest: submissionFingerprint(selection.request), ...(repeat ? { repeatOf } : {}),
      route: { vessel: route.vessel, etd: route.etd, ...(headerArrival ? { finalEta: legs.at(-1).eta } : {}),
        ...(route.legs?.at(-1)?.estimatedDates ? { legs: [{ estimatedDates: true, eta: readDay(route.legs.at(-1).eta) }] } : {}) },
      delCode: route.delCode || route.podCode };
    const existing = receiptResult(await submissionStore.reserve(id, proof));
    if (existing) return existing;
    if (selection.task) {
      try { await tasks.reserve(selection.task.region, selection.task.materialId, id); }
      catch (error) { await submissionStore.release(id); throw error; }
    }
    let attempt;
    try {
      attempt = await invoke(proof.operation, selection.request);
    } catch {
      // A lost browser response cannot prove the carrier did not receive the request.
    }
    if (attempt?.beforeSave === true) {
      await submissionStore.release(id);
      if (selection.task) await tasks.release(selection.task.region, selection.task.materialId, id);
      const reread = await reviewForm(selection, true);
      const message = clean(attempt.error, 360);
      const pending = [...new Set([...reread.pending, ...pendingFrom(attempt), message].filter(Boolean))];
      return blocked({ ...reread, pending });
    }
    const attempted = { id, status: 'pending-verification', proof, message: 'SITC 申请已尝试提交，请核对「我的订舱」，避免重复建单。' };
    let saved = attempted;
    if (attempt?.ok === true && attempt.beforeSave === false && attempt.submissionConfirmed === true) {
      saved = reconcileReceipt(attempted, attempt.record, { direct: true });
      if (!saved) {
        // The bound button's own success confirmation may lack complete data for a carrier receipt.
        const receipt = officialReceipt(attempt.record);
        const valid = receipt && !attempt.record.source.kind && acceptedStatus(receipt.status) && !attempt.record.source.url;
        saved = { ...submittedResult(id, valid ? receipt : undefined), proof };
      }
    } else if (clean(attempt?.error, 360).includes('我的订舱')) {
      saved.message = clean(attempt.error, 360);
    }
    try { await persistReceipt(saved); } catch {
      // Retain the durable reservation when the full receipt cannot be written.
    }
    return receiptResult(saved);
  }

  async function persistReceipt({ proof, ...result }) {
    await submissionStore.complete(result.id, result, proof);
  }

  let activeLookup;
  async function readBookingList(action, input, timeout = 40000) {
    const target = await context.newPage();
    let timer;
    try {
      const lookup = async () => {
        await target.goto(myBookingsURL, { waitUntil: 'domcontentloaded', timeout: 20000 });
        return invoke(action, input, target);
      };
      return await Promise.race([lookup(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(lookupError('SITC 我的订舱查询超时，请稍后重试。')), timeout);
      })]);
    } finally {
      clearTimeout(timer);
      if (target.close) await target.close().catch(() => {});
    }
  }

  // Keep the user's new booking page available while a separate tab reads the list.
  async function refreshReceipt(saved, reference) {
    busy++;
    let observed, message;
    try {
      await serial(ensureSitePage);
      const found = await readBookingList('receipt-lookup', trackingRequest(saved, reference));
      if (found?.ok) observed = found.record;
      else message = clean(found?.error, 180);
      await serial(verifyIdentity);
    } catch (error) {
      observed = null;
      message = error instanceof AssistantBrowserError ? error.message : 'SITC 查询暂未完成，请检查登录状态后刷新号码。';
    } finally {
      busy--;
    }
    return serial(async () => {
      const current = await submissionStore.get(saved.id);
      if (current?.proof?.taskId !== saved.proof.taskId) throw refreshRequired();
      const matched = observed && reconcileReceipt(current, observed, { reference });
      const result = matched || { ...current, proof: { ...current.proof, lastCheckedAt: new Date().toISOString(),
        checkMessage: message || (observed ? '官网记录的编号、来源或航次未能唯一核实，保留原记录。' : '暂未找到本票唯一的官网记录，请稍后刷新号码。') } };
      await persistReceipt(result);
      return receiptResult(result);
    });
  }

  async function readReceipt({ id, refresh, paused, automatic, reference: hint, manual } = {}) {
    const reference = hint === undefined ? '' : lookupReference(hint);
    if (reference && (refresh !== true || automatic || typeof paused === 'boolean' || manual !== undefined) ||
        manual !== undefined && (refresh || automatic || typeof paused === 'boolean')) {
      throw new AssistantBrowserError(422, 'assistant-receipt-action', '请逐项操作回执补录和号码核对。');
    }
    const saved = await serial(async () => {
      const current = await submissionStore.get(id);
      if (!current) throw new AssistantBrowserError(404, 'assistant-receipt-not-found', '尚未取得此票的提交结果。');
      const { proof } = current;
      if (manual !== undefined) {
        const supplement = recordManualReceipt(current, manual);
        await persistReceipt(supplement);
        return supplement;
      }
      if (!proof?.taskId || !proof.route?.vessel) return current;
      if (typeof paused === 'boolean') {
        proof.paused = paused;
        await persistReceipt(current);
        return current;
      }
      if (automatic && !receiptResult(current).tracking) return current;
      if (reference || proof.imported || current.receipt || !page || page.isClosed() || !trustedURL(page.url())) return current;
      try {
        await verifyIdentity();
        const captured = await invoke('capture', { taskId: proof.taskId, route: proof.route });
        const record = captured?.record;
        if (captured?.ok && trustedURL(record?.source?.url) && sameVessel(record.vessel, proof.route.vessel) &&
            readDay(record.etd) === readDay(proof.route.etd)) {
          let resolved = reconcileReceipt(current, record, { direct: true });
          // Older installed adapters supplied verified identifiers but no signed observation metadata.
          if (!resolved && !record.source.kind && proof.operation !== 'draft' && acceptedStatus(record.status) && officialReceipt(record)) {
            resolved = { ...submittedResult(id, officialReceipt(record)), proof };
          }
          if (resolved) { await persistReceipt(resolved); return resolved; }
        }
      } catch {
        // Preserve the reservation until the carrier returns a verified record.
      }
      return current;
    });
    const output = receiptResult(saved);
    if (refresh !== true || typeof paused === 'boolean' || !saved.proof?.taskId || !saved.proof.route?.vessel ||
        (automatic && (!output.tracking || Date.now() - Date.parse(saved.proof.lastCheckedAt) < 60000))) return output;
    if (activeLookup) return activeLookup.id === id && activeLookup.reference === reference
      ? activeLookup.promise : { ...output, checkMessage: '正在核对其他官网记录，请稍后刷新。' };
    activeLookup = { id, reference, promise: refreshReceipt(saved, reference) };
    try { return await activeLookup.promise; }
    finally { activeLookup = undefined; }
  }

  return {
    open: () => serial(async () => {
      await ensureContext();
      if (!page || page.isClosed() || !trustedURL(page.url())) {
        page = context.pages().find(tab => trustedURL(tab.url()));
        if (!page) await newQueryPage();
      }
      await page.bringToFront();
      return { opened: true };
    }),

    // Merging several files into one ticket remains the default. Split workbooks only on explicit request.
    readMaterials: ({ customerText, files, region = 'TH', dateOrder, separate, title } = {}) => serial(async () => {
      materialAI.clear();
      const imported = await importMaterial({ customerText, files, region, dateOrder, separate: separate === true });
      if (separate === true) {
        if (!imported.tasks?.length) throw new AssistantBrowserError(422, 'assistant-material-empty', '请核对分票资料。');
        const items = [];
        const cache = new Map();
        for (const item of imported.tasks) items.push(await prepareMaterial(item, cache));
        const result = await tasks.add(region, items, title);
        return { ...result, ...publicMaterial(items[0]) };
      }
      const item = await prepareMaterial(imported);
      const materialId = randomUUID();
      rememberMaterial(materialId, region, item);
      return { materialId, ...publicMaterial(item) };
    }),

    backup: input => serial(() => backup(input)),
    assistMaterial: input => serial(() => materialAI.run(input)),
    materialTasks: ({ region = 'TH', action = 'list', materialId, title, attachmentId } = {}) => serial(async () => {
      if (action === 'list') return { ...await tasks.list(region), ai: materialAI.info };
      if (action === 'stage') {
        const entry = materials.get(materialId);
        if (!entry || entry.region !== region || entry.expires < Date.now()) throw refreshRequired();
        if (!entry.route.origin?.code || !entry.route.destination?.code) {
          throw new AssistantBrowserError(422, 'assistant-incomplete-task', '请在客户资料中补齐起运港和目的港，再加入任务。');
        }
        const { document, route, warnings, fileNames } = entry;
        const result = await tasks.add(region, [{ document, route, warnings, fileNames }], title);
        materials.delete(materialId);
        materialAI.clear();
        queryResults.clear();
        lastPrepared = undefined;
        return { ...result, ...publicMaterial(entry) };
      }
      if (action === 'select') return { materialId, ...publicMaterial(await tasks.get(region, materialId)) };
      if (action === 'rename') return tasks.rename(region, materialId, title);
      if (action === 'original') {
        const file = await tasks.original(region, materialId, attachmentId);
        return { ...file, base64: await attachments.read({ region, materialId }, file) };
      }
      if (action === 'remove') {
        const result = await tasks.remove(region, materialId, attachments.remove);
        if (lastPrepared?.task?.materialId === materialId) lastPrepared = undefined;
        return result;
      }
      throw new AssistantBrowserError(422, 'assistant-task-action', '请选择有效的资料操作。');
    }),

    search: (input = {}) => serial(async () => {
      materialAI.clear();
      queryResults.clear();
      lastPrepared = undefined;
      attachments.clear();
      const customerText = typeof input.customerText === 'string' ? input.customerText.trim() : '';
      if (customerText.length > 30000) throw new AssistantBrowserError(413, 'assistant-document-too-long', '客户资料最多可填写 30,000 字符。');
      const region = ['TH', 'ID', 'MY'].includes(input.region) ? input.region : 'TH';
      if (boundLogin && input.origin && !clean(input.origin).toUpperCase().startsWith(region)) {
        throw new AssistantBrowserError(422, 'assistant-region-port', '请使用该订舱账号所属地区的起运港。');
      }
      const material = input.materialId ? materials.get(input.materialId) || await tasks.get(region, input.materialId) : undefined;
      if (input.materialId && (!material || material.region !== region || material.expires < Date.now())) {
        throw new AssistantBrowserError(409, 'assistant-material-expired', '已识别的客户资料已过期，请重新识别。');
      }
      await ensureSearchPage();
      const document = material ? await invoke('normalize', { document: structuredClone(material.document) })
        : await invoke('document', { customerText, region });
      checkRouteConflicts(document);
      const service = clean(document.routing?.service);
      const requestedVessel = clean(document.fields?.vessel);
      // Without its repeated port the letter is booked like one that names no transshipment, along the legs SITC lists.
      if (document.routing) document.routing.providedPOT = letterTransit(document, input);
      const via = Array.from(materialRuntime.core.transferPortNames(document.routing?.providedPOT), name => {
        const code = clean(name).toUpperCase(), match = materialRuntime.ports.resolve(name);
        if (match.status === 'exact') return match.port.code;
        if (portPattern.test(code) && match.status === 'none') return code;
        throw new AssistantBrowserError(422, 'assistant-port-conflict',
          `托书上的中转港「${clean(name, 60)}」没有唯一对应的 SITC 港口，请更正资料后重新识别。`);
      });
      if (via.length > 10 || new Set(via).size !== via.length ||
          (via.length && clean(input.transitPort) && !via.includes(clean(input.transitPort).toUpperCase())))
        throw new AssistantBrowserError(422, 'assistant-port-conflict', '中转港重复或与本次指定港口不符，请核对托书。');
      if (via.length) document.routing.providedPOT = via.join(' / ');
      const receipt = clean(document.routing?.providedPOR, 64);
      if (receipt && !portPattern.test(receipt.normalize('NFKC').toUpperCase()) && !clean(input.receiptPort)) throw new AssistantBrowserError(422, 'assistant-port-conflict',
        `托书上的接货地「${receipt}」没有唯一对应的 SITC 港口，请选「中转」并填写接货地，或更正资料后重新识别。`);
      const routingHint = clean(document.routing?.hint).toLowerCase();
      const automatic = !input.mode || clean(input.mode).toLowerCase() === 'auto';
      const plan = { ...planAssistantQuery({ ...input,
        service: service || input.service, ...(automatic && ['direct', 'transfer'].includes(routingHint) ? { mode: routingHint } : {}),
        requestedEtd: input.requestedEtd || document.fields?.etd,
        receiptPort: input.receiptPort || document.routing?.providedPOR,
        transitPort: input.transitPort || via[0],
        vessel: input.vessel ?? requestedVessel,
      }), requestedVessel, letterPot: Boolean(via.length) };
      if (via.includes(plan.origin) || via.includes(plan.destination))
        throw new AssistantBrowserError(422, 'assistant-port-conflict', '中转港不能与起运港或最终目的港重复。');
      const thaiRoute = /^(?:SHT|TPT|LKB|PAT)$/i.test(service || clean(input.service));
      if (boundLogin && !plan.origin.startsWith(region)) {
        throw new AssistantBrowserError(422, 'assistant-region-port', '服务起运港与当前账号的订舱地区不一致。');
      }
      const portConflict = [
        [document.fields.pol, thaiRoute ? '' : plan.origin, '起运港'],
        [document.fields.pod, plan.destination, '最终目的港'],
        [document.routing.providedPOR, input.receiptPort, '接货地 POR'],
        [document.routing.providedPOT, input.transitPort, '中转港 POT'],
      ].find(([actual, selected]) => portPattern.test(actual) && typeof selected === 'string' && selected && actual !== selected.trim().toUpperCase());
      if (portConflict) throw new AssistantBrowserError(422, 'assistant-port-conflict', `客户资料的${portConflict[2]}与本次查询条件不一致，请先核对。`);
      if (!thaiRoute || !document.fields.pol) document.fields.pol = plan.origin;
      document.fields.pod = plan.destination;
      // The letter's POT drives the leg check. Only a manual list filter is sent to SITC.
      if (clean(input.transitPort)) {
        for (const step of plan.steps) step.manualPot = plan.transitPort;
      }
      const through = await searchAssistantSailings(plan, step => querySite(document, step));
      // SITC stores the Remark, and the task marker in it, in capitals.
      const taskId = randomUUID().toUpperCase();
      const result = await findConnection(through, document, plan, via, taskId);
      const expires = Date.now() + searchLifetime;
      let autoPickId;
      const sailings = result.sailings.map(({ route, ...candidate }) => {
        const id = randomUUID();
        if (route === result.autoPick?.route) autoPickId = id;
        if (candidate.bookable) queryResults.set(id, { page, taskId, document, route, expires, connection: result.connection,
          autoCriteria: id === autoPickId ? plan : undefined,
          materialId: input.materialId, task: material?.materialId ? { materialId: material.materialId, region } : undefined,
          step: result.effectiveQuery, filled: Boolean(customerText || material),
          customerSchedule: { etd: plan.requestedEtd, vessel: plan.requestedVessel || plan.vessel } });
        return { id, ...candidate };
      });
      return { source: 'sitc-booking', queriedAt: result.queriedAt, permissionDenied: result.permissionDenied,
        origin: result.effectiveQuery.origin, destination: result.effectiveQuery.destination, mode: result.effectiveQuery.mode,
        sailings, unmatchedVessel: result.unmatchedVessel || '', queriedModes: result.queriedModes,
        incomplete: result.completed === false,
        startDate: result.effectiveQuery.startDate, endDate: result.endDate, ...(autoPickId ? { autoPickId } : {}) };
    }),

    prepare: ({ id, replaceId } = {}) => serial(async () => {
      const entry = typeof id === 'string' && queryResults.get(id);
      if (!entry || entry.expires < Date.now() || entry.page !== page || page.isClosed()) throw refreshRequired();
      await verifyIdentity();
      if (await submissionStore.get(id)) throw refreshRequired();
      const staged = entry.task && await tasks.get(entry.task.region, entry.task.materialId);
      if (lastPrepared?.id === id && lastPrepared.url === page.url()) {
        if (entry.connection) return reviewForm(lastPrepared);
        // Ask the original adapter whether this is still the exact new form it opened.
        const selected = await invoke('select', { route: lastPrepared.request.route, taskId: entry.taskId });
        if (!selected?.ok) throw refreshRequired();
        checkedBooking(selected.context, lastPrepared.request.route);
        await page.bringToFront();
        return reviewForm(lastPrepared);
      }
      if (!lastPrepared) {
        if (!entry.pending && trustedURL(page.url())?.hash.startsWith(formHash)) throw refreshRequired();
        return openCandidate(id, entry, staged);
      }
      // Returning to the result list must not reuse or overwrite a different sailing's form.
      const prior = preparedForm(replaceId);
      if (await submissionStore.get(prior.id) || prior.upload && !prior.upload.verified ||
          prior.task?.materialId !== entry.task?.materialId) throw refreshRequired();
      const originalPage = page;
      const next = { ...entry, taskId: randomUUID().toUpperCase(), filled: prior.request.fillCustomerText,
        document: structuredClone(prior.request.document), customerSchedule: prior.request.customerSchedule };
      try {
        await newQueryPage();
        await ensureSearchPage();
        const result = await openCandidate(id, next, staged);
        for (const item of queryResults.values()) item.page = page;
        entry.taskId = next.taskId;
        return result;
      } catch (error) {
        if (page && page !== originalPage) await page.close?.().catch(() => {});
        page = originalPage;
        throw error;
      }
    }),

    importMaterials: ({ id, customerText, files, region, dateOrder, dgExcel } = {}) => serial(async () => {
      const selection = preparedForm(id);
      if (await submissionStore.get(id)) throw refreshRequired();
      await verifyIdentity();
      const { request } = selection;
      const previousRegion = request.document.region === 'MY_WEST' ? 'MY' : request.document.region;
      if (request.fillCustomerText && region && region !== previousRegion) {
        throw new AssistantBrowserError(422, 'assistant-material-region-conflict', '所选资料地区与当前订舱任务不一致。');
      }
      if (selection.task) await tasks.get(selection.task.region, selection.task.materialId);
      const imported = dgExcel === true
        ? await importAssistantDG(request.document, { files, customerText, dateOrder })
        : await importMaterial({ customerText, files, region: region || previousRegion, dateOrder, supplementTo: request.document });
      const result = await applyIncoming(selection, imported, imported.count);
      await saveTask(selection);
      return imported.count ? { ...result, declarationCount: imported.count } : result;
    }),

    // Fields corrected on the customer-details screen replace the recognized ones and are filled into SITC again.
    editDocument: ({ id, fields = {}, containers, cargo, resolved = [] } = {}) => serial(async () => {
      const selection = preparedForm(id);
      if (await submissionStore.get(id)) throw refreshRequired();
      await verifyIdentity();
      if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
        throw new AssistantBrowserError(422, 'assistant-edit-invalid', '订舱资料格式有误，请检查后重试。');
      }
      let document = structuredClone(selection.request.document);
      document.conflicts ||= [];
      document.containers ||= [];
      const boxes = () => JSON.stringify(document.containers.map(row => [sitcEquipmentType(row.type), String(row.quantity ?? '')]));
      const boxesBefore = boxes(), weightBefore = document.fields.grossWeight;
      if (!Array.isArray(resolved) || resolved.length > 100) throw new AssistantBrowserError(422, 'assistant-edit-invalid', '请逐项核对冲突资料。');
      for (const key of reviewFieldKeys) {
        if (!(key in fields)) continue;
        const value = editedText(fields[key], 4000);
        const next = key === 'packageType' ? sitcPackageCode(value)
          : key === 'remark' ? value.toUpperCase() : editGeneralField(key, value);
        const path = 'fields.' + key, edited = String(document.fields[key] ?? '') !== next;
        if (edited || resolved.includes(path)) saveEvidence(document, path, next);
        document.fields[key] = next;
        if (edited) materialRuntime.core.askNumber(document, path, value);
      }
      // SITC takes no booking without a value here. An emptied field goes back to what SITC itself would send.
      if (!document.fields.freeTime) {
        (document.defaultedFields ||= {}).freeTime = true;
        document = withSiteFreeTime(document, selection.defaults['fields.freeTime']);
      }
      if (containers !== undefined) {
        if (!Array.isArray(containers) || containers.length > 20) {
          throw new AssistantBrowserError(422, 'assistant-edit-invalid', '箱型箱量最多 20 行，请检查后重试。');
        }
        document.containers = containers.map((row, index) => {
          const quantity = editedText(row?.quantity, 8);
          if (quantity && !/^[1-9]\d{0,3}$/.test(quantity)) {
            throw new AssistantBrowserError(422, 'assistant-edit-invalid', `下货纸箱信息 · 序号 ${index + 1} · 数量须为正整数。`);
          }
          const previous = document.containers?.[index] || {};
          const next = { ...previous, type: sitcEquipmentType(editedText(row?.type, 16).toUpperCase()),
            quantity: quantity ? Number(quantity) : '', cargoType: editedText(row?.cargoType, 40) };
          if (row?.unNos !== undefined) {
            next.unNos = normalizeUNs(editedText(row.unNos, 480));
            if (String(next.unNos) !== String(previous.unNos || '')) delete next.unNosFromDeclaration;
          }
          for (const key of ['type', 'quantity', 'cargoType', 'unNos']) {
            const path = 'containers.' + index + '.' + key;
            if (String(previous[key] ?? '') !== String(next[key] ?? '') || resolved.includes(path)) {
              saveEvidence(document, path, next[key]);
              if (key === 'cargoType') delete next.thaiDgGrade;
            }
          }
          return next;
        });
        // Corrected containers answer the question about them as well.
        if (resolved.includes('containers') || boxes() !== boxesBefore && document.conflicts.some(item => item.path === 'containers')) {
          saveEvidence(document, 'containers', JSON.stringify(containers));
        }
      }
      if (cargo !== undefined) editCargo(document, cargo, editedText, resolved);
      materialRuntime.core.chooseReadings(document);
      const loadChanged = boxes() !== boxesBefore || document.fields.grossWeight !== weightBefore;
      materialRuntime.core.checkBoxWeight(document, loadChanged && !resolved.includes('fields.grossWeight'));
      checkDeclaration(selection, document);
      const next = { ...selection.request, document, fillCustomerText: true };
      selection.fillFailed = true;
      selection.notes = [];
      if (document.conflicts?.length) {
        selection.request = next;
        await saveTask(selection);
        return reviewForm(selection);
      }
      const filled = await invoke('fill', { ...next, replaceOwn: true });
      selection.request = next;
      if (!filled?.ok || filled.beforeSave !== true) {
        selection.output = { ...selection.output, readyToSubmit: false, pending: pendingFrom(filled), document: reviewDocument(document) };
        throw lookupError(filled?.error);
      }
      selection.request = withLegVessel(next, filled);
      selection.fillFailed = false;
      selection.notes = fillNotes(filled);
      selection.skipped = pendingFrom({ pending: filled.skipped });
      selection.output = { ...selection.output, booking: checkedBooking(filled.context, selection.request.route), pending: pendingFrom(filled), readyToSubmit: false };
      await saveTask(selection);
      return reviewForm(selection);
    }),

    review: ({ id } = {}) => serial(async () => {
      const saved = receiptResult(await submissionStore.get(id), id);
      if (saved) return saved;
      const selection = preparedForm(id);
      selection.sameCargo = undefined;
      return reviewForm(selection);
    }),

    attachment: (input = {}) => serial(() => manageAttachment(input)),
    submit: input => serial(() => submitBooking(input)),
    receipt: readReceipt,
    lockedQueue: () => serial(async () => {
      const items = await submissionStore.list(item => receiptResult(item, item.id, { summary: true }));
      const seen = new Set();
      return items.filter(item => {
        const key = item.receipt?.carrierBookingNo;
        if (!item.locked || !key || seen.has(key)) return false;
        seen.add(key);
        return true;
      }).map(item => ({ bookingNo: item.receipt.carrierBookingNo, billNo: item.receipt.billOfLadingNo,
        vessel: item.vessel, etd: item.etd, verifiedAt: item.lastCheckedAt }));
    }),
    // Preview reads the signed-in account's own official records. No browser action can write to iLog.
    readLockedReference: ({ reference } = {}) => serial(async () => {
      if (!boundLogin || typeof reference !== 'string' || !/^[A-Z0-9][A-Z0-9_/-]{1,19}$/.test(reference)) throw refreshRequired();
      await ensureSitePage();
      const byBill = /^SIT/.test(reference);
      const row = siteRead(await readBookingList('locked-reference', { reference, byBill }));
      await verifyIdentity();
      const bookingNo = byBill ? row.record?.siteBookingNo : reference;
      return lockedRecord({ ticket: row.record, materials: row.materials }, bookingNo, byBill ? reference : undefined);
    }),
    readLockedVoyage: (input = {}) => serial(async () => {
      if (!boundLogin) throw loginRequired();
      const criteria = voyageQuery(input);
      await ensureSitePage();
      const result = siteRead(await readBookingList('locked-voyage', criteria, 75000));
      await verifyIdentity();
      const bookings = result.bookings?.map(item => ({ ticket: item.record, materials: item.materials }));
      return verifiedVoyageRecords({ bookings }, criteria);
    }),
    receiptHistory: ({ page = 1, pageSize = 20 } = {}) => serial(async () => {
      const items = await submissionStore.list(item => receiptResult(item, item.id, { summary: true }));
      const size = [10, 20, 50, 100].includes(pageSize) ? pageSize : 20;
      const number = Number.isInteger(page) ? Math.min(Math.max(1, page), Math.max(1, Math.ceil(items.length / size))) : 1;
      const next = items.filter(item => item.tracking).sort((a, b) =>
        (a.lastCheckedAt || a.attemptedAt || '').localeCompare(b.lastCheckedAt || b.attemptedAt || ''))[0];
      return { page: number, pageSize: size, total: items.length, nextId: next?.id,
        items: items.slice((number - 1) * size, number * size) };
    }),

    status: () => serial(async () => {
      if (!await resume()) return { open: false, signedIn: false };
      return { open: Boolean(context), ...await checkSignIn() };
    }),

    bookings: (input = {}) => serial(async () => {
      await ensureSitePage();
      const day = value => /^\d{4}-\d{2}-\d{2}$/.test(clean(value, 10)) ? clean(value, 10) : '';
      const reference = value => clean(value, 40).toUpperCase().replace(/[^A-Z0-9_/-]/g, '');
      const query = {
        page: Math.max(1, Math.min(1000, Number.parseInt(input.page, 10) || 1)),
        pageSize: [10, 20, 50, 100].includes(Number(input.pageSize)) ? Number(input.pageSize) : 20,
        bookingNo: reference(input.bookingNo), billNo: reference(input.billNo),
        pol: portPattern.test(clean(input.pol).toUpperCase()) ? clean(input.pol).toUpperCase() : '',
        pod: portPattern.test(clean(input.pod).toUpperCase()) ? clean(input.pod).toUpperCase() : '',
        vessel: clean(input.vessel, 40).toUpperCase(), voyage: reference(input.voyage),
        etdFrom: day(input.etdFrom), etdTo: day(input.etdTo),
      };
      if (query.etdFrom && query.etdTo && query.etdTo < query.etdFrom) {
        throw new AssistantBrowserError(422, 'ebooking-invalid-range', '结束日期须等于或晚于起始日期。');
      }
      const result = siteRead(await invoke('bookings', query));
      return { page: result.page, pageSize: result.pageSize, total: result.total,
        bookings: plain(Array.isArray(result.bookings) ? result.bookings : []) };
    }),

    bookingDetail: ({ id } = {}) => serial(async () => {
      if (typeof id !== 'string' || !/^\d{1,20}$/.test(id)) {
        throw new AssistantBrowserError(404, 'ebooking-booking-not-found', '订舱记录编号无效，请刷新列表。');
      }
      await ensureSitePage();
      const result = siteRead(await invoke('booking-detail', { id }));
      return { detail: plain(result.detail) };
    }),

    // In-site sign-in view: the account's own carrier page, shown as images in SITC-JIAXIANG.
    viewerOpen: ({ loginId } = {}) => serial(async () => {
      const { id, account, state } = await startSignIn(loginId);
      if (state) return state;
      const filled = Boolean(id && account && await account.count() === 1 && await typeInto(account, id));
      return { signedIn: false, loginIdFilled: filled };
    }),

    // Resolve an opted-in password only after the account's own sign-in box is confirmed.
    viewerLogin: ({ loginId, password, loadPassword, remember } = {}) => serial(async () => {
      const { id, form, account, state, changed } = await startSignIn(loginId);
      if (state) return state;
      const box = form?.locator('input[name="password"]').filter({ visible: true });
      const login = form?.getByRole('button', { name: /^\s*(Login|登录|登 录)\s*$/i });
      if (!account || await account.count() !== 1 || await box.count() !== 1 || await login.count() !== 1) {
        throw new AssistantBrowserError(409, 'ebooking-signin-box', '暂时无法打开 SITC 官网登录框，请稍后重试。');
      }
      if (typeof loadPassword === 'function') password = await loadPassword();
      if (!id || typeof password !== 'string' || !password || password.length > 128 || /[\x00-\x1f\x7f]/.test(password)) {
        throw new AssistantBrowserError(422, 'ebooking-invalid-password', '请输入 SITC 密码（不超过 128 个字符）。');
      }
      const afterLoad = await changed();
      if (afterLoad) return afterLoad;
      if (!await typeInto(account, id)) {
        throw new AssistantBrowserError(409, 'ebooking-signin-box', '无法在 SITC 登录框填入账号，请稍后重试。');
      }
      const afterAccount = await changed();
      if (afterAccount) return afterAccount;
      assertSignInPage();
      await box.fill(password, { timeout: 5000 });
      if (typeof remember === 'boolean') {
        const keep = form.getByRole('checkbox', { name: /^(?:保持登录(?:状态)?|记住登录(?:状态)?|keep me (?:signed|logged) in|stay (?:signed|logged) in)$/i });
        if (await keep.count() === 1 && await keep.isEnabled()) await keep.setChecked(remember, { timeout: 3000 });
      }
      const beforeSubmit = await changed();
      if (beforeSubmit) return beforeSubmit;
      assertSignInPage();
      await login.click({ timeout: 5000 });
      await page.waitForTimeout(2500);
      return checkSignIn();
    }),

    viewerFrame: async () => {
      const target = viewerPage();
      const image = await target.screenshot({ type: 'jpeg', quality: 62, timeout: 8000 }).catch(() => null);
      if (!image) throw lookupError('暂时无法显示 SITC 页面，请稍后重试。');
      const url = URL.parse(target.url());
      return { image: image.toString('base64'), width: viewport.width, height: viewport.height,
        host: url?.host || '', path: url ? clean(url.hash.split('?')[0], 120) : '', busy: busy > 0 };
    },

    viewerInput: async (event = {}) => {
      const target = viewerPage();
      if (busy > 0) throw new AssistantBrowserError(409, 'assistant-busy', '助手正在操作 SITC 页面，请稍候再输入。');
      const host = URL.parse(target.url())?.host || '';
      if (!sitcHost(host)) throw new AssistantBrowserError(409, 'assistant-viewer-outside', 'SITC 页面已离开官网，请关闭后重新打开登录窗口。');
      const x = Number(event.x), y = Number(event.y);
      const point = Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x <= viewport.width && y <= viewport.height;
      if (event.kind === 'mouse' && point && ['down', 'move', 'up', 'click'].includes(event.action)) {
        if (event.action === 'click') await target.mouse.click(x, y);
        else {
          await target.mouse.move(x, y, { steps: event.action === 'move' ? 2 : 1 });
          if (event.action === 'down') await target.mouse.down();
          if (event.action === 'up') await target.mouse.up();
        }
      } else if (event.kind === 'wheel' && Number.isFinite(Number(event.dy))) {
        await target.mouse.wheel(0, Math.max(-2000, Math.min(2000, Number(event.dy))));
      } else if (event.kind === 'text' && typeof event.text === 'string' && event.text.length <= 256 && !/[\x00-\x1f\x7f]/.test(event.text)) {
        await target.keyboard.type(event.text);
      } else if (event.kind === 'key' && viewerKeys.has(event.key)) {
        await target.keyboard.press(event.key);
      } else {
        throw new AssistantBrowserError(422, 'assistant-viewer-input', '不支持此操作。');
      }
      return { ok: true };
    },

    close: () => serial(async () => {
      await context?.close();
      materialAI.clear();
      materials.clear();
      context = undefined;
      verifiedToken = savedFallback = undefined;
      page = undefined;
      lastPrepared = undefined;
      attachments.clear();
      queryResults.clear();
    }),
  };
}
