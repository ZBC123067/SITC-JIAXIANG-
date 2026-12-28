import importers from './vendor/sitc-materials/importers.cjs';
import runtime from './vendor/sitc-materials/runtime.cjs';
import { sitcEquipmentType, sitcPackageCode } from './package-types.mjs';

const { core, ports } = runtime;
const maxFiles = 4;
const maxBytes = 25 * 1024 * 1024;
const maxTextLength = 10000;
const labels = {
  'fields.pol': '起运港 POL', 'fields.pod': '最终目的港 POD',
  'routing.providedPOR': '接货地 POR', 'routing.providedPOT': '中转港 POT',
};

export class AssistantMaterialsError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function normalizeFile(file, remaining) {
  const { name, base64 } = file || {};
  if (typeof name !== 'string' || name.length > 180 || /[\\/\x00-\x1f\x7f]/.test(name) ||
      !/\.(?:xls[x]?|doc[x]?|pdf|txt)$/i.test(name) || typeof base64 !== 'string' || !base64) {
    throw new AssistantMaterialsError(422, 'invalid-material-file', '请上传支持的 Excel、Word、PDF 或 TXT 文件。');
  }
  if (base64.length > Math.ceil(remaining / 3) * 4) {
    throw new AssistantMaterialsError(413, 'material-files-too-large', '客户资料文件总计最多 25 MB。');
  }
  const bytes = Buffer.from(base64, 'base64');
  if (!bytes.length || bytes.toString('base64') !== base64) {
    throw new AssistantMaterialsError(422, 'invalid-material-bytes', `无法读取资料文件「${name}」，请重新选择。`);
  }
  if (bytes.length > remaining) {
    throw new AssistantMaterialsError(413, 'material-files-too-large', '客户资料文件总计最多 25 MB。');
  }
  return { name, bytes };
}

function parseText(text, options) {
  return core.parseText(text, { ...options, source: options.name });
}

const routeLine = /^\s*(?:POL|PORT OF LOADING|装港|起运港|起始港)\s*[:：]/gim;
const destinationLine = /^\s*(?:POD|PORT OF DISCHARGE|卸货港|目的港|最终目的港)\s*[:：]/gim;

async function readMaterial({ name, bytes }, options, plainText) {
  // Pasted text naming one POL and one POD is a single booking; reading it whole keeps the
  // shipper and consignee lines that customers often write before the ports.
  if (plainText && (plainText.match(routeLine) || []).length === 1 && (plainText.match(destinationLine) || []).length === 1) {
    return { documents: [parseText(plainText, { ...options, name })], warnings: [] };
  }
  try {
    return await importers.readFile({ ...options, name, bytes, allowSupplement: true });
  } catch (error) {
    // The original assistant permits pasted supplements without their own POL/POD headings.
    if (plainText && /未发现可靠.*分界/.test(error.message) &&
        !/^\s*(?:POL|POD|PORT OF LOADING|PORT OF DISCHARGE)\s*[:：]/im.test(plainText)) {
      return { documents: [parseText(plainText, { ...options, name })], warnings: [] };
    }
    throw new AssistantMaterialsError(422, 'unreadable-material', `「${name}」${error.message}`);
  }
}

// "1 X 40HQ" or "40HQ X 1" in a container line: type and quantity in one value.
function splitContainerRows(document) {
  for (const row of document.containers || []) {
    if (row.quantity) continue;
    const text = String(row.type || '').normalize('NFKC').trim().toUpperCase();
    const match = text.match(/^(\d{1,4})\s*[X×*]\s*(\d{2}[A-Z0-9]{2,4})$/) || text.match(/^(\d{2}[A-Z0-9]{2,4})\s*[X×*]\s*(\d{1,4})$/);
    if (!match) continue;
    const [type, quantity] = /^\d{1,4}$/.test(match[1]) ? [match[2], match[1]] : [match[1], match[2]];
    row.type = sitcEquipmentType(type);
    row.quantity = quantity;
  }
}

function canonicalPort(value) {
  const text = String(value).normalize('NFKC').trim().toUpperCase();
  const result = ports.resolve(text);
  return result.status === 'exact' ? result.port.code : text;
}

function alignRoute(base, incoming) {
  // Normalize only proven equivalents. mergeDocument retains both files' original evidence.
  const first = base.fields, next = incoming.fields;
  if (first.etdRaw && core.validDate(first.etd) && first.etd === next.etd) next.etdRaw = first.etdRaw;
  const sailing = value => core.completeVesselVoyage(value)?.normalize('NFKC').trim().replace(/\s+/g, ' ').toUpperCase();
  if (first.vessel && next.vessel && sailing(first.vessel) && sailing(first.vessel) === sailing(next.vessel)) {
    next.vessel = first.vessel;
  }
  for (const [path, label] of Object.entries(labels)) {
    const oldValue = core.getPath(base, path);
    const newValue = core.getPath(incoming, path);
    if (!oldValue || !newValue || oldValue === newValue) continue;
    if (canonicalPort(oldValue) !== canonicalPort(newValue)) {
      throw new AssistantMaterialsError(422, 'material-route-conflict', `客户资料中的${label}不一致，请只导入当前这一票。`);
    }
    core.setPath(incoming, path, oldValue);
  }
}

function knownDocument(document) {
  return Object.entries(document.evidence || {}).some(([path, entries]) => core.isFieldEvidence(path) && entries.length > 0);
}

function declarationError(message) {
  throw new AssistantMaterialsError(422, 'material-declaration-mismatch', message);
}

// Suppliers can send a separate sheet for each UN. Such a sheet reports only
// that declaration's figures, even when the cells are labelled "Total".
function scopeDeclaration(doc) {
  if (doc.cargo.dg.length !== 1) return;
  const fields = { commodity: 'descriptionOfGoods', grossWeight: 'grossWeight', netWeight: 'netWeight',
    volume: 'size', packages: 'quantity', packageType: 'packageType' };
  for (const [field, key] of Object.entries(fields)) {
    if (!doc.fields[field]) continue;
    const path = 'fields.' + field, target = 'cargo.dg.0.' + key;
    doc.cargo.dg[0][key] ||= doc.fields[field];
    doc.evidence[target] ||= doc.evidence[path] || [];
    doc.fields[field] = '';
    delete doc.evidence[path];
    for (const issue of doc.conflicts) if (issue.path === path) issue.path = target;
  }
}

function alignDeclarations(existing, incoming, allowAdditional) {
  const rows = incoming.cargo.dg;
  if (!existing.length || !rows.length) return;
  const key = row => String(row.unNo || '').trim().match(/^(?:UN\s*[-:]?\s*)?(\d{4})$/i)?.[1];
  const prior = existing.map(key), next = rows.map(key);
  if (prior.length === 1 && next.length === 1 && (!prior[0] || !next[0])) {
    if ((existing[0].unNo && !prior[0]) || (rows[0].unNo && !next[0])) declarationError('危险品材料的 UN 编号格式不完整，请核对。');
    return;
  }
  if ([prior, next].some(keys => keys.includes(undefined) || new Set(keys).size !== keys.length)) {
    declarationError('危险品明细有空白或重复的 UN 编号，无法对应材料。');
  }
  if (!allowAdditional && !next.some(value => prior.includes(value))) declarationError('危险品材料与本票没有相同的 UN 编号，请核对材料所属订舱。');
  let size = prior.length;
  const targets = next.map(value => prior.includes(value) ? prior.indexOf(value) : size++);
  const aligned = Array.from({ length: size }, () => ({}));
  for (const [i, row] of rows.entries()) {
    const target = targets[i];
    if (existing[target]) row.unNo = existing[target].unNo;
    aligned[target] = row;
  }
  const move = path => path.replace(/^cargo\.dg\.(\d+)(?=\.|$)/, (_, n) => 'cargo.dg.' + targets[n]);
  incoming.cargo.dg = aligned;
  incoming.evidence = Object.fromEntries(Object.entries(incoming.evidence).map(([path, entries]) => [move(path), entries]));
  for (const issue of incoming.conflicts) issue.path = move(issue.path);
}

export async function importAssistantDG(document, { files, customerText, dateOrder = 'AUTO' }) {
  if (!Array.isArray(files) || files.length !== 1 || customerText?.trim() || !/\.xlsx?$/i.test(files[0]?.name)) {
    declarationError('请选择一份仅含本票明细的危险品 Excel。');
  }
  const original = normalizeFile(files[0], maxBytes);
  try {
    const { task, count, warnings } = await importers.importDgExcel({ document, dateOrder }, original);
    if (task.document.cargo.dg.length > 50) declarationError('危险品明细最多 50 行，请核对文件。');
    return { document: structuredClone(task.document), count, warnings, fileNames: [original.name] };
  } catch (error) {
    declarationError(error.message);
  }
}

const letterQuestions = new Set(['number-format', 'weight-per-box', 'cargo-words']);

function finish(document, warnings, fileNames) {
  splitContainerRows(document);
  core.chooseReadings(document);
  core.checkBoxWeight(document);
  if (document.conflicts.length) {
    const message = document.conflicts.every(item => letterQuestions.has(item.source))
      ? '客户资料里有需要确认的内容，选好航次后请在核对页逐项确认。' : '客户资料存在冲突字段，请核对后再提交。';
    warnings.push({ code: 'MATERIAL_CONFLICT', level: 'warning', path: 'source', message });
  }
  if (document.fields?.packageType) document.fields.packageType = sitcPackageCode(document.fields.packageType);
  return { document: structuredClone(document), warnings: structuredClone(warnings), fileNames };
}

export async function importAssistantMaterials({ customerText = '', files = [], region = 'TH', dateOrder = 'AUTO', separate = false, supplementTo } = {}) {
  if (typeof customerText !== 'string' || customerText.length > maxTextLength) {
    throw new AssistantMaterialsError(413, 'material-text-too-long', '粘贴的客户资料最多 10,000 个字符。');
  }
  if (!Array.isArray(files) || files.length > (separate === true ? 20 : maxFiles)) {
    if (separate === true) throw new AssistantMaterialsError(422, 'too-many-material-files', '分票导入每次最多 20 份文件。');
    throw new AssistantMaterialsError(422, 'too-many-material-files', '每票最多导入四份客户资料文件。');
  }
  if (!['TH', 'ID', 'MY', 'MY_WEST'].includes(region) || !['AUTO', 'DMY', 'MDY'].includes(dateOrder)) {
    throw new AssistantMaterialsError(422, 'invalid-material-options', '请核对资料地区和日期格式。');
  }
  const options = { region: region === 'MY' ? 'MY_WEST' : region, dateOrder };
  let remaining = maxBytes;
  const sources = files.map(file => {
    const source = normalizeFile(file, remaining);
    remaining -= source.bytes.byteLength;
    return source;
  });
  const pastedText = customerText.trim();
  if (pastedText) sources.unshift({ name: '粘贴的客户资料.txt', bytes: Buffer.from(pastedText), text: pastedText });
  if (!sources.length) throw new AssistantMaterialsError(422, 'empty-material', '请粘贴或上传客户资料。');

  const warnings = [], tasks = [], supplements = [];
  let document = core.emptyDocument(options.region);
  for (const source of sources) {
    const { documents, warnings: sourceWarnings, source: meta } = await readMaterial(source, options, source.text);
    const notes = (sourceWarnings || []).filter(item => item.level !== 'info' &&
      !(item.code === 'FORMULA_CACHE_ONLY' && /(?:^|\D)0\s*个无缓存值/.test(item.message)));
    if (separate === true) {
      if (!documents.length || tasks.length + documents.length > 50) {
        throw new AssistantMaterialsError(422, 'material-batch-size', '每批请导入 1 至 50 票可识别的客户资料。');
      }
      for (const [index, incoming] of documents.entries()) {
        if (meta?.role === 'supplement' || !knownDocument(incoming) || !incoming.fields?.pol || !incoming.fields?.pod ||
            incoming.conflicts?.some(item => Object.hasOwn(labels, item.path))) {
          throw new AssistantMaterialsError(422, 'incomplete-material-task',
            '「' + source.name + '」第 ' + (index + 1) + ' 票缺少唯一的起运港或目的港。补充文件请在对应票内单独导入。');
        }
        tasks.push(finish(incoming, [...notes], source.text ? [] : [source.name]));
      }
      continue;
    }
    if (documents.length !== 1) {
      throw new AssistantMaterialsError(422, 'multiple-material-bookings', `「${source.name}」无法确定为单票资料，请拆分后重新导入。`);
    }
    const incoming = documents[0];
    if (!knownDocument(incoming)) {
      throw new AssistantMaterialsError(422, 'unrecognized-material', `「${source.name}」未识别到订舱字段，请核对内容。`);
    }
    warnings.push(...notes);
    if (meta?.role === 'supplement') {
      supplements.push({ incoming, template: meta.template });
      continue;
    }
    alignRoute(document, incoming);
    document = core.mergeDocument(document, incoming);
    const conflict = document.conflicts.find(item => Object.hasOwn(labels, item.path));
    if (conflict) {
      throw new AssistantMaterialsError(422, 'material-route-conflict', `客户资料中的${labels[conflict.path]}不一致，请只导入当前这一票。`);
    }
  }
  if (separate === true) return { tasks };
  if (supplements.length) {
    if (!supplementTo && sources.length === supplements.length && supplements.length > 1) {
      declarationError('无法确定补充材料对应哪一票，请一同导入主单或选择本票航次后再补充。');
    }
    const existing = supplementTo?.cargo?.dg || [];
    const declared = [...existing, ...document.cargo.dg];
    const all = [...declared, ...supplements.flatMap(({ incoming }) => incoming.cargo.dg)];
    const multiple = new Set(all.flatMap(row => core.thaiDG.unList(row.unNo))).size > 1;
    for (const { incoming, template } of supplements) {
      if (multiple && template === 'thai-dg') scopeDeclaration(incoming);
      const prior = existing.length ? existing.map((row, i) => row.unNo ? row : document.cargo.dg[i] || row)
        .concat(document.cargo.dg.slice(existing.length)) : document.cargo.dg;
      alignDeclarations(prior, incoming, !declared.some(row => row.unNo));
      alignRoute(document, incoming);
      document = core.mergeDocument(document, incoming);
    }
  }
  return finish(document, warnings, sources.filter(item => !item.text).map(item => item.name));
}
