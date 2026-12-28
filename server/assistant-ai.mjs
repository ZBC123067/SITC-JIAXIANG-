import { createHash, randomUUID } from 'node:crypto';
import runtime from './vendor/sitc-materials/runtime.cjs';

const { ai, core } = runtime;
const error = message => Object.assign(new Error(message), { status: 422, code: 'assistant-ai-invalid' });
const expired = () => error('本票资料或识别预览已变化，请重新查看待发送文字。');
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const clean = input => typeof input === 'string' ? input.trim() : '';

function businessText(raw, key) {
  const text = key ? raw.split(key).join('[redacted]') : raw;
  return core.sanitizeText(text).split('\n').filter(row => !/\b(?:cookie|set-cookie|authorization|bearer|api[-_ ]?key|access[-_ ]?token|refresh[-_ ]?token|booking[-_ ]?token|password|secret)\b|验证码|登录名|密钥|密码/i.test(row))
    .map(row => row.replace(/\b(?:BKSIT|EGBK)[A-Z0-9-]{2,}\b/gi, '[redacted]')).join('\n').trim();
}

function proposalFor(document, response, key) {
  const suggestions = [];
  const warnings = response.warnings.map(item => String(item.message).slice(0, 300)).slice(0, 20);
  const proposal = response.proposal;
  if (!proposal) return { warnings, suggestions };
  const drop = path => {
    core.setPath(proposal, path, '');
    delete proposal.evidence[path];
    proposal.conflicts = proposal.conflicts.filter(item => item.path !== path);
  };
  for (const [path, entries] of Object.entries(proposal.evidence || {})) {
    const value = String(core.getPath(proposal, path) ?? '');
    const prior = String(core.getPath(document, path) ?? '');
    const rowIndex = /^containers\.(\d+)\./.exec(path)?.[1];
    const generated = (path.startsWith('fields.') && document.defaultedFields?.[path.slice(7)]) ||
      (path === 'cargo.type' && document.cargo.typeOrigin);
    const conflict = Boolean(value && prior && !generated && value !== prior);
    // Immutable test markers and official identifiers may not be influenced by the model.
    if (path === 'fields.testOnly' || path.endsWith('.approvalKey') || value.length > 2000 || !value ||
        Number(rowIndex) >= 20 || /^\s*(?:BKSIT|EGBK)[A-Z0-9-]+/i.test(value)) {
      drop(path);
      continue;
    }
    if (value === prior) continue;
    if (conflict) drop(path);
    suggestions.push({ path, value, previous: businessText(prior, key).slice(0, 2000), conflict, evidence: entries.at(-1).raw.slice(0, 1000) });
  }
  if (!suggestions.some(row => !row.conflict)) return { warnings, suggestions };
  const result = core.mergeDocument(document, proposal);
  return { document: structuredClone(result), warnings, suggestions };
}

// Neither the service URL nor a key is accepted from an HTTP payload. The active preview is per account,
// expires in ten minutes and can only authorize the exact sanitized text that was displayed.
export function createMaterialAI({ config = {}, resolve, apply }) {
  const endpoint = clean(config.endpoint), model = clean(config.model), apiKey = clean(config.apiKey);
  const available = Boolean(endpoint && model && !ai.validateConfig({ endpoint, model }).length &&
    !(apiKey && (endpoint.includes(apiKey) || model.includes(apiKey))) && !/[\x00-\x1f]/.test(apiKey));
  const info = available ? { origin: new URL(endpoint).origin, model } : null;
  let pending;
  async function run({ action, materialId, customerText, dateOrder, confirmed, region, id }) {
    if (!available) throw error('未启用公司 AI 服务，可继续使用本地识别。');
    if (action === 'preview') {
      pending = undefined;
      const order = ['DMY','MDY'].includes(dateOrder) ? dateOrder : 'AUTO';
      const source = await resolve({ materialId, customerText, region, dateOrder: order });
      const { document } = source;
      const text = businessText(document.raw || '', apiKey);
      if (!text || text.length > 100000) throw error('净化后无可发送资料或超过 100,000 字符，请调整本票材料。');
      pending = { id: randomUUID(), region, materialId, source, order, text, revision: digest(document), expires: Date.now() + 600000 };
      return { id: pending.id, text, ...info };
    }
    const current = pending;
    if (confirmed !== true || !current || current.id !== id || current.region !== region ||
        current.materialId !== materialId || current.expires <= Date.now()) throw expired();
    if (materialId) {
      const fresh = await resolve({ region, materialId });
      if (digest(fresh.document) !== current.revision) throw expired();
    }
    if (action === 'extract' && !current.document) {
      pending = undefined;
      const response = await ai.extract({ text: current.text, region: current.source.document.region,
        dateOrder: current.order, endpoint, model, apiKey, fetchImpl: config.fetchImpl || globalThis.fetch });
      const { document, suggestions, warnings } = proposalFor(current.source.document, response, apiKey);
      if (document) pending = { ...current, id: randomUUID(), document };
      return { id: pending?.id, suggestions, warnings };
    }
    if (action === 'apply' && current.document) {
      pending = undefined;
      return apply({ region, materialId, source: current.source, document: current.document });
    }
    throw expired();
  }
  return { run, info, clear() { pending = undefined; } };
}
