import { createHash, randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';

// SITC-JIAXIANG customers sign in with their SITC ebusiness account and password.
// A sign-in runs on the SITC official site in a fresh browser profile of its own, so an attempt never sees
// another customer's saved SITC sign-in. Only after SITC reports that same account as signed in does the
// customer get a site session, and that SITC account becomes the customer's one bound account.

export const sessionCookie = 'sitc_site_session';
export const attemptCookie = 'sitc_login_attempt';
const loginPattern = /^[A-Z0-9][A-Z0-9._@-]{1,63}$/;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const tokenHash = token => createHash('sha256').update(token).digest('hex');

export class EbookingAuthError extends Error {
  constructor(status, message, code, errors) {
    super(message);
    this.status = status;
    this.code = code;
    this.errors = errors;
  }
}

export const ownerFor = loginId => `sitc:${loginId}`;

export function validateSignIn(input) {
  const loginId = typeof input?.loginId === 'string' ? input.loginId.trim().toUpperCase() : '';
  const password = input?.password;
  const errors = {};
  if (!loginId) errors.loginId = '请填写 SITC 账户。';
  else if (!loginPattern.test(loginId)) errors.loginId = 'SITC 账户为 2–64 位字母、数字或 . _ @ -，与官网登录账户一致。';
  if (typeof password !== 'string' || !password) errors.password = '请填写密码。';
  else if (password.length > 128 || /[\x00-\x1f\x7f]/.test(password)) errors.password = '密码不超过 128 个字符。';
  if (Object.keys(errors).length) throw new EbookingAuthError(422, '请修正标记的字段。', 'invalid-sign-in', errors);
  if (input.remember !== undefined && typeof input.remember !== 'boolean') {
    throw new EbookingAuthError(422, '请选择是否记住登录。', 'invalid-sign-in');
  }
  return { loginId, password, remember: input.remember ?? true };
}

export function readCookie(request, name) {
  for (const part of String(request.headers.cookie || '').split(/;\s*/)) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index) === name) {
      const value = part.slice(index + 1);
      return tokenPattern.test(value) ? value : undefined;
    }
  }
  return undefined;
}

export function cookieHeader(name, value, maxAgeSeconds) {
  const scope = `${name}=${value || ''}; Path=/api/ebooking; HttpOnly; SameSite=Strict`;
  if (!value) return `${scope}; Max-Age=0`;
  return maxAgeSeconds === undefined ? scope : `${scope}; Max-Age=${maxAgeSeconds}`;
}

export function createEbookingAuth({ dataDir, createBrowser, sessionStore, sessionLifetime = 12 * 60 * 60 * 1000,
  attemptLifetime = 15 * 60 * 1000, maxAttempts = 4, now = Date.now } = {}) {
  if (!dataDir || typeof createBrowser !== 'function' || !sessionStore) {
    throw new TypeError('Customer sign-in needs a data directory, browser factory and site session store.');
  }
  const attempts = new Map();
  const token = () => randomBytes(32).toString('base64url');

  async function endAttempt(id) {
    const attempt = attempts.get(id);
    if (!attempt) return;
    attempts.delete(id);
    await attempt.browser.close?.().catch(() => {});
    await rm(attempt.dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }

  function sweep() {
    const time = now();
    for (const [id, attempt] of attempts) if (attempt.expires <= time) endAttempt(id);
  }

  function expiredSignIn() {
    return new EbookingAuthError(409, '登录已超时，请重新输入 SITC 账户和密码。', 'sign-in-expired');
  }

  return {
    sessionMaxAge: Math.floor(sessionLifetime / 1000),
    attemptMaxAge: Math.floor(attemptLifetime / 1000),

    // A new sign-in attempt for one SITC account, with its own empty browser profile.
    start(loginId, remember = true, region) {
      sweep();
      if (attempts.size >= maxAttempts) {
        throw new EbookingAuthError(429, '登录请求较多，请稍后再试。', 'sign-in-busy');
      }
      const id = token();
      const attempt = { loginId, remember, region, dir: join(dataDir, 'sign-in', randomBytes(8).toString('hex')), saved: null, expires: now() + attemptLifetime };
      // The browser saves its sign-in only after SITC has reported this login ID as the signed-in user.
      attempt.browser = createBrowser({ dataDir: attempt.dir, expectedLoginId: loginId,
        saveSession: session => { attempt.saved = session; } });
      attempts.set(id, attempt);
      return { id, attempt };
    },

    attempt(id) {
      sweep();
      return id ? attempts.get(id) : undefined;
    },

    endAttempt,

    async complete(id, prepareAccount) {
      sweep();
      const attempt = attempts.get(id);
      if (!attempt) throw expiredSignIn();
      attempt.completion ??= (async () => {
        try {
          const account = await prepareAccount(attempt);
          if (attempts.get(id) !== attempt) throw expiredSignIn();
          const value = token();
          const hash = tokenHash(value);
          await sessionStore.saveSiteSession({ loginId: attempt.loginId, tokenHash: hash, expiresAt: now() + sessionLifetime });
          if (attempts.get(id) !== attempt) {
            await sessionStore.deleteSiteSession(hash);
            throw expiredSignIn();
          }
          return { account, value, remember: attempt.remember };
        } finally {
          await endAttempt(id);
        }
      })();
      return attempt.completion;
    },

    async current(id) {
      return id && tokenPattern.test(id) ? sessionStore.getSiteSession(tokenHash(id), now()) : null;
    },

    async signOut(id) {
      if (id && tokenPattern.test(id)) await sessionStore.deleteSiteSession(tokenHash(id));
    },

    async closeAll() {
      await Promise.allSettled([...attempts.keys()].map(endAttempt));
    },
  };
}
