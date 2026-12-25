const endpoint = 'https://ebusiness.sitcline.com/api/ebusiness/autocomplete/queryListPort';
const pageSize = 10;
const codePattern = /^[A-Z]{2}[A-Z0-9]{3}$/;
const termPattern = /^[\p{L}\p{M}\p{N} .·'’()/,&-]+$/u;

function requestError(status, message) {
  return Object.assign(new Error(message), { status });
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// SITC's port list hardly changes, so an answer serves everyone for twelve hours.
const keepFor = 12 * 3600000;
const answered = new WeakMap();

export async function searchSitcPorts(term, { requestProvider = fetch } = {}) {
  const keyword = text(term).normalize('NFKC').replace(/\s+/gu, ' ');
  if (!keyword || keyword.length > 64 || !termPattern.test(keyword)) {
    throw requestError(400, '请输入有效的港口名称或港口代码。');
  }
  if (!answered.has(requestProvider)) answered.set(requestProvider, new Map());
  const answers = answered.get(requestProvider), key = keyword.toUpperCase();
  const ready = answers.get(key);
  if (ready && Date.now() - ready.at < keepFor) return ready.result;
  const answer = { at: Date.now(), result: requestPorts(keyword, requestProvider) };
  answers.set(key, answer);
  if (answers.size > 500) answers.delete(answers.keys().next().value);
  try {
    return await answer.result;
  } catch (error) {
    if (answers.get(key) === answer) answers.delete(key);
    throw error;
  }
}

async function requestPorts(keyword, requestProvider) {
  const url = new URL(endpoint);
  url.searchParams.set('currentPage', '1');
  url.searchParams.set('pageSize', String(pageSize));
  for (const field of ['portCode', 'portName', 'portNameCn']) {
    url.searchParams.set(field, '%' + keyword + '%');
  }

  let payload;
  try {
    const response = await requestProvider(url, {
      credentials: 'omit',
      cache: 'no-store',
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) payload = await response.json();
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw requestError(504, 'SITC 港口目录查询超时，请重试。');
    }
  }

  const { records, totalRecord } = payload?.data ?? {};
  if (payload?.success !== true || !Array.isArray(records)
    || !Number.isSafeInteger(totalRecord) || totalRecord < records.length) {
    throw requestError(502, '暂时无法读取 SITC 港口目录。');
  }

  const ports = new Map();
  for (const record of records.slice(0, pageSize)) {
    const code = text(record?.portCode);
    const name = text(record?.portName);
    if (!codePattern.test(code) || !name || ports.has(code)) continue;
    const country = text(record.countryCode);
    ports.set(code, {
      country: /^[A-Z]{2}$/.test(country) ? country : code.slice(0, 2),
      code,
      name: name.slice(0, 160),
      localName: text(record.portNameCn).slice(0, 160),
    });
  }
  return { total: totalRecord, ports: [...ports.values()] };
}
