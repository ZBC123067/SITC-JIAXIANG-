// iLog API client built into the extension (0.7.16). It replaces the client of the former local component
// (IlogApiClient.cs) and keeps its rules: one action ends within 60 seconds, a create is sent at most once, every
// reply is checked before it is trusted, and only the SITC references of this booking are ever written.
(function (root) {
  'use strict';

  const BASE_URL = 'https://logistics.sitc.com/mcpapi/api/v1';
  const MAX_PAGES = 20, PAGE_SIZE = 50, CUSTOMER_PAGES = 4, MAX_RESPONSE_BYTES = 512 * 1024;
  const TIMEOUT_MS = 60000, REQUEST_TIMEOUT_MS = 30000, MIN_CREATE_MS = 10000, CREATE_CHECK_RESERVE_MS = 10000;
  const CREATE_PATH = '/bookings/create', CUSTOMERS_PATH = '/base-data/customers', SUBMIT_PATH = '/shipping-instructions/submit-by-bkno';
  const SubmitUnknownMessage = 'iLog 补料提交结果待核实。请到 iLog 核对本票补料是否已提交，避免重复提交。';
  const RATE_LIMIT_MESSAGE = 'iLog API 请求过于频繁，请稍后再试。';
  const MISSING_WRITE_PROFILE = '该地区的 iLog API 建单配置尚未核验，或组织、操作用户及业务类型与配置不一致。';
  const ACCESS_DENIED_CODES = new Set(['403', 'ILG_403', 'ILG_403_OFFICE_AUTH_FAILED']);
  const BOOKING_ERROR_CODES = new Set([...ACCESS_DENIED_CODES, 'ILG_400', 'ILG_404', 'ILG_500', 'ILG_BKG_001', 'ILG_SI_003']);
  const BUSINESS_TYPES = new Set(['OFC', 'OZB', 'IFC', 'OLC', 'ILC', 'SOC', 'COC']);
  // 嘉祥香港, 嘉祥泰国, and 印尼 / 西马's own iLog (0.7.17); each has its own API client.
  const TARGETS = Object.freeze(['hk', 'th', 'id', 'my', 'sh']);
  const RATE_LIMIT_DELAYS = [2000, 5000, 10000];
  const CARGO_FIELDS = 'cargoDescription cargoMarksNumber noOfPackages packageType packageTypeDesc cargoGrossWeight cargoGrossCube cargoNetWeight hsCode commodityName'.split(' ');
  const PARTNER_FIELDS = 'partnerName partnerCode partnerAddress partnerTel partnerFax partnerEmail partnerCountry partnerContact partnerCity partnerProvince partnerPostcode partnerAeo'.split(' ');
  const CONTAINER_FIELDS = 'containerSizeType sealNo noOfPackage grossWeight grossCube cntrStatus'.split(' ');
  const ROLES = ['shipper', 'consignee', 'notifier'];
  const Unsupported = '请核对补料字段和服务版本。未发送到 iLog，未建单。';

  class RequestError extends Error { constructor(message) { super(message); this.name = 'RequestError'; } }
  class RequestTimeout extends RequestError { constructor(message) { super(message); this.name = 'RequestTimeout'; } }
  class RateLimitError extends RequestError { constructor(message) { super(message); this.name = 'RateLimitError'; } }
  class RejectedWrite extends RequestError { constructor(message) { super(message); this.name = 'RejectedWrite'; } }
  class DuplicateNumber extends RequestError { constructor(message) { super(message); this.name = 'DuplicateNumber'; } }
  class ForeignBooking extends RequestError { constructor(message) { super(message); this.name = 'ForeignBooking'; } }
  class HouseBillMismatch extends RequestError { constructor(message) { super(message); this.name = 'HouseBillMismatch'; } }
  class UncertainSubmit extends RequestError { constructor(message) { super(message); this.name = 'UncertainSubmit'; } }

  const invalidResponse = () => new RequestError('iLog API 响应格式无效。');
  const incomplete = () => new RequestError('iLog API 查询结果不完整，请缩小查询范围后重试。');
  const has = (data, name) => !!data && Object.prototype.hasOwnProperty.call(data, name);
  const field = (data, name) => has(data, name) ? data[name] : undefined;
  const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
  const isInteger = value => typeof value === 'number' && Number.isInteger(value);
  const control = /[\u0000-\u001f\u007f-\u009f]/;
  const same = (left, right) => String(left ?? '').toLowerCase() === String(right ?? '').toLowerCase();
  const object = value => { if (!isObject(value)) throw invalidResponse(); return value; };

  function text(data, name, limit) {
    const value = field(data, name);
    if (value == null) return '';
    if (typeof value !== 'string' || value.length > limit || control.test(value)) throw invalidResponse();
    return value.trim();
  }

  function safeText(data, name) {
    const value = data == null ? undefined : field(data, name);
    if (typeof value !== 'string') return value == null ? '' : String(value);
    const clean = value.replace(/[\p{C}]+/gu, ' ').trim();
    return clean.length <= 128 ? clean : clean.slice(0, 128);
  }

  function plainText(value, limit) {
    if (!value || typeof value !== 'string') return '';
    const clean = value.replace(/<[^>]*>/g, ' ').replace(/[\p{C}\s]+/gu, ' ').trim();
    return clean.length <= limit ? clean : clean.slice(0, limit).trimEnd() + '…';
  }

  const validReference = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_./-]{0,63}$/.test(value) &&
    !/^(?:NULL|NIL|NONE|N\/?A|PENDING|TBA|UNKNOWN)$/i.test(value);
  const validSales = value => typeof value === 'string' && value.trim().length !== 0 && value.length <= 128 && !control.test(value);
  const validUserCode = value => typeof value === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_.@-]{0,127}$/.test(value);
  const validCustomerKeyword = value => typeof value === 'string' && value.length > 0 && value.length <= 64 &&
    value.trim() === value && !control.test(value);
  const safeFieldName = name => /^[A-Za-z0-9_[\]]{1,64}$/.test(name || '') ? name : '（无效字段名）';
  const isFieldValue = value => typeof value === 'string'
    ? value.length <= 16384 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(value)
    : typeof value === 'number' && Number.isFinite(value);
  const sameField = (fields, name, expected) => same(text(fields, name, 128), expected);
  const safeCode = code => BOOKING_ERROR_CODES.has(code) || /^[0-9]{1,8}$/.test(code) ? ' / ' + code : '';

  function putValue(values, key, value) {
    let clean = typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim() :
      typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
    if (clean.length > 8000) clean = clean.slice(0, 8000);
    if (clean.length !== 0 && !/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(clean)) values[key] = clean;
  }

  function instructionValues(data) {
    const values = {};
    for (const key of ['vessName', 'voyNo', 'mblNo', 'mblBkNo', 'payTerm', 'movement']) putValue(values, key, field(data, key));
    putValue(values, 'releaseMode', field(data, 'releaseMode') ?? field(data, 'releaseModeMbl'));
    const cargo = field(data, 'cargo');
    if (isObject(cargo)) for (const key of CARGO_FIELDS) putValue(values, 'cargo.' + key, field(cargo, key));
    for (const role of ROLES) {
      const partner = field(data, role);
      if (isObject(partner)) for (const key of PARTNER_FIELDS) putValue(values, role + '.' + key, field(partner, key));
    }
    const containers = field(data, 'containers');
    if (Array.isArray(containers)) {
      for (const container of containers) {
        const number = isObject(container) ? safeText(container, 'containerNo').toUpperCase() : '';
        if (!number) continue;
        putValue(values, 'containers[' + number + '].containerNo', number);
        for (const key of CONTAINER_FIELDS) putValue(values, 'containers[' + number + '].' + key, field(container, key));
      }
    }
    return values;
  }

  function sameInstructionValue(expected, actual) {
    if (actual == null) return false;
    const number = /^\s*[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?\s*$/;
    if (number.test(expected) && number.test(actual) && /\d/.test(expected) && /\d/.test(actual)) {
      return Number(expected.replace(/,/g, '')) === Number(actual.replace(/,/g, ''));
    }
    const squash = value => value.replace(/\s+/g, ' ').trim();
    return same(squash(expected), squash(actual));
  }

  const shorten = value => value.length <= 200 ? value : value.slice(0, 200) + '…';

  function instructionDifferences(sent, stored) {
    const differences = [];
    for (const [key, value] of Object.entries(sent)) {
      const actual = has(stored, key) ? stored[key] : undefined;
      if (sameInstructionValue(value, actual)) continue;
      differences.push({ field: key, sent: shorten(value), stored: shorten(actual ?? '') });
    }
    return differences;
  }

  function requireSupportedFields(value, supported, section = '补料') {
    const fields = supported.split(' ');
    if (!isObject(value) || Object.keys(value).length === 0) {
      throw new RequestError('iLog API 补料结构不完整：缺少 ' + section + '。未发送到 iLog，未建单。');
    }
    const unknown = Object.keys(value).find(key => !fields.includes(key));
    if (unknown !== undefined) {
      throw new RequestError('iLog API 补料包含助手不支持的字段：' + section + '.' + safeFieldName(unknown) + '。' + Unsupported);
    }
    const invalid = Object.keys(value).find(key => !isFieldValue(value[key]));
    if (invalid !== undefined) {
      throw new RequestError('iLog API 补料字段 ' + section + '.' + safeFieldName(invalid) + ' 的值无效或过长。未发送到 iLog，未建单。');
    }
    return value;
  }

  function readInstructions(value, bookingNo, billNo) {
    const invalid = '补料内容不完整或包含不支持的字段，请重新读取 SITC 补料。';
    const top = 'vessName voyNo mblNo mblBkNo payTerm movement releaseMode cargo containers shipper consignee notifier'.split(' ');
    if (!isObject(value) || Object.keys(value).some(key => !top.includes(key))) throw new RequestError(invalid);
    for (const key of top.slice(0, 7)) if (has(value, key) && typeof value[key] !== 'string') throw new RequestError(invalid);
    if (!same(value.mblNo, billNo) || typeof value.mblNo !== 'string' || typeof value.mblBkNo !== 'string' || !same(value.mblBkNo, bookingNo)) {
      throw new RequestError('补料的 SITC 订舱号或船东提单号与本机回执不一致。');
    }
    if (!String(value.vessName ?? '').trim() || !String(value.voyNo ?? '').trim()) throw new RequestError(invalid);
    const cargo = requireSupportedFields(value.cargo, CARGO_FIELDS.join(' '));
    if (typeof cargo.cargoDescription !== 'string' || !cargo.cargoDescription.trim()) throw new RequestError(invalid);
    for (const role of ROLES) {
      const partner = requireSupportedFields(value[role], 'partnerDesc ' + PARTNER_FIELDS.join(' '));
      if (typeof partner.partnerName !== 'string' || !partner.partnerName.trim()) throw new RequestError(invalid);
    }
    if (value.containers != null) {
      if (!Array.isArray(value.containers) || value.containers.length > 150) throw new RequestError(invalid);
      for (const row of value.containers) {
        const container = requireSupportedFields(row, 'containerNo ' + CONTAINER_FIELDS.join(' '));
        if (!validReference(container.containerNo)) throw new RequestError(invalid);
      }
    }
    for (const key of top.slice(0, 7)) {
      const item = value[key];
      if (typeof item === 'string' && (item.length > 256 || control.test(item))) throw new RequestError(invalid);
    }
    return value;
  }

  function foreignBookingMessage(data, bookingNo, jobOrderId, billNo) {
    const foundOrder = safeText(data, 'jobOrderId'), foundBill = safeText(data, 'mblNo');
    const sameOrder = !jobOrderId || same(foundOrder, jobOrderId);
    const sameBill = !billNo || same(foundBill, billNo);
    if (sameOrder && sameBill) return null;
    const vessel = (safeText(data, 'vessName') + ' ' + safeText(data, 'voyNo')).trim();
    return 'iLog 业务编号 ' + bookingNo + ' 对应的是另一张订舱单（提单号 ' + (foundBill || '未填') +
      (vessel ? '，船名航次 ' + vessel : '') + '），不是本票。本票可能没有建成，请在 iLog 按 SITC 订舱号和船东提单号核对。';
  }

  const destinationPorts = ['podCode', 'delCode'];
  const destinationLabel = key => key === 'podCode' ? '卸货港代码' : '交货地代码';

  // Port codes may be absent from one of the two iLog detail responses. Never borrow
  // values from a different booking, infer them from the city name or mask conflicting values.
  function matchesOrder(data, jobOrderId, billNo, bookingNo, siteBookingNo) {
    return !!data && same(safeText(data, 'jobOrderId'), jobOrderId) && same(safeText(data, 'mblNo'), billNo) &&
      (!bookingNo || !safeText(data, 'bkNo') || same(safeText(data, 'bkNo'), bookingNo)) &&
      (!siteBookingNo || !safeText(data, 'mblBkNo') || same(safeText(data, 'mblBkNo'), siteBookingNo));
  }

  function withPortCodes(primary, other) {
    const combined = { ...primary };
    for (const key of destinationPorts) {
      if (!has(other, key)) continue;
      if (!has(primary, key)) combined[key] = other[key];
      else if (!same(text(primary, key, 128), text(other, key, 128))) {
        throw new RequestError('iLog 两个详情接口返回的港口代码不一致（' + destinationLabel(key) + '），请核对 iLog 原单和接口数据。');
      }
    }
    return combined;
  }

  function checkBusanCodes(data, requiredPorts) {
    const missing = requiredPorts?.filter(key => !has(data, key));
    if (missing?.length) {
      throw new RequestError('iLog API 未返回' + missing.map(destinationLabel).join('、') + '，无法核实 KRPUS。请核对 iLog 原单和接口数据，补料未提交。');
    }
    if (requiredPorts?.some(key => !sameField(data, key, 'KRPUS'))) {
      throw new RequestError('iLog API 回读的港口代码与 KRPUS 不一致，补料未提交。请核对 iLog 原单，确实缺失时再补选并保存港口。');
    }
  }

  function bookingDate(fields) {
    const match = /^[0-9]{4}-[0-9]{2}-[0-9]{2}(?=$|[T ])/.exec(text(fields, 'voyEtd', 128));
    return match ? match[0] : '';
  }

  function bookingCounts(booking, thai) {
    const fields = ['bkNo', 'siMain', 'qtContainers', 'containers', 'cargo', 'partners'];
    if (!isObject(booking)) throw new RequestError('iLog API 补料结构不完整：缺少订舱资料。未发送到 iLog，未建单。');
    const extra = Object.keys(booking).find(key => !fields.includes(key));
    if (extra !== undefined) throw new RequestError('iLog API 补料包含助手不支持的字段：' + safeFieldName(extra) + '。' + Unsupported);
    const main = requireSupportedFields(booking.siMain,
      'mblBkNo mblNo polCode podCode vessName voyNo voyEtd porCode delCode porName polName podName delName receiptLocationName mblDeliveryLocationName voyEta bkRemark payTerm movement releaseModeMbl firstSalesOfficeId quoNo freeTime' +
      // 0.8.10: transshipment — 中转港 and the other leg (iLog's 驳船 columns), from ilog-api-write.js transferFields.
      ' potCode vess2Name voy2No' +
      (thai ? ' hblNo' : ''), 'siMain');
    if (['polCode', 'podCode', 'vessName', 'voyNo', 'voyEtd'].some(key => text(main, key, 256).length === 0)) {
      throw new RequestError('iLog API 建单需要装卸港、船名航次和开航日。');
    }
    requireSupportedFields(booking.cargo,
      'cargoDescription noOfPackages packageType cargoGrossWeight cargoGrossCube cargoMarksNumber packageTypeDesc hsCode commodityName cargoNetWeight', 'cargo');
    const rowCount = (key, supported) => {
      const rows = booking[key];
      if (rows == null) return 0;
      if (!Array.isArray(rows) || rows.length > 150) throw new RequestError('iLog API 补料表格结构无效或数据过多。');
      for (const row of rows) requireSupportedFields(row, supported, key);
      return rows.length;
    };
    const quoted = rowCount('qtContainers', 'containerSizeType quantity cargoType');
    const equipment = rowCount('containers', 'containerNo containerSizeType sealNo noOfPackage grossWeight grossCube cntrStatus');
    const partners = rowCount('partners', 'partnerType partnerId partnerCode partnerName partnerDesc partnerAddress partnerTel partnerFax partnerEmail partnerCountry ' +
      'partnerContact partnerCity partnerProvince partnerPostcode partnerAeo');
    if (quoted === 0 || partners === 0) throw new RequestError('iLog API 建单需要箱型箱量、货物资料及参与方。');
    return { qtContainerCount: quoted, containerCount: equipment, cargoCount: 1, partnerCount: partners };
  }

  function readPrincipal(booking) {
    const customers = (booking.partners || []).filter(row => isObject(row) && row.partnerType === 'CM');
    if (customers.length !== 1 || (!text(customers[0], 'partnerName', 512) && !text(customers[0], 'partnerCode', 128) &&
      !text(customers[0], 'partnerId', 128))) throw new RequestError('请填写委托人。');
    return customers[0];
  }

  // V21 §§1.3, 1.5 and 3.4: a validation or permission failure can also arrive with HTTP 200.
  // Only an unambiguous refusal may release a receipt. A result payload may indicate a committed write.
  function definiteRejection(status, code, value, submit = false) {
    if (Object.keys(value).some(key => !['code', 'message', 'data', 'timestamp', 'requestId'].includes(key))) return false;
    if (value.message != null && typeof value.message !== 'string') return false;
    const data = value.data;
    if (data != null) {
      if (!isObject(data) || Object.keys(data).some(key => key !== 'errors')) return false;
      if (has(data, 'errors') && (!Array.isArray(data.errors) || !data.errors.every(entry =>
        isObject(entry) && typeof entry.message === 'string' && entry.message.trim()))) return false;
    }
    if (status === 401) return code === '401';
    if (status === 403) return ACCESS_DENIED_CODES.has(code);
    if (status === 404) return submit && code === 'ILG_BKG_001';
    if (status !== 200 && status !== 400) return false;
    return code === '400' || code === 'ILG_400' || code === '401' || ACCESS_DENIED_CODES.has(code) ||
      (submit && (code === 'ILG_SI_003' || code === 'ILG_BKG_001'));
  }

  function writeRejection(code, errors) {
    if (code === '401') return '：iLog API 认证失败，请重新登录。';
    if (code === '403') return '：此 API 账号没有 booking:write 建单权限。';
    if (code === 'ILG_403') return '：iLog 找不到操作员或销售用户，或该用户没有结算组织。请核对用户代码。';
    if (code === 'ILG_403_OFFICE_AUTH_FAILED') return '：结算组织（officeId）或填写的操作员、销售不在此 API 账号授权的组织内。请核对 iLog API 配置的组织和用户代码。';
    return fieldErrors(errors);
  }

  function busanPortHint(errors, original) {
    const roles = new Set();
    for (const message of [original, ...(errors || []).map(entry => entry?.message)]) {
      if (typeof message !== 'string') continue;
      for (const [, role] of message.matchAll(/未找到对应\s*(POD|DEL)\s*港口\s*[:：]\s*ID\s*=\s*KRPUS(?![\w-])/gi)) {
        roles.add(role.toUpperCase() === 'POD' ? '卸货港（POD）' : '交货地（DEL）');
      }
    }
    return roles.size ? '未建单。iLog 建单接口未识别' + [...roles].join('、') + '的釜山代码 KRPUS，请联系管理员核对目标公司的港口映射。' : '';
  }

  function fieldErrors(errors) {
    if (!Array.isArray(errors) || errors.length === 0) return '。';
    const reasons = [];
    for (const entry of errors) {
      if (!isObject(entry)) continue;
      const name = typeof entry.field === 'string' ? entry.field : null;
      const message = plainText(typeof entry.message === 'string' ? entry.message : '', 120);
      if (!message) continue;
      reasons.push(name && /^[A-Za-z][A-Za-z0-9_.[\]-]{0,63}$/.test(name) ? name + '：' + message : message);
      if (reasons.length === 3) break;
    }
    if (reasons.length === 0) return '。';
    const more = errors.length > reasons.length ? '等 ' + errors.length + ' 处' : '';
    return '：' + reasons.join('；') + (more ? '（' + more + '）' : '') + '。';
  }

  const countEquals = (data, name, expected) => isInteger(data[name]) && data[name] === expected;

  function readChildCounts(data, expected, dryRun) {
    const names = Object.keys(expected);
    // Some dry runs leave every child count at zero. Once any count is reported, all four must match.
    const uncounted = dryRun && names.every(name => data[name] === 0);
    if (!uncounted && names.some(name => !countEquals(data, name, expected[name]))) {
      throw new RequestError('iLog API 返回的建单核对数量或模式与本票补料不一致。');
    }
    return Object.fromEntries(names.map(name => [name, data[name]]));
  }

  function responseCode(reply) {
    if (typeof reply.body !== 'string' || reply.body.length > MAX_RESPONSE_BYTES ||
        !/"code"\s*:\s*"?(?:ILG_)?4(?:01|29)\b/.test(reply.body)) return '';
    try { return String(JSON.parse(reply.body)?.code ?? '').replace(/^ILG_(401|429)$/, '$1'); } catch { return ''; }
  }

  function rateLimited(reply) {
    return reply.status === 429 || responseCode(reply) === '429';
  }

  // "24 小时内可获取的 token 数已达上限 50" describes the quota window, not a retry time.
  // Keep only the matched counts. Raw server messages may include client identifiers.
  function loginRejection(reply, now) {
    let message = '';
    try {
      const value = JSON.parse(reply.body);
      if (typeof value?.message === 'string') message = value.message.slice(0, 512);
    } catch { /* an HTTP 429 may also have an empty or HTML body */ }
    const match = message.match(/(\d{1,3})\s*小时内可获取的\s*token\s*数已达上限\s*(\d{1,8})/i);
    const quota = match && { hours: Number(match[1]), count: Number(match[2]) };
    const header = String(reply.retryAfter ?? '').trim();
    let delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
    if (!(delay > 0)) {
      const wait = message.match(/(\d{1,6})\s*(秒|分钟|小时)后(?:再试|重试|再登录)/);
      if (wait) delay = Number(wait[1]) * ({ 秒: 1000, 分钟: 60000, 小时: 3600000 })[wait[2]];
    }
    const specified = Number.isFinite(delay) && delay > 0;
    const ms = specified ? Math.min(delay, 2147483647) : quota ? 0 : 60000;
    return loginLimit(ms, quota, specified);
  }

  function loginLimit(ms, quota, specified) {
    const message = quota ? 'iLog API 登录已限流，当前密钥 ' + quota.hours + ' 小时内已领取 ' + quota.count +
      ' 个令牌，已达上限。' + (specified ? '' : '服务端未提供恢复时间，') + '请联系 iLog 管理员核查额度。' :
      'iLog API 登录已限流，请在 ' + Math.ceil(ms / 1000) + ' 秒后再试。';
    const error = new RateLimitError(message);
    error.code = 'ILOG_LOGIN_RATE_LIMIT';
    error.retryAfterMs = ms;
    if (quota) {
      error.loginQuota = true;
      error.quota = quota;
      error.specified = specified;
    }
    return error;
  }

  function endpointName(path, body) {
    const resource = path.split('?')[0];
    if (resource === CREATE_PATH) return body && /"dryRun"\s*:\s*true/.test(body) ? '预检' : '建单';
    if (resource === SUBMIT_PATH) return '提交补料';
    if (resource === '/base-data/cities') return '城市资料';
    if (resource === '/base-data/voyages') return '船期资料';
    if (resource === '/auth/login') return '登录';
    if (resource === '/bookings') return '订舱列表';
    if (resource === '/bookings/info' || resource.startsWith('/bookings/')) return '订舱详情';
    if (resource === '/shipping-instructions/info') return '补料详情';
    if (resource === CUSTOMERS_PATH) return '客商资料';
    return resource;
  }

  function parse(body) {
    try { return JSON.parse(body); } catch { throw invalidResponse(); }
  }

  function envelope(reply, write = false) {
    if (reply.status === 429) throw new RequestError(RATE_LIMIT_MESSAGE);
    if (write && reply.status === 403 && !officeOrUserRejection(reply.body)) {
      throw new RequestError('iLog API 拒绝建单，请确认此 API 账号有 booking:write 权限。');
    }
    if (reply.status === 401 || (reply.status === 403 && !write)) throw new RequestError('iLog API 拒绝访问，请检查所选地区的凭证和读取权限。');
    if (reply.status !== 200 && reply.status !== 400 && reply.status !== 404 && !(write && reply.status === 403)) {
      throw new RequestError('iLog API 暂时无法完成请求，请稍后再试。');
    }
    if (typeof reply.body !== 'string') throw invalidResponse();
    const value = object(parse(reply.body));
    const code = text(value, 'code', 64);
    if (code === '429') throw new RequestError(RATE_LIMIT_MESSAGE);
    if (!code) throw invalidResponse();
    return value;
  }

  function officeOrUserRejection(body) {
    try {
      const code = text(object(JSON.parse(body ?? '')), 'code', 64);
      return ACCESS_DENIED_CODES.has(code);
    } catch { return false; }
  }

  function collectScopes(data, scopes) {
    let found = false;
    for (const name of ['scope', 'scopes', 'scp', 'permissions', 'authorities']) {
      const value = field(data, name);
      if (typeof value === 'string') { found = true; scopes.push(...value.split(/[ ,]+/).filter(Boolean)); }
      else if (Array.isArray(value)) { found = true; scopes.push(...value.filter(item => typeof item === 'string')); }
    }
    return found;
  }

  function tokenClaims(token) {
    const parts = token.split('.');
    if (parts.length === 3) {
      try {
        let payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        payload = payload.padEnd(payload.length + (4 - payload.length % 4) % 4, '=');
        const bytes = Uint8Array.from(atob(payload), c => c.charCodeAt(0));
        const claims = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
        if (isObject(claims)) return claims;
      } catch { /* not a readable JWT */ }
    }
    return null;
  }

  function writeScope(data, token, resource = 'booking') {
    const scopes = [];
    let found = collectScopes(data, scopes);
    const claims = tokenClaims(token);
    if (claims && collectScopes(claims, scopes)) found = true;
    if (!found) return null;
    return scopes.some(scope => scope === resource + ':write' || scope === resource + ':*' || scope === '*');
  }

  // The default transport: fetch without cookies, no redirects, a hard timeout and a bounded body.
  async function send({ url, method, token, body, timeout }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const headers = { Accept: 'application/json' };
      if (body != null) headers['Content-Type'] = 'application/json';
      if (token != null) headers.Authorization = 'Bearer ' + token;
      let response;
      try {
        response = await root.fetch(url, { method, headers, body: body ?? undefined, credentials: 'omit', redirect: 'manual',
          cache: 'no-store', signal: controller.signal });
      } catch (error) {
        if (controller.signal.aborted) throw new RequestTimeout('iLog API 请求超时，请稍后再试。');
        throw new RequestError('无法读取 iLog API 响应，请检查网络后重试。');
      }
      const status = response.status;
      const retryAfter = response.headers?.get?.('Retry-After');
      if (status === 429 && url !== BASE_URL + '/auth/login') return { status, body: null, retryAfter };
      if (![200, 400, 403, 404, 429].includes(status)) return { status, body: null };
      let raw;
      try { raw = new Uint8Array(await response.arrayBuffer()); }
      catch {
        if (status === 429) return { status, body: null, retryAfter };
        if (controller.signal.aborted) throw new RequestTimeout('iLog API 请求超时，请稍后再试。');
        throw new RequestError('无法读取 iLog API 响应，请检查网络后重试。');
      }
      if (status === 429 && raw.length > MAX_RESPONSE_BYTES) return { status, body: null, retryAfter };
      if (raw.length > MAX_RESPONSE_BYTES) throw invalidResponse();
      try { return { status, body: new TextDecoder('utf-8', { fatal: true }).decode(raw), retryAfter }; }
      catch {
        if (status === 429) return { status, body: null, retryAfter };
        throw invalidResponse();
      }
    } finally {
      clearTimeout(timer);
    }
  }

  // SITC-JIAXIANG: 0.8.20 login reuse scoped to the verified site's session.
  // An operation always has its own timeout budget. Never cache a request body or an API secret.
  const { createHash } = require('node:crypto');
  const loginPools = new WeakMap();
  function loginPool(scope) {
    if (!loginPools.has(scope)) loginPools.set(scope, { pending: new Map(), version: {}, tokens: {}, limits: new Map() });
    return loginPools.get(scope);
  }
  const loginVersion = (scope, target) => loginPool(scope).version[target] || 0;
  const loginChanged = 'iLog 账号已切换或退出，请重新确认当前账号。';
  const sameLogin = (left, right) => ['clientId', 'clientSecret', 'officeId', 'operator', 'account'].every(key => left[key] === right[key]);
  const dayMs = 24 * 60 * 60 * 1000;

  function loginExpiry(result, start) {
    const seconds = result.expiresIn == null || result.expiresIn === '' ? dayMs / 1000 : Number(result.expiresIn);
    const exp = tokenClaims(result.token)?.exp;
    const expiresAt = Math.min(start + dayMs, start + seconds * 1000, Number.isFinite(exp) ? exp * 1000 : Infinity);
    if (!Number.isFinite(seconds) || !Number.isFinite(expiresAt) || expiresAt <= start) {
      throw new RequestError('iLog 返回的登录令牌已过期或有效期无效，请核对本机时间或联系管理员。');
    }
    return expiresAt;
  }

  function usableLogin(login, fingerprint, officeId, now) {
    return login?.fingerprint === fingerprint && Number.isFinite(login.issuedAt) && Number.isFinite(login.expiresAt) &&
      login.issuedAt <= now && login.expiresAt > now && login.expiresAt <= login.issuedAt + dayMs &&
      (!officeId || login.officeId === officeId) && Array.isArray(login.officeIds) && login.officeIds.includes(login.officeId) &&
      typeof login.token === 'string' && login.token.length <= 8192 && /^[A-Za-z0-9._~+/=-]+$/.test(login.token);
  }

  async function clearLogin(scope, target, token) {
    const pool = loginPool(scope);
    // An obsolete 401 must not delete the token a concurrent read just refreshed.
    if (token && pool.tokens[target]?.token !== token) return;
    const generation = token ? pool.tokens[target].generation : undefined;
    for (const key of target ? [target] : TARGETS) {
      if (!token) pool.version[key] = (pool.version[key] || 0) + 1;
      if (!token || pool.tokens[key]?.token === token) delete pool.tokens[key];
    }
    const removed = await scope.vault?.clear(target, generation);
    if (generation && removed === false) throw new RequestError(loginChanged);
  }

  async function sharedLogin(scope, target, credentials, now, request, cachedOnly, force) {
    const pool = loginPool(scope);
    const version = loginVersion(scope, target);
    const checkAccount = () => {
      if (scope.revoked || version !== loginVersion(scope, target)) throw new RequestError(loginChanged);
    };
    checkAccount();
    const { clientId, clientSecret, operator, officeId, account } = credentials;
    const fingerprint = createHash('sha256').update(JSON.stringify([target, clientId, clientSecret, operator, account])).digest('hex');
    const key = JSON.stringify([target, version, fingerprint, officeId, force, !!cachedOnly]);
    if (pool.pending.has(key)) return pool.pending.get(key);
    const pending = (async () => {
      const slot = await scope.vault?.load(target, cachedOnly);
      checkAccount();
      const cached = slot ? slot.login : pool.tokens[target];
      const start = now();
      if (!force && usableLogin(cached, fingerprint, officeId, start)) {
        pool.tokens[target] = slot ? { ...cached, generation: slot.generation } : cached;
        return pool.tokens[target];
      }
      if (cachedOnly) throw Object.assign(new RequestError('暂无有效的 iLog 登录，已保留回执，等待核对。'),
        { code: 'ILOG_LOGIN_REQUIRED' });
      for (const [id, limit] of pool.limits) if (limit.until <= start) pool.limits.delete(id);
      const limit = pool.limits.get(clientId);
      if (limit) throw loginLimit(limit.until - start, limit.quota, limit.specified);
      let result;
      try { result = await request(); }
      catch (error) {
        // A quota with no server deadline is retryable by the operator, never on a timer.
        if (error.code === 'ILOG_LOGIN_RATE_LIMIT' && error.retryAfterMs > 0) {
          pool.limits.set(clientId, { until: now() + error.retryAfterMs, quota: error.quota, specified: error.specified });
        }
        throw error;
      }
      checkAccount();
      const login = { ...result, fingerprint, issuedAt: start, expiresAt: loginExpiry(result, start) };
      if (login.expiresAt <= now()) throw new RequestError('iLog 登录令牌已过期，请重新登录。');
      if (slot) {
        login.generation = await scope.vault.save(target, slot.generation, login);
        checkAccount();
        if (!login.generation) throw new RequestError(loginChanged);
      }
      pool.tokens[target] = login;
      return login;
    })();
    pool.pending.set(key, pending);
    try { return await pending; } finally { pool.pending.delete(key); }
  }

  // credentials: async (target) => { clientId, clientSecret, officeId } (throws RequestError when missing).
  // writeProfile: async (target) => { operator, businessType, officeId, sales } or null.
  function createClient(options = {}) {
    const transport = options.send || send;
    const scope = options.loginScope || transport;
    const sessions = new Map();
    const now = options.now || (() => Date.now());
    const pause = options.pause || (ms => new Promise(resolve => setTimeout(resolve, ms)));
    const started = now() - (options.spentMs || 0);
    const elapsed = () => now() - started;
    const elapsedSeconds = () => Math.floor((elapsed() + 999) / 1000);
    const readCredentials = target => options.credentials(target);
    const readWriteProfile = target => options.writeProfile(target);

    function requireTarget(target) {
      if (!TARGETS.includes(target)) throw new RequestError('请选择目标系统。');
    }

    async function stillSignedIn(session, checkToken = true) {
      if (!session || scope.revoked || checkToken && session.expiresAt <= now()) return false;
      if (!session.configuring && options.credentials) {
        let current;
        try { current = await readCredentials(session.target); } catch { return false; }
        if (!current || !sameLogin(current, session.credentials)) return false;
      }
      if (checkToken && scope.vault && !await scope.vault.current(session.target, session.generation)) return false;
      return !scope.revoked && session.version === loginVersion(scope, session.target);
    }

    async function call(method, path, token, body, limit = REQUEST_TIMEOUT_MS) {
      const session = sessions.get(token);
      if (session && method === 'POST' && !await stillSignedIn(session)) {
        throw new RejectedWrite(loginChanged + '本次请求未发送。');
      }
      let refreshed = false;
      const step = endpointName(path, body);
      for (let attempt = 0; ; attempt++) {
        if (scope.revoked || session && session.version !== loginVersion(scope, session.target)) throw new RequestError(loginChanged);
        const remaining = TIMEOUT_MS - elapsed();
        if (remaining <= 0) {
          throw new RequestTimeout('iLog API 本次操作已用满 ' + TIMEOUT_MS / 1000 + ' 秒，在「' + step + '」步骤前停止。');
        }
        const timeout = Math.min(remaining, limit);
        const begun = elapsed();
        const sentToken = session?.token || token;
        let reply;
        try {
          reply = await transport({ url: BASE_URL + path, method, token: sentToken, body, timeout });
        } catch (error) {
          if (error instanceof RequestTimeout) {
            const waited = Math.max(1, Math.floor((elapsed() - begun + 999) / 1000));
            throw new RequestTimeout('iLog API「' + step + '」请求 ' + waited + ' 秒未返回（单次上限 ' + Math.floor(timeout / 1000) + ' 秒）。');
          }
          throw error instanceof RequestError ? error : new RequestError('无法读取 iLog API 响应，请检查网络后重试。');
        }
        if (method === 'GET' && (scope.revoked || session && session.version !== loginVersion(scope, session.target))) {
          throw new RequestError(loginChanged);
        }
        const code = responseCode(reply);
        const limited = reply.status === 429 || code === '429';
        if (path === '/auth/login' && limited) throw loginRejection(reply, now());
        if (session && (reply.status === 401 || code === '401')) {
          await clearLogin(scope, session.target, sentToken);
          // Refresh only safe reads. A POST may already have created the booking or submitted its SI.
          if (method !== 'GET' || refreshed) return reply;
          if (!await stillSignedIn(session, false)) throw new RequestError(loginChanged);
          refreshed = true;
          const refreshedToken = await login(session.target, session.credentials, session.requireWrite);
          Object.assign(session, sessions.get(refreshedToken));
          continue;
        }
        if (method !== 'GET' || !limited) return reply;
        if (attempt >= RATE_LIMIT_DELAYS.length || TIMEOUT_MS - elapsed() < RATE_LIMIT_DELAYS[attempt] + REQUEST_TIMEOUT_MS / 2) {
          throw new RateLimitError('iLog API 请求过于频繁（' + step + '），已自动等待重试仍被限流。请约 1 分钟后再试。');
        }
        await pause(RATE_LIMIT_DELAYS[attempt]);
      }
    }

    async function authenticate(target, credentials, configuring = false, requireWrite = false) {
      requireTarget(target);
      const version = loginVersion(scope, target);
      const result = await sharedLogin(scope, target, credentials, now, async () => {
        const reply = await call('POST', '/auth/login', null, JSON.stringify({
          clientId: credentials.clientId, clientSecret: credentials.clientSecret
        }));
        const failure = configuring ? 'iLog API 登录失败：clientId 或 clientSecret 不正确。' : 'iLog API 登录失败，请检查所选地区的凭证。';
        if (reply.status === 401 || reply.status === 403) throw new RequestError(failure);
        const value = envelope(reply);
        if (reply.status !== 200 || text(value, 'code', 64) !== '0') throw new RequestError(failure);
        const data = object(value.data);
        const offices = [...new Set((Array.isArray(data.officeIds) ? data.officeIds : [])
          .filter(office => typeof office === 'string').map(office => office.trim()).filter(Boolean))];
        if (options.isolateOffice && (offices.length !== 1 || data.officeIds.some(id => id !== offices[0]))) {
          throw new RequestError('请使用只授权当前组织的 iLog API 凭证。');
        }
        let officeId = credentials.officeId;
        if (configuring && offices.length === 1) officeId = offices[0];
        if (options.expectedOfficeId && officeId !== options.expectedOfficeId) {
          throw Object.assign(new RequestError('公司 API 返回的组织与原连接不一致，请管理员核对授权。'), { code: 'OFFICE_CHANGED' });
        }
        if (!offices.length) throw new RequestError('iLog API 登录成功，但此账号没有授权任何组织（officeId），请联系 iLog 开通。');
        if (!offices.includes(officeId)) {
          if (configuring) throw new RequestError('此 API 账号授权了多个组织（' + offices.slice(0, 6).map(office => plainText(office, 40)).join('、') + '），请联系 iLog 只保留一个组织。');
          throw new RequestError('iLog API 凭证的授权组织不包含配置的地区组织，请在 设置 → iLog API 重新保存并测试。');
        }
        const token = text(data, 'token', 8192);
        if (!validUserCode(officeId) || !/^[A-Za-z0-9._~+/=-]+$/.test(token)) throw invalidResponse();
        return { token, officeId, officeIds: offices, expiresIn: data.expiresIn, canWrite: writeScope(data, token),
          canWriteFees: writeScope(data, token, 'freight') };
      }, options.cachedOnly, configuring);
      if (!configuring && result.officeId !== credentials.officeId) throw new RequestError('iLog API 凭证的授权组织与所选公司不一致。');
      if (options.isolateOffice && result.officeIds.length !== 1) throw new RequestError('请使用只授权当前组织的 iLog API 凭证。');
      if (options.expectedOfficeId && result.officeId !== options.expectedOfficeId) {
        throw Object.assign(new RequestError('公司 API 返回的组织与原连接不一致，请管理员核对授权。'), { code: 'OFFICE_CHANGED' });
      }
      if (requireWrite === true && result.canWrite === false) throw new RequestError('此 iLog API 账号没有 booking:write 建单权限。请检查组织权限。');
      if (requireWrite === 'freight' && result.canWriteFees === false) throw new RequestError('香港 iLog 账号没有 freight:write 费用录入权限。');
      if (scope.revoked || version !== loginVersion(scope, target)) throw new RequestError(loginChanged);
      sessions.set(result.token, { token: result.token, target, version, configuring, requireWrite, multi: result.officeIds.length > 1,
        generation: result.generation, expiresAt: result.expiresAt, credentials: { ...credentials, officeId: result.officeId } });
      return result;
    }

    async function login(target, credentials, requireWrite = false) {
      return (await authenticate(target, credentials, false, requireWrite)).token;
    }
    async function readPage(token, reference, page, pageSize, resource = '/bookings') {
      let query = resource + '?page=' + page + '&pageSize=' + pageSize;
      if (reference != null) query += '&keyword=' + encodeURIComponent(reference);
      const reply = await call('GET', query, token, null);
      const value = envelope(reply);
      const code = text(value, 'code', 64);
      if (resource === '/bookings' && reference != null && (reply.status === 400 || reply.status === 404) && code === 'ILG_BKG_001') {
        if (page !== 1) throw incomplete();
        return { items: [], hasMore: false, totalCount: 0, missingCode: code };
      }
      if (reply.status !== 200 || code !== '0') {
        if (resource === CUSTOMERS_PATH) {
          throw new RequestError('iLog API 客商查询失败（HTTP ' + reply.status + safeCode(code) + '），未能核对委托人 SAP 编码。请检查 API 账号是否有客商资料读取权限。');
        }
        throw new RequestError('iLog API 订舱查询失败（HTTP ' + reply.status + safeCode(code) + '），请检查读取权限或稍后重试。');
      }
      const data = object(value.data);
      const items = data.items, hasMore = data.hasMore, count = data.totalCount;
      if (!Array.isArray(items) || items.length > pageSize || typeof hasMore !== 'boolean' || !isInteger(count)) throw incomplete();
      if (count < items.length || (hasMore && items.length === 0) || (page === 1 && hasMore !== (items.length < count))) throw incomplete();
      return { items, hasMore, totalCount: count };
    }

    async function findMatches(token, reference, { forFees = false, sourceLookup = false } = {}) {
      const matches = [];
      const seen = new Set();
      let totalCount = -1;
      for (let pageNo = 1; pageNo <= MAX_PAGES; pageNo++) {
        const page = await readPage(token, reference, pageNo, PAGE_SIZE);
        if (totalCount >= 0 && page.totalCount !== totalCount) throw incomplete();
        totalCount = page.totalCount;
        for (const value of page.items) {
          const row = object(value);
          // Source imports may verify a single incomplete B/L in both detail
          // endpoints. Write and fee duplicate checks retain their stricter rules.
          const numbered = sourceLookup && has(row, 'bkNo') && same(reference, text(row, 'bkNo', 128));
          const verifyBillInDetail = sourceLookup && totalCount === 1 && !text(row, 'mblNo', 128);
          if (!has(row, 'bkNo') || (!has(row, 'mblNo') && !numbered && !verifyBillInDetail) ||
              (!sourceLookup && !forFees && !has(row, 'mblBkNo'))) throw incomplete();
          const bkNo = text(row, 'bkNo', 128), mblNo = text(row, 'mblNo', 128), mblBkNo = text(row, 'mblBkNo', 128);
          const jobOrderId = text(row, 'jobOrderId', 128);
          const key = jobOrderId.toLowerCase();
          if (!jobOrderId || seen.has(key) || (!bkNo && !mblNo && !mblBkNo)) throw incomplete();
          seen.add(key);
          if (sourceLookup) {
            if (numbered || verifyBillInDetail || same(reference, mblNo)) matches.push({ ...row, bkNo, mblNo, mblBkNo, jobOrderId });
            continue;
          }
          if ([bkNo, mblNo, mblBkNo, forFees && safeText(row, 'hblNo')].some(candidate => candidate && same(reference, candidate))) {
            const status = text(row, 'statusname', 128);
            const houseBill = typeof row.hblNo === 'string' ? row.hblNo.trim() : '';
            matches.push({
              bkNo, mblNo, mblBkNo, jobOrderId,
              ...(forFees ? { lockState: safeText(row, 'lockState'), boxes: text(row, 'ctnTotal', 2048) } : {}),
              hblNo: validReference(houseBill) ? houseBill : '',
              status: status || text(row, 'cpStatus', 128),
              officeCode: text(row, 'inputOfficeCode', 128),
              businessType: text(row, 'businessTypeNo', 128),
              vessel: text(row, 'vessName', 256),
              voyage: text(row, 'voyNo', 128),
              etd: text(row, 'voyEtd', 128)
            });
          }
        }
        if (seen.size > totalCount || page.hasMore !== (seen.size < totalCount)) throw incomplete();
        if (!page.hasMore) return sourceLookup ? { matches, totalCount, missingCode: page.missingCode } : matches;
      }
      throw incomplete();
    }

    async function matchesFor(token, bookingNo, billNo) {
      const result = [];
      const seen = new Set();
      for (const reference of [bookingNo, billNo]) {
        if (!reference) continue;
        for (const match of await findMatches(token, reference)) {
          const key = match.jobOrderId.toLowerCase();
          if (!seen.has(key)) { seen.add(key); result.push(match); }
          else {
            const prior = result.find(row => same(row.jobOrderId, match.jobOrderId));
            if (['bkNo', 'mblNo', 'mblBkNo', 'hblNo'].some(field => !same(prior[field], match[field]))) {
              throw new RequestError('iLog 的两次查询返回了不同的原单编号，请先核对原单。');
            }
          }
        }
      }
      return result;
    }

    async function duplicateNumberMessage(token, bookingNo, jobOrderId) {
      let matches;
      try { matches = await findMatches(token, bookingNo); }
      catch (error) { if (error instanceof RateLimitError || error.code) throw error; if (error instanceof RequestError) return null; throw error; }
      const numbered = matches.filter(match => same(match.bkNo, bookingNo));
      const own = numbered.find(match => same(match.jobOrderId, jobOrderId));
      const others = numbered.filter(match => match !== own);
      if (!own || others.length === 0) return null;
      const plain = value => plainText(value, 64);
      const listed = others.slice(0, 3).map(match => '提单号 ' + (match.mblNo ? plain(match.mblNo) : '未填') +
        (match.officeCode ? '，组织 ' + plain(match.officeCode) : '') +
        ((match.vessel + match.voyage) ? '，船名航次 ' + plain((match.vessel + ' ' + match.voyage).trim()) : '')).join('；');
      return 'iLog 分配的业务编号 ' + bookingNo + ' 与其他订舱单重复（同号的还有：' + listed + '）。本票已建成，作业单编号 ' +
        plain(own.jobOrderId) + (own.officeCode ? '，组织 ' + plain(own.officeCode) : '') +
        '，但按业务编号无法读取详情或写入补料。请联系 iLog 处理重号。';
    }

    async function readInfo(token, bookingNo, shippingInstructions, { allowMissing = false } = {}) {
      const path = (shippingInstructions ? '/shipping-instructions/info' : '/bookings/info') + '?bkNo=' + encodeURIComponent(bookingNo);
      const reply = await call('GET', path, token, null);
      const value = envelope(reply);
      const code = text(value, 'code', 64);
      if (allowMissing && (reply.status === 400 || reply.status === 404) && ['ILG_BKG_001', 'ILG_404'].includes(code)) return null;
      if (reply.status !== 200 || code !== '0') {
        throw new RequestError('iLog API 读取订舱详情失败（HTTP ' + reply.status + safeCode(code) + '）。');
      }
      return object(value.data);
    }

    async function readById(token, jobOrderId) {
      const reply = await call('GET', '/bookings/' + encodeURIComponent(jobOrderId), token, null);
      if (rateLimited(reply)) throw new RequestError(RATE_LIMIT_MESSAGE);
      try {
        const value = envelope(reply);
        if (reply.status !== 200 || text(value, 'code', 64) !== '0') return null;
        return isObject(value.data) ? value.data : null;
      } catch (error) {
        if (error instanceof RequestError) return null;
        throw error;
      }
    }

    // Use the second endpoint only for this order. Missing and explicitly empty ports have different meanings.
    async function orderDetail(token, recordNo, jobOrderId, billNo, bookingNo, ports = {}) {
      const matching = data => matchesOrder(data, jobOrderId, billNo, recordNo, bookingNo);
      let info;
      try { info = await readInfo(token, recordNo, false); }
      catch (error) {
        if (!(error instanceof RequestError) || error instanceof RateLimitError || error.code) throw error;
      }
      if (info && !matching(info)) throw new ForeignBooking('iLog 业务编号对应的原单与本票不符，请核对业务编号和作业单编号。');
      if (!info || destinationPorts.some(key => ports[key] && (!has(info, key) || ports[key] === 'KRPUS'))) {
        const other = await readById(token, jobOrderId);
        if (matching(other)) info = info ? withPortCodes(info, other) : other;
      }
      if (!info || !sameField(info, 'bkNo', recordNo) || !sameField(info, 'mblBkNo', bookingNo)) {
        throw new RequestError('iLog 接口未返回同一票完整的业务编号、订舱号和提单号，请核对原单。');
      }
      for (const key of destinationPorts) {
        if (!ports[key] || sameField(info, key, ports[key])) continue;
        const actual = !has(info, key) ? '接口未返回' : text(info, key, 128) || '（空）';
        throw new RequestError('iLog 原单 ' + recordNo + ' 的' + destinationLabel(key) + '为' + actual +
          '，SITC 为 ' + ports[key] + '。请核对原单和接口数据。');
      }
      return info;
    }

    async function namePorts(token, main) {
      const names = new Map();
      for (const [codeKey, nameKey] of [['porCode', 'porName'], ['polCode', 'polName'], ['podCode', 'podName'], ['delCode', 'delName']]) {
        const code = (typeof main[codeKey] === 'string' ? main[codeKey] : '').trim().toUpperCase();
        if (!code) continue;
        if (!names.has(code)) {
          const page = await readPage(token, code, 1, PAGE_SIZE, '/base-data/cities');
          const row = page.items.find(item => isObject(item) && same(String(item.cityCode ?? '').trim(), code) &&
            typeof item.cityName === 'string' && item.cityName.trim());
          names.set(code, row ? row.cityName.trim() : null);
        }
        const name = names.get(code);
        if (name != null) main[nameKey] = name;
      }
      if (main.porName != null) main.receiptLocationName = main.porName;
      if (main.delName != null) main.mblDeliveryLocationName = main.delName;
    }

    async function readWriteResponse(reply, businessType, dryRun) {
      const value = (reply.status === 401 || reply.status === 403) && !reply.body
        ? { code: String(reply.status) } : envelope(reply, true);
      const code = text(value, 'code', 64);
      if (reply.status !== 200 || code !== '0') {
        const action = dryRun ? '预检' : '建单';
        const rejected = isObject(value.data) ? value.data : null;
        const errors = rejected && Array.isArray(rejected.errors) ? rejected.errors : null;
        let message = 'iLog API ' + action + '失败（HTTP ' + reply.status + safeCode(code) + '）' + writeRejection(code, errors);
        const original = plainText(typeof value.message === 'string' ? value.message : '', 120);
        if (original && (ACCESS_DENIED_CODES.has(code) || (!errors?.length && (code === '400' || code === 'ILG_400')))) {
          message += 'iLog 原文：' + original + '。';
        }
        if (dryRun && code === 'ILG_400') message = busanPortHint(errors, original) + message;
        if (!dryRun && definiteRejection(reply.status, code, value)) throw new RejectedWrite(message);
        throw new RequestError(message);
      }
      const data = object(value.data);
      if (data.errors != null && (!Array.isArray(data.errors) || data.errors.length)) throw invalidResponse();
      if (data.dryRun !== dryRun || data.businessType !== businessType || data.importMode !== 'APPEND' ||
        !countEquals(data, 'groupCount', 1) || !countEquals(data, 'siMainCount', 1) || !countEquals(data, 'deletedCount', 0)) {
        throw new RequestError('iLog API 返回的建单核对数量或模式与本票补料不一致。');
      }
      return data;
    }

    async function sameOffice(target, officeId, message) {
      const credentials = await readCredentials(target);
      if (officeId != null && credentials.officeId !== officeId) throw new RequestError(message);
      return credentials;
    }

    return {
      elapsedSeconds,
      accessToken: login,
      async checkAccessToken(token) {
        if (!await stillSignedIn(sessions.get(token))) throw new RequestError(loginChanged);
      },

      async feeBookings(reference) {
        if (!validReference(reference)) throw new RequestError('请输入完整的 iLog 业务编号或提单号。');
        return findMatches(await login('hk', await readCredentials('hk')), reference, { forFees: true });
      },

      async execute(target, reference) {
        requireTarget(target);
        if (reference != null && !validReference(reference)) throw new RequestError('请输入有效的 iLog 查询编号。');
        const credentials = await readCredentials(target);
        const token = await login(target, credentials);
        if (reference == null) {
          await readPage(token, null, 1, 1);
          return { ok: true, target, officeId: credentials.officeId };
        }
        return { ok: true, target, matches: (await findMatches(token, reference)).map(publicMatch) };
      },

      // Read only. Neither fuzzy search hits nor a carrier booking number can identify the source.
      async readBookingSource(target, reference) {
        requireTarget(target);
        if (!validReference(reference)) throw new RequestError('请输入一个完整的 iLog 业务编号或船东提单号。');
        const credentials = await readCredentials(target);
        const token = await login(target, credentials);
        const { matches, totalCount, missingCode } = await findMatches(token, reference, { sourceLookup: true });
        // An empty keyword index may still have an exact bkNo detail. Never treat a
        // fuzzy candidate or a carrier reference as evidence of an iLog booking.
        let direct;
        if (!totalCount) {
          direct = await readInfo(token, reference, false, { allowMissing: true });
          if (direct && sameField(direct, 'bkNo', reference)) matches.push({
            bkNo: text(direct, 'bkNo', 128), jobOrderId: text(direct, 'jobOrderId', 128),
            mblNo: text(direct, 'mblNo', 128), mblBkNo: text(direct, 'mblBkNo', 128)
          });
        }
        if (!matches.length) {
          const message = missingCode === 'ILG_BKG_001' ?
            'iLog API 未找到此单（ILG_BKG_001）。请核对号码。若网页可见，请确认 API 已获原单所属组织授权。' :
            '所选公司未找到该业务编号或船东提单号，请核对号码、公司和读取权限。';
          throw Object.assign(new RequestError(message), { code: 'ILOG_BOOKING_NOT_FOUND' });
        }
        const numbered = matches.filter(match => same(match.bkNo, reference)).length;
        if (matches.length !== 1) {
          throw new RequestError(numbered === matches.length ? '同一业务编号对应多票 iLog 业务，请先核对原单。' :
            numbered ? '该号码既是一票 iLog 业务的业务编号，又是另一票的船东提单号，请先核对原单。' : '同一船东提单号对应多票 iLog 业务，请先核对原单。');
        }
        const [match] = matches;
        const lookupBy = numbered ? 'bkNo' : 'mblNo';
        if (!validReference(match.bkNo) || !validUserCode(match.jobOrderId)) throw incomplete();
        // bkNo may be duplicated in iLog. Verify each reply before reading or merging more data.
        let siteNo = '', bill = lookupBy === 'mblNo' ? reference : match.mblNo, verifiedOffice = false;
        const check = async data => {
          if (!await stillSignedIn(sessions.get(token))) throw new RequestError(loginChanged);
          if (['cpStatus', 'statusname', 'status'].some(key =>
            /^(?:已?(?:取消|作废|撤销|删除)(?:订舱)?|(?:BOOKING[ _-]+)?(?:CANCEL(?:LED|ED)?|VOID(?:ED)?|DELETED))$/i.test(safeText(data, key)))) {
            throw new RequestError('iLog 原单已取消或作废，不能用于订舱。');
          }
          const office = text(data, 'officeId', 128), number = text(data, 'mblBkNo', 128), billNo = text(data, 'mblNo', 128);
          // Found by master B/L: every detail repeats it. Found by 业务编号: a master B/L may still be missing.
          const billDiffers = lookupBy === 'mblNo' ? (data !== match || match.mblNo) && !same(billNo, reference)
            : !!billNo && !!bill && !same(billNo, bill);
          if (!sameField(data, 'jobOrderId', match.jobOrderId) || !sameField(data, 'bkNo', match.bkNo) || billDiffers ||
              (siteNo && number && !same(number, siteNo)) || (office && !same(office, credentials.officeId))) {
            throw new RequestError('iLog 列表、订舱和补料的编号或组织不一致，请核对原单。');
          }
          if (office) verifiedOffice = true;
          if (number) siteNo = number;
          if (billNo && !bill) bill = billNo;
          return data;
        };
        await check(match);
        const booking = await check(direct || await readInfo(token, match.bkNo, false));
        const instructions = await check(await readInfo(token, match.bkNo, true));
        if (sessions.get(token).multi && !verifiedOffice) {
          throw Object.assign(new RequestError('此 API 已获多个组织授权，但原单未返回组织 ID，无法确认归属。请使用对应组织的专用 API。'),
            { code: 'ILOG_BOOKING_OFFICE_UNKNOWN' });
        }
        if (!match.mblNo && bill) match.mblNo = bill;
        return { ok: true, target, officeId: credentials.officeId, lookupBy, match, booking, instructions };
      },

      async lookupReceipt(target, officeId, bookingNo, billNo, receipt = {}) {
        requireTarget(target);
        if (!validReference(bookingNo) || (billNo && !validReference(billNo))) throw new RequestError('请输入有效的 iLog 查询编号。');
        const credentials = await sameOffice(target, officeId, '当前 iLog API 凭证的组织与建单时不同，不能核对此记录。');
        const token = await login(target, credentials);
        const matches = await matchesFor(token, bookingNo, billNo);
        // A keyword search can miss a booking that still opens by its stored iLog references.
        // Confirm those references before an empty list can release the receipt for a new create.
        const { recordNo, jobOrderId } = receipt;
        if (!matches.length && validReference(recordNo) && validUserCode(jobOrderId) && validReference(billNo)) {
          const data = await readById(token, jobOrderId) || await readInfo(token, recordNo, false, { allowMissing: true });
          if (data) {
            if (!matchesOrder(data, jobOrderId, billNo, recordNo, bookingNo) ||
                !sameField(data, 'bkNo', recordNo) || !sameField(data, 'mblBkNo', bookingNo)) {
              throw new RequestError('iLog 原单的编号与本票回执不一致，已保留回执，请核对原单。');
            }
            matches.push({ bkNo: recordNo, jobOrderId, mblNo: billNo, mblBkNo: bookingNo,
              hblNo: safeText(data, 'hblNo'), status: safeText(data, 'statusname') || safeText(data, 'cpStatus') });
          }
        }
        const duplicate = matches.length === 1 && validReference(matches[0].bkNo)
          ? await duplicateNumberMessage(token, matches[0].bkNo, matches[0].jobOrderId) : null;
        return { matches, duplicate };
      },

      async prepareWrite(target, operatorCode, sales, businessType, bookingNo, billNo, booking, create) {
        requireTarget(target);
        sales = sales || '';
        if (!validUserCode(operatorCode) || (sales && !validSales(sales)) || !BUSINESS_TYPES.has(businessType)) {
          throw new RequestError('请填写有效的 iLog 操作用户、销售用户和业务类型。');
        }
        if (!validReference(bookingNo) || !validReference(billNo) || same(bookingNo, billNo)) {
          throw new RequestError('iLog API 建单需要 SITC 订舱号与独立的船东提单号。');
        }
        const profile = create ? await readWriteProfile(target) : null;
        if (create && (!profile || profile.operator !== operatorCode || profile.businessType !== businessType)) {
          throw new RequestError(MISSING_WRITE_PROFILE);
        }
        const thai = target === 'th';
        const expected = bookingCounts(booking, thai);
        const main = { ...booking.siMain };
        if (thai) {
          if (has(main, 'hblNo') && !sameField(main, 'hblNo', billNo)) throw new RequestError('货代提单号与本票船东提单号不一致，请先核对补料。');
          main.hblNo = billNo;
        }
        const principal = readPrincipal(booking);
        const customerCode = text(principal, 'partnerCode', 128);
        const customerId = text(principal, 'partnerId', 128);
        const credentials = await readCredentials(target);
        if (create && profile.officeId !== credentials.officeId) throw new RequestError(MISSING_WRITE_PROFILE);
        const token = await login(target, credentials, true);
        if ((await findMatches(token, bookingNo)).length !== 0 || (await findMatches(token, billNo)).length !== 0) {
          throw new RequestError('iLog API 已找到相同订舱号或船东提单号，请先核对原单。');
        }
        await namePorts(token, main);
        const payload = { V_TYPE: 'NEW', V_USR_ID: operatorCode, operator: operatorCode, officeId: credentials.officeId,
          businessType, BOOKINGS: [{ ...booking, siMain: main }], dryRun: true };
        if (sales) payload.sales = sales;
        const dryRun = await call('POST', CREATE_PATH, token, JSON.stringify(payload));
        const checked = await readWriteResponse(dryRun, businessType, true);
        const dryRunCounts = readChildCounts(checked, expected, true);
        payload.dryRun = false;
        return { officeId: credentials.officeId, token, businessType, customerId, customerCode, counts: expected, dryRunCounts, thai,
          createBody: create ? JSON.stringify(payload) : null };
      },

      async create(write) {
        if (write.createBody == null) throw invalidResponse();
        const window = Math.min(REQUEST_TIMEOUT_MS, TIMEOUT_MS - elapsed() - CREATE_CHECK_RESERVE_MS);
        if (window < MIN_CREATE_MS) {
          throw new RejectedWrite('建单前的登录、查重和预检已用 ' + elapsedSeconds() +
            ' 秒，剩余时间不足以安全建单，未发送建单请求（iLog 没有新增）。请稍后重试。');
        }
        const reply = await call('POST', CREATE_PATH, write.token, write.createBody, window);
        const data = await readWriteResponse(reply, write.businessType, false);
        const bookings = data.bookings, ids = data.jobOrderIds;
        if (!Array.isArray(bookings) || bookings.length !== 1 || !Array.isArray(ids) || ids.length !== 1) throw invalidResponse();
        const record = object(bookings[0]);
        const bookingNo = text(record, 'bkNo', 64);
        const jobOrderId = text(record, 'jobOrderId', 128);
        if (!validReference(bookingNo) || !validUserCode(jobOrderId) || ids[0] !== jobOrderId ||
          !countEquals(record, 'groupNo', 1) || record.generated !== true || record.siMainAction !== 'INSERT') throw invalidResponse();
        const created = { bookingNo, jobOrderId, countsVerified: false };
        try { readChildCounts(data, write.counts, false); created.countsVerified = true; }
        catch (error) { if (!(error instanceof RequestError)) throw error; }
        return created;
      },

      async checkAfterCreate(write, bookingNo, billNo) {
        const matches = await matchesFor(write.token, bookingNo, billNo);
        const duplicate = matches.length === 1 && validReference(matches[0].bkNo)
          ? await duplicateNumberMessage(write.token, matches[0].bkNo, matches[0].jobOrderId) : null;
        return { matches, duplicate };
      },

      async verifyCreated(write, created, original) {
        const message = 'iLog API 未能核实新建单号与本票补料一致。';
        const data = await orderDetail(write.token, created.bookingNo, created.jobOrderId, original.mblNo, original.mblBkNo, original);
        if (!sameField(data, 'bkNo', created.bookingNo) || !sameField(data, 'jobOrderId', created.jobOrderId) ||
          !sameField(data, 'businessType', write.businessType)) throw new RequestError(message);
        for (const name of ['mblBkNo', 'mblNo', 'polCode', 'podCode', 'vessName', 'voyNo']) {
          const expected = text(original, name, 128);
          if (!expected || !sameField(data, name, expected)) throw new RequestError(message);
        }
        if (write.thai && !sameField(data, 'hblNo', text(original, 'mblNo', 128))) {
          throw new HouseBillMismatch('iLog 已返回本票的 SITC 编号，但货代提单号回读与本票不一致，请核对原单。');
        }
        const date = bookingDate(original);
        if (!date || date !== bookingDate(data)) throw new RequestError(message);
        const customer = object(data.customer);
        const customerId = text(customer, 'partnerId', 128), customerCode = text(customer, 'partnerCode', 128);
        const sentCustomer = !!write.customerId || !!write.customerCode;
        if ((sentCustomer && !customerId && !customerCode) ||
          (customerId && write.customerId && !same(customerId, write.customerId)) ||
          (customerCode && write.customerCode && !same(customerCode, write.customerCode))) throw new RequestError(message);
      },

      async readOrder(target, job, recordNo, jobOrderId) {
        requireTarget(target);
        const credentials = await sameOffice(target, job.officeId, '请恢复原组织的 iLog 连接。');
        return orderDetail(await login(target, credentials), recordNo, jobOrderId, job.masterBlNo, job.bookingNo, job.ports || {});
      },

      async readBookingInfo(target, officeId, bookingNo, shippingInstructions) {
        requireTarget(target);
        if (!validReference(bookingNo)) throw new RequestError('请输入有效的 iLog 查询编号。');
        const credentials = await sameOffice(target, officeId, '当前 iLog API 凭证的组织与建单时不同，不能读取此记录。');
        return readInfo(await login(target, credentials), bookingNo, shippingInstructions);
      },

      async findCustomers(target, keyword) {
        requireTarget(target);
        if (!validCustomerKeyword(keyword)) throw new RequestError('请输入委托人的 SAP 编码、简称或名称（不超过 64 个字符）。');
        const token = await login(target, await readCredentials(target));
        const customers = [];
        const seen = new Set();
        let totalCount = -1;
        for (let pageNo = 1; pageNo <= CUSTOMER_PAGES; pageNo++) {
          const page = await readPage(token, keyword, pageNo, PAGE_SIZE, CUSTOMERS_PATH);
          if (totalCount >= 0 && page.totalCount !== totalCount) throw incomplete();
          totalCount = page.totalCount;
          for (const item of page.items) {
            const row = object(item);
            const custId = text(row, 'custId', 128);
            if (!validUserCode(custId) || seen.has(custId.toLowerCase())) throw incomplete();
            seen.add(custId.toLowerCase());
            customers.push({ custId, sapCode: text(row, 'sapCode', 128), custName: text(row, 'custName', 256),
              custNameNative: text(row, 'custNameNative', 256) });
          }
          if (seen.size > totalCount || page.hasMore !== (seen.size < totalCount)) throw incomplete();
          if (!page.hasMore) return { ok: true, target, keyword, customers, totalCount, complete: true };
        }
        return { ok: true, target, keyword, customers, totalCount, complete: false };
      },

      async readBack(target, officeId, billNo, jobOrderId, bookingNo, siteBookingNo, requiredPorts = []) {
        requireTarget(target);
        if (!validReference(billNo) || !validUserCode(jobOrderId)) throw new RequestError('请输入有效的 iLog 查询编号。');
        const credentials = await sameOffice(target, officeId, '当前 iLog API 凭证的组织与建单时不同，不能核对此记录。');
        const token = await login(target, credentials);
        const matching = data => matchesOrder(data, jobOrderId, billNo, bookingNo, siteBookingNo);
        let detail = await readById(token, jobOrderId);
        if (matching(detail)) {
          const needsParties = !ROLES.some(role => isObject(detail[role]));
          if (validReference(bookingNo) && (needsParties || requiredPorts.length || destinationPorts.some(key => !has(detail, key)))) {
            let info;
            try {
              info = await readInfo(token, bookingNo, false);
            } catch (error) {
              if (error instanceof RateLimitError || !(error instanceof RequestError)) throw error;
            }
            if (matchesOrder(info, jobOrderId, billNo, bookingNo, siteBookingNo || safeText(detail, 'mblBkNo'))) {
              return detailReadback(needsParties ? withPortCodes(info, detail) : withPortCodes(detail, info));
            }
          }
          return detailReadback(detail);
        }
        let note = '业务编号重号或无业务编号，iLog API 无法按编号读取收发通、货物和箱明细';
        if (validReference(bookingNo)) {
          note = 'iLog API 未返回与本票作业单编号及船东提单号一致的明细';
          try {
            detail = await readInfo(token, bookingNo, false);
            if (matching(detail)) return detailReadback(detail);
          } catch (error) {
            if (error instanceof RateLimitError || !(error instanceof RequestError)) throw error;
            note = 'iLog API 明细未读到：' + error.message;
          }
        }
        let row = null;
        for (let pageNo = 1; pageNo <= MAX_PAGES && !row; pageNo++) {
          const page = await readPage(token, billNo, pageNo, PAGE_SIZE);
          for (const value of page.items) {
            const candidate = object(value);
            if (matching(candidate)) row = candidate;
          }
          if (!page.hasMore) break;
        }
        if (!row) throw new RequestError('iLog 按船东提单号 ' + billNo + ' 查不到作业单 ' + jobOrderId + '，无法回读核对。');
        const values = {};
        putBookingReadbackValues(values, row);
        return { values, detail: false, detailNote: note };
      },

      async prepareSubmit(target, officeId) {
        requireTarget(target);
        const credentials = await sameOffice(target, officeId, '当前 iLog API 凭证的组织与建单时不同，不能提交此票补料。');
        return { token: await login(target, credentials, true) };
      },

      async readSubmitTarget(session, bookingNo, jobOrderId, billNo, requiredPorts, siteBookingNo) {
        let data = await readInfo(session.token, bookingNo, false);
        const foreign = foreignBookingMessage(data, bookingNo, jobOrderId, billNo);
        if (foreign || !jobOrderId || !billNo) throw new RequestError((foreign ?? '此记录缺少作业单编号或船东提单号。') + '补料未提交。');
        if (!matchesOrder(data, jobOrderId, billNo, bookingNo, siteBookingNo)) {
          throw new RequestError('iLog 业务编号或 SITC 订舱号与本票不一致，补料未提交。');
        }
        if (requiredPorts?.length) {
          const byId = await readById(session.token, jobOrderId);
          if (matchesOrder(byId, jobOrderId, billNo, bookingNo, siteBookingNo || safeText(data, 'mblBkNo'))) {
            data = withPortCodes(data, byId);
          }
        }
        checkBusanCodes(data, requiredPorts);
        return instructionValues(data);
      },

      async readSubmittedDifferences(session, bookingNo, instructions) {
        return instructionDifferences(instructionValues(instructions), instructionValues(await readInfo(session.token, bookingNo, false)));
      },

      async submit(session, bookingNo, jobOrderId, instructions) {
        if (!session || !validReference(bookingNo) || !validUserCode(jobOrderId) || !instructions) {
          throw new RequestError('此记录缺少有效的 iLog 业务编号或作业单编号，不能提交补料。');
        }
        const reply = await call('POST', SUBMIT_PATH, session.token, JSON.stringify({ bkNo: bookingNo, ...instructions }));
        const status = String(reply.status);
        if (reply.status === 429 && !reply.body) throw new RejectedWrite('iLog API 请求过于频繁，补料未提交，请稍后再试。');
        if ((reply.status === 401 || reply.status === 403) && !reply.body) {
          throw new RejectedWrite('iLog API 拒绝提交补料（HTTP ' + status + '），请确认此 API 账号有提交补料的权限。补料未提交。');
        }
        let value, code;
        try {
          value = object(JSON.parse(reply.body));
          code = text(value, 'code', 64);
        } catch { throw new UncertainSubmit(SubmitUnknownMessage); }
        if (reply.status !== 200 || code !== '0') {
          if (!definiteRejection(reply.status, code, value, true)) throw new UncertainSubmit(SubmitUnknownMessage);
          const detail = plainText(typeof value.message === 'string' ? value.message : '', 160);
          const reason = value.data?.errors?.length ? fieldErrors(value.data.errors) : detail ? '：' + detail + '。' : '。';
          throw new RejectedWrite('iLog 拒绝提交补料（HTTP ' + status + safeCode(code) + '）' + reason +
            '补料未提交，请核对后再试。');
        }
        const mismatch = 'iLog 返回的提交结果与本票不一致（作业单编号或状态不符）。请到 iLog 核对本票补料是否已提交，避免重复提交。';
        try {
          const data = object(value.data);
          if (data.errors != null && (!Array.isArray(data.errors) || data.errors.length)) throw new UncertainSubmit(SubmitUnknownMessage);
          if (!sameField(data, 'jobOrderId', jobOrderId) || !same(text(data, 'status', 64), 'SUBMITTED')) throw new UncertainSubmit(mismatch);
        } catch (error) {
          if (error instanceof UncertainSubmit) throw error;
          throw new UncertainSubmit(mismatch);
        }
      },

      // 设置 → iLog API: signs in with the client ID and secret, takes the office from the login, checks booking reads and
      // whether the token carries booking:write. Nothing is stored here; the caller stores the result.
      async configure(target, clientId, clientSecret, operatorCode, businessType, sales, saved) {
        requireTarget(target);
        operatorCode = (operatorCode || '').trim();
        businessType = (businessType || '').trim().toUpperCase();
        sales = (sales || '').trim();
        clientId = (clientId || '').trim();
        if (!validUserCode(operatorCode)) throw new RequestError('请填写有效的操作员（iLog 用户代码）。');
        if (!BUSINESS_TYPES.has(businessType)) throw new RequestError('请选择有效的业务类型。');
        if (sales && !validUserCode(sales)) throw new RequestError('业务员应为 iLog 用户代码。');
        let credentials;
        if (!clientSecret) {
          if (!saved) throw new RequestError('请填写 clientId 和 clientSecret。');
          if (clientId && clientId !== saved.clientId) throw new RequestError('更换 clientId 时请同时填写 clientSecret。');
          credentials = { ...saved };
        } else if (!clientId || clientId.length > 512 || control.test(clientId)) {
          throw new RequestError('请填写有效的 clientId。');
        } else if (clientSecret.length > 4096 || control.test(clientSecret)) {
          throw new RequestError('clientSecret 格式无效。');
        } else {
          credentials = { clientId, clientSecret };
        }
        const { token, officeId, canWrite } = await authenticate(target, {
          ...credentials, operator: operatorCode, account: options.account, officeId: saved?.clientId === credentials.clientId ? saved.officeId : undefined
        }, true);
        await readPage(token, null, 1, 1);
        return { credentials: { clientId: credentials.clientId, clientSecret: credentials.clientSecret, officeId },
          profile: { officeId, operator: operatorCode, businessType, ...(sales ? { sales } : {}) }, canWrite };
      }
    };
  }

  function putBookingReadbackValues(values, data) {
    for (const key of 'vessName voyNo voyEtd voyEta porCode polCode polName podName ctnTotal bkNo mblNo mblBkNo'.split(' ')) {
      putValue(values, key, field(data, key));
    }
    // Preserve explicitly empty fields, but leave omitted fields absent for the comparison.
    for (const key of destinationPorts) if (has(data, key)) values[key] = text(data, key, 128);
    if (has(data, 'hblNo')) values.hblNo = safeText(data, 'hblNo');
    putValue(values, 'receiptLocationName', field(data, 'porName'));
    putValue(values, 'receiptLocationName', field(data, 'receiptLocationName'));
    putValue(values, 'mblDeliveryLocationName', field(data, 'delName'));
    putValue(values, 'mblDeliveryLocationName', field(data, 'mblDeliveryLocationName'));
  }

  function detailReadback(data) {
    const values = {};
    putBookingReadbackValues(values, data);
    Object.assign(values, instructionValues(data));
    const customer = field(data, 'customer');
    if (isObject(customer)) {
      putValue(values, 'customer.partnerName', customer.partnerName);
      putValue(values, 'customer.partnerId', customer.partnerId);
    }
    for (const role of ROLES) {
      const partner = field(data, role);
      if (isObject(partner)) putValue(values, role + '.partnerName', partner.partnerDesc);
    }
    const containers = field(data, 'containers');
    if (Array.isArray(containers)) {
      values.containerCount = String(containers.length);
      values.containerNumbers = containers.map(box => {
        const number = safeText(isObject(box) ? box : null, 'containerNo').toUpperCase();
        return number || '（空箱号）';
      }).join('+');
    }
    const quoted = field(data, 'qtContainers');
    if (Array.isArray(quoted)) {
      for (const box of quoted) {
        const type = isObject(box) ? safeText(box, 'containerSizeType').toUpperCase() : '';
        if (type) putValue(values, 'qt[' + type + ']', box.quantity);
      }
    }
    return { values, detail: true, detailNote: null };
  }

  // The receipt fields of a match, as the workbench shows them (the house bill stays internal).
  function publicMatch(match) {
    const { hblNo, ...rest } = match;
    return rest;
  }

  const api = {
    BASE_URL, BUSINESS_TYPES, TARGETS, SubmitUnknownMessage, createClient, clearLogin, send, readInstructions, instructionValues, instructionDifferences,
    foreignBookingMessage, checkBusanCodes, publicMatch, validReference, validUserCode, bookingCounts,
    RequestError, RequestTimeout, RateLimitError, RejectedWrite, DuplicateNumber, ForeignBooking, HouseBillMismatch, UncertainSubmit
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.ShipmentIlogApiClient = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
