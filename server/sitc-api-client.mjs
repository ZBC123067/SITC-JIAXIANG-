// Calls the endpoints that SITC's own e-booking page uses, over HTTP and for one account that its holder signed in.
// The endpoints and their replies follow the public scripts of ebusiness.sitcline.com. Signing in stays on SITC's page.
export const sitcOrigin = 'https://ebusiness.sitcline.com';
const responseLimit = 12 * 1024 * 1024;
const readTimeout = 30000;
// As many requests at a time as a browser would send to one site.
const lanes = 6;
const notEndpoint = 'Not a SITC e-booking endpoint.';

const messages = {
  login: 'SITC 登录已失效，请重新登录后再试。',
  verification: 'SITC 要求完成人工验证，请在 SITC 官网登录同一账号，完成滑块验证后重试。',
  busy: 'SITC 提示请求过于频繁，请稍后再试。',
  unavailable: '暂时无法连接 SITC，请稍后重试。',
  failing: 'SITC 官网服务暂时异常，请稍后重试。',
  timeout: 'SITC 响应超时，请稍后重试。',
  unreadable: 'SITC 返回的内容无法识别，请稍后重试。',
};

// kind says what SITC reported. 'unavailable' alone means that its answer is unknown, unless unsent says nothing reached it.
export class SitcApiError extends Error {
  constructor(kind, message, status = 0) {
    super(message || messages[kind] || messages.unavailable);
    this.name = 'SitcApiError';
    this.kind = kind;
    this.status = status;
    this.unsent = false;
  }
}

const connectErrors = new Set(['UND_ERR_CONNECT_TIMEOUT', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH']);
const neverSent = error => [error?.cause, ...(error?.cause?.errors || [])]
  .some(cause => connectErrors.has(cause?.code) || cause?.syscall === 'connect');

// SITC shows its own messages as HTML and hides the Java class in front of them.
export function siteText(value, limit = 600) {
  const lines = (Array.isArray(value) ? value : [value]).filter(item => item != null).map(item => String(item)
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/?[a-z][^>]*>/gi, ' ')
    .replace(/^\s*(?:[a-zA-Z0-9_.]+(?:Exception|Error):\s*)+/, '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').replace(/[^\S\n]+/g, ' ').replace(/ ?\n[\s]*/g, '\n').trim());
  return lines.filter(Boolean).join('；').slice(0, limit);
}

function refusal(payload, fallback) {
  const text = siteText(payload?.errorMessages);
  if (text.includes('乐观锁')) return 'SITC 数据已被更新，请重新打开本票核对。';
  return text || fallback;
}

async function readPayload(response) {
  const reader = response.body?.getReader();
  if (!reader) return undefined;
  const decoder = new TextDecoder();
  let text = '', bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > responseLimit) {
      void reader.cancel().catch(() => {});
      throw new SitcApiError('unavailable', messages.unreadable, response.status);
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    return JSON.parse(text + decoder.decode());
  } catch {
    return undefined;
  }
}

// SITC reports an expired sign-in with HTTP 200 and errorCode 10000, and asks for its slider with code 429.
function failure(ok, status, reply) {
  if (status === 401 || String(reply?.errorCode) === '10000') return new SitcApiError('login', '', status);
  if (String(reply?.code) === '429') return new SitcApiError('verification', '', status);
  if (status === 429) return new SitcApiError('busy', '', status);
  if (!reply) return new SitcApiError('unavailable', ok ? messages.unreadable : messages.unavailable, status);
  if (ok && reply.success !== false) return undefined;
  const text = refusal(reply, '');
  // SITC's gateway answers for a service behind it that broke down or was too slow. That service may still have done the work.
  if (text.includes('远端服务调用异常')) return new SitcApiError('unavailable', messages.failing, status);
  const known = reply.success === false || Boolean(text);
  const error = new SitcApiError(known ? 'refused' : 'unavailable',
    text || (known ? 'SITC 未接受本次请求。' : messages.unavailable), status);
  if (reply.errorCode !== undefined) error.errorCode = reply.errorCode;
  return error;
}

function endpoint(path, query) {
  const url = new URL(`${sitcOrigin}/api${path}`);
  if (url.origin !== sitcOrigin || !/^\/api\/[a-z]/.test(url.pathname)) throw new TypeError(notEndpoint);
  for (const [key, value] of Object.entries(query || {})) {
    for (const item of Array.isArray(value) ? value : [value]) if (item !== undefined) url.searchParams.append(key, item ?? '');
  }
  return url;
}

// session: { token() → string, cookies() → Cookie header, store(setCookieHeaders), refuse(token) }
export function createSitcClient({ requestProvider = fetch, session } = {}) {
  const waiting = [];
  let active = 0;
  async function inTurn(action) {
    if (active >= lanes) await new Promise(resolve => waiting.push(resolve));
    else active += 1;
    try {
      return await action();
    } finally {
      // A free lane passes straight to the next request in line.
      if (waiting.length) waiting.shift()();
      else active -= 1;
    }
  }

  // One request exactly as given. The caller decides what an unanswered request means.
  async function raw(url, { method = 'GET', headers = {}, body, signal, timeout = readTimeout } = {}) {
    const target = new URL(url, sitcOrigin);
    if (target.origin !== sitcOrigin || target.username || target.password || !target.pathname.startsWith('/api/')) {
      throw new TypeError(notEndpoint);
    }
    const cookies = session?.cookies?.();
    const response = await requestProvider(target.href, {
      method, body, credentials: 'omit', redirect: 'error', cache: 'no-store',
      headers: { ...headers, ...(cookies ? { Cookie: cookies } : {}) },
      signal: signal || AbortSignal.timeout(timeout),
    });
    session?.store?.(response.headers?.getSetCookie?.() || []);
    return response;
  }

  // What SITC answered, already sorted by meaning. error is set for anything but a positive reply. Only a request whose
  // connection never opened is tried a second time; anything SITC may have received is sent once.
  async function exchange(url, options, retried = false) {
    let response, payload;
    try {
      await inTurn(async () => {
        response = await raw(url, options);
        payload = await readPayload(response);
      });
    } catch (error) {
      if (error instanceof TypeError && error.message === notEndpoint) throw error;
      if (error instanceof SitcApiError) return { ok: false, status: error.status, error };
      const unsent = neverSent(error);
      if (unsent && !retried) return exchange(url, options, true);
      const late = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      const failed = new SitcApiError('unavailable', late ? messages.timeout : messages.unavailable);
      failed.unsent = unsent;
      return { ok: false, status: 0, error: failed };
    }
    const { ok, status } = response;
    const reply = payload && typeof payload === 'object' ? payload : undefined, error = failure(ok, status, reply);
    if (error?.kind === 'login') session?.refuse?.(options?.headers?.Authorization);
    return { ok, status, reply, error };
  }

  async function request(path, { method = 'GET', query, body, form, timeout } = {}) {
    const token = session?.token?.();
    if (!token) {
      const error = new SitcApiError('login');
      error.unsent = true;
      throw error;
    }
    const headers = { Accept: 'application/json', Authorization: token,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) };
    const { reply, error } = await exchange(endpoint(path, query), { method, headers, timeout,
      body: form ?? (body === undefined ? undefined : JSON.stringify(body)) });
    if (error) throw error;
    return reply;
  }

  const data = async (path, options) => (await request(path, options)).data;

  // The user that SITC itself reports for this token. SITC's booking form reads accountNo from it.
  async function sessionUser() {
    const reply = await request('/sitceb-authentication/system/security/getSessionAttrsAndNoPermits',
      { query: { pageUrl: '/index.html', t: Date.now() } });
    const user = (reply.sessionAttrs || reply.data?.sessionAttrs)?.loginUser;
    if (user === null) throw new SitcApiError('login');
    if (!user || typeof user !== 'object') throw new SitcApiError('unavailable', '暂时无法向 SITC 核实当前登录账号，请稍后重试。');
    return user;
  }

  // SITC answers with the code lists themselves here, without the success and data around its other replies.
  async function dictionaries(types) {
    const reply = await request('/sitceb-system-service/dict/getMultiDictCode', { query: { codeTypes: types.join(',') } });
    return reply.data || reply;
  }

  async function upload(file) {
    const form = new FormData();
    form.append('file', new Blob([file.bytes], { type: file.type || 'application/octet-stream' }), file.name);
    form.append('bucket', 'commerce');
    const reply = await request('/sitceb-system-service/file/uploadFile', { method: 'POST', form, timeout: 120000 });
    if (!reply.code || reply.fileId === undefined || reply.fileId === null || reply.fileId === '') {
      throw new SitcApiError('refused', refusal(reply, 'SITC 未确认文件上传。'));
    }
    return { fileId: reply.fileId, fileName: String(reply.fileName || file.name) };
  }

  return { exchange, request, data, sessionUser, dictionaries, upload };
}
