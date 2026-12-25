import '../assets/vendor/sitc-booking-ports/sitc-ports-data.js';
import '../assets/vendor/sitc-booking-ports/sitc-ports.js';
import { searchSitcPorts } from './sitc-ports.mjs';

const carrierOrigin = 'https://ebusiness.sitcline.com';
const portCatalogue = globalThis.SitcPorts;
const codePattern = /^[A-Z]{2}[A-Z0-9]{3}$/;
const modes = new Map([['direct', 'searchPlan'], ['transfer', 'searchTsPlan']]);
const maxResponseBytes = 2 * 1024 * 1024;
const maxSailings = 400;
// SITC's own schedule page asks for up to four weeks at a time.
const maxWeeks = 4;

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

function addDays(day, count) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

const daysBetween = (from, to) => (Date.parse(to) - Date.parse(from)) / 86400000;

function dateWindow(startDate, weeks) {
  if (!isDate(startDate)) throw lookupError(400, 'invalid-date', '请输入有效的查询起始日期。');
  const end = addDays(startDate, 7 * weeks);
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

// SITC's own schedule page with this search filled in. Only for ports whose official name is known here.
export function sitcSchedulePage({ origin, destination, startDate, endDate, mode = 'direct' }) {
  const [pol, pod] = [origin, destination].map(code => portCatalogue.resolve(code, 1).port);
  return pol?.code === origin && pod?.code === destination ? pageUrl(pol, pod, startDate, endDate, mode) : undefined;
}

const pageQuery = (pol, pod, startDate, endDate) =>
  new URLSearchParams({ pol: pol.name, pod: pod.name, datefrom: startDate, dateto: endDate, type: 'false' });

function pageUrl(pol, pod, startDate, endDate, mode) {
  const params = pageQuery(pol, pod, startDate, endDate);
  if (mode === 'transfer') params.set('isTs', 'true');
  return `${carrierOrigin}/#/topMenu/voyagePlanSearch?${params}`;
}

export async function searchSitcSchedules(criteria, { requestProvider = fetch } = {}) {
  const { origin, destination, startDate, mode, weeks = 2 } = criteria ?? {};
  if (!codePattern.test(origin) || !codePattern.test(destination) || origin === destination) {
    throw lookupError(400, 'invalid-port', '请选择不同的 SITC 起运港和目的港。');
  }
  if (!modes.has(mode)) throw lookupError(400, 'invalid-mode', '请选择直达或中转。');
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > maxWeeks) {
    throw lookupError(400, 'invalid-range', 'SITC 船期每次最多查询 4 周。');
  }
  const endDate = dateWindow(startDate, weeks);
  const [pol, pod] = await Promise.all([
    getPort(origin, requestProvider), getPort(destination, requestProvider),
  ]);
  const url = new URL(`/api/equery/voyageInfo/${modes.get(mode)}`, carrierOrigin);
  url.search = pageQuery(pol, pod, startDate, endDate);
  const voyageUrl = pageUrl(pol, pod, startDate, endDate, mode);

  let response;
  let payload;
  try {
    response = await requestProvider(url, {
      method: 'POST',
      credentials: 'omit',
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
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

// One schedule search for all visitors, so that SITC gets as few requests as possible. An answer stays in use for ten
// minutes, a search under way is shared, and a longer or later period asks for the missing days only. Once SITC wants a
// person to verify, or finds the site too busy, nothing more is sent until the pause is over.
export function createSitcScheduleService({ requestProvider = fetch, now = Date.now, keepFor = 10 * 60000,
  pauses = { 'verification-required': 10 * 60000, 'rate-limited': 60000 } } = {}) {
  const routes = new Map();
  let pause;

  // The answers for one route and mode that can still be used, each with the days it covers.
  function answersFor(key) {
    const time = now();
    const answers = routes.get(key) || [];
    answers.splice(0, answers.length, ...answers.filter(answer => time - answer.at < keepFor));
    routes.delete(key);
    routes.set(key, answers);
    if (routes.size > 300) routes.delete(routes.keys().next().value);
    return answers;
  }

  function ask(criteria, answers) {
    if (pause && now() < pause.until) {
      throw Object.assign(lookupError(429, pause.error.code, pause.error.message), { retryAfterMs: pause.until - now() });
    }
    // SITC does not document whether it includes the end date, so the day itself is not counted as covered.
    const { startDate: from, weeks } = criteria;
    const answer = { from, weeks, to: addDays(dateWindow(from, weeks), -1), at: now() };
    answer.result = searchSitcSchedules(criteria, { requestProvider }).catch(error => {
      if (answers.includes(answer)) answers.splice(answers.indexOf(answer), 1);
      if (pauses[error.code]) {
        error.retryAfterMs = pauses[error.code];
        pause = { error, until: now() + error.retryAfterMs };
      }
      throw error;
    });
    answers.push(answer);
    return answer;
  }

  // The sailings that SITC published for the days from..to. problem says why some of these days are missing.
  async function search({ origin, destination, mode, from, to }) {
    const answers = answersFor([origin, destination, mode].join(' '));
    // Whoever asks again is looking around: the next request covers four weeks and saves the ones after it.
    const again = answers.length > 0;
    const sailings = new Map();
    let day = from, queriedAt, problem;
    try {
      while (day <= to) {
        const [ready] = answers.filter(answer => answer.from <= day && day <= answer.to).sort((a, b) => b.to.localeCompare(a.to));
        const answer = ready || ask({ origin, destination, mode, startDate: day,
          weeks: again ? maxWeeks : Math.min(maxWeeks, Math.ceil((daysBetween(day, to) + 1) / 7)) }, answers);
        for (const sailing of (await answer.result).sailings) {
          const departure = sailing.etd.slice(0, 10);
          if (departure >= from && departure <= to) sailings.set(sailing.id, sailing);
        }
        queriedAt = Math.min(queriedAt ?? answer.at, answer.at);
        day = addDays(answer.to, 1);
      }
    } catch (error) {
      problem = error;
    }
    return { sailings: [...sailings.values()].sort((a, b) => a.etd.localeCompare(b.etd)), queriedAt, problem };
  }

  // Two weeks from startDate, exactly as SITC answered.
  async function lookup({ origin, destination, startDate, mode }) {
    const answers = answersFor([origin, destination, mode].join(' '));
    const ready = answers.find(answer => answer.from === startDate && answer.weeks === 2);
    return (ready || ask({ origin, destination, startDate, mode, weeks: 2 }, answers)).result;
  }

  return { search, lookup };
}
