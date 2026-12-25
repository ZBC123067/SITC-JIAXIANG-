import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';

const table = 'sitc_private.ebooking_accounts';
const siteSessionTable = 'sitc_private.ebooking_site_sessions';
const columns = 'id, sitc_login_id, display_name, region, revision, last_signed_in_at, session_saved_at, created_at, updated_at';
export const ebookingRegions = Object.freeze(['TH', 'ID', 'MY']);
const loginPattern = /^[A-Z0-9][A-Z0-9._@-]{1,63}$/;
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const tokenHashPattern = /^[0-9a-f]{64}$/;

function asDate(time) {
  if (!Number.isSafeInteger(time)) return null;
  const date = new Date(time);
  return Number.isNaN(date.getTime()) ? null : date;
}

export class EbookingStoreError extends Error {
  constructor(status, message, code, errors) {
    super(message);
    this.status = status;
    this.code = code;
    this.errors = errors;
  }
}

function present(row) {
  if (!row) return null;
  return {
    id: row.id,
    sitcLoginId: row.sitc_login_id,
    displayName: row.display_name,
    region: row.region,
    revision: String(row.revision),
    lastSignedInAt: row.last_signed_in_at?.toISOString() ?? null,
    sessionSaved: Boolean(row.session_saved_at),
    // Set once SITC itself reported this login ID as the signed-in user on its official site.
    verified: Boolean(row.last_signed_in_at),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function singleLine(value, max) {
  return typeof value === 'string' && value.trim().length <= max && !/[\x00-\x1f\x7f]/.test(value);
}

export function validateAccountInput(input, { creating }) {
  const errors = {};
  const fields = {};
  if (creating) {
    const login = typeof input.sitcLoginId === 'string' ? input.sitcLoginId.trim().toUpperCase() : '';
    if (!login) errors.sitcLoginId = '请填写 SITC 登录 ID。';
    else if (!loginPattern.test(login)) errors.sitcLoginId = 'SITC 登录 ID 为 2–64 位字母、数字或 . _ @ -。';
    fields.sitcLoginId = login;
  } else if (input.sitcLoginId !== undefined) {
    errors.sitcLoginId = 'SITC 登录 ID 绑定后不能修改。如需更换，请删除后重新绑定。';
  }
  if (input.displayName !== undefined || creating) {
    const name = input.displayName ?? '';
    if (!singleLine(name, 40)) errors.displayName = '别名不超过 40 个字符，且为单行文本。';
    fields.displayName = typeof name === 'string' ? name.trim() : '';
  }
  // A new account may start without a region; it is chosen later under My SITC account.
  // A region that is given, and every region set when editing, must be one of the booking regions.
  if (creating && [undefined, null, ''].includes(input.region)) {
    fields.region = null;
  } else if (input.region !== undefined || creating) {
    if (!ebookingRegions.includes(input.region)) errors.region = '请选择订舱地区。';
    fields.region = input.region;
  }
  if (!creating && !/^[1-9]\d{0,18}$/.test(String(input.revision ?? ''))) {
    errors.revision = '请刷新账号列表后再修改。';
  }
  if (Object.keys(errors).length) throw new EbookingStoreError(422, '请修正标记的字段。', 'invalid-account', errors);
  return fields;
}

function sessionContext(id) {
  return Buffer.from(JSON.stringify(['ebooking-session', id]));
}

export function createEbookingStore(query, { encryptionKey } = {}) {
  const sealSession = (id, value) => {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', encryptionKey, nonce);
    cipher.setAAD(sessionContext(id));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url');
  };
  const unsealSession = (id, envelope) => {
    const bytes = Buffer.from(envelope, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey, bytes.subarray(0, 12));
    decipher.setAAD(sessionContext(id));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'));
  };
  const owned = id => {
    if (typeof id !== 'string' || !uuidPattern.test(id)) throw new EbookingStoreError(404, '找不到该 e-booking 账号。', 'account-not-found');
    return id.toLowerCase();
  };
  return {
    async list(ownerId) {
      const { rows } = await query(`SELECT ${columns} FROM ${table} WHERE owner_id = $1 ORDER BY created_at, id`, [ownerId]);
      return rows.map(present);
    },

    async get(ownerId, id) {
      const { rows } = await query(`SELECT ${columns} FROM ${table} WHERE owner_id = $1 AND id = $2`, [ownerId, owned(id)]);
      if (!rows[0]) throw new EbookingStoreError(404, '找不到该 e-booking 账号。', 'account-not-found');
      return present(rows[0]);
    },

    // Each SITC-JIAXIANG user binds exactly one SITC login ID: the user's own, given at registration when known.
    async create(ownerId, input, { sitcLoginId: registered } = {}) {
      const fields = validateAccountInput(input, { creating: true });
      const own = typeof registered === 'string' ? registered.trim().toUpperCase() : '';
      if (own && fields.sitcLoginId !== own) {
        throw new EbookingStoreError(403, '只能绑定注册时填写的 SITC 登录 ID。', 'account-not-own',
          { sitcLoginId: `只能绑定注册时填写的 SITC 登录 ID ${own}。` });
      }
      try {
        const { rows } = await query(`INSERT INTO ${table} (id, owner_id, sitc_login_id, display_name, region)
          SELECT $1, $2, $3, $4, $5 WHERE NOT EXISTS (SELECT 1 FROM ${table} WHERE owner_id = $2)
          RETURNING ${columns}`,
        [randomUUID(), ownerId, fields.sitcLoginId, fields.displayName, fields.region]);
        if (!rows[0]) {
          throw new EbookingStoreError(409, '每个用户只能绑定一个 SITC 账号。', 'account-limit',
            { sitcLoginId: '已绑定 SITC 账号，不能再绑定其他账号。' });
        }
        return present(rows[0]);
      } catch (error) {
        if (error.code === '23505') {
          throw new EbookingStoreError(409, '该 SITC 登录 ID 已绑定。', 'account-exists',
            { sitcLoginId: '该 SITC 登录 ID 已绑定，不能重复绑定。' });
        }
        throw error;
      }
    },

    async update(ownerId, id, input) {
      const fields = validateAccountInput(input, { creating: false });
      const { rows } = await query(`UPDATE ${table} SET
          display_name = COALESCE($4, display_name), region = COALESCE($5, region),
          revision = revision + 1, updated_at = clock_timestamp()
        WHERE owner_id = $1 AND id = $2 AND revision = $3 RETURNING ${columns}`,
      [ownerId, owned(id), input.revision, fields.displayName ?? null, fields.region ?? null]);
      if (rows[0]) return present(rows[0]);
      await this.get(ownerId, id);
      throw new EbookingStoreError(409, '该账号已在其他页面修改，请刷新后重试。', 'account-changed');
    },

    async remove(ownerId, id) {
      const { rows } = await query(`DELETE FROM ${table} WHERE owner_id = $1 AND id = $2 RETURNING id`, [ownerId, owned(id)]);
      if (!rows[0]) throw new EbookingStoreError(404, '找不到该 e-booking 账号。', 'account-not-found');
    },

    async hasLogin(loginId) {
      const { rows } = await query(`SELECT 1 FROM ${table} WHERE sitc_login_id = $1 LIMIT 1`, [loginId]);
      return rows.length > 0;
    },

    // Binds the SITC account a customer has just signed in with on the SITC official site.
    // The sign-in proves the account is the customer's, so an older binding of it moves to this customer.
    async claim(ownerId, sitcLoginId, { region = null } = {}) {
      const { sitcLoginId: login } = validateAccountInput({ sitcLoginId, region, displayName: '' }, { creating: true });
      const { rows } = await query(`UPDATE ${table} SET owner_id = $1, updated_at = clock_timestamp()
        WHERE sitc_login_id = $2 RETURNING ${columns}`, [ownerId, login]);
      if (rows[0]) return present(rows[0]);
      try {
        return await this.create(ownerId, { sitcLoginId: login, region, displayName: '' });
      } catch (error) {
        // Another sign-in of the same account bound it a moment earlier.
        if (error.code === 'account-exists') return this.claim(ownerId, login, { region });
        throw error;
      }
    },

    // The owner's own account: the earliest one when older data holds more than one.
    async own(ownerId) {
      return (await this.list(ownerId))[0] ?? null;
    },

    async markSignedIn(ownerId, id) {
      const { rows } = await query(`UPDATE ${table} SET last_signed_in_at = clock_timestamp()
        WHERE owner_id = $1 AND id = $2 RETURNING ${columns}`, [ownerId, owned(id)]);
      return present(rows[0]);
    },

    async saveSiteSession({ loginId, tokenHash, expiresAt }) {
      const expiry = asDate(expiresAt);
      if (typeof loginId !== 'string' || !loginPattern.test(loginId) ||
          typeof tokenHash !== 'string' || !tokenHashPattern.test(tokenHash) || !expiry) {
        throw new TypeError('Site session storage requires a SITC account, token hash and expiration time.');
      }
      const { rows } = await query(`INSERT INTO ${siteSessionTable} (login_id, token_hash, expires_at)
        SELECT sitc_login_id, $2, $3 FROM ${table}
        WHERE sitc_login_id = $1 AND owner_id = 'sitc:' || sitc_login_id AND last_signed_in_at IS NOT NULL
        ON CONFLICT (login_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at
        RETURNING login_id`, [loginId, tokenHash, expiry]);
      if (!rows[0]) throw new EbookingStoreError(409, 'SITC 登录账号已有变更，请重新登录。', 'account-changed');
    },

    async getSiteSession(tokenHash, now = Date.now()) {
      const time = asDate(now);
      if (typeof tokenHash !== 'string' || !tokenHashPattern.test(tokenHash) || !time) return null;
      const { rows } = await query(`SELECT a.sitc_login_id, a.owner_id
        FROM ${siteSessionTable} s JOIN ${table} a ON a.sitc_login_id = s.login_id
        WHERE s.token_hash = $1 AND s.expires_at > $2
          AND a.owner_id = 'sitc:' || a.sitc_login_id AND a.last_signed_in_at IS NOT NULL`, [tokenHash, time]);
      const row = rows[0];
      return row ? { loginId: row.sitc_login_id, owner: row.owner_id } : null;
    },

    async deleteSiteSession(tokenHash) {
      if (typeof tokenHash !== 'string' || !tokenHashPattern.test(tokenHash)) return;
      await query(`DELETE FROM ${siteSessionTable} WHERE token_hash = $1`, [tokenHash]);
    },

    async saveSession(ownerId, id, session) {
      if (!Buffer.isBuffer(encryptionKey) || encryptionKey.length !== 32) return;
      const key = owned(id);
      await query(`UPDATE ${table} SET session_envelope = $3, session_saved_at = clock_timestamp()
        WHERE owner_id = $1 AND id = $2`, [ownerId, key, sealSession(key, session)]);
    },

    async loadSession(ownerId, id) {
      if (!Buffer.isBuffer(encryptionKey) || encryptionKey.length !== 32) return null;
      const key = owned(id);
      const { rows } = await query(`SELECT session_envelope FROM ${table} WHERE owner_id = $1 AND id = $2`, [ownerId, key]);
      if (!rows[0]?.session_envelope) return null;
      try {
        return unsealSession(key, rows[0].session_envelope);
      } catch {
        return null;
      }
    },

    async clearSession(ownerId, id) {
      await query(`UPDATE ${table} SET session_envelope = NULL, session_saved_at = NULL
        WHERE owner_id = $1 AND id = $2`, [ownerId, owned(id)]);
    },
  };
}
