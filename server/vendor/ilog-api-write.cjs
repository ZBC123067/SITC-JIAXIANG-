(function (root) {
  'use strict';

  const businessTypes = new Set(['OFC', 'OZB', 'IFC', 'OLC', 'ILC', 'SOC', 'COC']);
  const lockedStatus = /^(?:BKG LOCKED|LOCKED|锁定|已锁定)$/i;
  const missingReference = /^(?:NULL|NIL|NONE|N\/?A|PENDING|TBA|UNKNOWN)$/;
  const portCode = /^[A-Z]{2}[A-Z0-9]{3}$/;
  const text = value => typeof value === 'string' ? value.trim() : '';
  const upper = value => text(value).toUpperCase();

  function field(value, label, maximum, required = true, multiline = false) {
    if (value == null || value === '') value = '';
    const controls = multiline ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/ : /[\x00-\x1f\x7f]/;
    if (typeof value !== 'string' || (required && !text(value)) || text(value).length > maximum || controls.test(value)) {
      throw Error('请核对' + label + '。');
    }
    return text(value);
  }

  // 0.8.11: only key fields stop the write. An optional SITC value is cleaned (control characters removed, cut to the
  // iLog length) and an empty one is simply left out, so iLog keeps the box blank. Fields the operator types stay strict.
  function soft(value, maximum, multiline = false) {
    if (typeof value !== 'string' && typeof value !== 'number') return '';
    return text(String(value).replace(multiline ? /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g : /[\x00-\x1f\x7f]/g, ' ')).slice(0, maximum);
  }

  function add(target, key, value) {
    if (value !== '') target[key] = value;
  }

  function numeric(value, label, integer = false, minimum = 0) {
    const input = typeof value === 'number' ? String(value) : text(value);
    const normalized = input.replace(/^(\d{1,3}(?:,\d{3})+)(\.\d+)?$/, (_, integral, fraction) =>
      integral.replace(/,/g, '') + (fraction || ''));
    const number = Number(normalized);
    if (!/^\d+(?:\.\d+)?$/.test(normalized) || !Number.isFinite(number) ||
        number < minimum || number > Number.MAX_SAFE_INTEGER || (integer && !Number.isSafeInteger(number))) {
      throw Error('请核对' + label + '。');
    }
    return number;
  }

  function sailingDate(value, label, required = true) {
    if (!required && !text(value)) return '';
    const parts = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(text(value));
    if (!parts) throw Error('请核对' + label + '。');
    const [, year, month, day] = parts;
    const date = [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
    const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    if (parsed.toISOString().slice(0, 10) !== date) throw Error('请核对' + label + '。');
    return date;
  }

  function location(materialCode, listCode, label, required = true) {
    const detail = upper(materialCode);
    const list = upper(listCode);
    if (!detail && !required && !list) return '';
    const code = detail || list;
    // The SI detail is taken as correct when the list shows another port.
    if (!portCode.test(code)) {
      throw Error('请核对 SITC ' + label + '代码。');
    }
    return code;
  }

  function equipmentType(value) {
    const source = upper(value);
    if (!/^[A-Z0-9]{3,12}$/.test(source)) throw Error('请核对箱型代码。');
    return source;
  }

  // iLog's cargo-type dictionary (GET /base-data/cargo-types, identical for 嘉祥香港 and 嘉祥泰国): code, English, Chinese.
  // SITC shows the same Chinese names (普通, 全危, 冻货 …) or English labels; extra SITC spellings follow each code.
  const ilogCargoTypes = [
    ['ORDI', 'DRY', '普通', 'GENERAL', 'GENERAL CARGO', '普货', '普通货', '普通货物', 'ORDINARY'],
    ['REEF', 'REEF', '冻货', 'REEFER', 'RF', '冷柜', '冻柜'], ['SDGR', 'SDGR', '半危', 'SEMI-HAZ'],
    ['DNGR', 'DNGR', '全危', 'HAZARDOUS', 'DG'], ['HG-1', 'HG-1', '单挂衣', 'HG-1(ONE BAR)'], ['HG-2', 'HG-2', '双挂衣', 'HG-2(TWO BARS)'],
    ['EMPT', 'EMPT', '空箱', 'EMPTY'], ['DO', 'DO', '半开门', 'DOOR OPEN'], ['SCRP', 'SCRAPS', '废品'],
    ['FROW', 'FR(OW)', 'FR超宽'], ['FRFV', 'FR(FV)', 'FR超高和超宽'], ['OTOH', 'OT(OH)', 'OT超高', '0T超高'], ['FROH', 'FR(OH)', 'FR超高'],
    ['WAST', 'WASTE PAPER', '废纸'], ['EMDG', 'EMPTY&DG', '空箱半危'], ['FR-4', 'FR-4(OL)', 'FR(OL)[FR超长]'],
    ['FR-5', 'FR-5(OL AND OW)', 'FR-5[FR超长和超宽]'], ['FR-6', 'FR-6(OL AND OW AND OH)', 'FR-6[FR超长超宽超高]'],
    ['FR-7', 'FR-7(OL AND OH)', 'FR-7[FR超长和超高]'], ['SWAU', 'SWAU', '小卷箱'], ['CWFU', 'CWFU', '大卷箱'], ['SCCC', 'SCCC', '大小卷混合']
  ];
  const cargoKey = value => upper(value).replace(/\s+/g, '');
  const cargoCodes = new Map(ilogCargoTypes.flatMap(([code, ...names]) => [code, ...names].map(name => [cargoKey(name), code])));

  // The SITC 货类 of a box row as iLog's code. A value iLog does not know is left out (iLog keeps its own default) and
  // named by warnings(); it never stops the write.
  // 0.8.9: a transshipment is written instead of stopped. iLog keeps one 中转港 (potCode) and one other leg (vess2Name /
  // voy2No, iLog's 驳船 columns); the SI's own vessel stays in vessName. Legs past the second are listed for the operator.
  const legsOf = materials => (Array.isArray(materials?.routing) ? materials.routing : []).filter(leg => leg && typeof leg === 'object');
  const legVoyage = leg => text(leg?.voyage) + (/^[A-Z]$/i.test(text(leg?.leg)) && !upper(leg?.voyage).endsWith(upper(leg?.leg)) ? upper(leg.leg) : '');
  function transferLegs(legs, route) {
    if (legs.length < 2) return null;
    const own = legs.findIndex(leg => upper(leg.vessel) === upper(route.vessName) &&
      (!text(leg.voyage) || upper(route.voyNo).startsWith(upper(leg.voyage))));
    const other = legs.find((leg, index) => index !== own && text(leg.vessel) && upper(leg.vessel) !== upper(route.vessName));
    const pot = upper(legs[0].to);
    return { own, other, pot: portCode.test(pot) ? pot : '', potText: text(legs[0].to) };
  }
  function transferFields(legs, route) {
    const plan = transferLegs(legs, route);
    if (!plan) return {};
    const fields = {};
    if (plan.pot) fields.potCode = plan.pot;
    if (plan.other) {
      fields.vess2Name = upper(plan.other.vessel).slice(0, 128);
      const voyage = legVoyage(plan.other);
      if (voyage) fields.voy2No = voyage.slice(0, 48);
    }
    return fields;
  }
  function routingNotes(preview) {
    const materials = preview?.materials;
    const legs = legsOf(materials);
    if (legs.length < 2) return [];
    let route;
    try { route = readRouting(materials.shipment || {}, preview.ticket || {}); } catch { return []; }
    const plan = transferLegs(legs, route);
    const sailing = leg => [text(leg.vessel), legVoyage(leg)].filter(Boolean).join(' ');
    const describe = leg => sailing(leg) + ' ' + upper(leg.from) + '→' + upper(leg.to);
    const notes = ['提醒：本票为中转，共 ' + legs.length + ' 程（' + legs.map((leg, index) => '第 ' + (index + 1) + ' 程 ' + describe(leg)).join('；') +
      '）。已写入中转港' + (plan.pot ? ' ' + plan.pot : '') + (plan.other ? '，另一程船名航次 ' + sailing(plan.other) + ' 写在 iLog「驳船」栏' : '') + '，请在 iLog 原单核对。'];
    if (!plan.pot) notes.push('需人工补填：SITC 中转港「' + (plan.potText || '未读到') + '」不是港口代码，未写入，请在 iLog 订舱单补填中转港。');
    if (!plan.other) notes.push('需人工补填：未读到另一程船名航次，请在 iLog 订舱单补填驳船船名航次。');
    if (legs.length > 2) notes.push('需人工补填：iLog API 只有一个中转港和一程驳船，第 3 程起（' + legs.slice(2).map(describe).join('；') + '）请在 iLog 手工补录。');
    return notes;
  }

  const reeferType = value => /^\d{2}(?:RF|RH|RE|HR|R1)$/i.test(upper(value));

  function boxCargoType(value) {
    return text(value) ? cargoCodes.get(cargoKey(value)) || '' : '';
  }

  // iLog matches voyages with their direction letter (2633N). A bare number takes the letter from the booking list.
  function voyageWithDirection(voyage, listed) {
    const list = upper(listed);
    return /^\d+$/.test(voyage) && new RegExp('^' + voyage + '[NSEW]$').test(list) ? list : voyage;
  }

  const SITC_DOCUMENT_TYPES = { 1: 'BILL OF LADING', 2: 'SEA WAYBILL', 3: '电放提单' };

  function releaseCode(value, defaultOriginal = false) {
    let label = upper(value);
    // 0.7.22: SITC stores 单证类型 as a number: 1 = BILL OF LADING, 2 = SEA WAYBILL, 3 = 电放提单.
    // 补料 read before 0.7.22 can still hold the bare number.
    if (/^\d+$/.test(label)) label = SITC_DOCUMENT_TYPES[String(Number(label))] || label;
    if (defaultOriginal && /^(?:海运提单|BILL OF LADING|B\/L)$/.test(label)) return 'C';
    if (/^(?:C|正本|正本提单|ORIGINAL|ORIGINAL BILL|ORIGINAL B\/L|OBL)$/.test(label)) return 'C';
    if (/^(?:B|电放|电放提单|TELEX|TELEX RELEASE|SURRENDERED|TLX)$/.test(label)) return 'B';
    if (/^(?:A|海运单|海放提单|SEA WAYBILL|SEAWAY BILL|SWB)$/.test(label)) return 'A';
    // 0.7.21: SITC also writes the type with extra words, e.g. 「正本提单(3/3)」「Telex Release B/L」「海运单 SWB」.
    // A label naming exactly one kind is read as that kind; one naming none or several is not guessed.
    const kinds = new Set();
    if (/电放|TELEX|SURRENDER|\bTLX\b/.test(label)) kinds.add('B');
    if (/海运单|海放|WAY\s*BILL|\bSWB\b/.test(label)) kinds.add('A');
    if (/正本|ORIGINAL|\bOBL\b/.test(label)) kinds.add('C');
    if (kinds.size === 1) return [...kinds][0];
    if (!kinds.size && defaultOriginal && /^(?:海运提单|BILL OF LADING|B\/L)(?![A-Z])/.test(label)) return 'C';
    return '';
  }

  function readTerms(shipment) {
    const terms = { payTerm: '', movement: '', releaseModeMbl: '', unknown: [] };
    const paymentTerm = upper(shipment?.paymentTerm);
    if (paymentTerm) {
      const payment = ({ CC: 'CLL', COLLECT: 'CLL', PP: 'PPD', PREPAID: 'PPD' })[paymentTerm] || paymentTerm;
      if (['CLL', 'PPD'].includes(payment)) terms.payTerm = payment;
      else terms.unknown.push(['M/HBL付款方式', shipment.paymentTerm]);
    }
    const movement = upper(shipment?.transportTerms).replace(/\s*[-/]\s*/g, '-');
    if (/^[A-Z]{2,4}-[A-Z]{2,4}$/.test(movement)) terms.movement = movement;
    else if (movement) terms.unknown.push(['运输条款', shipment.transportTerms]);
    const documentType = upper(shipment?.documentType);
    if (documentType) {
      // A plain 海运提单 (no original, telex or sea waybill stated) defaults to Original Bill (C).
      const release = releaseCode(documentType, true);
      if (release) terms.releaseModeMbl = release;
      else terms.unknown.push(['M/HBL放单方式', shipment.documentType]);
    }
    return terms;
  }
  function termNotes(preview) {
    const unknown = readTerms(preview?.materials?.shipment || {}).unknown;
    return unknown.length ? ['需人工补填：' + unknown.map(([label, value]) => label + '（SITC：' + text(String(value)) + '）').join('、') +
      ' 助手无法对应 iLog 选项，未写入，请在 iLog 订舱单选择。'] : [];
  }

  function readRouting(shipment, ticket) {
    // The SI's own ports are the truth; the booking list's ports are used only when the SI shows none (the list can
    // keep an earlier port of discharge).
    const siPorts = ['por', 'pol', 'pod', 'del'].some(key => text(shipment[key]));
    const listed = key => siPorts ? '' : ticket[key];
    const route = {
      polCode: location(shipment.pol, listed('pol'), '装货港'),
      podCode: location(shipment.pod, listed('pod'), '卸货港'),
      vessName: field(shipment.vessel || ticket.vesselName, '船名', 128),
      voyNo: voyageWithDirection(field(shipment.voyage || ticket.voyage, '航次', 48), ticket.voyage),
      // The SI's own sailing time (开航时间) wins over the booking list's date; the list keeps a date that can differ.
      voyEtd: sailingDate(shipment.etd || ticket.latestEtd, '开航日期')
    };
    add(route, 'porCode', location(shipment.por, '', '收货地', false));
    add(route, 'delCode', location(shipment.del, listed('del'), '交货地', false));
    // iLog shows the port names in its form; the codes alone leave those boxes empty.
    for (const [key, code] of [['porName', 'porCode'], ['polName', 'polCode'], ['podName', 'podCode'], ['delName', 'delCode']]) {
      const name = upper(shipment[key]).slice(0, 128);
      if (route[code] && name && !/^[A-Z]{2}[A-Z0-9]{3}$/.test(name)) route[key] = name;
    }
    // iLog stores the receipt and delivery place names in these booking columns (the bridge also fills them from iLog's city data).
    add(route, 'receiptLocationName', route.porName || '');
    add(route, 'mblDeliveryLocationName', route.delName || '');
    add(route, 'voyEta', sailingDate(shipment.eta, '到港日期', false));
    add(route, 'bkRemark', soft(shipment.remark, 4000, true));

    // 0.8.11: a payment term, transport term or release mode the assistant cannot read is left out (iLog keeps its
    // default) and named by termNotes, instead of stopping the write.
    const terms = readTerms(shipment);
    add(route, 'payTerm', terms.payTerm);
    add(route, 'movement', terms.movement);
    add(route, 'releaseModeMbl', terms.releaseModeMbl);
    return route;
  }

  // SITC figures are taken as they are: a number is read from the text (units and separators ignored), and a value
  // that holds no number is left out instead of stopping the write.
  function loose(value) {
    const match = /-?\d[\d,]*(?:\.\d+)?/.exec(typeof value === 'number' ? String(value) : text(value));
    const number = match ? Number(match[0].replace(/,/g, '')) : NaN;
    return Number.isFinite(number) && number >= 0 ? number : undefined;
  }

  function addNumber(target, key, value) {
    const number = loose(value);
    if (number !== undefined) target[key] = number;
  }

  function cargoPayload(source) {
    const cargo = {};
    add(cargo, 'cargoDescription', soft(source?.description, 8000, true));
    addNumber(cargo, 'noOfPackages', source?.quantity);
    add(cargo, 'packageType', soft(source?.packageType, 32));
    addNumber(cargo, 'cargoGrossWeight', source?.grossWeight);
    addNumber(cargo, 'cargoGrossCube', source?.volume);
    for (const [key, sourceKey, label, maximum] of [
      ['cargoMarksNumber', 'marks', '唛头', 4000],
      ['packageTypeDesc', 'packageDescription', '包装描述', 1000],
      ['hsCode', 'hsCode', 'HS 编码', 128],
      ['commodityName', 'commodity', '货物品名', 1000]
    ]) {
      add(cargo, key, soft(source?.[sourceKey], maximum, true));
    }
    addNumber(cargo, 'cargoNetWeight', source?.netWeight);
    if (!Object.keys(cargo).length) throw Error('SITC 补料没有任何货物资料（货描、件数、毛重等），请核对补料。');
    return cargo;
  }

  function physicalContainers(equipment) {
    if (!Array.isArray(equipment) || equipment.length > 150) throw Error('请核对实装集装箱明细。');
    const seen = new Set();
    // Only a repeated container number stops the write, so a container is never added twice.
    return equipment.filter(row => text(row?.number)).map(row => {
      const containerNo = upper(row.number).replace(/\s+/g, '');
      if (seen.has(containerNo)) throw Error('SITC 实装箱号重复：' + containerNo + '。');
      seen.add(containerNo);
      const entry = { containerNo };
      const type = upper(row.type);
      if (/^[A-Z0-9]{2,12}$/.test(type)) entry.containerSizeType = type;
      add(entry, 'sealNo', text(row.seal).slice(0, 64));
      addNumber(entry, 'noOfPackage', row.quantity);
      addNumber(entry, 'grossWeight', row.grossWeight);
      addNumber(entry, 'grossCube', row.volume);
      // iLog rejects SITC container status values (ILG_400 "cntrStatus 取值非法") and publishes no list of valid codes,
      // so the status is left to iLog's default instead of being sent.
      return entry;
    });
  }

  function partnerPayload(source, partnerType, label) {
    const name = field(source?.name, label + '名称', 512, true, true);
    // In the Hong Kong iLog form partnerName is the 客户代码 box; the required 发货人/收货人/通知人 box is partnerDesc
    // (the same control the desktop fill writes). Both carry the SITC name until iLog confirms partnerName may stay empty.
    const partner = {
      partnerType,
      partnerName: name,
      partnerDesc: name
    };
    add(partner, 'partnerAddress', soft(source?.address, 2000, true));
    // Field names follow the partner objects that iLog returns from /bookings/info (spec 3.3).
    for (const [key, sourceKey, caption, maximum] of [
      ['partnerTel', 'phone', '电话', 128], ['partnerFax', 'fax', '传真', 128],
      ['partnerEmail', 'email', '电子邮件', 320], ['partnerCountry', 'country', '国家或地区', 128],
      ['partnerContact', 'contact', '联系人', 256], ['partnerCity', 'city', '城市', 128],
      ['partnerProvince', 'province', '省份', 128], ['partnerPostcode', 'postcode', '邮政编码', 32],
      ['partnerAeo', 'aeo', 'AEO 代码', 64]
    ]) {
      add(partner, key, soft(source?.[sourceKey], maximum));
    }
    return partner;
  }

  function build(preview, setup) {
    const { ticket, materials } = preview || {};
    if (setup?.shippingConfirmed !== true) throw Error('请先确认出运。');
    if (ticket?.source?.kind !== 'sitc-visible' || ticket.source.verified !== true || !lockedStatus.test(text(ticket.status)) ||
        materials?.source?.kind !== 'sitc-materials' || materials.source.verified !== true || !lockedStatus.test(text(materials.status))) {
      throw Error('请重新读取已核实的 SITC 锁定单和补料明细。');
    }
    // References are compared in upper case without spaces. Any SITC prefix is accepted (EGLC…, EGBK…SIT): the booking is
    // a locked SITC booking with its own bill of lading, and both numbers must agree with the SI read below.
    const reference = value => upper(value).replace(/\s+/g, '');
    const mblBkNo = reference(ticket.siteBookingNo);
    const mblNo = reference(ticket.billOfLadingNo);
    if (!/^[A-Z0-9][A-Z0-9_/-]{1,19}$/.test(mblBkNo) || missingReference.test(mblBkNo)) {
      throw Error('请核对 SITC 船司订舱号。');
    }
    if (!/^[A-Z0-9][A-Z0-9/-]{3,19}$/.test(mblNo) || mblNo === mblBkNo || missingReference.test(mblNo) || /^(?:EGBK|BKSIT)/.test(mblNo) ||
        mblNo !== reference(materials.billOfLadingNo)) throw Error('锁定单和补料的船东提单号无效或不一致。');
    const materialNumbers = [materials.bookingNo, materials.siteBookingNo].map(reference).filter(Boolean);
    if (!materialNumbers.length || materialNumbers.some(number => number !== mblBkNo)) {
      throw Error('锁定单和补料的船司订舱号不一致。');
    }

    const operator = field(setup.operator, 'API 操作员代码', 128);
    // 销售 may be left out (嘉祥泰国): iLog then takes the operator (V_USR_ID).
    const sales = field(setup.sales, 'API 业务员代码', 128, false);
    // 所在部门 (嘉祥泰国): the iLog department ID, written to siMain.firstSalesOfficeId when given.
    const departmentId = field(setup.departmentId, '所在部门 ID', 128, false);
    const businessType = upper(setup.businessType);
    if (!businessTypes.has(businessType)) throw Error('请选择有效的 iLog API 业务类型。');
    // The principal is sent as given: its name, and its SAP code and customer ID only when known. No dictionary check.
    const principalCode = field(setup.principalCode, 'API 委托人编码', 128, false);
    const principalName = field(setup.principalName, '委托人名称', 512, false);
    const principalId = field(setup.principalId, '委托人客户 ID', 128, false);
    if (!principalCode && !principalName && !principalId) throw Error('请填写委托人。');
    const { shipment, parties } = materials;
    if (!shipment || !parties) throw Error('请核对 SITC 航线和收发通补料。');
    const thai = setup.target === 'th';
    if (thai && [materials.houseBillOfLadingNo, shipment.houseBillOfLadingNo].map(reference)
      .some(value => value && value !== mblNo)) throw Error('货代提单号与本票船东提单号不一致，请先核对补料。');
    // 0.8.8: no kind of box stops the write. Each box takes the cargo type SITC gives it (a reefer box with none is 冻货);
    // the special cargo details the iLog API has no field for are listed for the operator to fill in (specialNotes).
    const specialCargo = specialOf(materials);
    if (Object.values(parties.notify2 || {}).some(value => text(value))) {
      throw Error('当前 iLog API 写回无法确认第二通知人资料。');
    }
    // 海运单协议号等不在 iLog API 字段内，不阻挡新增补料明细；真实值由 unwritten() 提醒。船开前协议号、F/T审批号见 agreementFields。

    const route = readRouting(shipment, ticket);
    // Thai COC uses the verified carrier bill in its HBL field. iLog generates its own bkNo.
    const booking = { siMain: { mblBkNo, mblNo, ...(thai ? { hblNo: mblNo } : {}),
      ...route, ...transferFields(legsOf(materials), route), ...(departmentId ? { firstSalesOfficeId: departmentId } : {}),
      ...agreementFields(shipment) } };
    if (!Array.isArray(materials.containers) || !materials.containers.length || materials.containers.length > 32) {
      throw Error('请核对 SITC 箱型箱量。');
    }
    const boxSummary = [];
    // A reefer box whose SITC row names no cargo type is written as iLog 冻货 (REEF): a reefer container type, or the only
    // box row of a reefer booking. A cargo type SITC does name is kept.
    const reeferBooking = specialCargo.includes(REEFER);
    const reeferBox = row => reeferBooking && !text(row?.cargoType) &&
      (materials.containers.length === 1 || reeferType(row?.type));
    booking.qtContainers = materials.containers.map(row => {
      const containerSizeType = equipmentType(row?.type);
      const quantity = numeric(row.quantity, '箱量', true, 1);
      if (quantity > 999999) throw Error('请核对箱量。');
      boxSummary.push({ type: upper(row.type), quantity: String(quantity) });
      const entry = { containerSizeType, quantity };
      add(entry, 'cargoType', reeferBox(row) ? 'REEF' : boxCargoType(row.cargoType));
      return entry;
    });
    booking.cargo = cargoPayload(materials.cargo);
    booking.partners = [
      Object.assign({ partnerType: 'CM' }, principalCode ? { partnerCode: principalCode } : {},
        principalId ? { partnerId: principalId } : {}, principalName ? { partnerName: principalName } : {}),
      ...[['SH', 'shipper', '发货人'], ['CN', 'consignee', '收货人'], ['N1', 'notify', '通知人']].map(
        ([partnerType, role, label]) => partnerPayload(parties[role], partnerType, label))
    ];
    const containers = physicalContainers(materials.equipment);
    if (containers.length) booking.containers = containers;

    // These are booking creation candidates. The bridge validates and reads back fields before treating a record as saved.
    return {
      ticket: {
        siteBookingNo: mblBkNo, billOfLadingNo: mblNo, status: text(ticket.status), latestEtd: route.voyEtd,
        vessel: field(ticket.vessel || route.vessName, '列表船名航次', 160),
        vesselName: route.vessName, voyage: route.voyNo, pol: route.polCode, pod: route.podCode,
        del: route.delCode || '', containers: boxSummary
      },
      operator, sales, businessType, booking, shippingConfirmed: true
    };
  }

  const textValue = value => typeof value === 'number' ? String(value) : value;

  // Shipping instructions for POST /shipping-instructions/submit-by-bkno (spec 4.4 example body), built from a fresh SITC read
  // with the same checks as creation. Numbers are sent as strings as in that example. The bridge adds bkNo.
  function buildInstructions(preview) {
    const built = build(preview, { shippingConfirmed: true, operator: 'instructions', sales: 'instructions',
      businessType: 'OFC', principalCode: 'instructions' });
    const { siMain, cargo, containers, partners } = built.booking;
    const instructions = { vessName: siMain.vessName, voyNo: siMain.voyNo, mblNo: siMain.mblNo, mblBkNo: siMain.mblBkNo };
    add(instructions, 'payTerm', siMain.payTerm || '');
    add(instructions, 'movement', siMain.movement || '');
    add(instructions, 'releaseMode', siMain.releaseModeMbl || '');
    instructions.cargo = Object.fromEntries(Object.entries(cargo).map(([key, value]) => [key, textValue(value)]));
    instructions.containers = (containers || []).map(row =>
      Object.fromEntries(Object.entries(row).map(([key, value]) => [key, textValue(value)])));
    for (const [role, type] of [['shipper', 'SH'], ['consignee', 'CN'], ['notifier', 'N1']]) {
      const { partnerType, ...partner } = partners.find(item => item.partnerType === type);
      instructions[role] = partner;
    }
    return { ticket: built.ticket, instructions };
  }

  // Send 船开前协议号 (SITC agreementNo) and F/T审批号 (SITC freeTimeNo) in the create request for both offices, using the
  // iLog form's field names. The API contract does not guarantee storage or expose them for verification. Omit placeholders.
  const agreementColumns = [['serviceContract', 'quoNo', '船开前协议号'], ['freeTime', 'freeTime', 'F/T审批号']];

  function agreementFields(shipment) {
    const fields = {};
    for (const [key, column, label] of agreementColumns) {
      const value = text(shipment?.[key]);
      if (value && !placeholder.test(value)) fields[column] = field(value, label, 128);
    }
    return fields;
  }

  const unsupportedShipmentFields = [
    ['seaWaybillAgreement', '海运单协议号'],
    ['bookingContact', '订舱负责人'], ['bookingPhone', '订舱电话']
  ];
  const placeholder = /^(?:NIL|NULL|NONE|NO|N\/?A|-+|\/|无|没有|空)$/i;
  const isAgreementPlaceholder = value => typeof value === 'string' && (!value.trim() || placeholder.test(value.trim()));

  const REEFER = '冷箱信息';
  const specialOf = materials => Array.isArray(materials?.specialCargo) ? materials.specialCargo.map(text).filter(Boolean) : [];
  // What the iLog API cannot write for each kind of special cargo, and where the operator fills it in.
  const specialKinds = {
    危险品: ['危险品等级、UN 号、运输品名、闪点等', '「危险品信息」'],
    冷箱信息: ['冻柜温度、通风、湿度等', '冷箱资料'],
    特种箱信息: ['超长、超宽、超高等特种箱尺寸', '特种箱资料'],
    SOC: ['自备箱（SOC）资料', '箱信息'],
    挂衣箱: ['挂衣箱资料', '箱信息']
  };
  function detailsOf(materials, label) {
    const details = materials?.specialDetails?.[label];
    const lines = Array.isArray(details) ? details : label === REEFER && Array.isArray(materials?.reefer) ? materials.reefer : [];
    return lines.map(text).filter(Boolean);
  }
  // One "需人工补填" note per kind of special cargo, quoting the SITC details read, and one for every box whose cargo type
  // could not be told from the booking details.
  function specialNotes(preview) {
    const materials = preview?.materials;
    const notes = specialOf(materials).map(label => {
      const [what, where] = specialKinds[label] || [label + '资料', label];
      const lines = detailsOf(materials, label);
      return '需人工补填：本票含' + label + '，iLog API 没有' + what + '字段，其余资料照常写入。请在 iLog 订舱单' + where + '手工补齐' +
        (lines.length ? '（SITC 补料：' + lines.join('；') + '）' : '（未读到明细，请对照 SITC 补料「' + label + '」）') + '。';
    });
    const special = specialOf(materials).length > 0;
    const reefer = specialOf(materials).includes(REEFER);
    const rows = Array.isArray(materials?.containers) ? materials.containers : [];
    const blank = rows.map((row, index) => ({ row, index })).filter(({ row }) => special && !text(row?.cargoType) &&
      !(reefer && (rows.length === 1 || reeferType(row?.type))));
    if (blank.length) notes.push('需人工补填：SITC 箱行' + blank.map(({ row, index }) => '第 ' + (index + 1) + ' 行 ' + upper(row?.type)).join('、') +
      '没有货类，无法判断是哪种特殊货物，已按 iLog 默认货类写入，请在 iLog 订舱单的箱行补选货物类型。');
    return notes;
  }
  // Kept for 0.8.7 callers.
  const reeferNote = preview => specialOf(preview?.materials).includes(REEFER) ? specialNotes({ materials: { ...preview.materials,
    specialCargo: [REEFER], containers: [] } }) : [];

  // Returns "label: value" for SITC values the API cannot write, ignoring SITC placeholders such as NIL.
  function unwritten(preview) {
    const shipment = preview?.materials?.shipment || {};
    return unsupportedShipmentFields
      .map(([key, label]) => [label, text(shipment[key])])
      .filter(([, value]) => value && !placeholder.test(value))
      .map(([label, value]) => label + '：' + value);
  }

  // Notes about fields that need separate review for the current operation.
  function warnings(preview, action = 'apiCreate') {
    const unknownCargo = [...new Set((Array.isArray(preview?.materials?.containers) ? preview.materials.containers : [])
      .map(row => text(row?.cargoType)).filter(value => value && !boxCargoType(value)))];
    const cargoNote = unknownCargo.length ? ['提醒：SITC 货类「' + unknownCargo.join('、') + '」在 iLog 货类字典中没有对应代码，未写入，由 iLog 按默认货类处理。'] : [];
    const labels = agreementColumns.filter(([key]) => {
      const value = text(preview?.materials?.shipment?.[key]);
      return value && !placeholder.test(value);
    }).map(([, , label]) => label).join('、');
    const agreementNote = !labels ? [] : [action === 'apiSubmit' ?
      '提醒：正式补料提交不会更新' + labels + '，请在 iLog 原单核对。' : action === 'apiValidate' ?
        '提醒：' + labels + '已包含在预检请求中，预检不保存任何字段。' :
        '提醒：' + labels + '已包含在 API 建单请求中。请在 iLog 原单核对保存结果。'];
    return specialNotes(preview).concat(routingNotes(preview), termNotes(preview), cargoNote, agreementNote, equipmentWarnings(preview));
  }

  function equipmentWarnings(preview) {
    const unread = preview?.materials?.unreadEquipment;
    const materialsEquipment = preview?.materials?.equipment;
    const total = preview?.materials?.equipmentTotal;
    const read = Array.isArray(materialsEquipment) ? materialsEquipment.length : 0;
    if (Number.isSafeInteger(total) && total > read) {
      return ['提醒：SITC 箱信息共 ' + total + ' 个，只读到 ' + read + ' 个，其余实装箱不会写入 iLog。请重新读取补料。'];
    }
    if (!unread || read) return [];
    const rows = Number.isSafeInteger(unread.rows) && unread.rows > 0 ? unread.rows : 0;
    const headers = Array.isArray(unread.headers) ? unread.headers.map(text).filter(Boolean).slice(0, 8).join('、') : '';
    return ['提醒：SITC 补料中有一张疑似箱信息的表格' + (rows ? '（' + rows + ' 行' + (headers ? '，表头：' + headers : '') + '）' : '') +
      '未被识别为实装箱，箱号、封号等实装箱明细不会写入 iLog。请在 iLog 核对或手工补录。'];
  }

  // ---- Double check: the SITC instructions against the booking as iLog stores it ----
  const sameText = value => text(typeof value === 'number' ? String(value) : value).toUpperCase().replace(/\s+/g, ' ');
  const dateOnly = value => (/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(text(value)) || []).slice(1)
    .map((part, index) => index ? part.padStart(2, '0') : part).join('-');
  const numberOnly = value => {
    const match = /-?\d[\d,]*(?:\.\d+)?/.exec(typeof value === 'number' ? String(value) : text(value));
    return match ? Number(match[0].replace(/,/g, '')) : NaN;
  };
  const nameKey = value => sameText(text(value).normalize('NFKC')).replace(/[^A-Z0-9一-鿿]+/g, '');
  const firstLine = value => text(typeof value === 'string' ? value : '').split(/\r?\n/)[0];
  const portLabels = { porCode: '收货地代码', polCode: '起运港代码', podCode: '卸货港代码', delCode: '交货地代码',
    receiptLocationName: '收货地名称', polName: '起运港名称', podName: '卸货港名称', mblDeliveryLocationName: '交货地名称' };

  // Collect the known SITC values independently of the API write rules, so desktop saves can be checked too.
  function expectedReadback(preview, { target = 'hk', thaiDesktop = false, recordNo, principalName, principalId,
    salesCode, salesName, salesLookup, salesId, departmentId } = {}) {
    const { ticket = {}, materials = {} } = preview || {};
    const { shipment = {}, parties = {}, equipment } = materials;
    const expected = [
      ['vessName', '船名', shipment.vessel || ticket.vesselName, 'text'],
      ['voyNo', '航次', voyageWithDirection(upper(shipment.voyage || ticket.voyage), ticket.voyage), 'text'],
      ['voyEtd', '开航日', dateOnly(shipment.etd || ticket.latestEtd), 'date'], ['voyEta', '到港日', dateOnly(shipment.eta), 'date'],
      ['mblNo', '船东提单号', ticket.billOfLadingNo, 'reference'], ['mblBkNo', '订舱号', ticket.siteBookingNo, 'reference']
    ];
    if (target === 'th' && !thaiDesktop) expected.push(
      ['bkNo', 'SITC编号', recordNo, 'reference'], ['hblNo', '货代提单号', ticket.billOfLadingNo, 'reference']);
    const siPorts = ['por', 'pol', 'pod', 'del'].some(key => text(shipment[key]));
    for (const key of ['por', 'pol', 'pod', 'del']) {
      const codeKey = key + 'Code';
      const code = upper(shipment[key] || (!siPorts && key !== 'por' ? ticket[key] : ''));
      if (portCode.test(code)) expected.push([codeKey, portLabels[codeKey], code, 'text']);
    }
    for (const [key, source] of [['receiptLocationName', 'porName'], ['polName', 'polName'], ['podName', 'podName'],
      ['mblDeliveryLocationName', 'delName']]) {
      const name = text(shipment[source]);
      if (name && !portCode.test(upper(name))) expected.push([key, portLabels[key], name, 'name']);
    }
    const boxes = new Map();
    for (const row of materials.containers || []) {
      const type = upper(row?.type);
      const quantity = loose(row?.quantity);
      if (type && Number.isSafeInteger(quantity) && quantity > 0) boxes.set(type, (boxes.get(type) || 0) + quantity);
    }
    expected.push(['ctnTotal', '箱型箱量', [...boxes].map(([type, count]) => count + '*' + type).join('+'), 'boxes']);
    expected.push(['releaseMode', '放单方式', releaseCode(shipment.documentType, true), 'release', true]);
    const cargo = Array.isArray(materials.cargo) ? (materials.cargo.length === 1 ? materials.cargo[0] : null) : materials.cargo;
    expected.push(['cargo.cargoDescription', '货物描述', cargo?.description, 'text', true]);
    for (const [key, label, source] of [['noOfPackages', '货物件数', 'quantity'], ['cargoGrossWeight', '货物毛重', 'grossWeight'],
      ['cargoGrossCube', '货物体积', 'volume']]) {
      expected.push(['cargo.' + key, label, loose(cargo?.[source]), 'number', true]);
    }
    for (const [role, label, source] of [['shipper', '发货人', 'shipper'], ['consignee', '收货人', 'consignee'], ['notifier', '通知人', 'notify']]) {
      expected.push([role + '.partnerName', label, firstLine(parties[source]?.name), 'name', true]);
      expected.push([role + '.partnerAddress', label + '地址', parties[source]?.address, 'text', true]);
    }
    const containers = Array.isArray(equipment) ? physicalContainers(equipment) : [];
    if (containers.length || (materials.equipmentTotal === 0 && !materials.unreadEquipment)) {
      expected.push(['containerNumbers', '实装箱号', containers.map(row => row.containerNo).join('+'), 'containerNumbers', true]);
    }
    if (Number.isSafeInteger(materials.equipmentTotal) && materials.equipmentTotal !== containers.length) {
      expected.push(['containerCount', '实装箱数量', materials.equipmentTotal, 'number', true]);
    }
    for (const row of containers) {
      const prefix = 'containers[' + row.containerNo + '].';
      const box = '箱 ' + row.containerNo + ' ';
      expected.push([prefix + 'containerSizeType', box + '箱型', row.containerSizeType, 'boxType', true],
        [prefix + 'sealNo', box + '封号', row.sealNo, 'text', true],
        [prefix + 'noOfPackage', box + '件数', row.noOfPackage, 'number', true],
        [prefix + 'grossWeight', box + '毛重', row.grossWeight, 'number', true],
        [prefix + 'grossCube', box + '体积', row.grossCube, 'number', true]);
    }
    // The API detail does not expose the salesperson. Assignment values come from the operator's selections.
    const nativeIds = target === 'th' && thaiDesktop;
    expected.push(['customer.partnerId', '委托人客户 ID', principalId, 'text', true]);
    if (!nativeIds || !text(principalId)) expected.push(['customer.partnerName', '委托人', principalName, 'name', true]);
    if (nativeIds && text(salesId)) expected.push(['firstSalesId', '业务员', salesId, 'text', false, ['form']]);
    else if (text(salesName)) expected.push(['firstSalesName', '业务员', salesName, 'text', false, ['form']]);
    else if (text(salesLookup) || text(salesCode)) {
      expected.push(['firstSalesLookup', '业务员', text(salesLookup) || text(salesCode), 'salesLookup', false, ['form']]);
    }
    if (nativeIds && text(departmentId)) expected.push(['firstSalesOfficeId', '所在部门', departmentId, 'text', false, ['form']]);
    if (target !== 'th') {
      for (const [key, label] of [['serviceContract', '船开前协议号'], ['freeTime', 'F/T审批号']]) {
        const value = text(shipment[key]);
        if (value && !placeholder.test(value)) expected.push([key, label, value, 'text', false, ['form']]);
      }
    }
    return expected.filter(([, , value, kind]) => value != null && (kind === 'containerNumbers' || text(String(value))))
      .map(([key, label, value, kind, detail, sources]) => ({ key, label, value: String(value), kind, detail: !!detail,
        sources: sources || ['api', 'form'] }));
  }

  const boxType = value => upper(value).replace(/^([A-Z]{2,4})(\d{2})$/, '$2$1');

  function sameValue(kind, expected, actual) {
    if (kind === 'date') return !!dateOnly(expected) && dateOnly(expected) === dateOnly(actual);
    if (kind === 'number') return Number.isFinite(numberOnly(expected)) && numberOnly(expected) === numberOnly(actual);
    if (kind === 'name') {
      const left = nameKey(expected), right = nameKey(firstLine(actual));
      return !!left && !!right && (left === right || left.includes(right) || right.includes(left));
    }
    if (kind === 'boxType') return !!boxType(expected) && boxType(expected) === boxType(actual);
    if (kind === 'boxes') {
      const count = value => [...String(value || '').toUpperCase().matchAll(/(\d+)\s*[*X×]\s*([A-Z0-9]+)/g)]
        .map(([, quantity, type]) => boxType(type) + ':' + Number(quantity)).sort().join(',');
      return !!count(expected) && count(expected) === count(actual);
    }
    if (kind === 'reference') return upper(expected).replace(/\s+/g, '') === upper(actual).replace(/\s+/g, '');
    if (kind === 'release') return !!releaseCode(expected) && releaseCode(expected) === releaseCode(actual);
    if (kind === 'containerNumbers') {
      const numbers = value => upper(value).split(/[+,\s]+/).filter(Boolean).sort().join('+');
      return numbers(expected) === numbers(actual);
    }
    if (kind === 'salesLookup') return actual.some(value => sameText(expected) === sameText(value));
    return !!sameText(expected) && sameText(expected) === sameText(actual);
  }

  // Compares the SITC values with one iLog read back (API list/detail values, or the desktop form). Fields only the
  // booking detail carries are skipped, and listed, when the detail could not be read.
  function compareReadback(expected, readback, source = 'api') {
    const values = readback?.values || {};
    const differences = [], unchecked = [], uncheckedKeys = [], checkedKeys = [];
    for (const item of expected) {
      if (!item.sources.includes(source)) continue;
      const aliases = item.kind === 'salesLookup' ? ['firstSalesId', 'firstSales', 'firstSalesName'] : [item.key];
      const available = aliases.filter(key => Object.hasOwn(values, key));
      if (!readback?.values || (source === 'api' && item.detail && readback.detail !== true) ||
          (!available.length && (source === 'form' || item.kind === 'containerNumbers' ||
            ['containerCount', 'hblNo', 'bkNo', 'podCode', 'delCode'].includes(item.key)))) {
        unchecked.push(item.label);
        uncheckedKeys.push(item.key);
        continue;
      }
      checkedKeys.push(item.key);
      const actual = item.kind === 'salesLookup' ? available.map(key => values[key]) : values[item.key];
      if (!sameValue(item.kind, item.value, actual)) {
        const displayed = Array.isArray(actual) ? [...new Set(actual.filter(Boolean))].join(' / ') : actual;
        differences.push({ key: item.key, label: item.label,
          sitc: item.kind === 'date' ? dateOnly(item.value) : item.value,
          ilog: displayed == null || displayed === '' ? '（空）' : item.kind === 'date' ? dateOnly(displayed) || String(displayed) : String(displayed) });
      }
    }
    return { differences, unchecked, uncheckedKeys, checkedKeys, checked: checkedKeys.length };
  }

  // The 核对｜key｜value notes the desktop form returns after a completion save, as read back values.
  function formReadback(notes) {
    if (!Array.isArray(notes)) return null;
    const values = {};
    let found = false;
    for (const note of notes) {
      const match = /^核对｜([A-Za-z.]+)｜(.*)$/.exec(typeof note === 'string' ? note : '');
      if (match) { values[match[1]] = match[2]; found = true; }
    }
    return found ? values : null;
  }

  // 0.7.23: the field checks are shared with the 预填表 (ilog-prefill.js), so it marks exactly what the write would refuse.
  const checks = { field, numeric, sailingDate, location, equipmentType, releaseCode, partnerPayload, cargoPayload };
  const api = { checks, build, buildInstructions, agreementFields, isAgreementPlaceholder, unwritten, warnings, reeferNote, specialNotes, routingNotes, termNotes, expectedReadback, compareReadback, formReadback };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ShipmentIlogApiWrite = api;
})(globalThis);
