(function (root) {
  'use strict';

  const MAX_FILE = 25 * 1024 * 1024;
  const MAX_EXPANDED = 32 * 1024 * 1024;
  const MAX_ENTRIES = 2000;
  const MAX_CELLS = 20000;
  const MAX_PDF_PAGES = 150;
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const issue = (code, message, level = 'warning') => ({code, path: 'source', level, phase: 'data', message});
  const cellText = require('./cell-text.cjs');
  const thaiMaterials = () => typeof module === 'object' && module.exports ? require('./thai-materials.cjs') : root.ThaiMaterials;
  const getCore = () => {
    const core = typeof module === 'object' && module.exports ? require('./runtime.cjs').core : root.ShipmentCore;
    if (!core || !core.parseText || !core.parseCells) throw Error('资料识别模块未加载，请重新打开工作台。');
    return core;
  };

  function asBytes(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    throw Error('文件 bytes 必须是 ArrayBuffer 或 Uint8Array。');
  }

  function decodeBytes(bytes) {
    try {
      const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
      return new TextDecoder(encoding, {fatal: true}).decode(bytes).replace(/^\uFEFF/, '');
    } catch (_) { throw Error('文本编码无效，请另存为 UTF-8 或带 BOM 的 UTF-16。'); }
  }

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  async function inflate(bytes, size) {
    if (typeof module === 'object' && module.exports) {
      try { return new Uint8Array(require('node:zlib').inflateRawSync(bytes, {maxOutputLength: Math.max(1, Math.min(size, MAX_EXPANDED))})); }
      catch (_) { throw Error('ZIP 解压失败：数据损坏或解压大小超过限制。'); }
    }
    if (typeof DecompressionStream === 'undefined') throw Error('当前浏览器不支持本地解压，请更新 Chrome/Edge。');
    let reader;
    try { reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(); }
    catch (_) { throw Error('当前浏览器不支持 ZIP 原始解压，请更新 Chrome/Edge。'); }
    const chunks = []; let length = 0;
    try {
      for (;;) {
        const part = await reader.read(); if (part.done) break;
        length += part.value.length;
        if (length > size || length > MAX_EXPANDED) { await reader.cancel(); throw Error('解压大小超过限制'); }
        chunks.push(part.value);
      }
    } catch (_) { throw Error('ZIP 解压失败：数据损坏或解压大小超过限制。'); }
    const output = new Uint8Array(length); let at = 0;
    for (const chunk of chunks) { output.set(chunk, at); at += chunk.length; }
    return output;
  }

  // Only the requested XML parts are decompressed. The complete directory is checked first.
  // Nothing is extracted to disk; embedded programs, macros and external relationships are inert.
  function zipDirectory(bytes) {
    if (bytes.length < 22) throw Error('ZIP 文件无效或损坏。');
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw Error('文件可能已加密或为旧版 Office 格式，请解密后另存为 .xlsx/.docx。');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = -1;
    for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65557); at--) {
      if (view.getUint32(at, true) === 0x06054b50 && at + 22 + view.getUint16(at + 20, true) === bytes.length) { end = at; break; }
    }
    if (end < 0) throw Error('ZIP 文件无效或目录损坏。');
    const count = view.getUint16(end + 10, true), directorySize = view.getUint32(end + 12, true), directoryOffset = view.getUint32(end + 16, true);
    if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true) || view.getUint16(end + 8, true) !== count) throw Error('不支持分卷 ZIP 文件。');
    if (count === 65535 || directorySize === 0xffffffff || directoryOffset === 0xffffffff) throw Error('不支持 ZIP64，请拆分资料文件。');
    if (count > MAX_ENTRIES) throw Error('ZIP 文件项目超过 2000 个，请拆分文件。');
    if (directoryOffset + directorySize !== end) throw Error('ZIP 目录损坏或大小不一致。');
    const files = new Map(), ranges = []; let at = directoryOffset, expanded = 0;
    for (let i = 0; i < count; i++) {
      if (at + 46 > end || view.getUint32(at, true) !== 0x02014b50) throw Error('ZIP 目录损坏。');
      const flag = view.getUint16(at + 8, true), method = view.getUint16(at + 10, true), crc = view.getUint32(at + 16, true);
      const compressed = view.getUint32(at + 20, true), size = view.getUint32(at + 24, true);
      const nameLength = view.getUint16(at + 28, true), extraLength = view.getUint16(at + 30, true), commentLength = view.getUint16(at + 32, true), local = view.getUint32(at + 42, true);
      if (at + 46 + nameLength + extraLength + commentLength > end) throw Error('ZIP 目录项目不完整。');
      const name = decodeBytes(bytes.subarray(at + 46, at + 46 + nameLength));
      if (!name || /[\\\u0000]/.test(name) || name.startsWith('/') || /^[a-z]:/i.test(name) || name.split('/').some(part => part === '..' || part === '.')) throw Error('ZIP 包含无效或不安全路径。');
      if (files.has(name)) throw Error('ZIP 包含重复路径，不能可靠识别。');
      if (flag & 0x41) throw Error('不支持加密文件，请先解密后另存为 .xlsx/.docx。');
      if (method !== 0 && method !== 8) throw Error('不支持此 ZIP 压缩方式，请重新另存 Office 文件。');
      if (size === 0xffffffff || compressed === 0xffffffff || local === 0xffffffff) throw Error('不支持 ZIP64 文件。');
      expanded += size;
      if (expanded > MAX_EXPANDED) throw Error('文件解压总大小超过 32MB，请拆分文件。');
      if (local + 30 > directoryOffset || view.getUint32(local, true) !== 0x04034b50) throw Error('ZIP 本地数据损坏。');
      const localNameLength = view.getUint16(local + 26, true), start = local + 30 + localNameLength + view.getUint16(local + 28, true);
      if (start + compressed > directoryOffset || start > directoryOffset) throw Error('ZIP 数据不完整。');
      if (view.getUint16(local + 8, true) !== method || view.getUint16(local + 6, true) !== flag || decodeBytes(bytes.subarray(local + 30, local + 30 + localNameLength)) !== name) throw Error('ZIP 本地记录与目录不一致。');
      if (!(flag & 8) && (view.getUint32(local + 14, true) !== crc || view.getUint32(local + 18, true) !== compressed || view.getUint32(local + 22, true) !== size)) throw Error('ZIP 大小或 CRC 校验记录不一致。');
      ranges.push([local, start + compressed]); files.set(name, {start, compressed, size, method, crc});
      at += 46 + nameLength + extraLength + commentLength;
    }
    if (at !== end) throw Error('ZIP 目录大小校验失败。');
    ranges.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < ranges.length; i++) if (ranges[i][0] < ranges[i - 1][1]) throw Error('ZIP 数据区重叠，文件损坏。');
    return {
      files,
      async xml(name, required = false) {
        const part = files.get(name);
        if (!part) { if (required) throw Error(`文件缺少必要 XML：${name}`); return null; }
        const compressed = bytes.subarray(part.start, part.start + part.compressed);
        const plain = part.method === 0 ? compressed : await inflate(compressed, part.size);
        if (plain.length !== part.size || crc32(plain) !== part.crc) throw Error('ZIP 数据大小或 CRC 校验失败，文件已损坏。');
        return parseXml(decodeBytes(plain));
      }
    };
  }

  function entityText(text) {
    return text.replace(/&([^;\s<]*);?/g, (all, entity) => {
      const named = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"};
      if (all.endsWith(';') && own(named, entity)) return named[entity];
      if (all.endsWith(';') && /^#(?:x[\da-f]+|\d+)$/i.test(entity)) {
        const point = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
        if (point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff)) return String.fromCodePoint(point);
      }
      throw Error('XML 包含无效或不支持的实体。');
    });
  }

  // Deliberately small XML reader: namespace-aware local names, no DTD/entity resolution,
  // scripts, DOM rendering or network. It rejects malformed nesting instead of guessing.
  function parseXml(xml) {
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error('XML 禁止 DTD 和外部实体。');
    const document = {name: '#document', local: '#document', attrs: Object.create(null), children: []}, stack = [document];
    const token = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(?:[^<>"']|"[^"]*"|'[^']*')*>|[^<]+/g;
    let match, end = 0, nodes = 0;
    while ((match = token.exec(xml))) {
      if (match.index !== end) throw Error('XML 标记损坏。'); end = token.lastIndex;
      const raw = match[0], parent = stack[stack.length - 1];
      if (raw.startsWith('<!--') || raw.startsWith('<?')) continue;
      if (raw.startsWith('<![CDATA[')) { parent.children.push(raw.slice(9, -3)); continue; }
      if (raw.startsWith('</')) {
        if (stack.length < 2 || raw.slice(2, -1).trim() !== parent.name) throw Error('XML 标签嵌套损坏。');
        stack.pop(); continue;
      }
      if (raw.startsWith('<')) {
        const head = raw.match(/^<([\w:.-]+)([\s\S]*?)(\/?)>$/);
        if (!head || ++nodes > 200000 || stack.length > 96) throw Error('XML 无效或结构过于复杂。');
        const attrs = Object.create(null), attributes = head[2];
        const attribute = /\s+([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
        let item, cursor = 0;
        while ((item = attribute.exec(attributes))) {
          if (attributes.slice(cursor, item.index).trim() || own(attrs, item[1])) throw Error('XML 属性损坏。');
          attrs[item[1]] = entityText(item[2] ?? item[3]); cursor = attribute.lastIndex;
        }
        if (attributes.slice(cursor).trim()) throw Error('XML 属性损坏。');
        const node = {name: head[1], local: head[1].split(':').at(-1), attrs, children: []};
        parent.children.push(node); if (!head[3]) stack.push(node);
      } else {
        if (parent === document && raw.trim()) throw Error('XML 根元素之外存在文本。');
        parent.children.push(entityText(raw));
      }
    }
    if (end !== xml.length || stack.length !== 1 || document.children.filter(item => typeof item !== 'string').length !== 1) throw Error('XML 不完整或根元素损坏。');
    return document;
  }

  const descendants = (node, local, out = []) => {
    for (const child of node.children || []) if (typeof child !== 'string') {
      if (child.local === local) out.push(child);
      descendants(child, local, out);
    }
    return out;
  };
  const children = (node, local) => (node.children || []).filter(item => typeof item !== 'string' && item.local === local);
  const contents = node => (node?.children || []).map(item => typeof item === 'string' ? item : contents(item)).join('');
  const richText = node => descendants(node, 't').map(contents).join('');
  const localAttr = (node, name) => Object.entries(node.attrs).find(([key]) => key.split(':').at(-1) === name)?.[1] || '';

  function resolvePart(base, target) {
    if (!target || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target) || /[\\\u0000?#]/.test(target)) return '';
    const parts = target.startsWith('/') ? [] : base.split('/').slice(0, -1);
    for (const part of target.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') { if (!parts.length) return ''; parts.pop(); } else parts.push(part);
    }
    return parts.join('/');
  }

  const credential = /\b(?:password|passwd|pwd|username|user\s*id|login|log\s*in|account\s*(?:name|no|number)?)\b|账号|帐号|密码|口令|用户名|登录/i;
  const isBusinessStart = text => /^(?:POL|POD|PORT\s+OF\s+(?:LOADING|DISCHARGE))\s*[:：]/i.test(text);
  const headingType = text => {
    const value = text.trim().replace(/^[\d.)、\s]+/, '').replace(/\s*[:：]\s*$/, '');
    return /^(?:DRY|REEFER|DG|DANGEROUS\s+GOODS|TRANSSHIPMENT|TRANSIT|SPECIAL|NOR|NON[\s-]+OPERATING[\s-]+REEFER|冻代干(?:订舱)?|特种箱|普柜|冷柜|危险品|中转)$/i.test(value) ? value : '';
  };

  function noteCredentials(places, warnings) {
    if (places.length) warnings.push(issue('CREDENTIALS_SKIPPED', `${places.slice(0, 3).join('、')}${places.length > 3 ? ' 等处' : ''} 提到账号、密码或登录，这些内容和紧接的几行没有读取，请对照原件核对。`));
  }

  function safeParagraphs(items, warnings) {
    const result = [], places = []; let credentialBlock = false;
    for (const item of items) {
      if (credential.test(item.text)) { credentialBlock = true; places.push(item.locator); continue; }
      if (credentialBlock) {
        if (!headingType(item.text) && !isBusinessStart(item.text)) continue;
        credentialBlock = false;
      }
      result.push(item);
    }
    noteCredentials(places, warnings);
    return result;
  }

  function splitShipments(items) {
    const groups = [];
    let current = [], hasPol = false, hasPod = false, pendingHeading = -1;
    for (const item of items) {
      if (headingType(item.text)) {
        if ((hasPol || hasPod) && pendingHeading < 0) pendingHeading = current.length;
        current.push(item);
        continue;
      }
      if (isBusinessStart(item.text)) {
        const pol = /^(?:POL|PORT\s+OF\s+LOADING)\s*[:：]/i.test(item.text);
        if ((pol && hasPol) || (!pol && hasPod && pendingHeading >= 0)) {
          // A repeated port starts the next ticket. Carry its preceding heading with it.
          const next = pendingHeading >= 0 ? current.splice(pendingHeading) : [];
          groups.push(current);
          current = next;
          hasPol = hasPod = false;
        }
        if (pol) hasPol = true;
        else hasPod = true;
        pendingHeading = -1;
      } else {
        if (!current.length && !getCore().norDeclaration(item.text)) continue;
        if (/^[^:：]{1,120}[:：]\s*\S/.test(item.text)) pendingHeading = -1;
      }
      current.push(item);
    }
    if (hasPol || hasPod) groups.push(current);
    return groups;
  }

  function attachEvidence(document, rows, source) {
    document.evidence ||= {};
    const normalized = value => String(value).replace(/\s+/g, ' ').trim().toLowerCase();
    const rowWith = raw => raw && rows.find(row => normalized(row.text).includes(raw));
    for (const records of Object.values(document.evidence)) if (Array.isArray(records)) {
      for (const record of records) {
        const line = /^line (\d+)$/.exec(record.locator);
        const found = (line && rows[Number(line[1])-1]) ||
          rows.find(row => row.ref && (record.locator === row.ref || record.locator?.endsWith('!' + row.ref))) ||
          rowWith(normalized(record.raw));
        record.source = source; if (found) record.locator = found.locator;
      }
    }
    document.evidence.raw = rows.map(row => ({raw: row.text, source, locator: row.locator}));
    return document;
  }

  // The number format of every cell style in a workbook.
  async function cellFormats(zip, relations) {
    const part = descendants(relations, 'Relationship').find(node => /\/styles$/.test(node.attrs.Type));
    const sheet = children(part && await zip.xml(resolvePart('xl/workbook.xml', part.attrs.Target)) || {}, 'styleSheet')[0] || {};
    const list = (name, item) => children(children(sheet, name)[0] || {}, item);
    const own = new Map(list('numFmts', 'numFmt').map(node => [node.attrs.numFmtId, node.attrs.formatCode]));
    return list('cellXfs', 'xf').map(node => own.get(node.attrs.numFmtId) ?? cellText.builtIn(node.attrs.numFmtId));
  }

  // A cell as the sheet shows it. An error such as #N/A says nothing.
  function cellValue(kind, raw, format, date1904) {
    if (!raw.trim() || kind === 'e') return '';
    if (kind === 'b') return raw === '1' ? 'TRUE' : 'FALSE';
    return kind === 'n' ? cellText.numberText(raw, format, date1904) : raw;
  }

  const referenceSheet = /^(?:code\s*reference|字典|reference)$/i;
  // Names the visible sheets that were not read, each by its first cells.
  function noteSheets(documents, sheets, options) {
    const others = sheets.filter(({name, cells}) => cells.length && !referenceSheet.test(name.trim()));
    const rows = others.map(({name, cells}) => ({unused: true,
      raw: cells.slice(0, 8).map(cell => cell.value.trim()).join(' | ') + (cells.length > 8 ? ' …' : ''), meta: {source: options.name, locator: name}}));
    const declared = others.map(sheet => declaredGoods(sheet, options)).find(Boolean);
    for (const document of documents) {
      getCore().noteUnused(document, rows);
      if (declared) getCore().askDangerous(document, declared);
    }
    return documents;
  }
  // The dangerous goods that a sheet beside the booking lists. A blank form lists none.
  function declaredGoods({name, cells}, options) {
    let row;
    try { row = readDgSheet(cells, name, options)?.cargo.dg[0]; }
    catch (_) { return cells.some(cell => /^(?:UN\s*)?\d{4}$/i.test(cell.value.trim())) ? name : ''; }
    const number = row && declarationKey(row);
    return row ? [name, number && 'UN ' + number, row.imoClass && 'CLASS ' + row.imoClass].filter(Boolean).join(' · ') : '';
  }

  async function readXlsx(zip, options, dgOnly=false) {
    const workbook = await zip.xml('xl/workbook.xml', true), relations = await zip.xml('xl/_rels/workbook.xml.rels', true);
    const stringsXml = await zip.xml('xl/sharedStrings.xml'), strings = stringsXml ? descendants(stringsXml, 'si').map(richText) : [];
    const relationships = new Map(descendants(relations, 'Relationship').map(node => [node.attrs.Id, node]));
    const documents = [], warnings = [], supplements = [], unread = [], credentials = []; let ignored = 0, formats = [];
    const date1904 = /^(?:1|true)$/.test(descendants(workbook, 'workbookPr')[0]?.attrs.date1904);
    try { formats = await cellFormats(zip, relations); }
    catch (_) { warnings.push(issue('CELL_FORMATS_NOT_READ', 'Excel 的单元格格式无法读取，日期和编号可能与表格显示的不同，请对照原件核对。')); }
    for (const sheet of descendants(workbook, 'sheet')) {
      const relationship = relationships.get(localAttr(sheet, 'id'));
      if (!relationship || relationship.attrs.TargetMode === 'External') { warnings.push(issue('EXTERNAL_SHEET_IGNORED', '工作表含外部来源或缺少关系，已跳过。')); continue; }
      const part = resolvePart('xl/workbook.xml', relationship.attrs.Target);
      if (!part || !/^xl\//.test(part)) throw Error('Excel 工作表路径无效。');
      const xml = await zip.xml(part, true), cells = []; let formulas = 0, noCachedValue = 0;
      for (const cell of descendants(xml, 'c')) {
        const ref = cell.attrs.r || '';
        if (!/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(ref)) throw Error('Excel 单元格坐标无效。');
        const valueNode = children(cell, 'v')[0], raw = valueNode ? contents(valueNode) : '';
        if (children(cell, 'f').length) { formulas++; if (!valueNode) noCachedValue++; }
        const kind = cell.attrs.t || 'n', locator = `${sheet.attrs.name}!${ref}`;
        let value = kind === 'inlineStr' ? richText(cell) : cellValue(kind, raw, formats[cell.attrs.s || 0], date1904);
        if (kind === 's') {
          if (!/^\d+$/.test(raw) || Number(raw) >= strings.length) throw Error('Excel 共享文字索引损坏。');
          value = strings[Number(raw)];
        }
        if (credential.test(value)) credentials.push(locator);
        else if (value.trim()) cells.push({ref, value, exact: kind === 'n', source: options.name, locator});
        if (cells.length > MAX_CELLS) throw Error('单个工作表超过 20000 个非空单元格，请拆分文件。');
      }
      const visible = sheet.attrs.state !== 'hidden' && sheet.attrs.state !== 'veryHidden';
      if (visible) {
        const supplement = thaiMaterials()?.dgSheet(cells,sheet.attrs.name,options,'xlsx');
        if (supplement) {supplements.push(supplement); continue;}
      }
      if (dgOnly) {
        if (!visible) continue;
        const declaration=readDgSheet(cells,sheet.attrs.name,options);
        if(declaration){
          documents.push(declaration);
          if(noCachedValue)warnings.push(issue('FORMULA_CACHE_ONLY', `工作表 ${sheet.attrs.name} 的 ${formulas} 个公式仅读取已有缓存值，不执行公式；${noCachedValue} 个无缓存值。`));
        }
        continue;
      }
      const values = cells.map(cell => cell.value.trim());
      const booking = values.some(value => /^POL\b|^Port of Loading\b/i.test(value)) && values.some(value => /^POD\b|^Port of Discharge\b/i.test(value));
      if (!booking) { ignored++; if (visible) unread.push({name: sheet.attrs.name, cells}); continue; }
      if (formulas) warnings.push(issue('FORMULA_CACHE_ONLY', `工作表 ${sheet.attrs.name} 的 ${formulas} 个公式仅读取已有缓存值，不执行公式；${noCachedValue} 个无缓存值。`));
      const worksheetMerges = descendants(xml, 'mergeCell').map(cell => cell.attrs.ref);
      const document = getCore().parseCells(cells, {...options, worksheetMerges});
      documents.push(attachEvidence(document, cells.map(cell => ({...cell, text: cell.value})), options.name));
    }
    noteCredentials(credentials, warnings);
    if (supplements.length && (!documents.length || supplements.some(form => !form.empty))) {
      if (documents.length) throw Error('同一文件含多份泰国申报材料，无法核实同票归属，请按票拆分文件。');
      const result = thaiMaterials().combineDeclarations(supplements);
      return {...result, documents: noteSheets(result.documents, unread, options)};
    }
    if (!documents.length) throw Error(dgOnly?'Excel 中未找到可导入的危险品明细。':'Excel 中未发现包含 POL 和 POD 标签的订舱工作表。');
    if (ignored) warnings.push(issue('REFERENCE_SHEETS_SKIPPED', `已跳过 ${ignored} 个字典或非订舱工作表。`, 'info'));
    if ([...zip.files.keys()].some(name => /(?:externalLinks\/|vbaProject\.bin$)/i.test(name))) warnings.push(issue('ACTIVE_CONTENT_IGNORED', '宏和外部链接均未执行或加载。', 'info'));
    return {documents: noteSheets(documents, unread, options), warnings, source: {name: options.name, type: 'xlsx'}};
  }

  const routeKeys=['pol','pod','vessel','shipper','consignee'];
  const sheetDgFields={
    'fields.packageType':'packageType','fields.packageDesc':'packageDesc','fields.packages':'quantity',
    'fields.grossWeight':'grossWeight','fields.netWeight':'netWeight','fields.volume':'size',
    '@vent':'vent'
  };
  const readDgLabel=(core,label)=> {
    const field=core.fieldFor(label);
    return field?.startsWith('dg.')?field.slice(3):sheetDgFields[field];
  };
  const normalize=value=>String(value??'').normalize('NFKC').trim().toUpperCase().replace(/\s+/g,' ');
  const detailHasData=row=>Object.values(row||{}).some(value=>normalize(value));
  const declarationKey=row=>/^(?:UN\s*)?(\d{4})$/i.exec(normalize(row.unNo))?.[1]||'';

  function readDgSheet(cells,sheetName,options) {
    if(referenceSheet.test(sheetName.trim()))return null;
    const core=getCore(),source=options.name,byRow=new Map();
    for(const cell of cells){
      if(credential.test(cell.value))continue;
      const [,column,row]=/^([A-Z]+)(\d+)$/.exec(cell.ref);
      if(!byRow.has(Number(row)))byRow.set(Number(row),new Map());
      byRow.get(Number(row)).set(column,{...cell,locator:sheetName+'!'+cell.ref});
    }
    const lines=[...byRow].sort(([a],[b])=>a-b).map(([,row])=>row);
    function isDgHeader(cells){
      const values=[...cells.values()];
      const keys=values.map(cell=>readDgLabel(core,cell.value));
      const positions=[keys.indexOf('imoClass'),keys.indexOf('unNo')];
      return positions.every(index=>index>=0&&!/^(?:UN\s*)?\d/i.test(values[index+1]?.value.trim()||''));
    }
    const headers=lines.findIndex(isDgHeader);
    if(headers<0){
      const values=cells.map(cell=>core.fieldFor(cell.value));
      if(!values.includes('dg.unNo')&&!values.includes('dg.imoClass'))return null;
      const parsed=core.parseCells(cells.filter(cell=>!credential.test(cell.value)),options);
      return parsed.cargo.dg.some(detailHasData)?attachEvidence(parsed,cells.map(cell=>({...cell,text:cell.value,locator:sheetName+'!'+cell.ref})),source):null;
    }
    const fields=[...lines[headers]].flatMap(([column,cell])=>{
      const field=readDgLabel(core,cell.value);
      return field?[[column,field,cell.value]]:[];
    }).sort((a,b)=>Number(b[1]==='unNo')-Number(a[1]==='unNo'));
    if(new Set(fields.map(([,key])=>key)).size!==fields.length)
      throw Error('危险品 Excel 有重复列，请核对表头。');
    const document=core.parseCells(lines.slice(0,headers).flatMap(row=>[...row.values()]),options);
    const scopeFields=[...lines[headers]].flatMap(([column,cell])=>{
      const key=core.fieldFor(cell.value)?.replace(/^fields\./,'');
      return routeKeys.includes(key)?[[column,key]]:[];
    });
    document.cargo.dg=[];
    const known=new Set([...fields,...scopeFields].map(([column])=>column));
    core.noteUnused(document,[...lines[headers]].flatMap(([column,cell])=>{
      const values=known.has(column)?[]:lines.slice(headers+1).map(line=>line.get(column)?.value.trim()).filter(Boolean);
      if(values.every((value,i)=>value===String(i+1)))return [];
      return [{unused:true,raw:cell.value.trim().replace(/[:：]$/,'')+': '+values.slice(0,4).join(' / ')+(values.length>4?' …':''),meta:{source,locator:cell.locator}}];
    }));
    for(const line of lines.slice(headers+1)){
      if(isDgHeader(line))throw Error('同一危险品 Excel 含多个明细区，请按票拆分后导入。');
      const pairs=fields.flatMap(([column,field,label])=>{
        const cell=line.get(column);
        return cell?.value.trim()?[{text:label.replace(/[:：]\s*$/,'')+': '+cell.value.replace(/\r?\n/g,' '),locator:cell.locator,field,raw:cell.value,exact:cell.exact}]:[];
      });
      if(!pairs.length)continue;
      // A footnote in the first column can contain a number without being a declaration.
      const identified=pairs.some(({field,raw})=>field==='unNo'?!!declarationKey({unNo:raw}):
        field==='imoClass'&&/^[1-9](?:\.\d)?[A-S]?$/.test(core.thaiDG.normalizeClass(raw)));
      if(!identified&&!pairs.some(({field})=>!['unNo','imoClass'].includes(field)))continue;
      for(const [column,key] of scopeFields){
        const next=line.get(column)?.value;
        if(!normalize(next))continue;
        if(document.fields[key]&&normalize(document.fields[key])!==normalize(next))
          throw Error('同一危险品 Excel 含多票资料，请按票拆分后导入。');
        document.fields[key]=next;
      }
      const parsed=attachEvidence(core.parseText(pairs.map(pair=>pair.text).join('\n'),{...options,exact:pairs.map(pair=>pair.exact)}),pairs,source);
      const index=document.cargo.dg.length,row=parsed.cargo.dg[0];
      if(!detailHasData(row))continue;
      document.cargo.dg.push(row);
      const original=new Map(pairs.map(pair=>[pair.locator,pair.raw]));
      for(const [path,evidence] of Object.entries(parsed.evidence)){
        if(path.startsWith('cargo.dg.0.'))document.evidence[path.replace('cargo.dg.0.','cargo.dg.'+index+'.')]=evidence.map(entry=>
          original.has(entry.locator)?{...entry,raw:core.sanitizeText(original.get(entry.locator))}:entry);
      }
      for(const conflict of parsed.conflicts)if(conflict.path.startsWith('cargo.dg.0.'))
        document.conflicts.push({...conflict,path:conflict.path.replace('cargo.dg.0.','cargo.dg.'+index+'.')});
    }
    return document.cargo.dg.length?document:null;
  }

  async function importDgExcel(task,{name,bytes}={}) {
    name=String(name||'').split(/[\\/]/).at(-1);
    const type=name.split('.').at(-1).toLowerCase();
    if(!['xls','xlsx'].includes(type))throw Error('请选择 .xls 或 .xlsx 危险品 Excel 文件。');
    if(!task?.document||task.record||['attempting','unknown','saved','submitted','cancelled'].includes(task.execution?.state))
      throw Error('本票资料已锁定，请先核实订舱状态。');
    const input=asBytes(bytes);
    if(!input.length||input.length>MAX_FILE)throw Error('文件为空或大小超过 25MB，请拆分文件。');
    const options={name,region:task.document.region,dateOrder:task.dateOrder,source:name};
    const result=type==='xls'?thaiMaterials().readLegacy(input,options,type,readDgSheet):await readXlsx(zipDirectory(input),options,true);
    if(result.documents.length!==1)throw Error('同一危险品 Excel 含多票资料，请按票拆分后导入。');
    const parsed=result.documents[0],current=task.document,core=getCore();
    const ports=typeof module==='object'&&module.exports?require('./runtime.cjs').ports:root.SitcPorts;
    const same=(key,a,b)=>normalize(a)===normalize(b)||
      (['pol','pod'].includes(key)&&!!ports?.resolve(a).port&&ports.resolve(a).port.code===ports.resolve(b).port?.code);
    if(routeKeys.some(key=>parsed.fields[key]&&current.fields[key]&&!same(key,
      ['shipper','consignee'].includes(key)?parsed.fields[key].split('\n')[0]:parsed.fields[key],
      ['shipper','consignee'].includes(key)?current.fields[key].split('\n')[0]:current.fields[key])))
      throw Error('危险品 Excel 的订舱信息与本票不一致。请核对文件所属订舱。');
    const boxes=new Set((current.cargo.dgContainers||[]).map(box=>normalize(box.containerNo)).filter(Boolean));
    const sourceBoxes=(parsed.cargo.dgContainers||[]).map(box=>normalize(box.containerNo)).filter(Boolean);
    if(boxes.size&&sourceBoxes.length&&!sourceBoxes.some(number=>boxes.has(number)))
      throw Error('危险品 Excel 的箱号与本票不一致。请核对文件所属订舱。');
    const sourceRows=parsed.cargo.dg.map((row,index)=>({row,index})).filter(({row})=>detailHasData(row));
    if(!sourceRows.length)throw Error('Excel 中未找到可导入的危险品明细。');
    const incoming=core.emptyDocument(current.region);
    incoming.cargo.dgContainers=parsed.cargo.dgContainers||[];
    const used=new Set(),targets=new Map(),existing=current.cargo.dg;
    let nextIndex=existing.length;
    for(const {row,index} of sourceRows){
      const un=declarationKey(row);
      const refs=parsed.evidence['cargo.dg.'+index+'.unNo']||parsed.evidence['cargo.dg.'+index+'.imoClass']||[];
      const sameSource=existing.findIndex((entry,i)=>!used.has(i)&&declarationKey(entry)===un&&refs.some(ref=>
        [...(current.evidence['cargo.dg.'+i+'.unNo']||[]),...(current.evidence['cargo.dg.'+i+'.imoClass']||[])]
          .some(previous=>previous.source===ref.source&&previous.locator===ref.locator&&previous.raw===ref.raw)));
      const named=un?existing.flatMap((entry,i)=>declarationKey(entry)===un?[i]:[]):[];
      let target=sameSource;
      if(target<0&&named.length===1&&!used.has(named[0])&&sourceRows.filter(item=>declarationKey(item.row)===un).length===1)target=named[0];
      if(target<0&&named.length>1&&!named.every(i=>used.has(i)))throw Error('本票有重复 UN 编号。请核对危险品明细后再导入。');
      if(target<0)target=existing.findIndex((entry,i)=>!used.has(i)&&!detailHasData(entry));
      if(target<0)target=nextIndex++;
      used.add(target);
      targets.set(index,target);
      while(incoming.cargo.dg.length<=target)incoming.cargo.dg.push({});
      incoming.cargo.dg[target]={...row,...(un&&declarationKey(existing[target]||{})===un?{unNo:existing[target].unNo}:{})};
    }
    const mapPath=path=>path.replace(/^cargo\.dg\.(\d+)\./,(_,index)=>'cargo.dg.'+targets.get(Number(index))+'.');
    const detailPath=path=>/^cargo\.(?:dg|dgContainers)\.\d+\./.test(path);
    for(const [path,entries] of Object.entries(parsed.evidence)){
      if(detailPath(path)&&!mapPath(path).includes('.undefined.'))incoming.evidence[mapPath(path)]=entries;
    }
    if(parsed.evidence.unused)incoming.evidence.unused=parsed.evidence.unused;
    incoming.conflicts=parsed.conflicts.filter(item=>detailPath(item.path)&&!mapPath(item.path).includes('.undefined.')).map(item=>({...item,path:mapPath(item.path)}));
    const nextDocument=core.mergeDocument(current,incoming);
    nextDocument.cargo.sections ||= {};
    nextDocument.cargo.sections.dg=true;
    for(const [path,entries] of Object.entries(nextDocument.evidence))if(detailPath(path))
      nextDocument.evidence[path]=[...new Map(entries.map(entry=>[JSON.stringify(entry),entry])).values()];
    nextDocument.conflicts=[...new Map(nextDocument.conflicts.map(conflict=>[JSON.stringify(conflict),conflict])).values()];
    core.applyCargoClassification(nextDocument,{checkExplicit:true});
    return {task:{...structuredClone(task),document:nextDocument,updatedAt:new Date().toISOString()},count:sourceRows.length,warnings:result.warnings};
  }

  function paragraphText(node) {
    if (typeof node === 'string') return '';
    if (node.local === 't') return contents(node);
    if (node.local === 'tab') return '\t';
    if (node.local === 'br' || node.local === 'cr') return '\n';
    if (node.local === 'del' || node.local === 'instrText') return '';
    return node.children.map(paragraphText).join('');
  }

  function documentsFromParagraphs(paragraphs, options, warnings) {
    const core = getCore(), all = safeParagraphs(paragraphs, warnings), groups = splitShipments(all);
    const read = rows => attachEvidence(core.parseText(rows.map(row => row.text).join('\n'), options), rows, options.name);
    // One booking is read whole, because customers often write the shipper and the consignee above the ports.
    if (groups.length === 1 || !groups.length && options.allowSupplement) {
      const document = read(all);
      if (groups.length || Object.keys(document.evidence).some(core.isFieldEvidence)) return [document];
    }
    if (!groups.length) throw Error('未发现可靠的订舱资料分界，请提供含 POL/POD 标签的业务资料。');
    const taken = new Set(groups.flat());
    const above = all.filter(row => !taken.has(row)).map(({text, locator}) => ({unused: true, raw: text, meta: {source: options.name, locator}}));
    return groups.map(rows => core.noteUnused(read(rows), above));
  }

  function wordBlocks(body, positions) {
    const output = [];
    const visit = node => {
      if (typeof node === 'string') return;
      if (node.local === 'p') { const entry = positions.get(node); if (entry) output.push(entry); return; }
      if (node.local === 'tbl') {
        for (const row of children(node, 'tr')) {
          const cells = children(row, 'tc').map(cell => descendants(cell, 'p').map(paragraph => positions.get(paragraph)).filter(Boolean));
          for (let i = 0; i < cells.length; i += 2) {
            const left = cells[i], right = cells[i + 1];
            const label = left.map(entry => entry.text).join('\n');
            if (right?.length && /^[^:：\n]{1,80}[:：]?\s*$/.test(label)) {
              const value = right.map(entry => entry.text).join('\n');
              output.push({text: `${label.replace(/[:：]\s*$/, '')}: ${value}`, locator: `${left[0]?.locator || right[0].locator}–${right.at(-1).locator.replace('正文非空段落 ', '')}（表格）`});
            } else { output.push(...left, ...(right || [])); }
          }
        }
        return;
      }
      node.children.forEach(visit);
    };
    visit(body); return output;
  }

  async function readDocx(zip, options) {
    const xml = await zip.xml('word/document.xml', true), bodies = descendants(xml, 'body');
    if (bodies.length !== 1) throw Error('Word 正文 XML 缺失或损坏。');
    const body = bodies[0], paragraphs = [], positions = new Map();
    for (const paragraph of descendants(body, 'p')) {
      const text = paragraphText(paragraph).trim();
      if (text) { const entry = {text, locator: `正文非空段落 ${paragraphs.length + 1}`}; paragraphs.push(entry); positions.set(paragraph, entry); }
    }
    if (paragraphs.length > 20000) throw Error('Word 正文段落超过 20000 个，请拆分文件。');
    const tableCount = descendants(body, 'tbl').length, imageCount = descendants(body, 'blip').length + descendants(body, 'imagedata').length;
    const warnings = [];
    if (imageCount) warnings.push(issue('IMAGES_NOT_OCR', '文档中的图片未进行 OCR，请另行核对图片资料。'));
    if (tableCount && paragraphs.some(row => /^Letter of Indemnity$/i.test(row.text))) {
      const tables = descendants(body,'tbl').map(table => children(table,'tr').map(row =>
        children(row,'tc').map(cell => children(cell,'p').map(paragraphText).join('\n'))));
      const supplement = thaiMaterials()?.specialForm(paragraphs.map(row => row.text),tables,options,'docx');
      if (supplement) {supplement.warnings.push(...warnings); return supplement;}
    }
    return {documents: documentsFromParagraphs(wordBlocks(body, positions), options, warnings), warnings, source: {name: options.name, type: 'docx', paragraphCount: paragraphs.length, tableCount, imageCount}};
  }

  function pdfRows(items, page, transform) {
    const chunks = items.filter(item => item.str?.trim()).map(item => {
      const [a, b, c, d, x, y] = transform(item.transform);
      return {text: item.str, x, y, width: item.width, height: Math.hypot(c, d), horizontal: Math.abs(a) > Math.abs(b)};
    }).filter(chunk => chunk.horizontal).sort((left, right) => left.y - right.y || left.x - right.x);
    const lines = [];
    for (const chunk of chunks) {
      const last = lines.at(-1);
      const tolerance = Math.max(1.5, Math.min(4, chunk.height * 0.3));
      if (last && Math.abs(chunk.y - last.y) <= tolerance) last.chunks.push(chunk);
      else lines.push({y: chunk.y, chunks: [chunk]});
    }
    const {labelledField} = getCore();
    return lines.map(({chunks}, index) => {
      let text = '', end = -Infinity;
      for (const chunk of chunks.sort((left, right) => left.x - right.x)) {
        const gap = chunk.x - end;
        if (!text) text = chunk.text;
        else if (gap >= 5 && labelledField(text, chunk.text) && !/[:：=＝]\s*$/.test(text) && !/^[:：=＝]/.test(chunk.text.trimStart())) text = text.trimEnd() + ': ' + chunk.text.trimStart();
        else text += (gap > 1.5 && !/\s$/.test(text) && !/^[\s:：,.;)]/.test(chunk.text) ? ' ' : '') + chunk.text;
        end = Math.max(end, chunk.x + chunk.width);
      }
      return {text: text.trim(), locator: `PDF 第 ${page} 页 · 第 ${index + 1} 行`};
    });
  }

  async function readPdf(input, options) {
    const node = typeof module === 'object' && module.exports;
    // The source PDF build needs browser drawing constructors on load. This path extracts text only.
    if (node) for (const name of ['DOMMatrix', 'ImageData', 'Path2D']) root[name] ??= class {};
    const browserBase = node ? '' : new URL('vendor/pdfjs/', root.document.baseURI).href;
    const base = node ? __dirname.replace(/\\/g, '/') + '/vendor/pdfjs/' : browserBase;
    const pdfjs = node ? await import('./vendor/pdfjs/pdf.mjs') : await import(browserBase + 'pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = node ? './pdf.worker.mjs' : browserBase + 'pdf.worker.mjs';
    const task = pdfjs.getDocument({
      data: Uint8Array.from(input), cMapUrl: base + 'cmaps/', cMapPacked: true,
      standardFontDataUrl: base + 'standard_fonts/', useWasm: false, useWorkerFetch: false,
      enableXfa: false, isEvalSupported: false, stopAtErrors: true, verbosity: pdfjs.VerbosityLevel.ERRORS
    });
    const paragraphs = [], emptyPages = [];
    let pdf;
    try {
      pdf = await task.promise;
    } catch (error) {
      await task.destroy();
      if (error.name === 'PasswordException') throw Error('PDF 已加密，请导入可打开的 PDF 副本。');
      throw Error('无法读取 PDF，请检查文件是否损坏或从原文档重新导出。');
    }
    try {
      if (pdf.numPages > MAX_PDF_PAGES) throw Error('PDF 超过 150 页，请按票拆分后导入。');
      for (let number = 1; number <= pdf.numPages; number++) {
        const page = await pdf.getPage(number);
        const matrix = page.getViewport({scale: 1}).transform;
        const {items} = await page.getTextContent();
        if (items.length > MAX_CELLS) throw Error('PDF 单页文字过多，请从原文档导出或拆分页后重试。');
        const rows = pdfRows(items, number, item => pdfjs.Util.transform(matrix, item));
        if (!rows.length) emptyPages.push(number);
        if (paragraphs.length + rows.length > MAX_CELLS) throw Error('PDF 文字超过 20000 行，请拆分文件。');
        paragraphs.push(...rows);
        page.cleanup();
      }
      if (!paragraphs.length) throw Error('PDF 没有可提取的文字，请先 OCR 或从原文档导出可选中文本的 PDF。');
      const warnings = emptyPages.length ? [issue('PDF_NO_TEXT_PAGES', `PDF 第 ${emptyPages.join('、')} 页无可提取的文字。若为扫描页，请先 OCR 并核对资料。`)] : [];
      return {documents: documentsFromParagraphs(paragraphs, options, warnings), warnings,
        source: {name: options.name, type: 'pdf', pageCount: pdf.numPages}};
    } finally {
      await task.destroy();
    }
  }

  async function readFile({name, bytes, region = 'TH', dateOrder = 'AUTO', allowSupplement = false} = {}) {
    name = String(name || '').split(/[\\/]/).at(-1);
    const type = name.split('.').at(-1).toLowerCase();
    if (!['xlsx', 'docx', 'txt', 'xls', 'doc', 'pdf'].includes(type)) throw Error('不支持此文件格式。请使用 Excel、Word、PDF 或文本文件。');
    const input = asBytes(bytes);
    if (!input.length || input.length > MAX_FILE) throw Error('文件为空或大小超过 25MB，请拆分文件。');
    const options = {name, region, dateOrder, source: name, allowSupplement};
    if (type === 'pdf') return readPdf(input, options);
    if (type === 'doc') return thaiMaterials().readLegacy(input, options, type);
    if (type === 'xls') {
      const unread = [];
      const result = thaiMaterials().readLegacy(input, options, type, (cells, sheetName) => {
        const core = getCore();
        const hasPort = cells.some(cell => ['fields.pol', 'fields.pod'].includes(core.fieldFor(cell.value)));
        if (!hasPort) { unread.push({name: sheetName, cells}); return null; }
        return core.parseCells(cells, { ...options, source: `${name} · ${sheetName}` });
      });
      noteSheets(result.documents, unread, options);
      return result;
    }
    if (type === 'txt') {
      const text = decodeBytes(input);
      if (text.includes('\0')) throw Error('文本文件含二进制数据，请检查文件格式。');
      const paragraphs = text.split(/\r?\n/).map((line, i) => ({text: line.trim(), locator: `文本行 ${i + 1}`})).filter(row => row.text);
      if (paragraphs.length > 20000) throw Error('文本超过 20000 行，请拆分文件。');
      const warnings = [];
      return {documents: documentsFromParagraphs(paragraphs, options, warnings), warnings, source: {name, type}};
    }
    const zip = zipDirectory(input);
    return type === 'xlsx' ? readXlsx(zip, options) : readDocx(zip, options);
  }

  const api = {readFile,importDgExcel};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ShipmentImporters = api;
})(globalThis);
