(function (root) {
  'use strict';

  const BOOKING_ROUTE = '/bookingSpace/bookingSpaceList';
  const PORTAL_URL = 'https://ebusiness.sitcline.com/#' + BOOKING_ROUTE;
  const VOYAGE_ROUTE = '/topMenu/voyagePlanSearch';
  const PORT_CODE = /^[A-Z]{2}[A-Z0-9]{3}$/;
  const DEFAULT_RANGE_WEEKS = 2;
  const MAX_PORT_SUGGESTIONS = 6;
  const portDirectory = root.SitcPorts;
  const labels = {
    zh: ['起运港', '目的港', '查询起始日', '中转信息', '船名航次'],
    en: ['Origin port', 'Destination port', 'Search start date', 'Transshipment', 'Vessel / voyage'],
  };

  // The states of a booking in SITC's own words. WAITING has no Chinese name there. SUBMITTED is ours, for a booking that SITC
  // took without naming its state.
  const bookingStates = [
    ['PENDING', '等待订舱'], ['ACCEPTED', '确认订舱'], ['CANCELED', '取消订舱'], ['BKG LOCKED', '锁定'], ['BKG UNLOCKED', '解锁'],
    ['M/F COMPLETED', '完船确认'], ['FRT COMPLETED', '费用确认'], ['CHANGING', '修改申请'], ['CANCELING', '取消申请'], ['DRAFT', '草稿'],
    ['APPLYING', '申请'], ['M/F LOCKED', '结算部锁船'], ['S/I APPLYING', '补录申请'], ['S/I DRAFT', '补录草稿'],
    ['SPLIT COMBINE APPLYING', '拆并单申请'], ['SPLIT COMBINE CANCEL', '拆并单取消'], ['SUB REPORT APPLYING', '分报分出申请'],
    ['SUB REPORT CANCEL', '分报分出取消'], ['SPLIT APPLYING', '拆单申请'], ['SPLIT CANCEL APPLYING', '拆单取消申请'],
    ['COMBINE APPLYING', '并单申请'], ['COMBINE CANCEL APPLYING', '并单取消申请'], ['SUBMITTED', '已提交'],
  ];

  function text(value) {
    return String(value ?? '').trim();
  }

  function language(locale) {
    return text(locale).toLowerCase().startsWith('en') ? 'en' : 'zh';
  }

  // For showing only. Records keep the word SITC answered with, and a word that is not listed is shown as it came.
  function statusName(status, locale) {
    const word = text(status);
    const state = bookingStates.find(names => names.includes(word.toUpperCase()));
    return state ? state[language(locale) === 'zh' ? 1 : 0] : word;
  }

  function searchPorts(value) {
    return portDirectory?.resolve(text(value), MAX_PORT_SUGGESTIONS).candidates ?? [];
  }

  function portLabel(port, locale) {
    if (!port) return '';
    const name = language(locale) === 'zh' ? (port.localName || port.name) : (port.name || port.localName);
    return name ? `${name} · ${port.code}` : port.code;
  }

  function exactPort(value) {
    const result = portDirectory?.resolve(value, 1);
    return result?.status === 'exact' ? result.port : undefined;
  }

  function normalizePort(value) {
    const input = text(value);
    // Both the host port selectors and the suggestions emit a name followed by its explicit code.
    const selectedCode = input.normalize('NFKC').match(/·\s*([A-Z]{2}[A-Z0-9]{3})$/i)?.[1];
    return selectedCode?.toUpperCase() ?? exactPort(input)?.code ?? input;
  }

  function isCalendarDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
    // Dates are lookup criteria without a time or timezone. UTC is only used to check the calendar.
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }

  // Adapted from searchDate in booking-assistant-v2/workflow.js and validDate in core.js.
  function normalizeDate(value) {
    const input = text(value).normalize('NFKC');
    const parts = input.match(/^(\d{4})(\d{2})(\d{2})$/)
      || input.match(/^(\d{4})(?:\s*[-/.,]\s*|\s+)(\d{1,2})(?:\s*[-/.,]\s*|\s+)(\d{1,2})$/)
      || input.match(/^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?$/);
    if (!parts) return input;
    const [, year, month, day] = parts;
    const date = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    return isCalendarDate(date) ? date : input;
  }

  function normalizeQuery(input = {}) {
    return {
      origin: normalizePort(input.origin),
      destination: normalizePort(input.destination),
      startDate: normalizeDate(input.startDate),
      transit: text(input.transit),
      vessel: text(input.vessel),
    };
  }

  function portKey(value) {
    return value.normalize('NFKC').replace(/\s+/g, ' ').toUpperCase();
  }

  function queryIssues(query) {
    const { origin, destination, startDate } = normalizeQuery(query);
    const issues = {};
    if (!origin) issues.origin = 'required';
    if (!destination) issues.destination = 'required';
    else if (origin && portKey(origin) === portKey(destination)) issues.destination = 'samePort';
    if (!startDate) issues.startDate = 'required';
    else if (!isCalendarDate(startDate)) issues.startDate = 'invalidDate';
    return issues;
  }

  function formatQuery(query, locale) {
    const { origin, destination, startDate, transit, vessel } = normalizeQuery(query);
    const displayPort = value => portLabel(exactPort(value), locale) || value;
    const values = [displayPort(origin), displayPort(destination), startDate, transit, vessel];
    return labels[language(locale)]
      .flatMap((label, index) => values[index] ? [`${label}: ${values[index]}`] : [])
      .join('\n');
  }

  function officialLink(route, parameters) {
    const url = new URL(PORTAL_URL);
    url.hash = route + (parameters ? '?' + new URLSearchParams(parameters) : '');
    return url.href;
  }

  function searchEndDate(startDate, rangeWeeks = DEFAULT_RANGE_WEEKS) {
    const date = new Date(`${startDate}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 7 * rangeWeeks);
    return date.getUTCFullYear() > 9999 ? '9999-12-31' : date.toISOString().slice(0, 10);
  }

  function portalUrl(input, sailing) {
    const { origin, destination, startDate } = normalizeQuery(input);
    const rangeWeeks = input?.rangeWeeks ?? DEFAULT_RANGE_WEEKS;
    if (!PORT_CODE.test(origin) || !PORT_CODE.test(destination) || origin === destination ||
        !isCalendarDate(startDate) || !['number', 'string'].includes(typeof rangeWeeks) || !/^[1-4]$/.test(rangeWeeks)) {
      return PORTAL_URL;
    }
    const transfer = input.mode === 'transfer';
    const receipt = normalizePort(input.receiptPort);
    const receiptPort = transfer && PORT_CODE.test(receipt) ? receipt : origin;
    const selectedDate = text(sailing?.etd).slice(0, 10);
    const bookingStartDate = isCalendarDate(selectedDate) && selectedDate >= startDate ? selectedDate : startDate;

    // The portal applies the ETD bounds in the link even when the form shows its default two-week label.
    return officialLink(BOOKING_ROUTE, {
      pol: origin,
      pod: destination,
      por: transfer ? receiptPort : '',
      porSearch: receiptPort,
      delSearch: destination,
      isTs: transfer ? '1' : '0',
      startDate: bookingStartDate,
      endDate: searchEndDate(bookingStartDate, Number(rangeWeeks)),
      serviceLineCode: 'ALL',
    });
  }

  function voyageUrl(input) {
    const { origin, destination, startDate } = normalizeQuery(input);
    const originName = text(input?.originName) || exactPort(origin)?.name;
    const destinationName = text(input?.destinationName) || exactPort(destination)?.name;
    if (!originName || !destinationName || origin === destination || !isCalendarDate(startDate)) {
      return officialLink(VOYAGE_ROUTE);
    }

    // The public schedule screen searches by the official English names.
    return officialLink(VOYAGE_ROUTE, {
      pol: originName,
      pod: destinationName,
      datefrom: startDate,
      dateto: searchEndDate(startDate),
      ...(input.mode === 'transfer' ? { isTs: 'true' } : {}),
    });
  }

  root.SitcBookingQuery = Object.freeze({
    PORTAL_URL, statusName, searchPorts, portLabel, normalizeQuery, queryIssues, formatQuery, portalUrl, voyageUrl,
  });
})(globalThis);
