import { chinaDay } from './lib/china-day.mjs';
import runtime from './vendor/sitc-materials/runtime.cjs';

const portCode = /^[A-Z]{2}[A-Z0-9]{3}$/;
const feederReceiptPorts = new Map([['SHT', 'THSHT'], ['TPT', 'THTPT'], ['LKB', 'THLKB']]);
const text = value => typeof value === 'string' ? value.normalize('NFKC').trim() : '';
// Some Thai services load the ocean vessel at a port of their own, whatever port the letter names.
const loadingPort = (service, origin) => feederReceiptPorts.has(service) ? 'THLCH' : service === 'PAT' ? 'THBKK' : origin;

export class AssistantQueryError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function readDate(value, label) {
  if (value == null || value === '') return '';
  const input = text(value);
  const parts = /^(\d{4})(\d{2})(\d{2})$/.exec(input) ||
    /^(\d{4})(?:\s*[-/.,]\s*|\s+)(\d{1,2})(?:\s*[-/.,]\s*|\s+)(\d{1,2})$/.exec(input) ||
    /^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?$/.exec(input);
  if (parts) {
    const [, year, month, day] = parts;
    const date = [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
    const parsed = new Date(`${date}T00:00:00Z`);
    if (year !== '0000' && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date) return date;
  }
  throw new AssistantQueryError('invalid-date', `请核对${label}。`);
}

function readPort(value, label) {
  if (value == null || value === '') return '';
  const code = text(value).toUpperCase();
  if (!portCode.test(code)) throw new AssistantQueryError('invalid-port', `请选择有效的 SITC ${label}。`);
  return code;
}

export function planAssistantQuery(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AssistantQueryError('invalid-query', '请填写有效的 SITC 查询条件。');
  }
  const modeChoice = input.mode == null || input.mode === '' ? 'auto' : text(input.mode).toLowerCase();
  if (!['auto', 'direct', 'transfer'].includes(modeChoice)) {
    throw new AssistantQueryError('invalid-mode', '请选择自动、直达或中转。');
  }
  const suppliedOrigin = readPort(input.origin, '起运港');
  const destination = readPort(input.destination, '最终目的港');
  const suppliedReceipt = readPort(input.receiptPort, '接货地');
  const transitPort = readPort(input.transitPort, '中转港');
  const service = text(input.service).toUpperCase();
  const feederReceipt = feederReceiptPorts.get(service);
  if (feederReceipt && (modeChoice === 'direct' || (suppliedReceipt && suppliedReceipt !== feederReceipt))) {
    throw new AssistantQueryError('service-conflict', `${service} 驳船需使用中转和接货地 ${feederReceipt}。`);
  }
  if (service === 'PAT' && (modeChoice === 'transfer' || transitPort)) {
    throw new AssistantQueryError('service-conflict', 'PAT 服务采用直达，请核对运输路径。');
  }
  const origin = loadingPort(service, suppliedOrigin);
  if (!origin || !destination || origin === destination) {
    throw new AssistantQueryError('invalid-port', '请选择不同的 SITC 起运港和最终目的港。');
  }
  const requestedEtd = readDate(input.requestedEtd, '客户要求开航日');
  let startDate = readDate(input.startDate, '查询起始日');
  // As in booking assistant 0.8.5: without a start date, a customer ETD not yet past is the start, searched for one week.
  const today = chinaDay();
  const fromEtd = !startDate && requestedEtd && requestedEtd >= today;
  if (!startDate && requestedEtd) startDate = fromEtd ? requestedEtd : today;
  if (!startDate) throw new AssistantQueryError('invalid-date', '请填写查询起始日或客户要求开航日。');
  // Query range in weeks, as in the booking assistant: 1 to 4, two by default.
  const weeks = input.rangeWeeks == null || input.rangeWeeks === '' ? (fromEtd ? 1 : 2) : input.rangeWeeks;
  if (!['string', 'number'].includes(typeof weeks) || !/^[1-4]$/.test(weeks)) {
    throw new AssistantQueryError('invalid-range', '查询范围须为 1 至 4 周。');
  }
  const rangeWeeks = Number(weeks);
  const mode = feederReceipt || transitPort ? 'transfer' : service === 'PAT' ? 'direct' : modeChoice;
  const receiptPort = mode === 'direct' ? '' : suppliedReceipt || feederReceipt || origin;
  const modes = mode === 'auto' ? ['direct', 'transfer'] : [mode];
  const steps = modes.map(path => ({
    origin, destination, startDate, rangeWeeks, mode: path,
    ...(path === 'transfer' ? { receiptPort, ...(transitPort ? { transitPort } : {}) } : {}),
  }));
  return {
    origin, destination, startDate, rangeWeeks, requestedEtd, requestedVessel: text(input.requestedVessel), vessel: text(input.vessel),
    mode, receiptPort, transitPort, steps,
  };
}

// Letters for direct sailings often repeat the final port, or the loading port, as the POT. As in booking assistant 0.8.49 that names
// no transshipment, so nothing is returned. Any other port beside it still does.
export function letterTransit({ fields = {}, routing = {} } = {}, { origin, destination, service } = {}) {
  const pol = loadingPort(text(routing.service || service).toUpperCase(), origin || fields.pol);
  return runtime.core.hasTransshipment({ fields: { pol, pod: destination || fields.pod }, routing }) ? routing.providedPOT : '';
}

const vesselKey = value => text(value).replace(/[\s./-]/g, '').toUpperCase();
const bookable = row => row?.bookable === true;

function sailingVessel(row) {
  const vessel = text(row?.vessel);
  const voyage = vesselKey(row?.voyage);
  const lastPart = vessel.split(/\s+/).at(-1);
  return vesselKey(vessel) + (voyage && vesselKey(lastPart) !== voyage ? voyage : '');
}

export function pickAssistantSailing(candidates, { vessel, requestedEtd, requestedVessel, letterPot } = {}) {
  const filterVessel = vesselKey(vessel);
  const customerVessel = vesselKey(requestedVessel) || filterVessel;
  const rows = Array.isArray(candidates) ? candidates : [];
  const exactVessel = filterVessel ? rows.filter(row => sailingVessel(row) === filterVessel) : rows;
  const unmatchedVessel = filterVessel && rows.length && !exactVessel.length ? text(vessel) : '';
  const displayed = unmatchedVessel ? rows : exactVessel;
  const available = displayed.filter(bookable);
  const exact = available.filter(row =>
    (!requestedEtd || text(row.etd).slice(0, 10) === requestedEtd) && (!customerVessel || sailingVessel(row) === customerVessel),
  );
  const hasExactMatch = !unmatchedVessel && exact.length > 0;
  const complete = runtime.core.completeVesselVoyage(requestedVessel || vessel);
  const automatic = hasExactMatch && filterVessel === customerVessel && (!customerVessel || complete) && (!letterPot || requestedVessel && complete) &&
    (customerVessel ? exact.length : available.length) === 1;
  return { candidates: displayed, autoPick: automatic ? exact[0] : null, unmatchedVessel, hasExactMatch };
}

export async function searchAssistantSailings(plan, search) {
  const queriedModes = [];
  async function run(effectiveQuery) {
    const result = await search(effectiveQuery);
    if (!Array.isArray(result?.sailings)) {
      throw new AssistantQueryError('invalid-search-result', 'SITC 未返回可核实的订舱列表。', 502);
    }
    queriedModes.push(effectiveQuery.mode);
    const { candidates: sailings, ...selection } = pickAssistantSailing(result.sailings, plan);
    if (result.completed === false) selection.autoPick = null;
    return { ...result, ...selection, sailings, effectiveQuery, queriedModes };
  }

  const [firstQuery, transferQuery] = plan.steps;
  const first = await run(firstQuery);
  if (!transferQuery || first.permissionDenied || first.completed === false || first.hasExactMatch) return first;
  const transfer = await run(transferQuery);
  if (transfer.completed !== false && !transfer.hasExactMatch && first.sailings.some(bookable)) {
    return run(firstQuery);
  }
  return transfer;
}
