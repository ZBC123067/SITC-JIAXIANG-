import { createHash } from 'node:crypto';
import { ilogRegions } from '../assets/ilog-connection-fields.js';
import IlogApi from './vendor/ilog-api-client.cjs';

const responseLimit = 512 * 1024;
export class IlogWritebackError extends Error {
  constructor(status, message, code) {
    super(message);
    this.name = 'IlogWritebackError';
    this.status = status;
    this.code = code;
  }
}

export function receiveWith(fetcher) {
  return async ({ url, method, token, body, timeout }) => {
    const headers = { Accept: 'application/json' };
    if (body != null) headers['Content-Type'] = 'application/json';
    if (token != null) headers.Authorization = `Bearer ${token}`;
    const signal = AbortSignal.timeout(timeout);
    try {
      const response = await fetcher(url, {
        method, headers, body: body ?? undefined, signal, credentials: 'omit', redirect: 'error', cache: 'no-store',
      });
      const reply = { status: response.status, body: null, retryAfter: response.headers?.get('retry-after') };
      const reader = response.body?.getReader();
      if (!reader) return reply;
      if (![200, 400, 401, 403, 404, 429].includes(response.status)) {
        void reader.cancel().catch(() => {});
        return reply;
      }
      const decoder = new TextDecoder('utf-8', { fatal: response.status !== 429 });
      let buffered = '', bytes = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return { ...reply, body: buffered + decoder.decode() };
        bytes += value.byteLength;
        if (bytes > responseLimit) {
          void reader.cancel().catch(() => {});
          if (response.status === 429) return reply;
          throw new IlogApi.RequestError('iLog API 响应超过大小限制。');
        }
        buffered += decoder.decode(value, { stream: true });
      }
    } catch (error) {
      if (signal.aborted) throw new IlogApi.RequestTimeout('iLog API 请求超时。');
      throw error;
    }
  };
}

export function mapProviderError(error) {
  if (error.code === 'ILOG_LOGIN_RATE_LIMIT') {
    return Object.assign(new IlogWritebackError(429, error.message, error.code), {
      retryAfterMs: error.retryAfterMs, loginQuota: Boolean(error.loginQuota),
    });
  }
  if (error instanceof IlogApi.RequestError) return new IlogWritebackError(409, error.message, error.code);
  return error;
}

export async function loadConnection(store, region, preview = false) {
  if (!ilogRegions.includes(region)) throw new IlogWritebackError(400, '请选择 iLog 目标组织。');
  const credentials = await store.getCredentials(region);
  if (!credentials?.enabled) throw new IlogWritebackError(409, '请先在「系统设置」启用所选组织的 iLog 连接。');
  if (!preview && credentials.account && credentials.verification !== 'verified') {
    throw new IlogWritebackError(409, '请先在「系统设置」重新核验所选组织的 iLog 账号。');
  }
  return { ...credentials, region };
}

export function makeIlogClient({ credentials, store, requestProvider, loginScope, cachedOnly }) {
  return IlogApi.createClient({
    send: receiveWith(requestProvider), isolateOffice: true, loginScope, cachedOnly,
    async credentials() {
      const current = await loadConnection(store, credentials.region);
      if (current.revision !== credentials.revision || current.officeId !== credentials.officeId) {
        throw new IlogWritebackError(409, 'iLog 连接已变更，请重新核对写入账号。', 'CONNECTION_CHANGED');
      }
      return current;
    },
    writeProfile: () => credentials,
  });
}

// The site session has already passed Supabase /user and is_admin. Use only its digest as a cache key.
// Never share a provider token with a second login, even if the two users have the same company API key.
export function createIlogSessions(loginVault) {
  const sessions = new Map();
  function keyFor(accountId, authorization) {
    let sessionId = authorization;
    try {
      const claims = JSON.parse(Buffer.from(authorization.split('.')[1], 'base64url'));
      if (typeof claims.session_id === 'string' && claims.session_id) sessionId = claims.session_id;
    } catch { /* opaque access token */ }
    return createHash('sha256').update(JSON.stringify([accountId, sessionId])).digest('hex');
  }
  function remove(key) {
    const entry = sessions.get(key);
    if (entry) entry.scope.revoked = true;
    sessions.delete(key);
    return entry?.scope;
  }
  return {
    get(accountId, authorization) {
      const key = keyFor(accountId, authorization);
      const now = Date.now();
      for (const [id, entry] of sessions) if (entry.expires <= now) remove(id);
      const scope = sessions.get(key)?.scope ?? { vault: loginVault?.(key) };
      sessions.delete(key);
      if (sessions.size >= 512) remove(sessions.keys().next().value);
      sessions.set(key, { scope, expires: now + 24 * 60 * 60 * 1000 });
      return scope;
    },
    clear(accountId, authorization) {
      const key = keyFor(accountId, authorization);
      const scope = remove(key) ?? { vault: loginVault?.(key) };
      return IlogApi.clearLogin(scope);
    },
  };
}

