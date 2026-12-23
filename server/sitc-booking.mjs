const carrierOrigin = 'https://ebusiness.sitcline.com';
const portCode = /^[A-Z]{2}[A-Z0-9]{3}$/;
const bookingReference = /^[A-Z0-9][A-Z0-9_/-]{1,19}$/;
const billReference = /^[A-Z0-9][A-Z0-9/-]{3,19}$/;
const placeholder = /^(?:NULL|NIL|NONE|N\/?A|PENDING|TBA|UNKNOWN)$/i;
const lockedStatus = /^(?:BKG LOCKED|LOCKED|锁定|已锁定)$/i;
const responseLimit = 512 * 1024;
const sailingLimit = 100;
const voyageBookingLimit = 100;
const evidenceLifetime = 5 * 60 * 1000;
const carrierStatuses = new Map([
  ['1', 'no-space'], ['no space', 'no-space'], ['no-space', 'no-space'],
  ['2', 'space-tight'], ['space tight', 'space-tight'], ['space-tight', 'space-tight'],
  ['3', 'space'], ['space', 'space'],
]);

export class SitcBookingError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function text(value, limit = 160) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return trimmed.length <= limit ? trimmed : '';
}

function bookingNumber(value) {
  return text(value, 64).toUpperCase().replace(/\s+/g, '');
}

function isPortCode(value) {
  return typeof value === 'string' && portCode.test(value);
}

function calendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function sailingDate(value) {
  const match = /^(\d{4}-\d{2}-\d{2})(?:[ T]((?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?))?$/.exec(text(value, 20));
  if (!match || !calendarDate(match[1])) return '';
  return [match[1], match[2]].filter(Boolean).join(' ');
}

function searchCriteria(input) {
  const { origin, destination, startDate, mode } = input ?? {};
  if (!isPortCode(origin) || !isPortCode(destination) || origin === destination) {
    throw new SitcBookingError(400, 'invalid-port', '请选择不同的 SITC 起运港和目的港。');
  }
  if (mode !== 'direct' && mode !== 'transfer') {
    throw new SitcBookingError(400, 'invalid-mode', '请选择直达或中转。');
  }
  if (!calendarDate(startDate)) {
    throw new SitcBookingError(400, 'invalid-date', '请选择有效的查询起始日期。');
  }
  const end = new Date(`${startDate}T00:00:00Z`);
  const weeks = input.rangeWeeks ?? 2;
  if (!['number', 'string'].includes(typeof weeks) || !/^[1-4]$/.test(weeks)) {
    throw new SitcBookingError(400, 'invalid-range', '查询范围请选择 1 至 4 周。');
  }
  end.setUTCDate(end.getUTCDate() + 7 * Number(weeks));
  const endDate = end.toISOString().split('T')[0];
  if (!calendarDate(endDate)) {
    throw new SitcBookingError(400, 'invalid-date', '请选择有效的查询起始日期。');
  }
  const receiptPort = mode === 'transfer' ? input.receiptPort : undefined;
  const transitPort = mode === 'transfer' ? input.transitPort : undefined;
  if ((receiptPort && !isPortCode(receiptPort)) || (transitPort && !isPortCode(transitPort))) {
    throw new SitcBookingError(400, 'invalid-port', '请选择有效的 SITC 接货地或中转港。');
  }
  return {
    origin, destination, startDate, mode, endDate,
    ...(receiptPort ? { receiptPort } : {}),
    ...(transitPort ? { transitPort } : {}),
  };
}

export function normalizeAvailability(row) {
  const value = typeof row.status === 'number' ? String(row.status) : text(row.status, 20).toLowerCase();
  const status = carrierStatuses.get(value);
  if (status === 'no-space') return { availability: status, bookable: false };
  if (row.bookingEnabled === false) return { availability: 'unavailable', bookable: false };
  if (status && row.bookingEnabled === true) return { availability: status, bookable: true };
  return { availability: 'unknown', bookable: null };
}

function normalizeSailing(row, criteria) {
  if (!row || row.origin !== criteria.origin || row.destination !== criteria.destination || row.mode !== criteria.mode) return null;
  if (criteria.receiptPort && row.receiptPort !== criteria.receiptPort) return null;
  const viaCodes = Array.isArray(row.viaCodes) ? row.viaCodes.slice(0, 8).filter(isPortCode) : [];
  if (criteria.transitPort && !viaCodes.includes(criteria.transitPort)) return null;
  const vessel = text(row.vessel);
  const voyage = text(row.voyage, 48);
  const etd = sailingDate(row.etd);
  const day = etd.slice(0, 10);
  if (!vessel || !voyage || !etd || day < criteria.startDate || day > criteria.endDate) return null;
  const eta = sailingDate(row.eta);
  const terminal = text(row.terminal);
  const legs = Array.isArray(row.legs) ? row.legs.slice(0, 8).flatMap(leg => {
    const name = text(leg?.vessel);
    return name ? [{ vessel: name, voyage: text(leg.voyage, 48) }] : [];
  }) : [];
  const id = text(row.id) || [row.origin, row.destination, vessel, voyage, etd, terminal].join(':');
  return {
    id, vessel, voyage, etd, eta, terminal, service: text(row.service), legs,
    origin: row.origin, destination: row.destination, mode: row.mode,
    receiptPort: isPortCode(row.receiptPort) ? row.receiptPort : '',
    via: viaCodes, viaCodes, ...normalizeAvailability(row),
  };
}

function invalidResponse() {
  return new SitcBookingError(502, 'sitc-integration-response', 'SITC 订舱接口返回的数据无法核实。');
}

async function readJson(response) {
  if (!/^application\/(?:json|[a-z0-9.+-]+\+json)(?:;|$)/i.test(response.headers.get('content-type') ?? '') ||
      Number(response.headers.get('content-length')) > responseLimit) {
    await response.body?.cancel();
    throw invalidResponse();
  }
  const decoder = new TextDecoder();
  let size = 0;
  let content = '';
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > responseLimit) throw invalidResponse();
    content += decoder.decode(chunk, { stream: true });
  }
  try {
    return JSON.parse(content + decoder.decode());
  } catch {
    throw invalidResponse();
  }
}

function verifiedEvidence(source, expectedKind, now) {
  if (source?.kind !== expectedKind || source.verified !== true || source.readOnly === true) return false;
  const url = URL.parse(text(source.url, 2000));
  const timestamp = Date.parse(text(source.observedAt, 30));
  return url?.origin === carrierOrigin && !url.username && !url.password &&
    timestamp >= now - evidenceLifetime && timestamp <= now + 30_000;
}

export function lockedRecord(payload, bookingNo, expectedBill) {
  const { ticket, materials } = payload ?? {};
  const bill = bookingNumber(ticket?.billOfLadingNo);
  const materialsNumbers = [materials?.bookingNo, materials?.siteBookingNo].map(bookingNumber).filter(Boolean);
  const now = Date.now();
  if (!bookingReference.test(bookingNo) || placeholder.test(bookingNo) ||
      bookingNumber(ticket?.siteBookingNo) !== bookingNo || !materialsNumbers.length ||
      materialsNumbers.some(number => number !== bookingNo) ||
      !billReference.test(bill) || /^(?:EGBK|BKSIT)/.test(bill) || placeholder.test(bill) ||
      bill === bookingNo || bill !== bookingNumber(materials?.billOfLadingNo) || (expectedBill && bill !== expectedBill) ||
      !lockedStatus.test(text(ticket?.status)) || !lockedStatus.test(text(materials?.status)) ||
      !verifiedEvidence(ticket?.source, 'sitc-visible', now) || !verifiedEvidence(materials?.source, 'sitc-materials', now)) {
    throw new SitcBookingError(409, 'sitc-booking-unverified', '请重新读取同一票已锁定的 SITC 订舱和补料。');
  }
  return { ticket, materials };
}

function vesselText(value) {
  return text(value).toUpperCase().replace(/\s+/g, ' ');
}

export function voyageQuery(input) {
  const vesselName = vesselText(input?.vesselName);
  let voyage = text(input?.voyage, 12).toUpperCase();
  let leg = text(input?.leg, 1).toUpperCase();
  if (!/^[\p{L}\p{N}][\p{L}\p{N} .-]{0,39}$/u.test(vesselName)) {
    throw new SitcBookingError(422, 'invalid-vessel', '请输入有效的船名或船舶代码。');
  }
  if (!/^[A-Z0-9][A-Z0-9-]{0,11}$/.test(voyage)) {
    throw new SitcBookingError(422, 'invalid-voyage', '请输入有效的航次。');
  }
  if (input?.leg != null && input.leg !== '' && !/^[NSEW]$/.test(leg)) {
    throw new SitcBookingError(422, 'invalid-voyage-leg', '方向只能是 N、S、E 或 W。');
  }
  const combined = /^(\d+)([NSEW])$/.exec(voyage);
  if (combined) {
    if (leg && leg !== combined[2]) {
      throw new SitcBookingError(422, 'invalid-voyage-leg', '填写的方向应与航次末尾的方向一致。');
    }
    [, voyage, leg] = combined;
  }
  return { vesselName, voyage, leg };
}

function matchesVoyage(ticket, { vesselName, voyage, leg }) {
  if (![ticket?.vesselName, ticket?.vesselCode, ticket?.vessel].some(value => vesselText(value) === vesselName)) return false;
  const trip = text(ticket?.voyage, 12).toUpperCase();
  const direction = text(ticket?.voyageLeg || ticket?.leg, 1).toUpperCase();
  return leg ? ((trip === voyage && direction === leg) || (trip === voyage + leg && (!direction || direction === leg)))
    : trip === voyage || trip.replace(/[NSEW]$/, '') === voyage;
}

function materialsMatchVoyage({ ticket, materials }) {
  const shipment = materials.shipment;
  const vessel = vesselText(shipment?.vessel);
  const knownVessels = [ticket.vesselName, ticket.vesselCode].map(vesselText).filter(Boolean);
  if (vessel && knownVessels.length && !knownVessels.includes(vessel)) return false;
  const listedTrip = text(ticket.voyage, 12).toUpperCase();
  const listedLeg = text(ticket.voyageLeg || ticket.leg, 1).toUpperCase();
  const supplementTrip = text(shipment?.voyage, 12).toUpperCase();
  return !supplementTrip || supplementTrip === listedTrip || supplementTrip === listedTrip + listedLeg ||
    (/^\d+$/.test(supplementTrip) && listedTrip.replace(/[NSEW]$/, '') === supplementTrip);
}

export function createSitcBookingProvider({ baseUrl, apiKey, voyageSearch = false, requestProvider = fetch } = {}) {
  const base = baseUrl ? URL.parse(baseUrl) : null;
  if (baseUrl && (!base || base.protocol !== 'https:' || base.username || base.password || base.search || base.hash)) {
    throw new TypeError('SITC_BOOKING_API_URL 必须为无凭证、查询参数或片段的 HTTPS 地址。');
  }
  if (apiKey && !/^[\x21-\x7e]{1,8192}$/.test(apiKey)) {
    throw new TypeError('SITC_BOOKING_API_KEY 必须为有效的 API 密钥。');
  }
  const providerUrl = base?.href.replace(/\/+$/, '');
  const configured = Boolean(providerUrl && apiKey);
  const voyageConfigured = configured && voyageSearch;

  async function request(action, payload, { userId, signal } = {}) {
    if (!configured) {
      throw new SitcBookingError(503, 'sitc-integration-unconfigured', '尚未接入已授权的 SITC 订舱服务，请前往官网查询。');
    }
    if (typeof userId !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(userId)) {
      throw new SitcBookingError(401, 'sitc-account-required', '请登录后查询 SITC 订舱。');
    }
    const timeout = AbortSignal.timeout(10_000);
    try {
      const response = await requestProvider(new URL(`${providerUrl}/${action}`), {
        method: 'POST', redirect: 'error', cache: 'no-store',
        headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ ...payload, userId }),
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      });
      if (response.ok) return await readJson(response);
      await response.body?.cancel();
      if (response.status === 401 || response.status === 403) {
        throw new SitcBookingError(403, 'sitc-account-required', '当前账号尚未授权查询 SITC 订舱。');
      }
      if (response.status === 429) throw new SitcBookingError(429, 'sitc-rate-limited', 'SITC 订舱查询较忙，请稍后再试。');
      if (action === 'locked-booking' || action === 'locked-booking-by-bill') {
        if (response.status === 404) throw new SitcBookingError(404, 'sitc-booking-not-found', '未找到这票 SITC 订舱。');
        if (response.status === 409) {
          throw new SitcBookingError(409, 'sitc-booking-unverified', '请重新读取同一票已锁定的 SITC 订舱和补料。');
        }
      }
      throw invalidResponse();
    } catch (error) {
      if (error instanceof SitcBookingError) throw error;
      if (error?.name === 'AbortError' || error?.name === 'TimeoutError') {
        throw new SitcBookingError(504, 'sitc-integration-timeout', 'SITC 订舱查询超时，请稍后再试。');
      }
      throw new SitcBookingError(502, 'sitc-integration-unavailable', '暂时无法连接 SITC 订舱服务。');
    }
  }

  async function readLocked(input, account) {
    const bookingNo = bookingNumber(input?.bookingNo);
    if (!bookingReference.test(bookingNo) || placeholder.test(bookingNo)) {
      throw new SitcBookingError(400, 'invalid-booking', '请输入有效的 SITC 船司订舱号。');
    }
    return lockedRecord(await request('locked-booking', { bookingNo }, account), bookingNo);
  }

  async function readByBill(billNo, account) {
    const payload = await request('locked-booking-by-bill', { billNo }, account);
    return lockedRecord(payload, bookingNumber(payload?.ticket?.siteBookingNo), billNo);
  }

  return {
    configured, voyageConfigured, readLocked,
    async search(input, account) {
      const criteria = searchCriteria(input);
      const payload = await request('availability', criteria, account);
      if (!Array.isArray(payload?.sailings) || payload.sailings.length > sailingLimit) throw invalidResponse();
      const sailings = payload.sailings.map(row => normalizeSailing(row, criteria)).filter(Boolean);
      return { source: 'SITC booking', startDate: criteria.startDate, endDate: criteria.endDate, sailings };
    },
    async readReference(input, account) {
      const reference = bookingNumber(input?.reference);
      if (!bookingReference.test(reference) || placeholder.test(reference)) {
        throw new SitcBookingError(422, 'invalid-booking', '请输入完整的 SITC 订舱号或船东提单号。');
      }
      const isBill = billReference.test(reference) && !/^(?:EG|BK)/.test(reference);
      if (isBill && /^SIT/.test(reference)) return readByBill(reference, account);
      try {
        return await readLocked({ bookingNo: reference }, account);
      } catch (error) {
        if (!isBill || error.code !== 'sitc-booking-not-found') throw error;
        return readByBill(reference, account);
      }
    },
    async searchLockedVoyage(input, account) {
      if (!voyageConfigured) {
        throw new SitcBookingError(503, 'sitc-voyage-unconfigured', 'SITC 授权集成尚未启用船名航次查询。');
      }
      const criteria = voyageQuery(input);
      const payload = await request('locked-bookings-by-voyage', criteria, account);
      return verifiedVoyageRecords(payload, criteria);
    },
  };
}

export function verifiedVoyageRecords(payload, criteria) {
  if (!Array.isArray(payload?.bookings) || payload.bookings.length > voyageBookingLimit) throw invalidResponse();
  const bookings = [];
  const seen = new Set();
  const now = Date.now();
  for (const row of payload.bookings) {
    const ticket = row?.ticket;
    const bookingNo = bookingNumber(ticket?.siteBookingNo);
    if (!bookingReference.test(bookingNo) || placeholder.test(bookingNo) || !matchesVoyage(ticket, criteria) ||
        !verifiedEvidence(ticket?.source, 'sitc-visible', now)) continue;
    if (seen.has(bookingNo)) throw invalidResponse();
    seen.add(bookingNo);
    if (!lockedStatus.test(text(ticket.status))) {
      bookings.push({ ticket, error: 'SITC 订舱尚未锁定。' });
      continue;
    }
    try {
      const record = lockedRecord(row, bookingNo);
      bookings.push(materialsMatchVoyage(record) ? record : { ticket, error: 'SITC 补料与订舱列表的船名航次不一致，请核对。' });
    } catch (error) {
      if (!(error instanceof SitcBookingError)) throw error;
      bookings.push({ ticket, error: error.message });
    }
  }
  return bookings;
}
