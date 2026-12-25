import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt } from 'node:crypto';
import { promisify } from 'node:util';
import { checkOriginal } from './assistant-attachments.mjs';
import { receiptResult } from './assistant-receipts.mjs';
import Receipts from './vendor/sitc-assistant/receipts.cjs';
import runtime from './vendor/sitc-materials/runtime.cjs';

const derive = promisify(scrypt);
const mb = 1024 * 1024;
const format = 'SITC_JIAXIANG_BACKUP';
const invalid = message => Object.assign(new Error(message), { code: 'assistant-backup-invalid', status: 422 });
const bad = () => invalid('备份版本或资料结构有误，未恢复。');
const line = (text, max = 100) => typeof text === 'string' ? text.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max) : '';
const stamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : new Date().toISOString();
const uuid = id => typeof id === 'string' && /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id);
const regionCode = region => region === 'MY_WEST' ? 'MY' : region;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const archiveId = (source, key) => {
  const hash = createHash('sha256').update(source + '\0' + key).digest('hex');
  return [hash.slice(0,8), hash.slice(8,12), '5' + hash.slice(13,16), '8' + hash.slice(17,20), hash.slice(20,32)].join('-');
};

function scope(loginId, region) {
  if (!loginId || !['TH','MY','ID'].includes(region)) throw invalid('请先选择本次订舱的 SITC 账号。');
  return Buffer.from(JSON.stringify([format, 1, loginId, region]));
}

function keyFor(password, salt) {
  if (typeof password !== 'string' || password.trim().length < 10 || password.length > 256) {
    throw invalid('备份口令需要 10 至 256 位，请使用独立口令并妥善保存。');
  }
  return derive(password, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * mb });
}

async function seal(payload, password, context) {
  const salt = randomBytes(16), iv = randomBytes(12);
  const key = await keyFor(password, salt);
  const json = Buffer.from(JSON.stringify(payload));
  if (json.length > 126 * mb) throw invalid('备份过大，请先按单票导出。');
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(context);
  const ciphertext = Buffer.concat([cipher.update(json), cipher.final()]);
  return { format, schemaVersion: 1, salt: salt.toString('base64'), iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') };
}

async function unseal(input, password, context) {
  const read = (value, size) => {
    if (typeof value !== 'string' || !value || value.length > Math.ceil((size || 126 * mb) / 3) * 4) throw bad();
    const bytes = Buffer.from(value, 'base64');
    if ((size && bytes.length !== size) || bytes.toString('base64') !== value) throw bad();
    return bytes;
  };
  if (input.schemaVersion !== 1) throw bad();
  const salt = read(input.salt, 16), iv = read(input.iv, 12), tag = read(input.tag, 16);
  const key = await keyFor(password, salt);
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(context);
    decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(read(input.ciphertext)), decipher.final()]));
  } catch {
    throw invalid('备份口令、账号或地区不符，或备份内容已损坏。未恢复任何任务。');
  }
}

// Receipt text from a backup is archived for comparison. It can never supply verified carrier data.
function archivedVersions(values = []) {
  if (!Array.isArray(values) || values.length > 200) throw bad();
  return values.map((version, index) => {
    if (!object(version)) throw bad();
    const text = language => {
      const body = typeof version[language] === 'string' ? version[language] : Receipts.format(version, language);
      if (body.length > 12000) throw bad();
      return runtime.core.sanitizeText(body);
    };
    return { archived: true, stage: version.stage === 'confirmed' ? 'confirmed' : 'booking',
      version: Number.isSafeInteger(version.version) && version.version >= 1 ? version.version : index + 1,
      createdAt: stamp(version.createdAt), zh: text('zh'), en: text('en') };
  }).filter(item => item.zh || item.en);
}

function exportReceipt(saved) {
  const value = receiptResult(saved);
  return { id: saved.id, taskId: saved.proof?.taskId, operation: value.operation, at: value.attemptedAt,
    vessel: value.vessel, etd: value.etd, finalEta: saved.proof?.route?.finalEta, delCode: saved.proof?.delCode,
    documentDigest: saved.proof?.documentDigest, operatorInput: value.manual || value.archivedOperator,
    receipt: value.receipt, versions: value.receipts || [] };
}

// Retain unfinished operator entries as editable text only. A backup cannot establish verification.
function archivedOperator(input) {
  if (!object(input)) return undefined;
  const limits = { siteBookingNo: 64, applicationNo: 64, carrierBookingNo: 64, billOfLadingNo: 40, status: 64, routeName: 120,
    vessel: 120, etd: 10, eta: 10, containers: 300, reference: 160 };
  return Object.fromEntries(Object.entries(limits).map(([key, max]) => [key, runtime.core.sanitizeText(line(input[key], max))]));
}

function pausedReceipt(value) {
  const { id, taskId } = value;
  if (!uuid(id)) throw bad();
  const identifiers = Receipts.identifiers(value.receipt || {});
  const accept = (key, pattern) => pattern.test(identifiers[key] || '') ? identifiers[key].toUpperCase() : '';
  const receipt = {
    applicationNo: accept('applicationNo', /^EGBK[A-Z0-9-]{1,60}$/i),
    carrierBookingNo: accept('carrierBookingNo', /^BKSIT[A-Z0-9-]{1,59}$/i),
    siteBookingNo: accept('siteBookingNo', /^(?!(?:NULL|NIL|NONE|N\/?A|PENDING|TBA|UNKNOWN)$)[A-Z0-9][A-Z0-9_/-]{1,63}$/i),
    billOfLadingNo: accept('billOfLadingNo', /^(?!EGBK|BKSIT)[A-Z0-9][A-Z0-9/-]{3,39}$/i),
    draftId: accept('draftId', /^\d{15,22}$/),
  };
  const hasReference = Object.values(receipt).some(Boolean);
  const route = { vessel: line(value.vessel, 120), etd: line(value.etd, 10),
    ...(/^\d{4}-\d{2}-\d{2}$/.test(value.finalEta) ? { finalEta: value.finalEta } : {}) };
  const lookup = typeof taskId === 'string' && /^[A-Z0-9_-]{1,120}$/i.test(taskId) &&
    route.vessel && /^\d{4}-\d{2}-\d{2}$/.test(route.etd);
  return { id, status: 'pending-verification', ...(hasReference ? { receipt } : {}),
    message: '迁移的记录需重新核对 SITC 官网，勿重复提交。',
    proof: { imported: true, paused: true, archived: archivedVersions(value.versions), at: stamp(value.at),
      ...(typeof value.documentDigest === 'string' && /^[a-f\d]{64}$/.test(value.documentDigest)
        ? { documentDigest: value.documentDigest } : {}),
      archivedOperator: archivedOperator(value.operatorInput),
      operation: value.operation === 'draft' || receipt.draftId ? 'draft' : 'submit', taskId: lookup ? taskId : '',
      route, delCode: /^[A-Z]{2}[A-Z0-9]{3}$/.test(value.delCode) ? value.delCode : '',
      checkMessage: lookup ? '请手动核对官网回执后再继续跟踪。' : '缺少原航次或任务标记，请到 SITC 我的订舱核对。' } };
}

function migrateAssistant(input, region) {
  const source = input.state || input;
  if (!Array.isArray(source.tasks) || source.tasks.length > 10000) throw bad();
  const state = runtime.store.migrateBackup(input);
  const tasks = [], records = [];
  let otherRegion = 0;
  for (const item of state.tasks) {
    if (regionCode(item.document.region) !== region) { otherRegion++; continue; }
    if (!item.id || item.id.length > 160) throw bad();
    const materialId = archiveId('assistant-task-' + region, item.id);
    const attempted = item.record || item.receipts.length || item.execution.attempted ||
      !['idle','filled','ready','planned','matched','selected'].includes(item.execution.state);
    const submissionId = attempted ? archiveId('assistant-save-' + region, item.id) : undefined;
    if (attempted) records.push({ id: submissionId, taskId: item.id, at: item.updatedAt,
      receipt: item.record, versions: item.receipts.slice().reverse(), delCode: item.route?.delCode,
      etd: item.route?.etd || item.record?.etd || item.document.fields.etd, vessel: item.route?.vessel || item.record?.vessel || item.document.fields.vessel });
    const label = item.partyName ? item.partyName.party + ' · ' + item.partyName.number : item.sourceName;
    tasks.push({ materialId, sourceId: item.id, createdAt: item.createdAt, submissionId, document: item.document,
      title: item.customName || label, fileNames: [item.sourceName], originals: item.attachments });
  }
  return { tasks, records, serial: 0, otherRegion, attachments: input.attachments || [] };
}

function validateDocument(input, region) {
  if (!object(input) || regionCode(input.region) !== region || input.schemaVersion !== 2 || !Array.isArray(input.containers) ||
      input.containers.length > 20 || !object(input.cargo) || ['reefer','special','dg','soc','hanging','extraReefers'].some(key =>
        Array.isArray(input.cargo[key]) && input.cargo[key].length > 50)) throw bad();
  const task = runtime.store.createTask(input, { id: 'restore' });
  const state = runtime.store.emptyState();
  state.tasks.push(task);
  if (!runtime.store.validateState(state)) throw bad();
  const doc = task.document;
  if (Object.entries(doc.fields).some(([key, value]) => !/^[A-Za-z][\w]{0,60}$/.test(key) || value.length > 4000) ||
    doc.conflicts.some(item => !object(item) || typeof item.path !== 'string' || /(?:__proto__|prototype|constructor)/.test(item.path)) ||
    Object.values(doc.evidence).some(values => !Array.isArray(values)) ||
    doc.containers.some(row => row.unNos && !Array.isArray(row.unNos))) throw bad();
  return structuredClone(doc);
}

// A production operator can transfer one editable booking to the matching
// local account. No credentials, attachments, submission evidence or raw API reply.
export async function sealIlogTask({ loginId, region, password, task, warnings }) {
  const source = task.ilogSource;
  if (!source?.officeId || !source.jobOrderId || !source.bkNo) throw bad();
  const materialId = archiveId('ilog-booking-' + region, JSON.stringify([source.officeId, source.jobOrderId]));
  const title = line(task.sourceName, 100);
  const document = validateDocument(task.document, region);
  const entry = { materialId, title, document, createdAt: stamp(task.createdAt), originals: [],
    fileNames: [title], warnings: warnings.slice(0, 30).map(text => line(text, 200)) };
  return seal({ serial: 0, tasks: [entry], records: [], attachments: [] }, password, scope(loginId, region));
}

export function createAssistantBackup({ loginId, tasks, attachments, submissions, prepare }) {
  async function exportAll({ region, materialId, password }) {
    const context = scope(loginId, region);
    const snapshot = await tasks.snapshot(region);
    const selected = snapshot.tasks.filter(item => !materialId || materialId === item.materialId);
    if (materialId && !selected.length) throw invalid('所选任务已移除，请刷新后重试。');
    const records = (await submissions.list(exportReceipt)).filter(record => !materialId ||
      selected.some(item => item.submissionId === record.id));
    const files = [], entries = [];
    let total = 0;
    for (const item of selected) {
      const originals = [item.attachment, ...(item.archivedAttachments || [])].filter(Boolean);
      for (const file of originals) {
        if ((total += file.size) > 64 * mb) throw invalid('附件原件合计超过 64 MB，请按单票导出。');
        files.push({ id: file.id, taskId: item.materialId, base64: await attachments.read(item, file) });
      }
      const document = validateDocument(item.document, region);
      entries.push({ materialId: item.materialId, title: item.title, createdAt: item.createdAt, document,
        fileNames: item.fileNames, warnings: item.warnings, submissionId: item.submissionId, originals });
    }
    return { backup: await seal({ serial: snapshot.serial, tasks: entries, records, attachments: files }, password, context),
      count: entries.length, records: records.length, originals: files.length };
  }

  async function restore({ region, password, backup, confirmed }) {
    if (confirmed !== true) throw invalid('请先确认将备份恢复到当前登录账号。');
    const context = scope(loginId, region);
    if (!object(backup)) throw bad();
    const native = backup.format === format;
    const data = native ? await unseal(backup, password, context) : migrateAssistant(backup, region);
    if (!Array.isArray(data.tasks) || data.tasks.length > 200 || !Array.isArray(data.attachments) ||
        !Array.isArray(data.records) || data.records.length > 10000 || !Number.isSafeInteger(data.serial) || data.serial < 0) throw bad();
    const current = await tasks.snapshot(region);
    const existing = new Set(current.tasks.map(item => item.materialId));
    const ids = new Set(), files = new Map(), incoming = [], receipts = new Map(), originals = [];
    let skipped = 0, total = 0;
    for (const file of data.attachments) {
      if (!file?.id || typeof file.id !== 'string' || files.has(file.id)) throw bad();
      files.set(file.id, file);
    }
    for (const entry of data.records) {
      const receipt = pausedReceipt(entry);
      if (receipts.has(receipt.id)) throw bad();
      receipts.set(receipt.id, receipt);
    }
    for (const entry of data.tasks) {
      const { materialId, submissionId } = entry;
      if (!uuid(materialId) || ids.has(materialId) || !Array.isArray(entry.originals) || entry.originals.length > 64) throw bad();
      ids.add(materialId);
      if (existing.has(materialId)) { skipped++; continue; }
      if (submissionId && !receipts.has(submissionId) && !await submissions.get(submissionId)) throw bad();
      const document = validateDocument(entry.document, region);
      const item = { ...await prepare({ document, fileNames: entry.fileNames, warnings: entry.warnings }),
        title: line(entry.title) || 'SITC', region, materialId, createdAt: stamp(entry.createdAt), submissionId };
      incoming.push(item);
      for (const metadata of entry.originals) {
        const row = files.get(metadata.id);
        if (!row || (row.taskId && row.taskId !== (native ? materialId : entry.sourceId))) throw invalid('备份缺少本票附件原件，请检查文件。');
        const input = { name: metadata.name, base64: row.base64 };
        const { file } = checkOriginal(input);
        if (file.sha256 !== metadata.sha256 || file.size !== metadata.size) throw invalid('备份附件大小或 SHA-256 校验失败，未恢复。');
        if ((total += file.size) > 64 * mb) throw invalid('备份附件合计超过 64 MB。');
        originals.push({ item, input, primary: entry.originals.length === 1 });
      }
    }
    // Validate the entire archive first. Only new UUIDs are created. No existing ledger entry is overwritten.
    const addedFiles = [], addedRecords = [];
    try {
      for (const { item, input, primary } of originals) {
        const file = await attachments.add(item, input);
        addedFiles.push({ item, file });
        if (primary) item.attachment = file;
        else (item.archivedAttachments ||= []).push(file);
      }
      for (const receipt of receipts.values()) if (await submissions.restore(receipt)) addedRecords.push(receipt.id);
      const view = await tasks.restore(region, incoming, data.serial);
      return { ...view, added: incoming.length, skipped, otherRegion: data.otherRegion || 0,
        records: addedRecords.length, originals: originals.length };
    } catch (error) {
      await Promise.allSettled([...addedFiles.map(({ item, file }) => attachments.remove(item, file)), ...addedRecords.map(id => submissions.release(id))]);
      throw error;
    }
  }

  return async function backup(input) {
    try {
      if (input?.action === 'export') return await exportAll(input);
      if (input?.action === 'restore') return await restore(input);
      throw bad();
    } catch (error) {
      if (error?.status === 422) throw error;
      if (error?.code === 'ENOSPC') throw invalid('本机存储空间不足，请检查可用空间。');
      throw bad();
    }
  };
}
