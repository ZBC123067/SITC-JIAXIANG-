import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';

const identity = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

// Canonicalize the shipping data, excluding import metadata and the new
// task's random ID. Only the digest is retained in the submission ledger.
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort()
    .filter(key => value[key] != null && value[key] !== '' && !['typeOrigin', 'unNosFromDeclaration', 'thaiDgGrade'].includes(key))
    .map(key => [key, stable(value[key])]));
  if (typeof value === 'boolean') return value;
  return String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toUpperCase();
}

export function submissionFingerprint({ document, route }) {
  const { cargo, containers, routing } = document;
  const fields = { ...document.fields, pol: route.polCode, pod: route.delCode || route.podCode,
    vessel: route.vessel, etd: route.etd?.slice(0, 10) };
  delete fields.etdRaw; // The original date notation does not change the selected sailing.
  return createHash('sha256').update(JSON.stringify(stable({ fields, cargo, containers, routing }))).digest('hex');
}

export function createAssistantSubmissionStore(directory) {
  function path(id) {
    if (!directory || typeof id !== 'string' || !identity.test(id)) throw new Error('无效的订舱事务标识。');
    return join(directory, `${id}.json`);
  }

  async function writeNew(file, value) {
    const handle = await open(file, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(value), 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  async function get(id) {
    if (typeof id !== 'string' || !identity.test(id)) return null;
    try {
      const value = JSON.parse(await readFile(path(id), 'utf8'));
      if (value?.id === id && ['attempting', 'submitted', 'draft', 'cancelled', 'pending-verification'].includes(value.status)) return value;
      return { id, status: 'attempting' };
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      // A truncated reservation is treated as uncertain and never permits another click.
      if (error instanceof SyntaxError) return { id, status: 'attempting' };
      throw error;
    }
  }

  return {
    get,
    async duplicate(digest) {
      const matches = (await this.list(saved => {
        const { proof, receipt, status, id } = saved;
        // Earlier versions also saved drafts on SITC. A draft is not a booking, so it stands in nobody's way.
        const draft = status === 'draft' || (proof?.operation === 'draft' && status !== 'submitted');
        if (proof?.documentDigest !== digest || status === 'cancelled' || draft) return {};
        const reference = receipt?.carrierBookingNo || receipt?.siteBookingNo || receipt?.applicationNo;
        return { id, attemptedAt: proof.at, reference,
          canRepeat: status === 'submitted' && Boolean(reference) && !proof.imported };
      })).filter(match => match.id);
      // An unresolved attempt can never be cleared by acknowledging another, successful one.
      return matches.find(item => !item.canRepeat) || matches[0];
    },
    async list(summarize) {
      if (!directory) return [];
      const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      const items = [];
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
        const id = entry.name.slice(0, -5);
        if (!identity.test(id)) continue;
        const saved = await get(id);
        if (saved) items.push(summarize(saved));
      }
      return items.sort((a, b) => (b.attemptedAt || '').localeCompare(a.attemptedAt || ''));
    },
    async reserve(id, proof) {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      try {
        await writeNew(path(id), { id, status: 'attempting', proof });
        return null;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        return await get(id) || { id, status: 'attempting' };
      }
    },
    async restore(record) {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      try {
        await writeNew(path(record.id), record);
        return true;
      } catch (error) {
        if (error.code === 'EEXIST') return false;
        throw error;
      }
    },
    async complete(id, result, proof) {
      const file = path(id);
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        await writeNew(temporary, { ...result, proof });
        await rename(temporary, file);
      } finally {
        await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
      }
    },
    async release(id) {
      await unlink(path(id));
    },
  };
}
