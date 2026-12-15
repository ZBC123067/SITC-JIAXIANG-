import '../assets/vendor/sitc-booking-ports/sitc-ports-data.js';
import '../assets/vendor/sitc-booking-ports/sitc-ports.js';
import { searchSitcPorts } from './sitc-ports.mjs';

const carrierOrigin = 'https://ebusiness.sitcline.com';
const portCatalogue = globalThis.SitcPorts;
const codePattern = /^[A-Z]{2}[A-Z0-9]{3}$/;
const modes = new Map([['direct', 'searchPlan'], ['transfer', 'searchTsPlan']]);
const maxResponseBytes = 512 * 1024;
const maxSailings = 100;

function lookupError(status, code, message, voyageUrl) {
  return Object.assign(new Error(message), { status, code, voyageUrl });
}

function text(value) {
  return (typeof value === 'string' || typeof value === 'number') ? String(value).trim().slice(0, 300) : '';
}

function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function publishedDate(value) {
  const match = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2})(?::\d{2})?)?$/.exec(text(value));
  if (!match || !isDate(match[1])) return '';
  return match[2] ? `${match[1]} ${match[2]}` : match[1];
}

async function getPort(code, requestProvider) {
  const local = portCatalogue.resolve(code, 1).port;
  if (local?.code === code && local.name) return local;
  const { ports } = await searchSitcPorts(code, { requestProvider });
  const official = ports.find(port => port.code === code);
  if (!official) throw lookupError(400, 'invalid-port', '请从 SITC 港口目录重新选择港口。');
  return official;
}

function dateWindow(startDate) {
  if (!isDate(startDate)) throw lookupError(400, 'invalid-date', '请输入有效的查询起始日期。');
  const start = new Date(`${startDate}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() + 14);
  const end = start.toISOString().slice(0, 10);
  if (!isDate(end)) throw lookupError(400, 'invalid-date', '请输入有效的查询起始日期。');
  return end;
}

function directSailing(row) {
  const vessel = text(row?.vesselName);
  const voyage = text(row?.voyageNo) + text(row?.voyageLeg);
  const etd = publishedDate(row?.weekEtd);
  const eta = publishedDate(row?.weekEta);
  const origin = text(row?.polCode);
  const destination = text(row?.podCode);
  if (!vessel || !etd || !codePattern.test(origin) || !codePattern.test(destination)) return null;
  return {
    id: text(row.voyagePlanId) || [origin, destination, etd, vessel, voyage].join(':'),
    vessel, voyage, etd, eta, origin, destination, service: text(row.serviceLineCode), mode: 'direct',
    originName: text(row.polName), destinationName: text(row.podName),
    terminal: text(row.polTerminalName), via: '', viaCodes: [],
    legs: [{ vessel, voyage }], bookable: null,
  };
}

function sequence(value) {
  return typeof value === 'string' ? value.split('->').map(text) : [];
}

function transferSailing(row) {
  const path = sequence(row?.port);
  const names = sequence(row?.portName);
  const dates = sequence(row?.etdEta);
  const descriptions = sequence(row?.vesselVoyageLeg).filter(Boolean);
  const etd = publishedDate(dates[0]);
  const eta = publishedDate(dates.at(-1));
  if (path.length < 3 || !path.every(code => codePattern.test(code)) || !etd || !descriptions.length) return null;
  const legs = descriptions.map(description => {
    const split = /^(.*) (\d[A-Z0-9/-]*)$/i.exec(description);
    return split ? { vessel: split[1], voyage: split[2] } : { vessel: description, voyage: '' };
  });
  const [origin, ...rest] = path;
  const destination = rest.at(-1);
  const viaCodes = rest.slice(0, -1);
  const via = viaCodes.map((code, index) => names[index + 1] || code).join(' → ');
  return {
    id: [path.join('-'), etd, eta, ...descriptions].join(':'),
    ...legs[0], etd, eta, origin, destination,
    service: sequence(row.serviceLineCode).filter(Boolean).join(' → '), mode: 'transfer',
    originName: names[0] || origin, destinationName: names.at(-1) || destination,
    terminal: sequence(row.terminalName)[0] || '', via, viaCodes, legs, bookable: null,
  };
}

async function readJson(response) {
  if (Number(response.headers.get('content-length')) > maxResponseBytes) {
    await response.body?.cancel();
    throw new Error('Carrier schedule response too large');
  }
  const decoder = new TextDecoder();
  let json = '';
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > maxResponseBytes) throw new Error('Carrier schedule response too large');
    json += decoder.decode(chunk, { stream: true });
  }
  return JSON.parse(json + decoder.decode());
}

export async function searchSitcSchedules(criteria, { requestProvider = fetch, signal } = {}) {
  const { origin, destination, startDate, mode } = criteria ?? {};
  if (!codePattern.test(origin) || !codePattern.test(destination) || origin === destination) {
    throw lookupError(400, 'invalid-port', '请选择不同的 SITC 起运港和目的港。');
  }
  if (!modes.has(mode)) throw lookupError(400, 'invalid-mode', '请选择直达或中转。');
  const endDate = dateWindow(startDate);
  const [pol, pod] = await Promise.all([
    getPort(origin, requestProvider), getPort(destination, requestProvider),
  ]);
  const params = new URLSearchParams({ pol: pol.name, pod: pod.name, datefrom: startDate, dateto: endDate, type: 'false' });
  const url = new URL(`/api/equery/voyageInfo/${modes.get(mode)}`, carrierOrigin);
  url.search = params;
  if (mode === 'transfer') params.set('isTs', 'true');
  const voyageUrl = `${carrierOrigin}/#/topMenu/voyagePlanSearch?${params}`;

  let response;
  let payload;
  try {
    const timeout = AbortSignal.timeout(10000);
    response = await requestProvider(url, {
      method: 'POST',
      credentials: 'omit',
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    payload = await readJson(response);
  } catch (error) {
    if (error?.name === 'AbortError' || error?.name === 'TimeoutError') {
      throw lookupError(504, 'timeout', '连接 SITC 船期查询超时。', voyageUrl);
    }
    if (response?.status !== 429) throw lookupError(502, 'unavailable', '暂时无法读取 SITC 船期。', voyageUrl);
  }

  if (response.status === 429 || Number(payload?.code) === 429) {
    if (payload && (Object.hasOwn(payload, 'verify_token') || /需要验证/u.test(payload.message))) {
      throw lookupError(429, 'verification-required', 'SITC 要求完成验证，请打开官网继续查询。', voyageUrl);
    }
    throw lookupError(429, 'rate-limited', 'SITC 船期查询较忙，请稍后再试。', voyageUrl);
  }
  const rows = payload?.data?.list;
  if (!response.ok || payload?.success !== true || !Array.isArray(rows)) {
    throw lookupError(502, 'unavailable', '暂时无法读取 SITC 船期。', voyageUrl);
  }
  const sailingsById = new Map();
  const normalizeSailing = mode === 'direct' ? directSailing : transferSailing;
  let normalizedCount = 0;
  for (const row of rows) {
    const sailing = normalizeSailing(row);
    if (!sailing) continue;
    normalizedCount += 1;
    const day = sailing.etd.slice(0, 10);
    if (sailing.origin !== origin || sailing.destination !== destination || day < startDate || day > endDate) continue;
    if (mode === 'direct' && Number(row.underway) <= 0) continue;
    sailingsById.set(sailing.id, sailing);
  }
  if (rows.length && normalizedCount === 0) {
    throw lookupError(502, 'invalid-response', 'SITC 船期格式无法识别，请在官网核对。', voyageUrl);
  }
  const sailings = [...sailingsById.values()].sort((a, b) => a.etd.localeCompare(b.etd));
  return { source: 'SITC', sailings: sailings.slice(0, maxSailings), startDate, endDate, voyageUrl };
}
