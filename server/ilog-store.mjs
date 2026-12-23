import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { ilogRegions } from '../assets/ilog-connection-fields.js';

const table = 'sitc_private.ilog_connections';
const publicColumns = `region, office_id, client_id, account, operator_code, business_type,
  sales, department, enabled, revision, updated_at, verification, verified_at, can_write`;
const writebackTable = 'sitc_private.ilog_writebacks';
const writebackColumns = `id, region, office_id, booking_no, master_bl_no, state, revision,
  ilog_id, record_no, job_order_id, si_state, created_at, updated_at`;
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const canonicalReference = value => value.trim().toUpperCase();

function present(row) {
  if (!row) return null;
  return {
    region: row.region,
    officeId: row.office_id,
    clientId: row.client_id,
    hasSecret: true,
    account: row.account,
    operator: row.operator_code,
    businessType: row.business_type,
    sales: row.sales,
    department: row.department,
    enabled: row.enabled,
    revision: String(row.revision),
    updatedAt: row.updated_at.toISOString(),
    verification: row.verification,
    verifiedAt: row.verified_at?.toISOString() ?? null,
    canWrite: row.can_write,
  };
}

function accountBoundError() {
  return Object.assign(new Error('An iLog account is already bound to this region.'), { code: 'ACCOUNT_BOUND' });
}

function presentWriteback(row) {
  if (!row) return null;
  return {
    id: row.id,
    region: row.region,
    officeId: row.office_id,
    bookingNo: row.booking_no,
    masterBlNo: row.master_bl_no,
    state: row.state,
    revision: String(row.revision),
    ilogId: row.ilog_id,
    recordNo: row.record_no || row.ilog_id,
    jobOrderId: row.job_order_id,
    instructionsState: row.si_state,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function requireWritebackMatch(rows, region, bookingNo, masterBlNo) {
  const [job] = rows;
  if (!job) {
    throw Object.assign(new Error('The enabled office connection changed.'), { code: 'CONNECTION_CHANGED' });
  }
  if (rows.length !== 1 || job.region !== region || job.booking_no !== bookingNo || job.master_bl_no !== masterBlNo) {
    throw Object.assign(new Error('The booking or master bill is already associated with a different writeback.'), {
      code: 'WRITEBACK_IDENTITY_CONFLICT',
    });
  }
  return job;
}

function context(region, clientId, accountId) {
  // Old company secrets must still decrypt with their original associated data.
  return Buffer.from(JSON.stringify(accountId ? ['ilog', accountId, region, clientId] : [region, clientId]));
}

function seal(secret, key, region, clientId, accountId) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(context(region, clientId, accountId));
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url');
}

function unseal(envelope, key, region, clientId, accountId) {
  const bytes = Buffer.from(envelope, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAAD(context(region, clientId, accountId));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
}

// Each sealed login belongs to one authorized site session and one iLog region.
// The generation also binds the ciphertext to this particular issuance. Deleting
// a slot on sign-out prevents an outstanding login from writing it back.
function loginVault(query, key) {
  const table = 'sitc_private.ilog_login_sessions';
  return session => {
    const keyFor = target => createHash('sha256').update(JSON.stringify([session, target])).digest('hex');
    return {
      async load(target, cachedOnly) {
        const id = keyFor(target);
        let [row] = (await query(`SELECT generation, ciphertext FROM ${table}
          WHERE session_key = $1 AND expires_at > CURRENT_TIMESTAMP`, [id])).rows;
        if (!row) {
          await query(`DELETE FROM ${table} WHERE expires_at <= CURRENT_TIMESTAMP`);
          if (cachedOnly) return {};
          [row] = (await query(`INSERT INTO ${table} (session_key, generation, expires_at)
            VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '1 hour')
            ON CONFLICT (session_key) DO UPDATE SET session_key = EXCLUDED.session_key
            RETURNING generation, ciphertext`, [id, randomUUID()])).rows;
        }
        let login;
        if (row.ciphertext) {
          try { login = JSON.parse(unseal(row.ciphertext, key, 'login', id, row.generation)); }
          catch { /* A damaged or copied envelope can never authenticate this session. */ }
        }
        return { generation: row.generation, login };
      },
      async save(target, generation, login) {
        const id = keyFor(target);
        const next = randomUUID();
        const encrypted = seal(JSON.stringify(login), key, 'login', id, next);
        const { rows } = await query(`UPDATE ${table} SET generation = $3, ciphertext = $4, expires_at = $5
          WHERE session_key = $1 AND generation = $2 RETURNING generation`,
          [id, generation, next, encrypted, new Date(login.expiresAt)]);
        return rows[0]?.generation;
      },
      async current(target, generation) {
        const { rows } = await query(`SELECT 1 FROM ${table}
          WHERE session_key = $1 AND generation = $2 AND expires_at > CURRENT_TIMESTAMP`, [keyFor(target), generation]);
        return rows.length === 1;
      },
      async clear(target, generation) {
        const keys = (target ? [target] : ilogRegions.map(region => region.toLowerCase())).map(keyFor);
        const result = await query(`DELETE FROM ${table}
          WHERE session_key = ANY($1::text[]) AND ($2::uuid IS NULL OR generation = $2) RETURNING generation`,
          [keys, generation ?? null]);
        return result.rows.length > 0;
      },
    };
  };
}

export async function openIlogStore({ connectionString, dataDir, encryptionKey }) {
  if (!Buffer.isBuffer(encryptionKey) || encryptionKey.length !== 32) {
    throw new TypeError('iLog credential encryption requires a 32-byte key.');
  }

  const schema = await readFile(new URL('../database/ilog.sql', import.meta.url), 'utf8');
  let client;
  let close;
  try {
    if (connectionString) {
      const { Pool } = await import('pg');
      client = new Pool({ connectionString, connectionTimeoutMillis: 5_000 });
      client.on('error', () => console.error('iLog database connection interrupted.'));
      close = () => client.end();
      await client.query(schema);
    } else {
      const { PGlite } = await import('@electric-sql/pglite');
      client = new PGlite(dataDir);
      close = () => client.close();
      await client.exec(schema);
    }
  } catch (error) {
    await close?.().catch(() => {});
    throw error;
  }

  const query = (statement, parameters) => client.query(statement, parameters);

  return {
    // Only the root store may access shared private tables or open another account's scope.
    query,
    close,
    loginVault: loginVault(query, encryptionKey),
    ...connectionStore(query, encryptionKey, null, ilogRegions),
    forAccount(accountId, regions) {
      if (typeof accountId !== 'string' || !uuidPattern.test(accountId) ||
          !Array.isArray(regions) || !regions.every(region => ilogRegions.includes(region))) {
        throw new TypeError('Expected an e-booking account ID and its permitted iLog regions.');
      }
      return connectionStore(query, encryptionKey, accountId.toLowerCase(), [...regions]);
    },

    // The legacy form may only change manual connections, including when racing an account binding.
    async save(region, input) {
      const values = [region, input.officeId, input.clientId, input.operator,
        input.businessType, input.sales ?? '', input.enabled];
      if (input.clientSecret?.trim()) {
        const envelope = seal(input.clientSecret, encryptionKey, region, input.clientId);
        const { rows } = await query(`INSERT INTO ${table}
          (region, office_id, client_id, operator_code, business_type, sales, enabled, secret_envelope)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          ON CONFLICT (region) WHERE ebooking_account_id IS NULL DO UPDATE SET
            office_id = EXCLUDED.office_id, client_id = EXCLUDED.client_id,
            operator_code = EXCLUDED.operator_code, business_type = EXCLUDED.business_type,
            sales = EXCLUDED.sales, enabled = EXCLUDED.enabled,
            secret_envelope = EXCLUDED.secret_envelope, revision = ilog_connections.revision + 1,
            department = '', can_write = NULL, verification = 'untested', verified_at = NULL,
            updated_at = clock_timestamp()
          WHERE ilog_connections.account = ''
          RETURNING ${publicColumns}`, [...values, envelope]);
        if (!rows[0]) throw accountBoundError();
        return present(rows[0]);
      }

      const { rows } = await query(`UPDATE ${table} SET
        office_id = $2, operator_code = $4, business_type = $5, sales = $6, enabled = $7,
        revision = revision + 1, verification = 'untested', verified_at = NULL,
        department = '', can_write = NULL, updated_at = clock_timestamp()
        WHERE region = $1 AND ebooking_account_id IS NULL AND client_id = $3 AND account = ''
        RETURNING ${publicColumns}`, values);
      if (!rows[0]) {
        const existing = await query(`SELECT account FROM ${table}
          WHERE region = $1 AND ebooking_account_id IS NULL`, [region]);
        if (existing.rows[0]?.account) throw accountBoundError();
        const error = new Error('A client secret is required for this client ID.');
        error.code = 'SECRET_REQUIRED';
        throw error;
      }
      return present(rows[0]);
    },
  };
}

function connectionStore(run, encryptionKey, accountId, regions) {
  // $1 and $2 are server-supplied in every query. Check the live account too, since a region can change
  // or an account can be removed while a sign-in or preflight is in progress.
  const query = (sql, values = []) => run(sql, [accountId, regions, ...values]);
  const allowed = region => `${region} = ANY($2::text[]) AND ($1::uuid IS NULL OR EXISTS (
    SELECT 1 FROM sitc_private.ebooking_accounts a WHERE a.id = $1 AND (${region} = 'HK' OR a.region = ${region}
      OR (${region} = 'SH' AND a.region = ANY($2::text[])))))`;
  const ownerMatch = accountId ? '= $1::uuid' : 'IS NULL';
  const visible = name => `${name}.ebooking_account_id ${ownerMatch} AND ${allowed(name + '.region')}`;
  const connectionScope = visible('ilog_connections');
  const receiptScope = visible('ilog_writebacks');
  const nextRevision = "nextval('sitc_private.ilog_account_revision')";
  const increment = accountId ? nextRevision : 'revision + 1';
  const currentConnection = `SELECT 1 FROM ${table}
    WHERE ${connectionScope} AND region = $3 AND office_id = $4 AND revision = $5 AND enabled
      AND (account = '' OR verification = 'verified')`;
  const writebackIdentity = `office_id = $4 AND (booking_no = $6 OR master_bl_no = $7)`;

  async function findWritebackClaim(values) {
    // No active connection yields no rows. An office-wide conflict outside this scope yields a NULL
    // receipt and is rejected as an identity conflict without returning another account's data.
    const { rows } = await query(`SELECT ${writebackColumns} FROM (${currentConnection}) AS active
      LEFT JOIN ${writebackTable} ON ${receiptScope} AND ${writebackIdentity}`, values);
    const [region, , , bookingNo, masterBlNo] = values;
    return requireWritebackMatch(rows, region, bookingNo, masterBlNo);
  }

  return {
    async list() {
      const { rows } = await query(`SELECT ${publicColumns} FROM ${table} WHERE ${connectionScope} ORDER BY region`);
      return rows.map(present);
    },

    async get(region) {
      const { rows } = await query(`SELECT ${publicColumns} FROM ${table} WHERE ${connectionScope} AND region = $3`, [region]);
      return present(rows[0]);
    },

    async saveVerified(region, input, expectedRevision) {
      if (!input.account?.trim() || !input.clientSecret?.trim()) throw new TypeError('Missing iLog account or API secret.');
      const preview = input.preview === true;
      const envelope = seal(input.clientSecret, encryptionKey, region, input.clientId, accountId);
      const values = [region, input.officeId, input.clientId, envelope, input.account, input.operator,
        input.businessType, input.sales ?? '', input.department ?? '', input.enabled,
        preview ? null : input.canWrite ?? null, preview ? 'untested' : 'verified'];
      // A failed or stale sign-in must never replace a more recent operator or revive a deleted connection.
      if (expectedRevision === null) {
        const { rows } = await query(`INSERT INTO ${table}
          (ebooking_account_id, region, office_id, client_id, secret_envelope, account, operator_code,
            business_type, sales, department, enabled, can_write, verification, verified_at, revision)
          SELECT $1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
            CASE WHEN $14 = 'verified' THEN clock_timestamp() END, ${accountId ? nextRevision : '1'}
          WHERE ${allowed('$3::text')}
          ON CONFLICT DO NOTHING
          RETURNING ${publicColumns}`, values);
        return present(rows[0]);
      }
      const { rows } = await query(`UPDATE ${table} SET
        office_id = $4, client_id = $5, secret_envelope = $6, account = $7, operator_code = $8,
        business_type = $9, sales = $10, department = $11, enabled = $12, can_write = $13, verification = $14,
        verified_at = CASE WHEN $14 = 'verified' THEN clock_timestamp() END,
        revision = ${increment}, updated_at = clock_timestamp()
        WHERE ${connectionScope} AND region = $3 AND revision = $15
        RETURNING ${publicColumns}`, [...values, expectedRevision]);
      return present(rows[0]);
    },

    async updateSettings(region, { businessType, sales, department, enabled }, expectedRevision) {
      const { rows } = await query(`UPDATE ${table} SET
        business_type = $5, sales = $6, department = $7, enabled = $8,
        revision = ${increment}, updated_at = clock_timestamp()
        WHERE ${connectionScope} AND region = $3 AND revision = $4
        RETURNING ${publicColumns}`, [region, expectedRevision, businessType, sales ?? '', department ?? '', enabled]);
      return present(rows[0]);
    },

    async getCredentials(region) {
      const { rows } = await query(`SELECT ${publicColumns}, secret_envelope
        FROM ${table} WHERE ${connectionScope} AND region = $3`, [region]);
      const row = rows[0];
      if (!row) return null;
      return {
        ...present(row),
        clientSecret: unseal(row.secret_envelope, encryptionKey, row.region, row.client_id, accountId),
      };
    },

    async setVerification(region, revision, verification, canWrite = null) {
      const { rows } = await query(`UPDATE ${table}
        SET verification = $5, verified_at = clock_timestamp(), can_write = $6
        WHERE ${connectionScope} AND region = $3 AND revision = $4
        RETURNING ${publicColumns}`, [region, revision, verification, canWrite]);
      return present(rows[0]);
    },

    async claimWriteback({ region, officeId, connectionRevision, bookingNo, masterBlNo, fingerprint = null, ports = null }) {
      const values = [region, officeId, connectionRevision, canonicalReference(bookingNo), canonicalReference(masterBlNo)];
      const inserted = await query(`INSERT INTO ${writebackTable}
        (ebooking_account_id, region, office_id, booking_no, master_bl_no, id, fingerprint, expected_ports)
        SELECT $1, $3, $4, $6, $7, $8, $9, $10
        WHERE EXISTS (${currentConnection})
        ON CONFLICT DO NOTHING
        RETURNING ${writebackColumns}`, [...values, randomUUID(), fingerprint, ports && JSON.stringify(ports)]);
      if (inserted.rows[0]) return { claimed: true, job: presentWriteback(inserted.rows[0]) };

      const current = await findWritebackClaim(values);
      if (current.state !== 'failed') return { claimed: false, job: presentWriteback(current) };

      // Only a documented clean failure can release the lock. An uncertain attempt needs readback.
      const retried = await query(`UPDATE ${writebackTable} SET state = 'writing', fingerprint = $10,
        expected_ports = $11, record_no = NULL, job_order_id = NULL,
        revision = revision + 1, updated_at = clock_timestamp()
        WHERE ${receiptScope} AND id = $8 AND revision = $9 AND state = 'failed'
          AND ${writebackIdentity} AND EXISTS (${currentConnection})
        RETURNING ${writebackColumns}`, [...values, current.id, current.revision, fingerprint, ports && JSON.stringify(ports)]);
      if (retried.rows[0]) return { claimed: true, job: presentWriteback(retried.rows[0]) };
      return { claimed: false, job: presentWriteback(await findWritebackClaim(values)) };
    },

    async finishWriteback({ id, revision, state, ilogId = null, recordNo = ilogId, jobOrderId = null }) {
      if (!['written', 'uncertain', 'failed'].includes(state)) throw new TypeError('Invalid iLog writeback state.');
      const { rows } = await query(`UPDATE ${writebackTable} SET state = $5, ilog_id = $6,
        record_no = $7, job_order_id = $8,
        revision = revision + 1, updated_at = clock_timestamp()
        WHERE ${receiptScope} AND id = $3 AND revision = $4 AND state = 'writing'
        RETURNING ${writebackColumns}`, [id, revision, state, ilogId, recordNo, jobOrderId]);
      return presentWriteback(rows[0]);
    },

    async reconcileWriteback({ id, revision, ilogId, jobOrderId = null }) {
      const { rows } = await query(`UPDATE ${writebackTable} SET state = 'written', ilog_id = $5,
        record_no = $5, job_order_id = COALESCE(job_order_id, $6),
        revision = revision + 1, updated_at = clock_timestamp()
        WHERE ${receiptScope} AND id = $3 AND revision = $4 AND (state IN ('writing', 'uncertain')
          OR (state = 'written' AND ilog_id = $5 AND job_order_id IS NULL AND $6::text IS NOT NULL))
          AND (record_no IS NULL OR record_no = $5) AND (job_order_id IS NULL OR job_order_id = $6)
        RETURNING ${writebackColumns}`, [id, revision, ilogId, jobOrderId]);
      return presentWriteback(rows[0]);
    },

    async claimInstructions(job, connectionRevision, digest) {
      const { rows } = await query(`UPDATE ${writebackTable} SET si_state = 'submitting', si_digest = $8,
        revision = revision + 1, updated_at = clock_timestamp()
        WHERE ${receiptScope} AND region = $3 AND office_id = $4 AND id = $6 AND revision = $7
          AND state = 'written' AND job_order_id IS NOT NULL AND (si_state IS NULL OR si_state = 'rejected')
          AND EXISTS (${currentConnection}) RETURNING ${writebackColumns}`,
      [job.region, job.officeId, connectionRevision, job.id, job.revision, digest]);
      return presentWriteback(rows[0]);
    },

    async finishInstructions(job, state) {
      if (!['submitted', 'uncertain', 'rejected'].includes(state)) throw new TypeError('Invalid instruction state.');
      const { rows } = await query(`UPDATE ${writebackTable} SET si_state = $5, revision = revision + 1,
        updated_at = clock_timestamp() WHERE ${receiptScope} AND id = $3 AND revision = $4
          AND (si_state = 'submitting' OR (si_state = 'uncertain' AND $5 = 'submitted'))
        RETURNING ${writebackColumns}`, [job.id, job.revision, state]);
      return presentWriteback(rows[0]);
    },

    async getWriteback(id, { includeFingerprint = false } = {}) {
      if (!uuidPattern.test(id ?? '')) return null;
      const columns = includeFingerprint ? `${writebackColumns}, fingerprint, expected_ports, si_digest` : writebackColumns;
      const { rows } = await query(`SELECT ${columns} FROM ${writebackTable} WHERE ${receiptScope} AND id = $3`, [id]);
      const row = rows[0];
      if (row && includeFingerprint) return { ...presentWriteback(row), fingerprint: row.fingerprint,
        ports: row.expected_ports, siDigest: row.si_digest };
      return presentWriteback(row);
    },

    async findWriteback({ officeId, bookingNo, masterBlNo }) {
      const { rows } = await query(`SELECT ${writebackColumns} FROM ${writebackTable}
        WHERE ${receiptScope} AND office_id = $3 AND booking_no = $4 AND master_bl_no = $5`,
      [officeId, canonicalReference(bookingNo), canonicalReference(masterBlNo)]);
      return presentWriteback(rows[0]);
    },

    async receiptsFor(bookingNumbers) {
      if (!bookingNumbers.length) return [];
      const { rows } = await query(`SELECT ${writebackColumns} FROM ${writebackTable}
        WHERE ${receiptScope} AND booking_no = ANY($3::text[]) ORDER BY updated_at DESC`,
      [bookingNumbers.map(canonicalReference)]);
      return rows.map(presentWriteback);
    },

    async listWritebacks() {
      const { rows } = await query(`SELECT ${writebackColumns} FROM ${writebackTable} WHERE ${receiptScope}
        ORDER BY updated_at DESC, id DESC LIMIT 100`);
      return rows.map(presentWriteback);
    },
  };
}
