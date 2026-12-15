import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import runtime from './vendor/sitc-materials/runtime.cjs';

const maxBytes = 25 * 1024 * 1024;
const formats = {
  pdf: ['255044462d', 'application/pdf'], docx: ['504b0304', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  doc: ['d0cf11e0a1b11ae1', 'application/msword'], jpg: ['ffd8ff', 'image/jpeg'], jpeg: ['ffd8ff', 'image/jpeg'],
  png: ['89504e470d0a1a0a', 'image/png'],
};
const invalid = message => Object.assign(new Error(message), { status: 422, code: 'assistant-attachment-invalid' });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

export function checkOriginal({ name, base64 } = {}) {
  const format = typeof name === 'string' && !/[\\/\x00-\x1f\x7f]/.test(name) && name.length <= 160 &&
    formats[/^.+\.(pdf|docx?|png|jpe?g)$/i.exec(name)?.[1]?.toLowerCase()];
  if (!format || typeof base64 !== 'string' || !base64.length || base64.length > Math.ceil(maxBytes / 3) * 4 ||
      base64.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(base64)) throw invalid('请选择不超过 25 MB 的 MSDS 原件。');
  const bytes = Buffer.from(base64, 'base64');
  if (!bytes.length || bytes.length > maxBytes || bytes.toString('base64') !== base64 ||
      !bytes.subarray(0, 8).toString('hex').startsWith(format[0])) throw invalid('MSDS 文件格式、扩展名或大小不符，请重新选择。');
  return { bytes, file: { id: randomUUID(), purpose: 'MSDS', name, mimeType: format[1], size: bytes.length, sha256: digest(bytes) } };
}

export function requiredNumbers(doc) {
  if (!doc?.cargo || !runtime.core.sectionEnabled(doc, 'dg')) return [];
  const list = doc.cargo.dg?.map(item => String(item.unNo || '').trim()) || [];
  if (!list.length || !list.every(value => /^\d{4}$/.test(value))) return [];
  return [...new Set(list)].sort();
}

// A change in the declaration invalidates a review even if the set of UN numbers stays the same.
function declaration(doc) {
  return digest(JSON.stringify((doc.cargo.dg || []).map(row =>
    [row.unNo, row.imoClass, row.subsidiaryRisk, row.packageGroup, row.properShippingName, row.chemicalName].map(value => String(value ?? '').trim()))));
}

export function association(file, doc, request) {
  if (request.confirmed !== true || request.attachmentId !== file?.id || !file) throw invalid('请先核对本票 MSDS 原件并确认上传。');
  if (file.size > 10 * 1024 * 1024) throw invalid('SITC 单份上传上限为 10 MB。请核对原件后再上传。');
  const expected = requiredNumbers(doc);
  const selected = request.unNos;
  if (!expected.length || !Array.isArray(selected) || selected.length !== expected.length ||
      ![...selected].sort().every((value, index) => value === expected[index])) {
    throw invalid('请核对 MSDS 覆盖本票全部 UN 明细，并先保存明细修改。');
  }
  return { ...file, unNos: expected, declaration: declaration(doc), reviewed: true, selected: true };
}

export function validUpload(upload, doc) {
  const expected = requiredNumbers(doc);
  return Boolean(upload?.verified && expected.length && expected.join() === upload.unNos.join() && declaration(doc) === upload.declaration);
}

export function createAttachmentStore({ directory, key, loginId } = {}) {
  const home = directory && key && loginId ? join(directory, 'booking-attachments') : '';
  const memory = new Map();
  function fileName(id) {
    if (typeof id !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id)) throw invalid('无法识别附件。');
    return join(home, id + '.enc');
  }
  const context = (task, file) => Buffer.from(JSON.stringify(['msds-v1', loginId, task.region, task.materialId, file.id, file.name, file.sha256]));
  return {
    async add(task, input) {
      const { file, bytes } = checkOriginal(input);
      if (task && home) {
        const iv = randomBytes(12);
        const cipher = createCipheriv('aes-256-gcm', key, iv);
        cipher.setAAD(context(task, file));
        const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
        await mkdir(home, { recursive: true, mode: 0o700 });
        await writeFile(fileName(file.id), Buffer.concat([iv, cipher.getAuthTag(), body]), { flag: 'wx', mode: 0o600 });
      } else memory.set(file.id, bytes);
      return file;
    },
    async read(task, file) {
      try {
        let bytes;
        if (task && home) {
          const encrypted = await readFile(fileName(file.id));
          const decipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(0, 12));
          decipher.setAuthTag(encrypted.subarray(12, 28));
          decipher.setAAD(context(task, file));
          bytes = Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]);
        } else bytes = memory.get(file.id);
        if (!bytes || bytes.length !== file.size || digest(bytes) !== file.sha256) throw invalid();
        return bytes.toString('base64');
      } catch {
        throw invalid('MSDS 原件缺失或校验失败，请重新选择原件。');
      }
    },
    async remove(task, file) {
      if (!file) return;
      if (task && home) await unlink(fileName(file.id)).catch(error => { if (error.code !== 'ENOENT') throw error; });
      else memory.delete(file.id);
    },
    clear() { memory.clear(); },
  };
}
