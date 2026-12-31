import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

const invalid = (message, code = 'assistant-task-invalid') => Object.assign(new Error(message), { status: 422, code });
const unavailable = () => Object.assign(new Error('任务不存在、已移除或属于其他订舱地区，请重新选择。'),
  { status: 409, code: 'assistant-material-expired' });
const line = value => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 100) : '';
const originals = task => [task.attachment, ...(task.archivedAttachments || [])].filter(Boolean);
const publicTask = task => ({ materialId: task.materialId, title: task.title, createdAt: task.createdAt,
  originals: originals(task).map(({ id, name, size }) => ({ id, name, size })),
  region: task.region, route: task.route, submissionId: task.submissionId, fileNames: task.fileNames });

// Only explicitly staged tasks persist. A regular one-ticket paste stays in the short-lived search cache.
// Without an account-specific directory and the local encryption key, keep this queue in memory.
// receipt(submissionId) tells what is known about a submitted task.
export function createAssistantTasks({ directory, key, loginId, receipt = async () => undefined } = {}) {
  const file = directory && key && loginId ? join(directory, 'booking-tasks.enc') : '';
  const context = file ? Buffer.from('sitc:tasks:v1:' + basename(directory) + ':' + loginId) : null;
  let current;
  async function load() {
    if (current) return current;
    if (file) {
      try {
        const bytes = await readFile(file);
        const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
        decipher.setAAD(context);
        decipher.setAuthTag(bytes.subarray(12, 28));
        const value = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]));
        if (!Array.isArray(value.tasks) || !Number.isSafeInteger(value.serial)) throw invalid();
        current = value;
      } catch (error) {
        if (error.code !== 'ENOENT') throw invalid('无法读取当前账号的加密任务，请保留原目录并核对本机密钥。');
      }
    }
    return current ||= { serial: 0, tasks: [] };
  }
  async function save(value) {
    const json = Buffer.from(JSON.stringify(value));
    if (value.tasks.length > 200 || json.length > 32 * 1024 * 1024) throw invalid('任务空间已满，请先导出并移除不再使用的任务。');
    if (file) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(context);
      const bytes = Buffer.concat([cipher.update(json), cipher.final()]);
      const temp = file + '.' + randomUUID() + '.tmp';
      try {
        await mkdir(directory, { recursive: true, mode: 0o700 });
        await writeFile(temp, Buffer.concat([iv, cipher.getAuthTag(), bytes]), { flag: 'wx', mode: 0o600 });
        await rename(temp, file);
      } finally { await unlink(temp).catch(() => {}); }
    }
    current = value;
  }
  function find(data, region, materialId) {
    const task = data.tasks.find(entry => entry.materialId === materialId && entry.region === region);
    if (!task) throw unavailable();
    return task;
  }
  async function mutate(region, materialId, changes) {
    const data = await load();
    const task = find(data, region, materialId);
    const replacement = changes({ ...task });
    const tasks = data.tasks.flatMap(item => item === task ? (replacement ? [replacement] : []) : [item]);
    await save({ ...data, tasks });
  }
  async function list(data, region) {
    const tasks = data.tasks.filter(item => item.region === region);
    return { persistent: Boolean(file), tasks: await Promise.all(tasks.map(async task => {
      const known = task.submissionId && await receipt(task.submissionId);
      return known ? { ...publicTask(task), receipt: known } : publicTask(task);
    })) };
  }
  return {
    async list(region) { return list(await load(), region); },
    async snapshot(region) {
      const data = await load();
      return structuredClone({ serial: data.serial, tasks: data.tasks.filter(task => task.region === region) });
    },
    async restore(region, entries, serial) {
      const current = await load();
      const known = new Set(current.tasks.map(task => task.materialId));
      if (entries.some(item => item.region !== region || known.has(item.materialId))) throw invalid('任务号重复或地区不符，请检查备份。');
      await save({ tasks: [...entries, ...current.tasks], serial: Math.max(serial, current.serial + entries.length) });
      return list(await load(), region);
    },
    async original(region, materialId, attachmentId) {
      const task = find(await load(), region, materialId);
      const file = originals(task).find(item => item.id === attachmentId);
      if (!file) throw unavailable();
      return structuredClone(file);
    },
    async get(region, materialId) {
      const item = find(await load(), region, materialId);
      if (item.submissionId) throw invalid('这票已尝试提交，请先查看本票回执，勿重复订舱。', 'assistant-task-locked');
      return structuredClone(item);
    },
    async add(region, items, title) {
      const data = await load();
      let serial = data.serial;
      const tasks = items.map(item => {
        const value = item.document.fields;
        const number = ++serial;
        const label = line(title) || line(value.bookingParty) || line(item.fileNames[0]) || line(value.commodityName || value.commodity)
          || [line(value.pol), line(value.pod)].join(' → ');
        return { ...item, materialId: randomUUID(), title: line(title) && items.length === 1 ? label : label + ' · ' + number,
          region, createdAt: new Date().toISOString() };
      });
      const next = { serial, tasks: [...tasks, ...data.tasks] };
      await save(next);
      return { ...await list(next, region), added: tasks.length, materialId: tasks[0]?.materialId };
    },
    async remove(region, id, removeFile) {
      let files;
      await mutate(region, id, item => { files = originals(item); return null; });
      if (removeFile) for (const file of files) await removeFile({ materialId: id, region }, file);
      return list(current, region);
    },
    async setAttachment(region, id, attachment) {
      await mutate(region, id, item => {
        if (item.submissionId) throw invalid('已尝试提交的任务不能修改附件。');
        return { ...item, attachment: structuredClone(attachment) };
      });
    },
    async rename(region, id, title) {
      if (!line(title)) throw invalid('请填写资料名称。');
      await mutate(region, id, item => ({ ...item, title: line(title) }));
      return list(current, region);
    },
    async update(region, id, document, material) {
      await mutate(region, id, item => {
        if (item.submissionId) throw invalid('已尝试提交的任务不能修改。');
        item.document = structuredClone({ ...item.document, ...document, fields: { ...item.document.fields, ...document.fields } });
        if (material) {
          item.route = structuredClone(material.route);
          item.warnings = structuredClone(material.warnings);
        }
        return item;
      });
    },
    async reserve(region, id, submissionId) {
      await mutate(region, id, item => {
        if (item.submissionId) throw invalid('此任务已有提交记录，请先核对回执。');
        return { ...item, submissionId };
      });
    },
    async release(region, id, submissionId) {
      await mutate(region, id, item => item.submissionId === submissionId ? { ...item, submissionId: undefined } : item);
    },
  };
}
