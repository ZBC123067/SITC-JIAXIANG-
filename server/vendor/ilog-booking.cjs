// From an existing iLog booking (found by its 业务编号 or master bill) to a new, editable SITC booking task.
// Keep the source identifiers and physical boxes out of the new booking's receipts.
(function (root) {
  'use strict';
  const common = typeof module === 'object' && module.exports;
  const Core = common ? require('./sitc-materials/runtime.cjs').core : root.ShipmentCore;
  const Store = common ? require('./sitc-materials/runtime.cjs').store : root.ShipmentStore;
  const Receipts = common ? require('./sitc-assistant/receipts.cjs') : root.ShipmentReceipts;
  const { checks } = common ? require('./ilog-api-write.cjs') : root.ShipmentIlogApiWrite;
  const { grade, declarations } = common ? require('./ilog-cargo-types.cjs') : root.ShipmentIlogCargoTypes;
  const upper = value => String(value ?? '').trim().toUpperCase();
  const invalid = () => Error('iLog 补料格式异常，请核对原单。');

  // V21 BookingInfoDTO. Persist only business fields used for filling or source review.
  const ports = ['por', 'pol', 'pod', 'del', 'pot'];
  const routeFields = [...ports.flatMap(port => [port + 'Code', port + 'Name']),
    'vessName', 'voyNo', 'vess2Name', 'voy2No', 'voyEtd', 'voyEta'];
  const voyageNo = value => upper(value).replace(/^V(?:OY)?\.\s*(?=\d)/, '');
  const mainFields = ('jobOrderId bkNo mblNo hblNo mblBkNo businessType statusname cpStatus carrierId ' +
    'receiptLocationName mblDeliveryLocationName cutCargoDate cargoType ctnTotal payTerm mpayTerm movement ' +
    'movementLoading movementDischarge releaseModeMbl releaseMode freeTime bkRemark priceRemark actualShipper bookingParty').split(' ').concat(routeFields);
  const partnerFields = ('partnerId partnerType partnerName partnerDesc partnerCode partnerAddress partnerCountry partnerCity ' +
    'partnerProvince partnerPostcode partnerContact partnerTel partnerFax partnerEmail partnerAeo').split(' ');
  const cargoFields = ('cargoDescription commodityName cargoMarksNumber noOfPackages packageType packageTypeDesc ' +
    'cargoGrossWeight cargoNetWeight cargoGrossCube cargoType hsCode').split(' ');
  const boxFields = {
    qtContainers: ['containerSizeType', 'quantity', 'cargoType', 'fclLcl'],
    containers: ['containerNo', 'containerSizeType', 'sealNo', 'cntrStatus', 'noOfPackage', 'grossWeight', 'grossCube', 'cargoType']
  };
  function pick(fields, ...records) {
    const result = {};
    for (const row of records) {
      if (row == null) continue;
      if (typeof row !== 'object' || Array.isArray(row)) throw invalid();
      for (const key of fields) {
        const value = row[key];
        if (value == null) continue;
        if (typeof value !== 'string' && !Number.isFinite(value)) throw invalid();
        const raw = Core.sanitizeText(String(value).replace(/\r\n?/g, '\n'));
        if (raw) result[key] = raw;
      }
    }
    return result;
  }

  function mergeRoute(data, previous, current) {
    const differs = (key, normalize = upper) => previous[key] && current[key] && normalize(previous[key]) !== normalize(current[key]);
    let changed = differs('voyEtd', value => value.slice(0, 10));
    // A changed code must not inherit the old port's name, or vice versa.
    for (const port of ports) {
      const code = port + 'Code', name = port + 'Name';
      if (differs(code)) {
        if (!current[name]) delete data[name];
      } else if (!current[code] && differs(name)) delete data[code];
      else continue;
      changed = true;
    }
    for (const [vessel, voyage] of [['vessName', 'voyNo'], ['vess2Name', 'voy2No']]) {
      if (!differs(vessel) && !differs(voyage, voyageNo)) continue;
      changed = true;
      if (!current[vessel]) delete data[vessel];
      if (!current[voyage]) delete data[voyage];
    }
    if (changed) data.bookingRoute = pick(routeFields, previous);
  }

  // lookupBy (0.8.39): read by iLog 业务编号 ('bkNo') or by 船东提单号 ('mblNo'). A new booking may have no master B/L yet.
  function snapshot({ target, officeId, lookupBy, match, booking, instructions, source }) {
    const previous = pick(mainFields, match, booking), current = pick(mainFields, instructions);
    const data = { ...previous, ...current };
    mergeRoute(data, previous, current);
    if (current.releaseMode && !current.releaseModeMbl) data.releaseModeMbl = current.releaseMode;
    if (current.mpayTerm && !current.payTerm) data.payTerm = current.mpayTerm;
    if (current.movementLoading && current.movementDischarge && !current.movement) {
      data.movement = current.movementLoading + '-' + current.movementDischarge;
    }
    data.cargo = pick(cargoFields, booking.cargo, instructions.cargo);
    for (const key of ['customer', 'shipper', 'consignee', 'notifier']) {
      const previous = pick(partnerFields, booking[key]), current = pick(partnerFields, instructions[key]);
      // Never attach a previous company's address or contact details to a changed party.
      const identity = ['partnerId', 'partnerCode', 'partnerName', 'partnerDesc'].filter(field => current[field]);
      const shared = identity.filter(field => previous[field]);
      const changed = identity.length && (!shared.length || shared.some(field => upper(current[field]) !== upper(previous[field])));
      data[key] = changed ? current : { ...previous, ...current };
    }
    for (const [key, fields] of Object.entries(boxFields)) {
      if (instructions[key] != null && !Array.isArray(instructions[key])) throw invalid();
      const rows = instructions[key]?.length ? instructions[key] : booking[key] ?? [];
      if (!Array.isArray(rows) || rows.some(row => !row)) throw invalid();
      data[key] = rows.map(row => pick(fields, row));
    }
    return { target, officeId, ...data, ...(source === 'page' && { source }), ...(['bkNo', 'mblNo'].includes(lookupBy) && { lookupBy }), readAt: new Date().toISOString() };
  }

  function existingTask(tasks, source) {
    const bill = upper(source.mblNo), number = upper(source.mblBkNo);
    const matches = record => {
      if (!record) return false;
      const ids = Receipts.identifiers(record);
      return (bill && upper(ids.billOfLadingNo) === bill) ||
        (number && [ids.siteBookingNo, ids.applicationNo, ids.carrierBookingNo].some(value => upper(value) === number));
    };
    return tasks.find(task => {
      const previous = task.ilogSource;
      if (previous && (source.source === 'page' || previous.source === 'page') &&
          source.target === previous.target && source.jobOrderId && upper(source.jobOrderId) === upper(previous.jobOrderId) &&
          source.bkNo && upper(source.bkNo) === upper(previous.bkNo)) return true;
      return (bill && upper(previous?.mblNo) === bill) ||
        (previous && source.jobOrderId && source.officeId && upper(source.officeId) === upper(previous.officeId) &&
          upper(source.jobOrderId) === upper(previous.jobOrderId)) ||
        matches(task.record) || task.receipts?.some(receipt => matches(receipt?.data));
    });
  }

  function reviewNotes(source, now = new Date()) {
    const notes = [];
    if (source.source === 'page') notes.push('资料来自已打开的 iLog 原单，未通过 API 核验补料。请核对航程、箱量、货物和收发通后再订舱。');
    const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    if (source.mblBkNo && !/^(?:NIL|NONE|N\/?A|-)$/i.test(source.mblBkNo)) {
      notes.push('iLog 已有订舱号，请先在 SITC 核实原单，避免重复订舱。');
    }
    if (source.voyEtd?.slice(0, 10) < today) notes.push('原单开航日已过，请重新核对船期。');
    if (source.bookingRoute) notes.push('订舱和补料的航程不一致，已优先采用补料，请核对原航程。');
    if (source.vess2Name || source.voy2No) notes.push('原单另有驳船，请逐程核对船名航次。');
    if (source.podCode && source.delCode && upper(source.podCode) !== upper(source.delCode) && !source.potCode && !source.potName) {
      notes.push('卸货港和交货地不同，请核对中转安排。');
    }
    if (source.qtContainers.some(row => /^(?:LCL|拼箱)$/i.test(row.fclLcl))) notes.push('原单含拼箱，请核对订舱方式和箱量。');
    if (source.qtContainers.length && !summaryBoxes(source.ctnTotal)) notes.push('箱量汇总无法核对，已采用报价箱明细，请核对箱型和数量。');
    const cargoTypes = [source.cargoType, source.cargo.cargoType, ...source.qtContainers.map(row => row.cargoType),
      ...source.containers.map(row => row.cargoType)];
    if (cargoTypes.some(raw => raw && !Core.resolveContainerCargoType(grade(raw)) && !Core.cargoCategory(grade(raw)))) {
      notes.push('原单货类在 SITC 中未匹配，请核对货物属性和各箱货类。');
    }
    if (!partyText(source.shipper) || !partyText(source.consignee)) notes.push('原单缺少发货人或收货人，请先核对。');
    const placeholder = value => /^(?:AAA|TBA|TBD|NIL|N\/?A|-)$/.test(upper(value).split('\n')[0]);
    if ([source.shipper, source.consignee, source.notifier].some(party =>
      placeholder(party.partnerDesc || party.partnerName) || placeholder(party.partnerAddress))) {
      notes.push('收发通中有疑似占位内容，请核对名称和地址。');
    }
    return notes;
  }

  function partyText(party) {
    const name = party.partnerDesc || party.partnerName;
    if (!name) return '';
    const lines = [name];
    if (party.partnerAddress && !upper(name).includes('\n' + upper(party.partnerAddress))) lines.push(party.partnerAddress);
    const address = upper(lines.slice(1).join('\n'));
    const location = [...new Set([party.partnerCity, party.partnerProvince, party.partnerPostcode, party.partnerCountry]
      .filter(value => value && !address.includes(upper(value))))];
    if (location.length) lines.push(location.join(' '));
    for (const [label, key] of [['ATTN', 'partnerContact'], ['TEL', 'partnerTel'], ['FAX', 'partnerFax'], ['EMAIL', 'partnerEmail']]) {
      const value = party[key];
      if (value && !upper(lines.join('\n')).includes(upper(value))) lines.push(label + ': ' + value);
    }
    return lines.join('\n');
  }

  function boxType(input) {
    const code = upper(input).replace(/\s/g, '').replace(/^([A-Z]{2})(20|40|45)$/, '$2$1');
    return Core.normalizeContainerType(code);
  }

  function summaryBoxes(total) {
    if (!total) return [];
    const rows = [];
    for (const part of total.normalize('NFKC').split(/\s*[+,;、\n]\s*/)) {
      const match = /^(\d+)\s*[*×x]\s*([A-Z0-9]{4})$/i.exec(part.trim());
      if (!match) return null;
      rows.push({ containerSizeType: match[2], quantity: match[1] });
    }
    return rows;
  }

  function physicalBoxes(rows, fallback) {
    const numbers = new Set(), groups = new Map();
    for (const row of rows) {
      const number = upper(row.containerNo);
      if (number && numbers.has(number)) throw Error('iLog 实箱号重复，请核对原单。');
      if (number) numbers.add(number);
      const type = boxType(row.containerSizeType), cargoType = row.cargoType || fallback;
      const key = type + '/' + grade(cargoType);
      if (!groups.has(key)) groups.set(key, { containerSizeType: type, quantity: '0', cargoType });
      const group = groups.get(key);
      group.quantity = String(Number(group.quantity) + 1);
    }
    return Array.from(groups.values());
  }

  function totals(rows) {
    const counts = new Map();
    for (const { type, quantity } of rows) counts.set(type, (counts.get(type) || 0) + Number(quantity));
    return JSON.stringify([...counts].sort());
  }

  function addBoxes(doc, source, put) {
    const { qtContainers, containers, ctnTotal } = source;
    const { special, fallback } = declarations(source);
    if (special) put('cargo.subtype', grade(special), 'cargoType', special);
    const summary = summaryBoxes(ctnTotal);
    if (!summary && !qtContainers.length) throw Error('iLog 箱量汇总无法完整识别，请核对原单。');
    // Physical rows can represent only the boxes already loaded. They are not additional bookings.
    const rows = qtContainers.length ? qtContainers : summary.length ? summary : physicalBoxes(containers, fallback);
    const from = qtContainers.length ? 'qtContainers' : summary.length ? 'ctnTotal' : 'containers';
    rows.forEach((row, index) => {
      const path = 'containers.' + index + '.', key = from + '.' + index + '.';
      doc.containers.push({ type: '', quantity: '', cargoType: '' });
      put(path + 'type', boxType(row.containerSizeType), key + 'containerSizeType', row.containerSizeType);
      put(path + 'quantity', row.quantity, key + 'quantity');
      const raw = row.cargoType || fallback;
      put(path + 'cargoType', grade(raw), key + 'cargoType', raw);
    });
    if (qtContainers.length && summary?.length) {
      const other = summary.map(row => {
        const type = boxType(row.containerSizeType);
        const grades = new Set(doc.containers.filter(box => box.type === type).map(box => box.cargoType));
        return { type, quantity: row.quantity, cargoType: grades.size === 1 ? [...grades][0] : grade(fallback) };
      });
      if (totals(doc.containers) !== totals(other)) doc.conflicts.push({ path: 'containers',
        previous: JSON.stringify(doc.containers), next: JSON.stringify(other), source: 'iLog 箱量汇总' });
    }
  }

  function createTask(result, region) {
    const source = snapshot(result);
    const doc = Core.emptyDocument(region);
    const put = (path, value, key, raw = value) => {
      if (!value) return;
      Core.setPath(doc, path, value);
      doc.evidence[path] = [{ source: source.source === 'page' ? 'iLog 网页原单' : 'iLog API', locator: source.bkNo + ' · ' + key, raw: String(raw) }];
    };
    const field = (name, value, key, raw) => put('fields.' + name, value, key, raw);
    const port = key => upper(source[key + 'Code']) || source[key + 'Name'];
    field('pol', port('pol'), 'pol');
    field('pod', port('del') || source.mblDeliveryLocationName || port('pod'), 'del / pod');
    put('routing.providedPOR', port('por') || source.receiptLocationName, 'por');
    put('routing.providedPOT', port('pot'), 'pot');
    if (source.vess2Name || source.voy2No) put('routing.hint', 'TRANSFER', 'vess2Name / voy2No');
    const voyage = voyageNo(source.voyNo);
    field('vessel', [source.vessName, voyage].filter(Boolean).join(' '), 'vessName / voyNo');
    if (source.voyEtd) {
      const date = source.voyEtd.split(/[T ]/)[0];
      field('etdRaw', source.voyEtd, 'voyEtd');
      if (Core.validDate(date)) field('etd', date, 'voyEtd', source.voyEtd);
    }
    const payment = upper(source.payTerm || source.mpayTerm);
    field('payType', (payment === 'CLL' || payment === 'COLLECT' || payment === '到付') ? 'CC' :
      (payment === 'PPD' || payment === 'PREPAID' || payment === '预付') ? 'PP' : payment, 'payTerm', payment);
    const movement = source.movement || [source.movementLoading, source.movementDischarge].filter(Boolean).join('-');
    field('transportTerms', upper(movement).replace(/\s*[-/]\s*/g, '-'), 'movement', movement);
    const release = source.releaseModeMbl || source.releaseMode;
    field('billType', ({ A: 'SEA WAYBILL', B: 'TELEX RELEASE BL', C: 'ORIGINAL B/L' })[checks.releaseCode(release, true)] || release, 'releaseModeMbl', release);
    for (const key of ['freeTime', 'actualShipper', 'bookingParty', 'priceRemark']) field(key, source[key], key);
    field('remark', source.bkRemark, 'bkRemark');
    for (const [name, role] of [['shipper', 'shipper'], ['consignee', 'consignee'], ['notify', 'notifier']]) {
      field(name, partyText(source[role]), role);
    }
    const cargo = source.cargo;
    for (const [name, key] of Object.entries({ commodity: 'cargoDescription', commodityName: 'commodityName',
      shippingMark: 'cargoMarksNumber', packages: 'noOfPackages', packageDesc: 'packageTypeDesc', grossWeight: 'cargoGrossWeight',
      netWeight: 'cargoNetWeight', volume: 'cargoGrossCube', hsCode: 'hsCode' })) {
      field(name, cargo[key], 'cargo.' + key);
    }
    field('packageType', Core.packageUnit(cargo.packageType)?.value || cargo.packageType, 'cargo.packageType', cargo.packageType);
    addBoxes(doc, source, put);
    const task = Store.createTask(doc, { sourceName: ['iLog', source.mblNo, source.bkNo].filter(Boolean).join(' · ') });
    task.sourceKind = 'ilog';
    task.ilogSource = source;
    if (reviewNotes(source).length) task.saveMode = 'fill';
    return task;
  }

  const api = { createTask, existingTask, reviewNotes };
  if (common) module.exports = api;
  else root.ShipmentIlogBooking = api;
})(globalThis);
