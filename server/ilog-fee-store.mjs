import { randomUUID } from 'node:crypto';

const workspaces = 'sitc_private.ilog_fee_workspaces';
const attempts = 'sitc_private.ilog_fee_attempts';
const receiptFields = 'id, bk_no, reference, state, updated_at, freight_ids, items, source_id';
const receipt = row => row && ({
  id: row.id, bkNo: row.bk_no, reference: row.reference, state: row.state, updatedAt: row.updated_at.toISOString(),
  freightIds: row.freight_ids, items: row.items, sourceId: row.source_id,
});

// Scope is supplied only by ilogContext, never from a request body.
export function createFeeStore(run, accountId, region) {
  const query = (sql, values) => run(sql, [accountId, region, ...values]);
  const active = 'EXISTS (SELECT 1 FROM sitc_private.ebooking_accounts WHERE id = $1 AND region = $2)';
  const scope = 'ebooking_account_id = $1 AND region = $2 AND library = $3 AND ' + active;
  return {
    async load(library) {
      const { rows } = await query(`SELECT data, revision FROM ${workspaces} WHERE ${scope}`, [library]);
      return { data: rows[0]?.data, version: String(rows[0]?.revision ?? 0) };
    },
    async save(library, data, version) {
      const values = [library, JSON.stringify(data)];
      const { rows } = version === '0'
        ? await query(`INSERT INTO ${workspaces} (ebooking_account_id, region, library, data)
          SELECT $1, $2, $3, $4 WHERE ${active} ON CONFLICT DO NOTHING RETURNING revision`, values)
        : await query(`UPDATE ${workspaces} SET data = $4, revision = revision + 1, updated_at = clock_timestamp()
          WHERE ${scope} AND revision = $5 RETURNING revision`, [...values, version]);
      return rows.length ? String(rows[0].revision) : null;
    },
    async recent(library, batchId = null) {
      const { rows } = await query(`SELECT ${receiptFields} FROM ${attempts} WHERE ${scope}
        AND (state IN ('sending', 'uncertain') OR source_id = $4 OR id IN (
          SELECT id FROM ${attempts} WHERE ${scope} ORDER BY updated_at DESC LIMIT 200))
        ORDER BY updated_at DESC`, [library, batchId]);
      return rows.map(receipt);
    },
    async find(library, id) {
      const { rows } = await query(`SELECT * FROM ${attempts} WHERE ${scope} AND id = $4`, [library, id]);
      const row = rows[0];
      return row && { ...receipt(row), items: row.items, etd: row.etd, officeId: row.office_id, jobOrderId: row.job_order_id };
    },
    async claim(library, credentials, plan) {
      const { bkNo, jobOrderId, reference, etd, items, workspace, version } = plan;
      const { rows } = await query(`INSERT INTO ${attempts}
        (ebooking_account_id, region, library, office_id, bk_no, job_order_id, reference, etd, items, id, source_id)
        SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $14
        WHERE ${active} AND EXISTS (SELECT 1 FROM sitc_private.ilog_connections
          WHERE ebooking_account_id = $1 AND region = 'HK' AND office_id = $4 AND revision = $11
            AND enabled AND verification = 'verified')
          AND EXISTS (SELECT 1 FROM ${workspaces} WHERE ebooking_account_id = $1 AND region = $2
            AND library = $12 AND revision = $13)
          AND NOT EXISTS (SELECT 1 FROM ${attempts} prev, jsonb_array_elements(prev.items) old_line,
            jsonb_array_elements($9::jsonb) new_line
            WHERE prev.office_id = $4 AND prev.bk_no = $5 AND prev.state = 'written'
            AND old_line->>'rpId' = new_line->>'rpId' AND old_line->>'frtName' = new_line->>'frtName'
            AND COALESCE(old_line->>'custId', '') = COALESCE(new_line->>'custId', '')
            AND COALESCE(old_line->>'ctnSizeType', '') = COALESCE(new_line->>'ctnSizeType', ''))
        ON CONFLICT DO NOTHING RETURNING ${receiptFields}`,
      [library, credentials.officeId, bkNo, jobOrderId, reference, etd, JSON.stringify(items), randomUUID(),
        credentials.revision, workspace, version, plan.sourceId]);
      return receipt(rows[0]);
    },
    async settle(library, id, state, freightIds = []) {
      if (!['written', 'uncertain', 'rejected'].includes(state)) throw new TypeError('Invalid fee status');
      const { rows } = await query(`UPDATE ${attempts} SET state = $5, updated_at = clock_timestamp(), freight_ids = $6
        WHERE ${scope} AND id = $4 AND (state = 'sending' OR (state = 'uncertain' AND $5 = 'written'))
        RETURNING ${receiptFields}`, [library, id, state, JSON.stringify(freightIds)]);
      return receipt(rows[0]);
    },
  };
}
