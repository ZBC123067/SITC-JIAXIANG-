(function (root) {
  'use strict';

  const commonJS = typeof module === 'object' && module.exports;
  const core = () => commonJS ? require('./runtime.cjs').core : root.ShipmentCore;
  const sheetJS = () => commonJS ? require('./vendor/xlsx.full.min.cjs') : root.XLSX;
  const cellText = require('./cell-text.cjs');
  const warning = (code, message) => ({code, message, path:'source', level:'warning', phase:'data'});
  const unsupported = '旧版 Office 格式仅支持泰国危险品申报表和特种箱保函，请核对文件或另存为新版格式。';
  const ambiguousForms = '同一文件含多份泰国申报材料，无法核实同票归属，请按票拆分文件。';
  const emptyDG = '危险品申报表未填写业务资料，请提供客户已填写的表格。';
  // Use carrier references only for linking sheets in this import. They are never new booking/BL numbers.
  const referenceKeys = new WeakMap();
  const wordError = 'Word 保函正文或表格结构异常，请另存为 .docx 后导入。';
  const number = '(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?';
  const clean = value => String(value ?? '').normalize('NFKC').replace(/\r\n?/g, '\n').trim();
  const header = value => clean(value).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const measured = (input, units = '') => {
    const match = new RegExp('^(' + number + ')(?:\\s*(?:' + (units || '(?!)') + '))?$', 'i').exec(clean(input));
    return match ? match[1].replace(/,/g, '') : '';
  };

  function start(options) {
    const doc = core().emptyDocument(options.region);
    if (doc.region !== 'TH') throw Error('泰国补充材料请在泰国地区导入。');
    const warnings = [];
    const put = (path, value, locator, original = value) => {
      if (!clean(value)) return;
      const safe = core().sanitizeText(clean(value));
      if (!safe) return;
      const previous = core().getPath(doc, path);
      if (previous && previous !== safe) doc.conflicts.push({path, previous, next:safe, source:options.name});
      else core().setPath(doc, path, safe);
      (doc.evidence[path] ||= []).push({raw:core().sanitizeText(clean(original)), source:options.name, locator});
    };
    // The core asks a person whether 18.000 means eighteen or eighteen thousand. In a number cell that is clear.
    const putNumber = (path, value, locator, exact, original = value) => core().add(doc, path, value, {raw:original, source:options.name, locator, exact});
    const finish = (template, type) => {
      const evidence = Object.entries(doc.evidence);
      if (!evidence.length) throw Error(template === 'thai-dg' ? '危险品申报表未填写业务资料，请提供客户已填写的表格。' : '特种箱保函未填写箱货数据，请提供客户已填写的表格。');
      put('cargo.type', template === 'thai-dg' ? 'DG' : 'SPECIAL', template === 'thai-dg' ? 'DG Details' : 'Container No. and Dimension');
      doc.evidence.raw = evidence.flatMap(([,entries]) => entries);
      return {documents:[doc], warnings, source:{name:options.name, type, role:'supplement', template}};
    };
    return {doc, warnings, put, putNumber, finish};
  }

  function dgSheet(cells, sheetName, options, type) {
    // Only operate inside the declared Thai form. Never ingest the preprinted carrier or certification.
    if (!cells.some(cell => header(cell.value) === 'SITCTHAILANDDANGEROUSGOODSFORM')) return null;
    const grid = new Map(cells.map(cell => [cell.ref, clean(cell.value)])), exact = new Set(cells.filter(cell => cell.exact).map(cell => cell.ref));
    const locate = pattern => cells.find(cell => pattern.test(clean(cell.value)));
    const dgHead = locate(/^DG Details\s*$/i), boxes = locate(/^Container No\.?\s*$/i);
    if (!dgHead || !boxes) throw Error('危险品申报表缺少危险品明细或箱信息表头，请核对模板。');
    const {doc, warnings, put, putNumber, finish} = start(options);
    const colNumber = col => [...col].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);
    const bounds = ref => {const [,col,row] = ref.match(/^([A-Z]+)(\d+)$/); return {col:colNumber(col), row:Number(row)};};
    const cellAt = (col,row) => sheetJS().utils.encode_cell({c:col-1,r:row-1});
    const locator = ref => sheetName + '!' + ref;
    const {row:dgRow,col:dgCol} = bounds(dgHead.ref), {row:boxRow,col:boxCol} = bounds(boxes.ref);
    const issueAt = (path, raw, ref) => {
      // Unknown units or multiple values must not become a partial numeric value.
      warnings.push(warning('THAI_VALUE_REVIEW', '请核对材料原值（' + locator(ref) + '）：' + raw));
      (doc.evidence[path] ||= []).push({raw:core().sanitizeText(raw), source:options.name, locator:locator(ref)});
    };
    const write = (path, result, ref, raw) => result ? put(path,result,locator(ref),raw) : issueAt(path,raw,ref);
    function field(pattern, column, from, until, right, below, handler) {
      for (let row = from; row <= until; row++) {
        const labelRef = cellAt(column,row), label = grid.get(labelRef);
        if (!label) continue;
        const match = pattern.exec(label);
        if (!match) continue;
        const inline = clean(label.slice(match[0].length)).replace(/^\s*[:：]\s*/, '').trim();
        if (inline) handler(inline,labelRef);
        else {
          let found = false;
          for (let dx = 1; dx <= right && !found; dx++) {
            const ref = cellAt(column+dx,row);
            if (grid.get(ref)) {handler(grid.get(ref),ref); found = true;}
          }
          if (!found && below) {
            const ref = cellAt(column,row+1);
            if (grid.get(ref)) handler(grid.get(ref),ref);
          }
        }
        return;
      }
    }
    const simple = path => (raw,ref) => put(path,raw,locator(ref));
    const dg = key => 'cargo.dg.0.' + key;
    const dgFields = [
      [/^Description of Goods\b/i, 'fields.commodity'],
      [/^IMO Class\b/i,dg('imoClass')], [/^UN No\.?\s*/i,dg('unNo')],
      [/^Proper Shipping Name\b/i,dg('properShippingName')], [/^Chemical Name\b/i,dg('chemicalName')],
      [/^Subsidiary Class(?:\s*\(if any\))?/i,dg('subsidiaryRisk')], [/^Packing Group\b/i,dg('packageGroup')],
      [/^EMS No\.?\s*/i,dg('emsCode')], [/^Packaging Code\b/i,dg('packagingCode')],
      [/^Marine Pollutant(?:\s*\(\s*YES or NO\s*\))?/i,dg('marinePollutant')],
      [/^(?:Temperature Controlled|Temperature Control(?:led)? Required)\b/i,dg('temperatureControlled')]
    ];
    for (const [pattern,path] of dgFields) field(pattern,dgCol,dgRow+1,boxRow-1,3,false,(raw,ref) => {
      let value = raw;
      if (path === dg('unNo')) value = /^(?:UN\s*)?(\d{4})$/i.exec(raw)?.[1] || '';
      if (path === dg('temperatureControlled')) value = core().thaiDG.temperatureControlSetting(raw);
      if (path === dg('marinePollutant')) {
        value = /^(?:yes|y|是)$/i.test(raw) ? 'YES' : /^(?:no|n|否)$/i.test(raw) ? 'NO' : '';
      }
      write(path,value,ref,raw);
    });
    field(/^Flash Point(?:\s*\(if any\))?/i,dgCol,dgRow+1,boxRow-1,3,false,(raw,ref) => {
      const flash = /^([+-]?\d+(?:\.\d+)?)\s*°?\s*(C|F|CELSIUS|FAHRENHEIT)?$/i.exec(raw);
      write(dg('flashPoint'),flash?.[1],ref,raw);
      if (flash?.[2]) put(dg('flashPointUnit'),flash[2][0].toUpperCase(),locator(ref),raw);
    });
    const totalCol = boxCol+5;
    for (const [label,fieldKey,dgKey,units] of [
      [/^Total Gross mass\s*\(\s*kgs?\s*\)/i,'grossWeight','grossWeight','KGS?'],
      [/^Total Net mass\s*\(\s*kgs?\s*\)/i,'netWeight','netWeight','KGS?'],
      [/^Total Cube\s*\(\s*m3\s*\)/i,'volume','size','CBM|M3']
    ]) field(label,totalCol,dgRow+1,boxRow-1,1,true,(raw,ref) => {
      if (!measured(raw,units)) {issueAt('fields.'+fieldKey,raw,ref); return;}
      for (const path of ['fields.'+fieldKey,dg(dgKey)]) putNumber(path,raw,locator(ref),exact.has(ref));
    });
    field(/^Total Quantity\s*\(package type\)/i,totalCol,dgRow+1,boxRow-1,1,true,(raw,ref) => {
      const quantity = /^(\d+(?:,\d{3})*)\s*([a-z][a-z .()-]*)?$/i.exec(raw);
      if (!quantity) {issueAt(dg('quantity'),raw,ref); return;}
      for (const path of ['fields.packages',dg('quantity')]) put(path,quantity[1].replace(/,/g,''),locator(ref),raw);
      if (quantity[2]) for (const path of ['fields.packageType',dg('packageType')]) put(path,quantity[2].trim().toUpperCase(),locator(ref),raw);
    });
    for (const [label,column,path] of [
      [/^Shipper\s*(?=[:\n]|$)/i,boxCol,'fields.shipper'], [/^Consignee\s*(?=[:\n]|$)/i,boxCol,'fields.consignee'],
      [/^Port\/place of loading\b/i,dgCol,'fields.pol'], [/^Destination\b/i,dgCol,'fields.pod'],
      [/^Vessel\/flight no\. and date\b/i,boxCol,'fields.vessel'], [/^Shipping Marks\b/i,boxCol,'fields.shippingMark']
    ]) field(label,column,1,dgRow,0,true,simple(path));
    // The consignee's final destination and the port of discharge can differ. The booking uses final POD.
    if (!doc.fields.pod) field(/^Port\/place of discharge\b/i,boxCol,1,dgRow,0,true,simple('fields.pod'));
    field(/^Emergency Contact\b/i,boxCol+3,1,dgRow,0,true,(raw,ref) => {
      if (/^\+?[\d\s().-]{6,24}$/.test(raw)) put(dg('emergencyTel'),raw,locator(ref));
      else issueAt(dg('emergencyTel'),raw,ref);
    });
    const end = locate(/^CONTAINER(?:\/VEHICLE)? PACKING CERTIFICATE\b/i);
    const endRow = end ? bounds(end.ref).row : boxRow+11;
    if (endRow <= boxRow || endRow-boxRow > 500) throw Error('危险品申报表箱信息表格范围异常，请核对模板。');
    for (let row=boxRow+1; row<endRow; row++) {
      const idx = doc.cargo.dgContainers?.length || 0;
      ['containerNo','seal','equipmentType','netWeight','grossWeight','quantity'].forEach((key,col) => {
        const ref = cellAt(boxCol+col,row), raw = grid.get(ref);
        if (raw) put('cargo.dgContainers.'+idx+'.'+key,raw,locator(ref));
      });
    }
    if (doc.cargo.dg?.length === 1 && /^\d{4}$/.test(doc.cargo.dg[0].unNo)) {
      for (const row of doc.cargo.dgContainers || []) row.unNos = [doc.cargo.dg[0].unNo];
    }
    if (!Object.keys(doc.evidence).length) return {empty:true};
    const result = finish('thai-dg',type);
    const refs = {};
    for (const [name,pattern] of [['booking',/^BOOKING NO\.?/i],['bill',/^(?:BL|B\/L) NO\.?/i]]) {
      const label = locate(pattern);
      if (!label) continue;
      const {row,col} = bounds(label.ref);
      const line = clean(label.value).split('\n')[0];
      const inline = clean(line.replace(pattern,'').replace(/^\s*:/,''));
      const value = clean(inline || grid.get(cellAt(col,row+1))).toUpperCase();
      if (/^[A-Z0-9][A-Z0-9./-]{3,60}$/.test(value) && /\d/.test(value) && !/^0+$/.test(value)) refs[name] = value;
    }
    referenceKeys.set(result,refs);
    return result;
  }

  function combineDeclarations(forms) {
    const inUse = forms.filter(form => !form.empty);
    if (!inUse.length) throw Error(emptyDG);
    if (inUse.length===1) return inUse[0];
    for (const key of ['booking','bill']) {
      if (new Set(inUse.map(form => referenceKeys.get(form)?.[key]).filter(Boolean)).size>1) throw Error(ambiguousForms);
    }
    function sameBooking(a,b) {
      const first = a.documents[0], next = b.documents[0], keys = ['pol','pod','vessel'];
      const norm = v => clean(v).toUpperCase().replace(/\s+/g,' ');
      if (keys.some(k => first.fields[k] && next.fields[k] && norm(first.fields[k])!==norm(next.fields[k]))) return false;
      const left = referenceKeys.get(a), right = referenceKeys.get(b);
      if (['booking','bill'].some(key => left?.[key] && left[key]===right?.[key])) return true;
      if (!keys.every(k => first.fields[k] && next.fields[k])) return false;
      const numbers = new Set((first.cargo.dgContainers||[]).map(row => norm(row.containerNo)).filter(n => /^[A-Z]{4}\d{7}$/.test(n)));
      return (next.cargo.dgContainers||[]).some(row => numbers.has(norm(row.containerNo)));
    }
    const linked = [inUse[0]], pending = new Set(inUse.slice(1));
    for (let i=0;i<linked.length;i++) {
      for (const form of pending) if (sameBooking(linked[i],form)) {linked.push(form);pending.delete(form);}
    }
    if (pending.size) throw Error(ambiguousForms);
    const ids = inUse.map(form => form.documents[0].cargo.dg[0]?.unNo);
    if (ids.some(id => !/^\d{4}$/.test(id)) || new Set(ids).size!==ids.length)
      throw Error('危险品明细有空白或重复的 UN 编号，无法对应材料，请分开核对后再导入。');

    const result = {...inUse[0], warnings:inUse.flatMap(form => form.warnings)};
    const document = core().emptyDocument('TH');
    document.cargo.type = 'DG';
    document.cargo.dgContainers = [];
    // The figures on separate UN declarations have a per-declaration basis. Never copy or sum them as booking totals.
    const separate = new Set(['grossWeight','netWeight','volume','packages','packageType','commodity']);
    for (const form of inUse) {
      const doc = form.documents[0], index = document.cargo.dg.length, firstBox = document.cargo.dgContainers.length;
      document.cargo.dg.push({...doc.cargo.dg[0]});
      if (doc.fields.commodity) document.cargo.dg[index].descriptionOfGoods=doc.fields.commodity;
      document.cargo.dgContainers.push(...(doc.cargo.dgContainers || []));
      for (const [key,value] of Object.entries(doc.fields)) {
        if (separate.has(key) || !value) continue;
        if (document.fields[key] && document.fields[key]!==value) document.conflicts.push({path:'fields.'+key,previous:document.fields[key],next:value,source:form.source.name});
        else document.fields[key]=value;
      }
      const perDeclaration = path => path.startsWith('fields.') && separate.has(path.slice(7)) && path!=='fields.commodity';
      const target = path => path==='fields.commodity' ? 'cargo.dg.'+index+'.descriptionOfGoods' : path
        .replace(/^cargo\.dg\.0\./,'cargo.dg.'+index+'.')
        .replace(/^cargo\.dgContainers\.(\d+)\./,(_,i) => 'cargo.dgContainers.'+(firstBox+Number(i))+'.');
      for (const [path,entries] of Object.entries(doc.evidence)) if (!perDeclaration(path)) (document.evidence[target(path)] ||= []).push(...entries);
      for (const conflict of doc.conflicts) if (!perDeclaration(conflict.path)) document.conflicts.push({...conflict,path:target(conflict.path)});
    }
    result.documents = [document];
    result.warnings.push(warning('DG_TOTALS_PER_DECLARATION','同票多份危申表已按 UN 分项保留，请以整票资料核对总件毛体。'));
    return result;
  }

  function specialForm(lines, tables, options, type) {
    if (!lines.some(line => /^Letter of Indemnity$/i.test(clean(line)))) return null;
    const headings = ['CONTAINERNO','GROSSWEIGHT','LWHCM','OHCM','OLFORECM','OLAFTERCM','OWRIGHTCM','OWLEFTCM'];
    const matches = tables.map(rows => ({rows, columns:rows[0]?.map(header) || []}))
      .filter(({columns}) => headings.every(key => columns.filter(value => value === key || (key === 'GROSSWEIGHT' && /^GROSSWEIGHTKGS?$/.test(value))).length === 1));
    if (!matches.length) return null;
    const {doc, warnings, put, putNumber, finish} = start(options);
    for (const {rows,columns} of matches) {
      if (rows.length > 1000) throw Error('特种箱保函超过 1000 行，请拆分文件。');
      const table = tables.indexOf(rows)+1;
      for (const [idx, row] of rows.slice(1).entries()) {
        const get = heading => clean(row[columns.findIndex(value => value === heading || (heading==='GROSSWEIGHT' && /^GROSSWEIGHTKGS?$/.test(value)))]);
        if (headings.every(key => !get(key))) continue;
        const i = doc.cargo.special?.length || 0, base = 'cargo.special.'+i+'.';
        const loc = key => 'Table '+table+' / Row '+(idx+2)+' / '+key;
        const set = (key,value,head) => put(base+key,value,loc(head),get(head));
        const flag = (head,raw) => warnings.push(warning('SPECIAL_VALUE_REVIEW','请核对材料原值（'+loc(head)+'）：'+raw));
        const no = get('CONTAINERNO').toUpperCase().replace(/[\s-]/g,'');
        doc.cargo.special ||= [];
        doc.cargo.special.push({containerNo:''});
        if (/^[A-Z]{4}\d{7}$/.test(no)) set('containerNo',no,'CONTAINERNO');
        else if (/^(?:20|40|45)[A-Z0-9]{2}$/.test(no)) set('equipmentType',no,'CONTAINERNO');
        else if (no) flag('Container No.',get('CONTAINERNO'));
        if (!doc.cargo.special[i].containerNo) warnings.push(warning('SPECIAL_MISSING_CONTAINER','箱号缺失，请核对（'+loc('Container No.')+'）。'));
        const quantities = [
          ['GROSSWEIGHT','grossWeight','KGS?'], ['OHCM','overHeight','CM'],
          ['OLFORECM','overLengthFront','CM'], ['OLAFTERCM','overLengthBack','CM'],
          ['OWRIGHTCM','overWidthRight','CM'], ['OWLEFTCM','overWidthLeft','CM']
        ];
        for (const [head,key,units] of quantities) {
          const raw = get(head);
          if (!raw) continue;
          if (measured(raw,units)) putNumber(base+key,raw,loc(head));
          else flag(head,raw);
        }
        const raw = get('LWHCM');
        if (raw) {
          const pieces = raw.replace(/\s*CM$/i,'').split(/\s*[*×x]\s*/i);
          if (pieces.length === 3 && pieces.every(piece => measured(piece,'CM'))) {
            ['length','width','height'].forEach((key,j) => putNumber(base+key,pieces[j],loc('LWHCM'),false,raw));
          } else flag('LxWxH (cm)',raw);
        }
      }
    }
    if (!doc.cargo.special?.length) throw Error('特种箱保函未填写箱货数据，请提供客户已填写的表格。');
    for (const [i,line] of lines.entries()) {
      const vessel = /^Vessel\/Voyage\s*[:：]\s*(.+)$/i.exec(clean(line));
      if (vessel) put('fields.vessel',vessel[1],'Paragraph '+(i+1));
      const ports = /^POL\/POD\s*[:：]\s*([^/]+)\/([^/]+)$/i.exec(clean(line));
      if (ports) {
        put('fields.pol',ports[1],'Paragraph '+(i+1));
        put('fields.pod',ports[2],'Paragraph '+(i+1));
      }
    }
    return finish('thai-special',type);
  }

  function wordBody(input) {
    const cfb = sheetJS().CFB.read(input,{type:'array'});
    const stream = name => {
      const index = cfb.FullPaths.indexOf(cfb.FullPaths[0]+name);
      if (index<0) throw Error(wordError);
      return Uint8Array.from(cfb.FileIndex[index].content);
    };
    const data = stream('WordDocument'), fib = new DataView(data.buffer);
    if (data.length < 426 || fib.getUint16(0,true)!==0xa5ec || fib.getUint16(2,true)<0xc1) throw Error(wordError);
    const flags = fib.getUint16(10,true);
    if (flags & 0x8100) throw Error('无法读取受密码保护的 Office 材料。');
    // MS-DOC FibRgFcLcb97.fcClx -> PlcPcd maps logical main-story offsets to the active text pieces.
    // Reading contiguous bytes here would include discarded text from earlier edits.
    const table = stream(flags & 0x200 ? '1Table' : '0Table'), view = new DataView(table.buffer);
    let at = fib.getUint32(418,true);
    const end = at + fib.getUint32(422,true), storyLength = fib.getUint32(76,true);
    if (end>table.length || storyLength>1500000 || !storyLength) throw Error(wordError);
    while (at+3<=end && table[at]===1) at += 3+view.getUint16(at+1,true);
    if (at+5>end || table[at]!==2) throw Error(wordError);
    const size = view.getUint32(at+1,true), count = (size-4)/12;
    at+=5;
    if (at+size>end || !Number.isInteger(count) || count<1 || count>100000 || view.getUint32(at,true)!==0) throw Error(wordError);
    const pieces = [], wide = new TextDecoder('utf-16le',{ignoreBOM:true}), narrow = new TextDecoder('windows-1252');
    let read = 0;
    for (let i=0; i<count && read<storyLength; i++) {
      const start = view.getUint32(at+4*i,true), next = view.getUint32(at+4*i+4,true);
      if (start!==read || next<start) throw Error(wordError);
      const length = Math.min(next,storyLength)-start;
      const fc = view.getUint32(at+4*(count+1)+8*i+2,true);
      const compressed = Boolean(fc & 0x40000000);
      const offset = (fc & 0x3fffffff)/(compressed ? 2 : 1), stop = offset+length*(compressed ? 1 : 2);
      if (!Number.isInteger(offset) || stop>data.length) throw Error(wordError);
      pieces.push((compressed?narrow:wide).decode(data.subarray(offset,stop)));
      read += length;
    }
    if (read!==storyLength) throw Error(wordError);
    return pieces.join('');
  }

  function readLegacy(input, options, type, readDgSheet) {
    if (input.length<512 || ![0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1].every((byte,i) => input[i]===byte)) throw Error(unsupported);
    if (!sheetJS()) throw Error('Office 材料读取模块未加载，请重新打开工作台。');
    if (type==='doc') {
      let text;
      try { text = wordBody(input); } catch (err) { throw Error(err.message==='无法读取受密码保护的 Office 材料。'?err.message:wordError); }
      const lines = text.split('\r');
      const start = text.search(/(?:^|\r)Container No\.?\x07/i);
      if (start<0) throw Error(unsupported);
      const tokens = text.slice(start).replace(/^\r/,'').split('\x07'), rows = [];
      for (let i=0; i+8<tokens.length; i+=9) {
        if (tokens[i+8]!=='') throw Error(wordError);
        rows.push(tokens.slice(i,i+8));
      }
      const result = specialForm(lines,[rows],options,type);
      if (result) return result;
    } else {
      let book;
      try {book = cellText.readBook(input);}
      catch (_) {throw Error('无法读取旧版 Excel，请检查文件、移除密码或另存为 .xlsx。');}
      const forms = [], documents = [], date1904 = book.Workbook?.WBProps?.date1904;
      for (const [i,name] of book.SheetNames.entries()) {
        if (book.Workbook?.Sheets?.[i]?.Hidden) continue;
        const sheet = book.Sheets[name], cells=[];
        for (const [ref,cell] of Object.entries(sheet)) {
          if (ref.startsWith('!') || !['s','n','b'].includes(cell.t) || cell.v==null) continue;
          // Keep human-visible text, including leading zeroes on identifiers.
          const exact = cell.t==='n', value = clean(exact ? cellText.numberText(cell.v,cell.z,date1904) : cell.w ?? cell.v);
          if (value) cells.push({ref,value,exact});
          if (cells.length>20000) throw Error('单个工作表超过 20000 个非空单元格，请拆分文件。');
        }
        const result = dgSheet(cells,name,options,type);
        if (result) forms.push(result);
        else if (readDgSheet) {
          const document = readDgSheet(cells,name,options);
          if (document) documents.push(document);
        }
      }
      if (readDgSheet&&documents.length) {
        if (forms.some(form=>!form.empty)) throw Error(ambiguousForms);
        return {documents,warnings:[],source:{name:options.name,type}};
      }
      if (forms.length) return combineDeclarations(forms);
    }
    throw Error(unsupported);
  }

  const api = {dgSheet,specialForm,readLegacy,combineDeclarations};
  if (commonJS) module.exports=api;
  else root.ThaiMaterials=api;
})(globalThis);
