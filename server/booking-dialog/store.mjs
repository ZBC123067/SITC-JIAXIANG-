import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const records = 'sitc_private.dialog_records';
const jobs = 'sitc_private.dialog_jobs';

export async function openDialogStore({ encryptionKey, connectionString, dataDir }) {
  if (!Buffer.isBuffer(encryptionKey) || encryptionKey.length !== 32)
    throw new Error('Expected a private 32-byte dialog key');
  const schema = await readFile(new URL('../../database/booking-dialog.sql', import.meta.url), 'utf8');
  let client, transact, close;
  if (connectionString) {
    const { Pool } = await import('pg');
    client = new Pool({ connectionString, connectionTimeoutMillis: 5000 });
    client.on('error', () => console.error('Booking database connection interrupted'));
    close = () => client.end();
    transact = async (fn) => {
      const tx = await client.connect();
      try {
        await tx.query('BEGIN');
        const value = await fn(tx);
        await tx.query('COMMIT');
        return value;
      } catch (e) {
        await tx.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        tx.release();
      }
    };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    client = new PGlite(dataDir);
    close = () => client.close();
    transact = (fn) => client.transaction(fn);
  }
  try {
    if (connectionString)
      await transact(async (pg) => {
        // The API and the worker can start at the same time after a reboot.
        await pg.query("SELECT pg_advisory_xact_lock(hashtext('sitc_private.dialog_schema'))");
        await pg.query(schema);
      });
    else await client.exec(schema);
  } catch (e) {
    await close();
    throw e;
  }
  const digest = (...parts) => createHmac('sha256', encryptionKey).update(JSON.stringify(parts)).digest('hex');
  function encrypt(kind, id, value) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', encryptionKey, nonce);
    cipher.setAAD(Buffer.from(JSON.stringify(['dialog-v1', kind, id])));
    return Buffer.concat([nonce, cipher.update(JSON.stringify(value), 'utf8'), cipher.final(), cipher.getAuthTag()]);
  }
  function decrypt(kind, id, bytes) {
    const buf = Buffer.from(bytes);
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey, buf.subarray(0, 12));
    decipher.setAAD(Buffer.from(JSON.stringify(['dialog-v1', kind, id])));
    decipher.setAuthTag(buf.subarray(-16));
    return JSON.parse(Buffer.concat([decipher.update(buf.subarray(12, -16)), decipher.final()]).toString());
  }

  const transaction = (fn) =>
    transact(async (client) => {
      const query = async (sql, params) => (await client.query(sql, params)).rows;
      return fn({
        async get(kind, id, lock = false) {
          const [row] = await query(
            'SELECT envelope FROM ' + records + ' WHERE kind=$1 AND id=$2' + (lock ? ' FOR UPDATE' : ''),
            [kind, id]
          );
          return row && decrypt(kind, id, row.envelope);
        },
        async put(kind, id, value, createOnly = false) {
          const conflict = createOnly
            ? 'NOTHING'
            : 'UPDATE SET envelope=excluded.envelope, changed_at=clock_timestamp()';
          return (
            (
              await query(
                'INSERT INTO ' +
                  records +
                  ' (kind,id,envelope) VALUES($1,$2,$3) ON CONFLICT(kind,id) DO ' +
                  conflict +
                  ' RETURNING id',
                [kind, id, encrypt(kind, id, value)]
              )
            ).length === 1
          );
        },
        async remove(kind, id) {
          await query('DELETE FROM ' + records + ' WHERE kind=$1 AND id=$2', [kind, id]);
        },
        async list(kind) {
          return (
            await query('SELECT id,envelope FROM ' + records + ' WHERE kind=$1 ORDER BY changed_at', [kind])
          ).map((r) => decrypt(kind, r.id, r.envelope));
        },
        async enqueue(kind, stream, value, due, id = randomUUID()) {
          await query(
            'INSERT INTO ' +
              jobs +
              ' (id,kind,stream,envelope,due) VALUES ($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING',
            [id, kind, stream, encrypt('job.' + kind, id, value), due]
          );
          return id;
        },
        // A notification may not overtake an earlier one in the same conversation.
        async claim(now, kinds) {
          const lease = randomUUID();
          const [row] = await query(
            'UPDATE ' +
              jobs +
              ' SET lease=$1,due=$2,attempts=attempts+1 WHERE id=(' +
              'SELECT j.id FROM ' +
              jobs +
              ' j WHERE j.due<=$3 AND j.kind=ANY($4::text[]) AND NOT EXISTS (' +
              'SELECT 1 FROM ' +
              jobs +
              " p WHERE p.stream=j.stream AND p.kind=j.kind AND p.seq<j.seq AND j.kind IN ('notify','inbound')) " +
              'ORDER BY j.seq LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *',
            [lease, now + 60000, now, kinds]
          );
          if (!row) return null;
          return {
            id: row.id,
            kind: row.kind,
            stream: row.stream,
            lease,
            attempts: row.attempts,
            value: decrypt('job.' + row.kind, row.id, row.envelope),
          };
        },
        async finish(job, due) {
          const params = [job.id, job.lease];
          const sql = due == null ? 'DELETE FROM ' + jobs : 'UPDATE ' + jobs + ' SET lease=NULL,due=$3';
          if (due != null) params.push(due);
          const rows = await query(sql + ' WHERE id=$1 AND lease=$2 RETURNING id', params);
          if (!rows.length) throw new Error('Expired booking job lease');
        },
        async markSending(job) {
          const bytes = encrypt('job.notify', job.id, { ...job.value, sending: true });
          const rows = await query('UPDATE ' + jobs + ' SET envelope=$3 WHERE id=$1 AND lease=$2 RETURNING id', [
            job.id,
            job.lease,
            bytes,
          ]);
          if (!rows.length) throw new Error('Expired booking message lease');
        },
        async nextPart(job, due) {
          const bytes = encrypt('job.notify', job.id, { ...job.value, part: (job.value.part || 0) + 1 });
          const rows = await query(
            'UPDATE ' + jobs + ' SET envelope=$3,lease=NULL,attempts=0,due=$4 WHERE id=$1 AND lease=$2 RETURNING id',
            [job.id, job.lease, bytes, due]
          );
          if (!rows.length) throw new Error('Expired booking message lease');
        },
      });
    });
  try {
    await transaction(async (tx) => {
      if (!(await tx.put('config', 'key-check', { version: 1 }, true))) await tx.get('config', 'key-check');
    });
  } catch (e) {
    await close();
    throw new Error('Cannot open booking storage. Verify the encryption key and database.', { cause: e });
  }
  async function health(now) {
    const heartbeat = await transaction((tx) => tx.get('health', 'worker'));
    const {
      rows: [metrics],
    } = await client.query(
      'SELECT count(*)::int AS jobs_due, min(due) AS oldest,(SELECT count(*)::int FROM ' +
        records +
        " WHERE kind='task') AS tasks " +
        'FROM ' +
        jobs +
        ' WHERE due<=$1',
      [now]
    );
    return {
      ready: Boolean(heartbeat?.connected && now - heartbeat.at < 90000),
      jobs_due: metrics.jobs_due,
      oldest_due_seconds: metrics.oldest == null ? 0 : Math.floor((now - Number(metrics.oldest)) / 1000),
      tasks: metrics.tasks,
    };
  }
  return { query: (...args) => client.query(...args), transaction, close, digest, health };
}
