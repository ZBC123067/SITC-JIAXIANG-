(function (root) {
  'use strict';
  const VERSION = '0.8.49', SUPPORTED_V2_VERSIONS = new Set(['0.2.0', '0.2.1', '0.2.2', '0.2.3', '0.2.4', '0.2.5', '0.2.6', '0.2.7', '0.2.8', '0.2.9', '0.3.0', '0.3.1', '0.3.2', '0.3.3', '0.3.4', '0.3.5', '0.3.6', '0.3.7', '0.3.8', '0.3.9', '0.3.10', '0.3.11', '0.3.12', '0.3.13', '0.3.14', '0.3.15', '0.4.0', '0.4.1', '0.5.0', '0.5.1', '0.5.2', '0.6.0', '0.6.1', '0.6.2', '0.6.3', '0.6.4', '0.6.5', '0.6.6', '0.6.7', '0.6.8', '0.6.9', '0.6.10', '0.6.11', '0.6.12', '0.6.13', '0.6.14', '0.6.15', '0.6.16', '0.6.17', '0.6.18', '0.6.19', '0.6.20', '0.6.21', '0.6.22', '0.6.23', '0.6.24', '0.6.25', '0.6.26', '0.6.27', '0.6.28', '0.6.29', '0.6.30', '0.6.31', '0.6.32', '0.6.33', '0.6.34', '0.6.35', '0.6.36', '0.6.37', '0.6.38', '0.6.39', '0.6.40', '0.6.41', '0.6.42', '0.6.43', '0.6.44', '0.6.45', '0.6.46', '0.6.47', '0.6.48', '0.6.49', '0.6.50', '0.6.51', '0.6.52', '0.6.53', '0.6.54', '0.6.55', '0.6.56', '0.6.57', '0.6.58', '0.6.59', '0.6.60', '0.6.61', '0.6.62', '0.6.63', '0.6.64', '0.6.65', '0.6.66', '0.6.67', '0.6.68', '0.6.69', '0.6.70', '0.6.71', '0.6.72', '0.6.73', '0.6.74', '0.6.70', '0.6.75', '0.6.76', '0.6.77', '0.6.78', '0.6.79', '0.6.80', '0.6.81', '0.6.82', '0.6.83', '0.6.84', '0.6.85', '0.6.86', '0.6.87', '0.6.88', '0.6.89', '0.6.90', '0.6.91', '0.6.92', '0.6.93', '0.6.94', '0.6.95', '0.6.96', '0.6.97', '0.6.98', '0.6.99', '0.6.100', '0.6.101', '0.6.102', '0.6.103', '0.6.104', '0.6.105', '0.6.106', '0.7.0', '0.7.1', '0.7.2', '0.7.3', '0.7.4', '0.7.5', '0.7.6', '0.7.7', '0.7.8', '0.7.9', '0.7.10', '0.7.11', '0.7.12', '0.7.13', '0.7.14', '0.7.15', '0.7.16', '0.7.17', '0.7.18', '0.7.19', '0.7.20', '0.7.21', '0.7.22', '0.7.23', '0.7.24', '0.7.25', '0.7.26', '0.7.27', '0.7.28', '0.7.29', '0.7.30', '0.7.31', '0.7.32', '0.7.33', '0.7.34', '0.7.35', '0.7.36', '0.7.37', '0.7.38', '0.7.39', '0.7.40', '0.7.41', '0.7.42', '0.7.43', '0.7.44', '0.8.0', '0.8.1', '0.8.2', '0.8.3', '0.8.4', '0.8.5', '0.8.6', '0.8.7', '0.8.8', '0.8.9', '0.8.10', '0.8.11', '0.8.12', '0.8.13', '0.8.14', '0.8.15', '0.8.16', '0.8.17', '0.8.18', '0.8.19', '0.8.20', '0.8.21', '0.8.22', '0.8.23', '0.8.24', '0.8.25', '0.8.26', '0.8.27', '0.8.28', '0.8.29', '0.8.30', '0.8.31', '0.8.32', '0.8.33', '0.8.34', '0.8.35', '0.8.36', '0.8.37', '0.8.38', '0.8.39', '0.8.40', '0.8.41', '0.8.42', '0.8.43', '0.8.44', '0.8.45', '0.8.46', '0.8.47', '0.8.48', VERSION]);
  const KEY = 'sitc-booking-workspace-v2', LEGACY_KEY = 'sitc-booking-workspace-v1';
  const MAX_ATTACHMENT = 25 * 1024 * 1024, MAX_BACKUP_BYTES = 64 * 1024 * 1024;
  const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
  const clone = value => JSON.parse(JSON.stringify(value));
  const core = () => typeof module === 'object' && module.exports ? require('./core.js') : root.ShipmentCore;
  const now = () => new Date().toISOString();
  const unique = prefix => `${prefix}-${now().slice(0, 10).replaceAll('-', '')}-${root.crypto?.randomUUID?.() || Math.random().toString(36).slice(2)}`;

  function clean(value, depth = 0) {
    if (depth > 60) throw Error('备份结构过深，无法安全处理。');
    if (typeof value === 'string') return core().sanitizeText(value);
    if (Array.isArray(value)) return value.map(item => clean(item, depth + 1));
    if (object(value)) return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !/^(?:__proto__|constructor|prototype|password|passwd|pwd|username|credentials?|login|api_?key|authorization|secret|authToken|accessToken|refreshToken|cookies?)$/i.test(key))
      .map(([key, item]) => [key, clean(item, depth + 1)]));
    return value;
  }

  function emptyState() {
    return {schemaVersion: 2, version: VERSION, tasks: [], settings: {lastRegion: 'TH', dateOrders: {TH: 'AUTO', ID: 'AUTO', MY_WEST: 'AUTO', SH: 'AUTO'}, watchEnabled: false, pollMinutes: 2, scheduleRangeWeeks:core().DEFAULT_WORKBENCH_RANGE_WEEKS}};
  }

  function addMissingDocumentFields(document,editable=true) {
    if (object(document?.fields) && !Object.hasOwn(document.fields, 'commodityName')) document.fields.commodityName = '';
    if (document?.cargo && editable) {
      core().normalizeBookingCargo(document);
      if(!document.cargo.reeferMode&&core().norDeclaration(document.raw))document.cargo.reeferMode='NOR';
      core().applyCargoClassification(document);
      core().applyFieldDefaults(document);
    }else if(document?.cargo&&!document.cargo.type)core().applyCargoClassification(document);
    return document;
  }

  function recoverExcelVessel(task) {
    const {document}=task,path='fields.vessel',C=core();
    const fieldIncomplete=!C.completeVesselVoyage(document.fields.vessel);
    const original=task.customerSchedule?.vessel;
    const originalIncomplete=typeof original==='string'&&!C.completeVesselVoyage(original);
    if(!fieldIncomplete&&!originalIncomplete)return;
    const entries=Array.isArray(document.evidence[path])?document.evidence[path]:[];
    if(entries.some(entry=>['operator-edit','operator-conflict-choice'].includes(entry?.source))||
      document.conflicts.some(conflict=>conflict?.path===path))return;

    const candidates=new Map();
    const spreadsheet=entry=>/\.xlsx?$/i.test(entry?.source||'');
    const excelCell=entry=>spreadsheet(entry)&&/^(.+)!([A-Z]{1,3}[1-9]\d{0,6})$/.exec(entry?.locator||'');
    const keep=(raw,evidence)=>{
      const value=C.completeVesselVoyage(raw);
      if(value)candidates.set(value.toUpperCase(),{value,evidence});
    };
    for(const entry of entries){
      if(spreadsheet(entry)&&/^.+![A-Z]{1,3}[1-9]\d{0,6}(?: \+ [A-Z]{1,3}[1-9]\d{0,6})?$/.test(entry.locator||''))
        keep(entry.raw,[entry]);
    }
    if(!candidates.size&&Array.isArray(document.evidence.raw)){
      const sheets=new Map();
      for(const entry of document.evidence.raw){
        const cell=excelCell(entry);
        if(!cell)continue;
        const key=JSON.stringify([entry.source,cell[1]]);
        if(!sheets.has(key))sheets.set(key,new Map());
        const sheet=sheets.get(key),previous=sheet.get(cell[2]);
        if(previous&&previous.value!==entry.raw)return;
        sheet.set(cell[2],{ref:cell[2],value:entry.raw,source:entry.source,locator:entry.locator});
      }
      for(const cells of sheets.values()){
        const parsed=C.parseCells([...cells.values()],{region:document.region});
        if(parsed.conflicts.some(conflict=>conflict.path===path))return;
        keep(parsed.fields.vessel,parsed.evidence[path]||[]);
      }
    }
    if(candidates.size!==1)return;
    const {value,evidence}=candidates.values().next().value;
    const shipName=value.slice(0,value.lastIndexOf(' ')).toUpperCase();
    const matchesPartial=field=>!field||field.normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase()===shipName;
    const restoreField=fieldIncomplete&&matchesPartial(document.fields.vessel)&&
      (!task.route||C.completeVesselVoyage(task.route.vessel).toUpperCase()===value.toUpperCase());
    const restoreOriginal=originalIncomplete&&matchesPartial(original);
    if(restoreField)document.fields.vessel=value;
    if(restoreOriginal)task.customerSchedule.vessel=value;
    if((restoreField||restoreOriginal)&&!entries.length&&evidence.length)document.evidence[path]=evidence;
  }

  // v0.8.36 left iLog EDI codes in the editable booking rows. Keep the original
  // response, operator selections, execution mode and any submitted records intact.
  function recoverIlogCargo(task) {
    const { grade, declarations } = typeof module === 'object' && module.exports
      ? require('./ilog-cargo-types.js') : root.ShipmentIlogCargoTypes;
    const doc = task.document;
    const untouched = path => {
      const entries = doc.evidence[path];
      return !entries?.length || (Array.isArray(entries) && entries.at(-1)?.source === 'iLog API');
    };
    const convert = (row, index) => {
      if (/^\d{4}$/.test(row?.cargoType) && untouched('containers.' + index + '.cargoType')) {
        row.cargoType = grade(row.cargoType);
      }
    };
    doc.containers.forEach(convert);
    // Resolving an existing quantity conflict should not put the old code back.
    for (const conflict of doc.conflicts) {
      if (conflict?.path !== 'containers' || conflict.source !== 'iLog 箱量汇总') continue;
      for (const side of ['previous', 'next']) {
        let rows;
        try { rows = JSON.parse(conflict[side]); } catch { continue; }
        if (!Array.isArray(rows)) continue;
        rows.forEach(convert);
        conflict[side] = JSON.stringify(rows);
      }
    }
    const { special } = declarations(task.ilogSource);
    if (/^\d{4}$/.test(special) && !doc.cargo.subtype && untouched('cargo.subtype') && untouched('cargo.type')) {
      doc.cargo.subtype = grade(special);
      doc.evidence['cargo.subtype'] = [{ source: 'iLog API', locator: task.ilogSource.bkNo + ' · cargoType', raw: special }];
    }
  }

  function normalizeState(state,{recoverVessel=false}={}) {
    const snapshot = clean(clone(state)); snapshot.version = VERSION;
    const {settings}=snapshot;
    const {DEFAULT_SCHEDULE_RANGE_WEEKS,DEFAULT_WORKBENCH_RANGE_WEEKS}=core();
    if(settings.scheduleRangeWeeks===DEFAULT_SCHEDULE_RANGE_WEEKS&&!settings.scheduleRangeWeeksCustomized){
      // Before the preference had its own marker, a task audit entry recorded an operator's change back to two weeks.
      const selectedTwoWeeks=snapshot.tasks.some(task=>task.logs.some(entry=>entry?.stage==='船期查询条件'&&
        /^查询时间范围（周）：[134] → 2；需要重新查询船期。$/.test(entry.message)));
      if(selectedTwoWeeks)settings.scheduleRangeWeeksCustomized=true;
      else settings.scheduleRangeWeeks=DEFAULT_WORKBENCH_RANGE_WEEKS;
    }
    settings.scheduleRangeWeeks??=DEFAULT_WORKBENCH_RANGE_WEEKS;
    settings.dateOrders.SH??='AUTO';
    for (const task of snapshot.tasks) {
      const editable=!task.record&&!['attempting','unknown','saved','submitted','cancelled'].includes(task.execution?.state);
      if (editable && state.version === '0.8.36' && task.sourceKind === 'ilog' && task.ilogSource) recoverIlogCargo(task);
      addMissingDocumentFields(task.document,editable);
      if(editable&&recoverVessel)recoverExcelVessel(task);
      const {fields,evidence}=task.document;
      if(editable&&!fields.etd&&fields.etdRaw&&!evidence['fields.etd']?.some(entry=>entry.source==='operator-edit')){
        fields.etd=core().dateValue(fields.etdRaw,task.dateOrder,new Date(task.createdAt));
      }
    }
    return snapshot;
  }

  function createTask(document, {sourceName = '业务资料', id} = {}) {
    const timestamp = now();
    return {id: id || unique('JX'), document: addMissingDocumentFields(clean(clone(document))), sourceName: core().sanitizeText(String(sourceName)), createdAt: timestamp, updatedAt: timestamp,
      route: null, attachments: [], execution: {state: 'idle'}, record: null, receipts: [], logs: []};
  }
  function removeTask(state,id){
    const task=state.tasks.find(item=>item.id===id);
    if(!task)throw Error('要删除的资料已不存在。');
    const tasks=state.tasks.filter(item=>item.id!==id);
    const usedAttachments=new Set(tasks.flatMap(item=>item.attachments.map(attachment=>attachment.id)));
    const attachmentIds=task.attachments.map(attachment=>attachment.id).filter(attachmentId=>!usedAttachments.has(attachmentId));
    return {state:{...state,tasks},attachmentIds};
  }

  function assignPartyNames(state, tasks) {
    const counters = {...state.settings.partyCounters};
    for (const task of tasks) {
      const party = core().sanitizeText(task.document.fields.bookingParty).split('\n')[0].trim();
      if (!party || task.customName || task.partyName) continue;
      const key = 'party:' + party.normalize('NFKC').replace(/\s+/g, ' ').toUpperCase();
      const number = (counters[key] || 0) + 1;
      if (!Number.isSafeInteger(number)) throw Error('订舱方序号超出范围。');
      counters[key] = number;
      task.partyName = {party, number};
    }
    return counters;
  }

  function validDocument(document) {
    return object(document) && document.schemaVersion === 2 && ['TH', 'ID', 'MY_WEST', 'SH'].includes(document.region)
      && object(document.fields) && Object.values(document.fields).every(value => typeof value === 'string')
      && object(document.cargo) && ['', 'DRY', 'REEFER', 'DG','SPECIAL'].includes(document.cargo.type)
      && (!Object.hasOwn(document.cargo,'reeferMode')||['NOR','OPERATING'].includes(document.cargo.reeferMode))
      && (!Object.hasOwn(document,'defaultedFields')||object(document.defaultedFields)&&Object.entries(document.defaultedFields).every(([key,value])=>value===true&&
        ['freeTime','transportTerms','commodityName','packageDesc'].includes(key)))
      && (!Object.hasOwn(document.cargo,'typeOrigin') || ['default','detected'].includes(document.cargo.typeOrigin))
      && object(document.cargo.reefer) && Array.isArray(document.cargo.dg) && document.cargo.dg.every(row => object(row) && Object.values(row).every(value => typeof value === 'string'))
      && ['special','extraReefers','soc','hanging'].every(key=>!Object.hasOwn(document.cargo,key)||Array.isArray(document.cargo[key])&&document.cargo[key].every(row=>object(row)&&Object.values(row).every(value=>typeof value==='string')))
      && (!Object.hasOwn(document.cargo,'sections')||object(document.cargo.sections)&&Object.entries(document.cargo.sections).every(([key,value])=>['dg','reefer','special','soc','hanging'].includes(key)&&typeof value==='boolean'))
      && (!Object.hasOwn(document.cargo,'dgContainers')||Array.isArray(document.cargo.dgContainers)&&document.cargo.dgContainers.every(row=>object(row)&&Object.entries(row).every(([key,value])=>key==='unNos'?Array.isArray(value)&&value.every(un=>typeof un==='string'):typeof value==='string')))
      && Array.isArray(document.containers) && document.containers.every(row => object(row) && typeof row.type === 'string' && ['string', 'number'].includes(typeof row.quantity))
      && object(document.routing) && object(document.evidence) && Array.isArray(document.conflicts) && Array.isArray(document.notes) && typeof document.raw === 'string';
  }

  function validAttachment(item) {
    return object(item) && typeof item.id === 'string' && item.id.length > 0 && typeof item.name === 'string'
      && Number.isInteger(item.size) && item.size >= 0 && item.size <= MAX_ATTACHMENT && typeof item.type === 'string'
      && typeof item.kind === 'string' && /^[a-f\d]{64}$/i.test(item.sha256) && typeof item.reviewed === 'boolean';
  }

  function validIlogSource(source) {
    const fields = value => object(value) && Object.values(value).every(item => typeof item === 'string');
    // 0.8.39: a booking read by its iLog 业务编号 may have no master B/L yet. 上海 iLog is target 'sh'.
    if (!object(source) || !['hk', 'th', 'id', 'my', 'sh'].includes(source.target) ||
        !['jobOrderId', 'bkNo', 'readAt'].every(key => typeof source[key] === 'string' && source[key].trim()) ||
        (Object.hasOwn(source, 'source') && (source.source !== 'page' || source.target === 'th')) ||
        !(typeof source.officeId === 'string' && (source.officeId.trim() || source.source === 'page')) ||
        (Object.hasOwn(source, 'lookupBy') && !['bkNo', 'mblNo'].includes(source.lookupBy)) ||
        (source.lookupBy !== 'bkNo' && !(typeof source.mblNo === 'string' && source.mblNo.trim()))) return false;
    const { customer, shipper, consignee, notifier, cargo, bookingRoute, qtContainers, containers, ...main } = source;
    return [main, customer, shipper, consignee, notifier, cargo].every(fields) &&
      (bookingRoute === undefined || fields(bookingRoute)) &&
      [qtContainers, containers].every(rows => Array.isArray(rows) && rows.every(fields));
  }

  function validScheduleQuery(query) {
    const keys=['startDate','mode','por','vessel'];
    return object(query)&&keys.every(key=>typeof query[key]==='string')
      &&Object.keys(query).every(key=>keys.includes(key)||['pot','potManual','autoMode','modeFromPot','startFollowsEtd','startFollowsToday','manualStart','rangeManual','rangeWeeks','porFollowsPol','vesselFollowsCustomer','vesselManual'].includes(key))&&['','DIRECT','TRANSFER'].includes(query.mode)
      &&(!Object.hasOwn(query,'pot')||typeof query.pot==='string')
      &&(!Object.hasOwn(query,'vesselFollowsCustomer')||typeof query.vesselFollowsCustomer==='boolean')
      &&(!Object.hasOwn(query,'rangeWeeks')||core().SCHEDULE_RANGE_WEEKS.includes(query.rangeWeeks))
      &&['autoMode','modeFromPot','potManual','startFollowsEtd','startFollowsToday','manualStart','rangeManual','vesselManual'].every(key=>!Object.hasOwn(query,key)||query[key]===true)
      &&(!Object.hasOwn(query,'porFollowsPol')||query.porFollowsPol===true&&query.mode==='TRANSFER');
  }

  function validateState(state) {
    try {
      if (!object(state) || state.schemaVersion !== 2 || !SUPPORTED_V2_VERSIONS.has(state.version) || !Array.isArray(state.tasks) || state.tasks.length > 10000) return false;
      const ids = new Set();
      for (const task of state.tasks) {
        if (!object(task) || typeof task.id !== 'string' || !task.id.trim() || ids.has(task.id) || !validDocument(task.document)
          || typeof task.sourceName !== 'string' || typeof task.createdAt !== 'string' || typeof task.updatedAt !== 'string'
          || ((task.sourceKind === 'ilog' || Object.hasOwn(task,'ilogSource')) && !validIlogSource(task.ilogSource))
          || (Object.hasOwn(task,'customName') && typeof task.customName !== 'string')
          || (task.partyName !== undefined && (!object(task.partyName) || typeof task.partyName.party !== 'string' ||
            !task.partyName.party.trim() || !Number.isSafeInteger(task.partyName.number) || task.partyName.number < 1))
          || !object(task.execution) || typeof task.execution.state !== 'string' || !Array.isArray(task.attachments) || !task.attachments.every(validAttachment)
          || !Array.isArray(task.logs) || !Array.isArray(task.receipts) || !(task.record === null || object(task.record)) || !(task.route === null || object(task.route))
          || (Object.hasOwn(task,'scheduleQuery')&&!validScheduleQuery(task.scheduleQuery))) return false;
        ids.add(task.id);
      }
      const settings = state.settings;
      return object(settings) && (settings.partyCounters === undefined || (object(settings.partyCounters) &&
        Object.entries(settings.partyCounters).every(([key,n])=>key.startsWith('party:') && Number.isSafeInteger(n) && n >= 0))) &&
        (!Object.hasOwn(settings,'scheduleRangeWeeks') || core().SCHEDULE_RANGE_WEEKS.includes(settings.scheduleRangeWeeks)) &&
        (!Object.hasOwn(settings,'scheduleRangeWeeksCustomized') || typeof settings.scheduleRangeWeeksCustomized === 'boolean') &&
        ['TH', 'ID', 'MY_WEST', 'SH'].includes(settings.lastRegion) && typeof settings.watchEnabled === 'boolean'
        && Number.isFinite(settings.pollMinutes) && settings.pollMinutes > 0 && object(settings.dateOrders)
        && ['TH', 'ID', 'MY_WEST'].every(region => ['AUTO', 'DMY', 'MDY', 'YMD'].includes(settings.dateOrders[region]))
        // 上海 (0.8.39) is optional: data saved by earlier versions has no date order for it yet.
        && (settings.dateOrders.SH === undefined || ['AUTO', 'DMY', 'MDY', 'YMD'].includes(settings.dateOrders.SH));
    } catch (_) { return false; }
  }

  function parsePayload(payload) {
    if (typeof payload === 'string') {
      if (payload.length > Math.ceil(MAX_BACKUP_BYTES * 1.5)) throw Error('备份大小超过限制，请分批导出。');
      try { return JSON.parse(payload); } catch (_) { throw Error('备份 JSON 格式损坏。'); }
    }
    if (!object(payload)) throw Error('备份格式或结构无效。');
    return payload;
  }

  function migrateBackup(payload) {
    const outer = parsePayload(payload), value = outer.state || outer;
    if (value.schemaVersion === 2) {
      if (!validateState(value)) throw Error('v2 任务备份结构无效，未导入。');
      return normalizeState(value,{recoverVessel:true});
    }
    if (value.version !== 1 || !Array.isArray(value.tasks)) throw Error('不支持此备份版本或任务结构。');
    const state = emptyState();
    for (const old of value.tasks) {
      if (!object(old) || typeof old.id !== 'string' || !object(old.data?.fields)) throw Error('旧版任务结构无效，未迁移。');
      const document = core().emptyDocument('TH'), fields = old.data.fields;
      for (const key of Object.keys(document.fields)) if (fields[key] != null) document.fields[key] = core().sanitizeText(String(fields[key]));
      const special = core().parseText(`Cargo Type: ${fields.cargoType || ''}\nShipping Mode: ${fields.shippingMode || ''}\nPOT: ${fields.pot || ''}`);
      document.cargo = special.cargo; document.routing = special.routing;
      if (fields.containerType || fields.quantity) document.containers.push({type: String(fields.containerType || ''), quantity: String(fields.quantity || ''), cargoType: core().containerCargoFallback(special)});
      if (document.cargo.typeOrigin) core().applyCargoClassification(document);
      document.raw = core().sanitizeText(String(old.data.raw || ''));
      document.notes = Array.isArray(old.data.notes) ? old.data.notes.map(String) : [];
      document.conflicts = Array.isArray(old.data.conflicts) ? old.data.conflicts.map(item => ({path: `fields.${item.field || ''}`, previous: String(item.previous || ''), next: String(item.next || ''), source: 'legacy-local'})) : [];
      for (const [field, records] of Object.entries(old.data.sources || {})) if (Array.isArray(records)) document.evidence[`fields.${field}`] = records.map(raw => ({raw: String(raw), source: 'legacy-local', locator: `v0.1 ${field}`}));
      const task = createTask(document, {id: old.id, sourceName: old.source || '旧版资料'});
      task.logs = clean(Array.isArray(old.logs) ? old.logs : []);
      task.execution = {state: old.attempted || old.bookingNo ? 'unknown' : old.filled ? 'filled' : 'idle', attempted: !!old.attempted, migrated: true};
      if (old.bookingNo || old.siteStatus) {
        const identifier = String(old.bookingNo || '');
        task.record = {applicationNo: /^EGBK/i.test(identifier) ? identifier : '', carrierBookingNo: /^BKSIT/i.test(identifier) ? identifier : '', billOfLadingNo: '',
          status: String(old.siteStatus || ''), confirmationVerified: false, legacyIdentifier: identifier,
          source: {kind: 'legacy-local', verified: false, observedAt: '', recordIdentity: '', summary: '旧版本地记录，需重新核实对应网站申请。'}};
      }
      state.tasks.push(task);
    }
    if (!validateState(state)) throw Error('旧版迁移后的任务结构无效或任务号重复。');
    return normalizeState(state);
  }

  async function digest(blob) {
    const crypto = root.crypto || (typeof module === 'object' && module.exports ? require('node:crypto').webcrypto : null);
    if (!crypto?.subtle) throw Error('附件 SHA-256 校验不可用，请在扩展或 localhost 安全环境打开。');
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(byte => byte.toString(16).padStart(2, '0')).join('');
  }

  function createRepository() {
    let queue = Promise.resolve(), dbPromise, lastWriteId;
    async function readValue(key) {
      if (root.chrome?.storage?.local) return (await root.chrome.storage.local.get(key))[key] ?? null;
      if (!root.localStorage) throw Error('本地任务存储不可用，请在浏览器扩展或允许存储的页面打开。');
      const text = root.localStorage.getItem(key); return text == null ? null : JSON.parse(text);
    }
    async function writeValue(value) {
      if (root.chrome?.storage?.local) await root.chrome.storage.local.set({[KEY]: value});
      else {
        if (!root.localStorage) throw Error('本地任务存储不可用。');
        root.localStorage.setItem(KEY, JSON.stringify(value));
      }
    }
    async function load() {
      try {
        const saved = await readValue(KEY);
        lastWriteId = saved?.workspaceWriteId || '';
        if (saved != null) return migrateBackup(saved);
        const legacy = await readValue(LEGACY_KEY); return legacy == null ? emptyState() : migrateBackup(legacy);
      } catch (error) { throw Error('读取本机任务失败：' + error.message); }
    }
    async function save(state) {
      if (!validateState(state)) throw Error('任务结构无效，未保存。');
      const snapshot = normalizeState(state);
      const write = async () => {
        if (!root.navigator?.locks) return writeValue(snapshot);
        return root.navigator.locks.request(KEY, async () => {
          const stored = await readValue(KEY);
          if (lastWriteId !== undefined && lastWriteId !== (stored?.workspaceWriteId || '')) {
            throw Error('另一个工作台已更新资料，请重新打开工作台读取最新记录。');
          }
          snapshot.workspaceWriteId = unique('write');
          await writeValue(snapshot);
          lastWriteId = snapshot.workspaceWriteId;
        });
      };
      const pending = queue.catch(() => {}).then(write); queue = pending;
      try { await pending; } catch (error) { throw Error('本机保存失败，请立即导出备份：' + error.message); }
    }
    function database() {
      if (!root.indexedDB) return Promise.reject(Error('IndexedDB 附件存储不可用；原件未保存。'));
      if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
          const request = root.indexedDB.open('sitc-booking-attachments-v2', 1);
          request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('attachments')) request.result.createObjectStore('attachments', {keyPath: 'id'}); };
          request.onerror = () => reject(Error('附件存储打开失败：' + (request.error?.message || 'IndexedDB error')));
          request.onblocked = () => reject(Error('附件存储升级被其他窗口阻止，请关闭旧工作台后重试。'));
          request.onsuccess = () => { request.result.onversionchange = () => {request.result.close(); dbPromise = null;}; resolve(request.result); };
        }).catch(error => { dbPromise = null; throw error; });
      }
      return dbPromise;
    }
    async function transaction(mode, action) {
      const db = await database();
      return new Promise((resolve, reject) => {
        let result;
        const tx = db.transaction('attachments', mode);
        tx.oncomplete = () => resolve(result);
        tx.onerror = tx.onabort = () => reject(Error('附件存储操作失败：' + (tx.error?.message || 'IndexedDB transaction error')));
        try { const request = action(tx.objectStore('attachments')); request.onsuccess = () => { result = request.result; }; }
        catch (error) { try {tx.abort();} catch (_) {} reject(Error('附件存储操作失败：' + error.message)); }
      });
    }
    async function getEntry(id) { return transaction('readonly', store => store.get(id)); }
    async function getAttachment(id) { const entry = await getEntry(id); return entry?.blob || null; }
    async function deleteAttachments(ids){
      if(!ids.length)return;
      const db=await database();
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('attachments','readwrite');
        tx.oncomplete=resolve;tx.onabort=()=>reject(Error('本地附件清理失败：'+(tx.error?.message||'IndexedDB transaction error')));
        const store=tx.objectStore('attachments');
        for(const id of ids)store.delete(id);
      });
    }
    async function putAttachment(file, {taskId, kind = 'MSDS'} = {}) {
      if (!file || typeof file.arrayBuffer !== 'function' || !Number.isInteger(file.size) || file.size <= 0 || file.size > MAX_ATTACHMENT) throw Error('附件为空或超过 25MB，未保存。');
      if (!taskId || typeof taskId !== 'string') throw Error('附件必须关联任务号。');
      const metadata = {id: unique('ATT'), name: String(file.name || 'attachment.bin'), size: file.size, type: String(file.type || 'application/octet-stream'), kind: String(kind), sha256: await digest(file), reviewed: false};
      await transaction('readwrite', store => store.put({...metadata, taskId, blob: file})); return metadata;
    }
    async function base64(blob) {
      const bytes = new Uint8Array(await blob.arrayBuffer()); let binary = '';
      for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
      return root.btoa(binary);
    }
    function fromBase64(text, type) {
      if (typeof text !== 'string' || text.length > Math.ceil(MAX_ATTACHMENT / 3) * 4 || !/^(?:[A-Za-z\d+/]{4})*(?:[A-Za-z\d+/]{2}==|[A-Za-z\d+/]{3}=)?$/.test(text)) throw Error('附件 base64 数据无效或超过限制。');
      let binary; try {binary = root.atob(text);} catch (_) {throw Error('附件 base64 数据损坏。');}
      return new Blob([Uint8Array.from(binary, character => character.charCodeAt(0))], {type});
    }
    async function exportBackup(state) {
      if (!validateState(state)) throw Error('任务结构无效，无法导出备份。');
      const snapshot = normalizeState(state), attachments = [], seen = new Set(); let total = 0;
      for (const task of snapshot.tasks) for (const metadata of task.attachments) {
        if (seen.has(metadata.id)) continue; seen.add(metadata.id);
        const blob = await getAttachment(metadata.id);
        if (!blob) throw Error('附件原件缺失，无法生成完整备份：' + metadata.name);
        if (blob.size !== metadata.size || await digest(blob) !== metadata.sha256) throw Error('附件大小或 SHA-256 校验失败：' + metadata.name);
        total += blob.size; if (total > MAX_BACKUP_BYTES) throw Error('备份附件总大小超过 64MB，请分批导出。');
        attachments.push({id: metadata.id, taskId: task.id, name: metadata.name, type: metadata.type, size: metadata.size, sha256: metadata.sha256, base64: await base64(blob)});
      }
      return {format: 'SITC_ASSISTANT_BACKUP', schemaVersion: 2, version: VERSION, exportedAt: now(), state: snapshot, attachments};
    }
    async function importBackup(payload, currentState) {
      const parsed = parsePayload(payload), incoming = migrateBackup(parsed), current = currentState || await load();
      if (!validateState(current)) throw Error('当前任务结构无效，未恢复备份。');
      const state = normalizeState(current), ids = new Set(state.tasks.map(task => task.id)), warnings = [], addedTasks = [];
      let skipped = 0;
      for (const task of incoming.tasks) {
        if (ids.has(task.id)) { skipped++; continue; }
        ids.add(task.id); addedTasks.push(task);
      }
      const attachmentRows = new Map();
      if (parsed.attachments != null && !Array.isArray(parsed.attachments)) throw Error('附件备份结构无效。');
      for (const row of parsed.attachments || []) {
        if (!object(row) || typeof row.id !== 'string' || attachmentRows.has(row.id)) throw Error('附件备份结构无效或编号重复。');
        attachmentRows.set(row.id, row);
      }
      const restored = []; let total = 0;
      for (const task of addedTasks) for (const metadata of task.attachments) {
        const row = attachmentRows.get(metadata.id);
        if (!row) throw Error('备份缺少附件原件：' + metadata.name);
        const blob = fromBase64(row.base64, metadata.type);
        if (blob.size !== metadata.size || await digest(blob) !== metadata.sha256) throw Error('备份附件大小或 SHA-256 校验失败：' + metadata.name);
        total += blob.size; if (total > MAX_BACKUP_BYTES) throw Error('备份附件总大小超过 64MB。');
        const existing = await getEntry(metadata.id);
        if (existing && (existing.sha256 !== metadata.sha256 || existing.size !== metadata.size)) throw Error('附件编号已有不同内容，未覆盖：' + metadata.name);
        metadata.reviewed = false;
        restored.push({...metadata, taskId: task.id, blob});
      }
      // Attachments commit together. If task persistence fails, the visible error permits a safe retry.
      if (restored.length) {
        const db = await database();
        await new Promise((resolve, reject) => {
          const tx = db.transaction('attachments', 'readwrite');
          tx.oncomplete = resolve; tx.onerror = tx.onabort = () => reject(Error('备份附件保存失败：' + (tx.error?.message || 'IndexedDB error')));
          const store = tx.objectStore('attachments'); for (const entry of restored) store.put(entry);
        });
      }
      const counters = {...state.settings.partyCounters};
      for (const [key, number] of Object.entries(incoming.settings.partyCounters || {})) counters[key] = Math.max(counters[key]||0, number);
      for (const task of addedTasks) {
        if (!task.partyName) continue;
        const {party,number}=task.partyName;
        const key='party:'+party.normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase();
        counters[key]=Math.max(counters[key]||0,number);
      }
      if (Object.keys(counters).length) state.settings.partyCounters = counters;
      state.tasks.push(...addedTasks); state.settings.watchEnabled = false;
      if (incoming.settings.watchEnabled) warnings.push({code: 'TRACKING_PAUSED', level: 'info', message: '恢复后回执跟踪保持暂停，请核对当前登录会话后启用。'});
      if (skipped) warnings.push({code: 'DUPLICATE_TASKS_SKIPPED', level: 'info', message: `已跳过 ${skipped} 个同号任务，现有资料未覆盖。`});
      await save(state); return {state, added: addedTasks.length, skipped, warnings};
    }
    return {load, save, putAttachment, getAttachment, deleteAttachments, exportBackup, importBackup};
  }

  const api = {VERSION, emptyState, createTask, assignPartyNames, removeTask, migrateBackup, validateState, createRepository};
  root.ShipmentStore = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis);
