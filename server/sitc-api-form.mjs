// SITC's new-booking form as plain data, following the public scripts of ebusiness.sitcline.com: what the page derives
// from the chosen sailing, how its inputs clean a value and what it refuses to save. Nothing here contacts SITC.
// kit holds the booking assistant's own rules: { core, rules, options, tracking, ports, portal }.
import { sitcPackageCode } from './package-types.mjs';

const clone = value => JSON.parse(JSON.stringify(value));
const text = value => String(value ?? '').trim();
const blank = value => value === undefined || value === null || value === '';
const key = value => text(value).toUpperCase().replace(/\s+/g, ' ');
const same = (left, right) => key(left) === key(right);
const list = value => Array.isArray(value) ? value : [];
const sorted = value => Array.isArray(value) ? value.map(sorted) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(name => [name, sorted(value[name])])) : value;
// The same data whatever the order of its keys. Requests come back from the client with their keys rearranged.
export const sameData = (left, right) => JSON.stringify(sorted(left)) === JSON.stringify(sorted(right));

// A customer value that SITC's own input would cut, round or refuse. It is reported and never changed silently.
class FieldError extends Error {}

// The clock time as SITC wrote it. The booking page keeps these digits and only adds what is missing.
export function siteTime(value) {
  const match = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2})(:\d{2})?)?(?!\d)/.exec(text(value));
  return match ? `${match[1]} ${match[2] || '00:00'}${match[3] || ':00'}` : null;
}

const partySequences = ['1', '2', '7', '8', '10', '9', '15', '16', '3', '5', '6', '99', '11', '12', '13', '14'];
const deletable = ['webFeeItemComs', 'webBkDocumentComs', 'webBkPreContainerComs', 'webBkRoutingComs', 'webBkImoComs',
  'webBkReeferComs', 'webBkAkComs', 'webBkSocComs', 'webBkHgComs'];
const deletedList = name => `delete${name[0].toUpperCase()}${name.slice(1)}`;
export const isThai = port => /^TH/.test(text(port));

function blankForm() {
  return {
    etaPol: '', priceRemark: '', remark: '', webBkImoComFiles: [], singleContainerFlag: 0, webBkSocComs: [], webBkImoComs: [],
    webBkYardComs: [{ pickupYard: '', returnYard: '', pickupDate: '' }], webFeeItemComs: [], webBkDocumentComs: [],
    webBkRoutingComs: [], webBkReeferComs: [], webBkAkComs: [], webBkHgComs: [],
    webBkPreContainerComs: [{ containerType: '', quantity: null, cargoTypeCode: '', pickupDate: '', returnDate: '', pickUpDepot: '',
      returnDepot: '' }],
    vesselCode: '', vesselName: '', vesselNameCn: '', saillingDate: '', eta: '',
    bookingFwdPerson: null, bookingFwdTel: null, bookingFwdEmail: null, actualShipper: '', bkNo: '', blNo: '',
    bookingType: 1, transportationTerms: 'CY-CY', paidPalce: '', paidType: '', etd: '', deliveryDocumentMethod: 1, wbillNo: '',
    agreementNo: '', freeTimeNo: 'NIL', stuffType: null, expCustomsCargoType: '', expCustomsCntrType: null, sales: '', siNo: '',
    delAgentFlag: null, transportType: 0, por: '', pol: '', pod: '', del: '', porName: '', polName: '', podName: '', delName: '',
    landWaterPor: '', vipFlag: 0, masterBlFlag: 0, cargoDesc: '', cargoGrossWeight: null, cargoNetWeight: null,
    tsFlag: 0, dgCheckFlag: 0, rfCheckFlag: 0, akCheckFlag: 0, socCheckFlag: 0, hgCheckFlag: 0,
    cargoPackageType: 'PKGS', cargoPackageDesc: 'PACKAGE(S)', cargoQuantity: 0, cargoSize: 0, commodityName: null,
    cargoShippingMark: 'N/M', docCommodity: null, hsCode: null, hsCodeCn: null, hsCodeJp: null, webBkCargoComs: [{ commodityCode: '' }],
    webBkCustomerComs: [0, 1, 2, 3].map(customerType => ({ companyName: null, customerName: null, customerCode: null, customerType,
      webBkCusCatalogComs: partySequences.map(sequence => ({ catalogContent: '', bkCusCatalogWebComId: null, bkCustomerWebComId: null,
        sequence, printOrder: sequence })) })),
    ...Object.fromEntries(deletable.map(name => [deletedList(name), []])),
  };
}

const routingRow = (leg, tripNumber, departs) => ({
  tripNumber, lineType: Number(leg.lineType), serviceLineCode: leg.serviceLineCode, vesselCode: leg.vesselCode,
  vesselName: leg.vesselName, voyageNo: leg.voyageNo, voyageLeg: leg.voyageLeg, portFrom: leg.portFrom, portTo: leg.portTo,
  portFromName: leg.portFromName, portToName: leg.portToName, etd: departs && siteTime(leg.etd), eta: leg.eta, carrier: leg.carrier,
});

// The new form that SITC's 订舱 button opens for one row of its schedule list.
export function openForm(row) {
  const form = blankForm(), pol = row.polHidden, pod = row.podHidden;
  Object.assign(form, { saillingDate: row.polEtdStr, etd: row.polEtdStr && siteTime(row.polEtdStr), eta: row.podEtaStr,
    etaPol: row.polEtaStr, por: pol, pol, pod, del: pod, porName: row.pol, polName: row.pol, podName: row.pod, delName: row.pod,
    paidPalce: pol });
  if (!blank(row.agreementNo)) form.agreementNo = row.agreementNo;
  if (isThai(pol)) Object.assign(form, { deliveryDocumentMethod: 4, delAgentFlag: 1 });
  if (String(row.isTs) === '1') {
    form.tsFlag = 1;
    form.webBkRoutingComs = list(row.routeList).map((leg, index) => routingRow({ ...leg, portFrom: leg.polCode, portTo: leg.podCode,
      portFromName: leg.pol, portToName: leg.pod }, index + 1, row.polEtdStr));
  } else {
    form.webBkRoutingComs = [routingRow({ ...row, portFrom: pol, portTo: pod, portFromName: row.pol, portToName: row.pod }, 1,
      row.polEtdStr)];
  }
  syncHeader(form);
  return form;
}

// A sailing appended from the schedule list, exactly as SITC's 选船期追加路径 adds it.
export function appendedLeg(row, index) {
  return { tripNumber: index + 1, lineType: Number(row.lineType), serviceLineCode: row.serviceLineCode, vesselCode: row.vesselCode,
    vesselName: row.vesselName, voyageNo: row.voyageNo, voyageLeg: row.voyageLeg, portFrom: row.polHidden, portTo: row.podHidden,
    portFromName: row.pol, portToName: row.pod, etd: row.etd || siteTime(row.polEtdStr) || '', eta: row.eta || siteTime(row.podEtaStr) || '',
    carrier: row.carrier, polYard: '', podYard: '', id: '', rowStatus: 4 };
}

// SITC's 中转 button adds an empty row. A domestic feeder without a ship is entered there as T/S.
export function feederLeg({ from, to, etd, eta, carrier, polYard, podYard }, index) {
  return { tripNumber: index + 1, lineType: 0, serviceLineCode: 'T/S', vesselCode: 'T/S', vesselName: 'T/S', voyageNo: 'T/S', voyageLeg: '-',
    portFrom: from.code, portTo: to.code, portFromName: from.name, portToName: to.name, etd, eta, carrier,
    polYard: polYard || '', podYard: podYard || '', id: '', rowStatus: 4 };
}

// SITC derives the ports and the vessel of the form from its routing rows. The dates of the form never follow them.
export function syncHeader(form) {
  const rows = form.webBkRoutingComs;
  const ocean = rows.filter(row => row.lineType === 1);
  if (!rows.length || !ocean.length) return;
  const through = rows.length > 1 && form.tsFlag;
  const vessel = through ? ocean[0] : rows[0], discharge = through ? ocean.at(-1) : rows[0];
  const last = through ? rows.at(-1) : rows[0];
  const ends = { pol: [vessel.portFrom, vessel.portFromName], pod: [discharge.portTo, discharge.portToName],
    por: [rows[0].portFrom, rows[0].portFromName], del: [last.portTo, last.portToName] };
  for (const [port, [code, name]] of Object.entries(ends)) {
    form[port] = code;
    form[`${port}Name`] = name || form[`${port}Name`];
  }
  for (const name of ['vesselCode', 'vesselName', 'voyageLeg', 'serviceLineCode', 'voyageNo']) form[name] = vessel[name];
  syncPaidPlace(form);
}

const itineraryFields = ['tsFlag', 'webBkRoutingComs', 'por', 'pol', 'pod', 'del', 'porName', 'polName', 'podName', 'delName',
  'vesselCode', 'vesselName', 'voyageLeg', 'serviceLineCode', 'voyageNo'];

// The form as SITC opened it, with the itinerary found since then and the MSDS already uploaded for it.
export function freshForm({ base, form }) {
  return clone({ ...base, ...Object.fromEntries([...itineraryFields, 'webBkImoComFiles'].map(name => [name, form[name]])) });
}

function syncPaidPlace(form) {
  form.paidPalce = form.paidType === 1 ? form.del : form.pol;
}

const placeholder = value => /^T\/S$/i.test(text(value));

// A routing row as the booking page shows it: ports, dates and a vessel only when it names a real sailing.
export function readLeg(row, { core, rules }, midnights) {
  const leg = { from: text(row.portFrom), to: text(row.portTo), ...rules.legDates(siteTime(row.etd) || '', siteTime(row.eta) || '') };
  leg.vessel = [row.serviceLineCode, row.vesselCode].some(core.hasTransferPlaceholder) ? ''
    : rules.sailingName(text(row.vesselName), text(row.voyageNo), text(row.voyageLeg));
  if ([row.serviceLineCode, row.vesselCode, row.vesselName, row.voyageNo].every(placeholder) && row.voyageLeg === '-' &&
      row.lineType === 0 && text(row.carrier)) Object.assign(leg, { feeder: true, carrier: text(row.carrier), vessel: 'T/S' });
  // SITC fills a missing arrival time with midnight, so midnight alone does not prove a same-day connection.
  if (leg.etaTime === '00:00:00' && !midnights?.has(arrivalKey(leg))) delete leg.etaTime;
  return leg;
}

export const arrivalKey = leg => JSON.stringify([leg.from, leg.to, leg.vessel, leg.etd, leg.eta]);

export function readLegs(state, kit) {
  const legs = state.form.webBkRoutingComs.map(row => readLeg(row, kit, state.midnights));
  const estimated = legs[2]?.feeder && state.estimatedFeeder === JSON.stringify(legs.slice(0, 3));
  if (estimated) legs[2].estimatedDates = true;
  return legs;
}

const vesselText = form => text(`${text(form.vesselName)} ${text(form.voyageNo)}${text(form.voyageLeg)}`);
const minutes = value => (siteTime(value) || '').slice(0, 16);

// SITC's page fills the arrival of the header once, from the service the form was opened for, and locks it for the person as well.
// Legs added or exchanged since then do not change it, so the date can belong to another port than the POD it stands beside.
function headerArrival({ eta, pod }, legs) {
  const date = minutes(eta).slice(0, 10), leg = legs.length > 1 && legs.find(({ to }) => same(to, pod))?.eta;
  return date && leg && date !== leg ? { port: text(pod), date, leg } : null;
}

// What the assistant's page reader reports for an open new-booking form.
export function formContext(state, kit) {
  const { form, taskId, url, lists } = state, { rules, tracking } = kit;
  const transfer = form.tsFlag === 1, transferLegs = transfer ? readLegs(state, kit) : [];
  // A date that is not the arrival at this POD is reported by itself and never as that arrival.
  const locked = headerArrival(form, transferLegs), podEta = locked ? '' : minutes(form.eta);
  const bill = list(lists?.dictionaries?.DELIVERY_DOCMENT_METHOD).find(item => Number(item.codeValue) === form.deliveryDocumentMethod);
  const context = { kind: 'NEW_BOOKING', newBooking: true, accountHint: '当前员工会话', vessel: vesselText(form),
    etd: minutes(form.saillingDate), eta: same(form.pod, form.del) ? podEta : '', podEta,
    pol: text(form.pol), pod: text(form.pod), por: text(form.por), del: text(form.del),
    transfer, transferLegs, requiredFields: [], requiredFieldLabels: [], ...(locked ? { headerArrival: locked } : {}),
    defaults: { por: text(form.por), billType: text(bill?.displayValue), billTypeLocked: isThai(form.pol), freeTime: text(form.freeTimeNo),
      'routing.providedPOR': text(form.por) },
    identifiers: {}, taskMarkers: [...tracking.taskMarkers(form.remark || '')], openedTaskId: taskId, url };
  if (context.transferLegs.length >= 2) {
    const warnings = [...rules.transferDateConflicts(context)];
    if (warnings.length) context.transferDateWarnings = warnings;
  }
  return context;
}

// --- Cleaning and matching values as SITC's inputs do ---

const halfWidth = value => value.replace(/[\uff01-\uff5e]/g, char => String.fromCharCode(char.charCodeAt(0) - 65248)).replace(/\u3000/g, ' ');

function cleanText(value, { upper = false, bytes, chars, only } = {}) {
  let result = String(value).replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').trim();
  if (upper) result = halfWidth(result).toUpperCase().trim().replace(/[ \t]*\n[ \t]*/g, '\n');
  const stray = only && [...result].find(char => !only.test(char));
  if (stray) throw new FieldError(`含有 SITC 此栏不接受的字符「${stray === '\n' ? '换行' : stray}」，请核对。`);
  const size = bytes ? Buffer.byteLength(result, 'utf8') : result.length, limit = bytes || chars;
  if (limit && size > limit) throw new FieldError(`超过 SITC 上限 ${limit} ${bytes ? '字节' : '个字符'}（现为 ${size}），请精简后保存。`);
  return result;
}

function cleanNumber(value, { digits = 0, max = Number.MAX_SAFE_INTEGER, negative = false } = {}) {
  const raw = halfWidth(text(value)).replace(/,/g, '');
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(raw)) throw new FieldError(`「${text(value)}」不是有效数字，请核对。`);
  if ((raw.split('.')[1] || '').replace(/0+$/, '').length > digits) {
    throw new FieldError(digits ? `「${raw}」超过 SITC 允许的 ${digits} 位小数，请核对。` : `「${raw}」须为整数。`);
  }
  const result = Number(raw);
  if (result > max) throw new FieldError(`「${raw}」超过 SITC 上限 ${max}，请核对。`);
  if (result < 0 && !negative) throw new FieldError(`「${raw}」不能为负数，请核对。`);
  return result;
}

function cleanTemperature(value, { words = false } = {}) {
  const raw = halfWidth(text(value)).replace(/(?:°|º)?\s*C$|℃$/i, '').trim();
  if (words && /^(?:无|nil)$/i.test(raw)) return raw === '无' ? raw : 'NIL';
  if (!/^[+-]?\d+(?:\.\d{1,2})?$/.test(raw) || Math.abs(Number(raw)) > 9999999.99) {
    throw new FieldError(`温度「${text(value)}」格式不正确，请核对。`);
  }
  return (raw.startsWith('+') ? '+' : '') + String(parseFloat(raw));
}

const dictionary = (lists, name) => list(lists.dictionaries?.[name]).map(item => ({
  value: text(item.codeValue), labels: [item.displayValue, item.displayValueCn, item.codeValue] }));
const numbered = options => options.map(option => ({ ...option, value: Number(option.value) }));
const yesNo = [{ value: 0, labels: ['NO', '否'] }, { value: 1, labels: ['YES', '是'] }];

// The one option of SITC's list that means the same as the document value. A choice that already fits is kept.
function choose(options, name, expected, { rules }, current) {
  const fits = option => option.labels.some(label => !blank(label) && rules.bookingValueMatches(name, label, expected));
  const kept = options.find(option => option.value === current);
  if (kept && fits(kept)) return kept.value;
  let found = options.filter(fits);
  if (found.length > 1) {
    const exact = found.filter(option => option.labels.some(label => same(label, expected)));
    if (exact.length) found = exact;
  }
  if (!found.length) throw new FieldError(`SITC 没有选项「${text(expected)}」，请核对。`);
  if (found.length > 1) throw new FieldError(`SITC 有多个选项与「${text(expected)}」相符，请核对。`);
  return found[0].value;
}

const yes = new Set(['1', 'YES', 'Y', '是', 'TRUE']), no = new Set(['0', 'NO', 'N', '否', 'FALSE']);
function ticked(value) {
  const raw = key(value);
  if (!yes.has(raw) && !no.has(raw)) throw new FieldError('复选项需要明确的是或否。');
  return yes.has(raw) ? 1 : 0;
}

function phoneText(value, bytes) {
  const raw = halfWidth(text(value)).replace(/[^\S\r\n]+/g, ' ');
  if (!/^\+?\d[\d -]*$/.test(raw)) throw new FieldError('请核对电话并提供单一号码，可使用前置加号、数字、空格和连字符。');
  // SITC's telephone columns take digits, spaces and hyphens only. The digits themselves stay as given.
  return cleanText(raw.replace(/^\+/, ''), { bytes, only: /[0-9\s-]/ });
}

const code = bytes => ({ bytes, upper: true });
const headFields = [
  ['actualShipper', 'actualShipper', value => cleanText(value, code(100))],
  ['commodity', 'cargoDesc', value => cleanText(value, { bytes: 4000 })],
  ['commodityName', 'commodityName', value => cleanText(value, { chars: 500 })],
  ['shippingMark', 'cargoShippingMark', value => cleanText(value, { bytes: 4000 })],
  ['packages', 'cargoQuantity', value => cleanNumber(value, { max: 99999999999999 })],
  ['grossWeight', 'cargoGrossWeight', value => cleanNumber(value, { digits: 3, max: 99999999999.999 })],
  ['netWeight', 'cargoNetWeight', value => cleanNumber(value, { digits: 3, max: 99999999999.999 })],
  ['volume', 'cargoSize', value => cleanNumber(value, { digits: 3, max: 99999999999.999 })],
];
const partyFields = { shipper: 0, consignee: 1, notify: 2 };

// A writer keeps going after a value SITC would refuse, and reports each one with the path of its field.
function writer(state) {
  const pending = [];
  let written = 0;
  return {
    pending,
    get written() { return written; },
    set(target, name, path, label, value, clean) {
      if (blank(value)) return false;
      try {
        target[name] = clean(value);
        written += 1;
        return true;
      } catch (error) {
        if (!(error instanceof FieldError)) throw error;
        pending.push({ path, message: `${label} · ${error.message}` });
        return false;
      }
    },
  };
}

function fieldLabel(core, path) {
  return core.FIELD_DEFS.find(item => item.path === path)?.label || path;
}

function writeHead(state, document, plan, kit, write, notes) {
  const { form, lists } = state, { core } = kit, fields = document.fields;
  const put = (name, target, clean) => write.set(form, target, `fields.${name}`, fieldLabel(core, `fields.${name}`), fields[name], clean);
  const billTypes = numbered(dictionary(lists, 'DELIVERY_DOCMENT_METHOD'));
  if (fields.bookingParty) notes.push({ stage: '可选资料', message: '当前 SITC 表单未提供独立的订舱方字段，原值保留在任务资料中。' });
  for (const [name, target, clean] of headFields) put(name, target, clean);
  // The number that SITC supplied for the contract stays as SITC wrote it.
  put('freeTime', 'freeTimeNo', value => same(value, form.freeTimeNo) ? form.freeTimeNo : cleanText(value, code(50)));
  put('hsCode', 'hsCodeCn', value => {
    let hsCode = core.normalizeHsCode(value);
    if (!hsCode) throw new FieldError('HS CODE 无法识别唯一编码，请核对。');
    if (hsCode.length === 10 && document.region === 'ID' && /^ID[A-Z0-9]{3}$/i.test(plan.ports.pol) &&
        /^CN[A-Z0-9]{3}$/i.test(plan.ports.del)) {
      notes.push({ stage: 'SITC 字段格式',
        message: `HS CODE 使用八位中国税则号列「${hsCode.slice(0, 8)}」，原商品编码「${hsCode}」保留在本票资料。` });
      hsCode = hsCode.slice(0, 8);
    }
    return cleanText(hsCode, { bytes: 8, only: /[A-Za-z0-9*.]/ });
  });
  put('priceRemark', 'priceRemark', value => {
    if (isThai(form.pol)) throw new FieldError('SITC 在泰国起运港锁定此栏，请清空或改填备注。');
    return cleanText(value, code(500));
  });
  put('transportTerms', 'transportationTerms', value => choose(list(lists.transportTerms).map(item => ({ value: item, labels: [item] })),
    'transportTerms', value, kit, form.transportationTerms));
  put('payType', 'paidType', value => choose(numbered(dictionary(lists, 'PAID_TYPE')), 'payType', value, kit, form.paidType));
  syncPaidPlace(form);
  if (fields.billType && isThai(form.pol)) {
    const bill = billTypes.find(option => option.value === form.deliveryDocumentMethod);
    if (!bill?.labels.some(label => kit.rules.bookingValueMatches('billType', label, fields.billType))) {
      const locked = text(bill?.labels[1] || bill?.labels[0]) || '空';
      notes.push({ stage: '网站锁定', message: `提单类型由 SITC 锁定为「${locked}」，托书写的「${fields.billType}」没有写入。` });
    }
  } else {
    put('billType', 'deliveryDocumentMethod', value => choose(billTypes, 'billType', value, kit, form.deliveryDocumentMethod));
  }
  put('packageType', 'cargoPackageType', value => {
    const wanted = sitcPackageCode(value);
    const found = list(lists.packageTypes).filter(item => same(item.packageCode, wanted));
    if (found.length !== 1) throw new FieldError(`SITC 包装类型字典中没有「${wanted}」，请核对。`);
    form.cargoPackageDesc = found[0].packageName;
    return found[0].packageCode;
  });
  put('packageDesc', 'cargoPackageDesc', value => cleanText(value, code(50)));
}

const partyEntry = (form, type, sequence) => form.webBkCustomerComs[type].webBkCusCatalogComs.find(item => item.sequence === sequence);
const partyText = (form, type, sequence) => partyEntry(form, type, sequence).catalogContent;

function writeParties(state, document, kit, write) {
  const { form } = state, given = Object.keys(partyFields).filter(name => text(document.fields[name]));
  // SITC opens this section by itself for Thai ports and then presets each country from the ports of the booking.
  if (!given.length && !isThai(form.pol)) return;
  for (const [type, port] of [[0, form.por], [1, form.del], [2, form.del]]) {
    partyEntry(form, type, '7').catalogContent ||= text(port).slice(0, 2);
  }
  for (const name of given) {
    const path = `fields.${name}`, label = fieldLabel(kit.core, path);
    const [company, ...address] = document.fields[name].split('\n');
    const put = (sequence, part, value) => write.set(partyEntry(form, partyFields[name], sequence), 'catalogContent', path, `${label}${part}`,
      value, item => cleanText(item, { chars: 2000 }));
    put('1', '名称', company);
    put('2', '地址', address.join('\n'));
  }
}

// The codes behind SITC's box type dropdowns. containerTypes only adds the tare weight of a type.
const boxTypes = lists => list(lists.equipment).map(item => ({ value: item, labels: [item] }));

function writeContainers(state, document, issues, kit, write) {
  const { form, lists } = state, { core } = kit;
  if (!document.containers.length) return;
  const blocked = new Set(issues.map(issue => issue.path)), unsafe = issues.some(issue => issue.code?.startsWith('thai-dg-'));
  const cargoTypes = list(lists.cargoTypes).map(item => ({ value: item.code, labels: [item.name, item.nameCn] }));
  form.webBkPreContainerComs = document.containers.map((row, index) => {
    const target = index ? { containerType: '', quantity: null, cargoTypeCode: '', pickUpDate: '', returnDate: '', pickUpDepot: '',
      returnDepot: '', id: '', rowStatus: 4 } : { ...blankForm().webBkPreContainerComs[0] };
    const path = name => `containers.${index}.${name}`, label = name => core.containerFieldLocation(path(name));
    write.set(target, 'containerType', path('type'), label('type'), core.normalizeContainerType(row.type),
      value => choose(boxTypes(lists), 'containerType', value, kit));
    write.set(target, 'quantity', path('quantity'), label('quantity'), row.quantity, value => cleanNumber(value, { max: 9999999 }));
    const source = unsafe ? '' : row.cargoType || (blocked.has(path('cargoType')) ? '' : core.containerCargoFallback(document));
    const cargoType = core.resolveContainerCargoType(source, document.cargo.subtype)?.value;
    write.set(target, 'cargoTypeCode', path('cargoType'), label('cargoType'), cargoType,
      value => choose(cargoTypes, 'cargoType', value, kit));
    return target;
  });
}

// Thai depots and dates come from SITC's own table for this voyage, box type and cargo type.
export function applyDepots(form, depots) {
  if (!isThai(form.pol) || !Array.isArray(depots)) return;
  for (const row of form.webBkPreContainerComs) {
    if (!row.containerType || !row.cargoTypeCode) continue;
    const match = depots.find(item => (item.containerTypes ?? [row.containerType]).includes(row.containerType) &&
      (item.cargoTypeCodes ?? [row.cargoTypeCode]).includes(row.cargoTypeCode));
    if (!match) continue;
    for (const name of ['pickUpDate', 'returnDate', 'pickUpDepot', 'returnDepot']) row[name] = match[name];
    form.stuffType = match.stuffType;
  }
}

function writeDangerous(state, document, kit, write) {
  const { form, lists } = state, { core } = kit;
  const packages = list(lists.dgPackageTypes)
    .map(item => ({ value: item.packageCode, labels: [item.packageCode, item.packageName, item.packageNameCn] }));
  const units = [{ value: 'C', labels: ['C', '摄氏度'] }, { value: 'F', labels: ['F', '华氏度'] }];
  const contacts = [{ value: 'EM', labels: ['EM', 'Email'] }, { value: 'FX', labels: ['FX', 'Fax'] }, { value: 'TE', labels: ['TE', 'Tel'] }];
  const string = rule => value => cleanText(value, rule), amount = rule => value => cleanNumber(value, rule);
  const pick = (options, name) => value => choose(options, name, value, kit);
  const columns = [
    ['imoClass', 'classType', string(code(40))], ['unNo', 'unSeriseNo', string(code(100))], ['subsidiaryRisk', 'label', string(code(200))],
    ['packageGroup', 'packageDesc', pick(dictionary(lists, 'DOC_DG_DIVISION_PACKAGING_GROUP'), 'packageGroup')],
    ['packageType', 'packageCode', pick(packages, 'dgPackageType')],
    ['properShippingName', 'property', string(code(1000))], ['chemicalName', 'componentDesc', string(code(1000))],
    ['emsCode', 'emergencySeq', string(code(100))], ['emergencyTel', 'emergencyTelNo', value => phoneText(value, 400)],
    ['quantity', 'quantity', amount({ max: 9999999 })], ['grossWeight', 'grossWeight', amount({ digits: 2, max: 999999.99 })],
    ['netWeight', 'netWeight', amount({ digits: 2, max: 999999.99 })],
    ['flashPoint', 'flashPoint', amount({ digits: 2, max: 99999999.99, negative: true })],
    ['flashPointUnit', 'rateBase', pick(units, 'flashPointUnit')],
    ['marinePollutant', 'isPolutionFlag', pick(yesNo, 'marinePollutant')], ['packagingCode', 'packagingCode', string(code(10))],
    ['size', 'cargoSize', amount({ digits: 3, max: 9999999.999 })], ['contactName', 'contactName', string(code(100))],
    ['contactNumber', 'contactNumber', value => phoneText(value, 100)], ['contactType', 'contactTypeCode', pick(contacts, 'contactType')],
    ['limitedQuantity', 'limitQuantity', pick(yesNo, 'limitedQuantity')],
    ...['sadt', 'sapt', 'maxStorageTemperature'].map(name => [name, name, value => cleanTemperature(value, { words: true })]),
    ['reeferTemperature', 'temperature', value => cleanTemperature(value)], ['vent', 'intakeNum', string(code(20))],
    ['approvalKey', 'approveKey', string(code(10))], ['shippingNameRemarks', 'additionalRemark', string(code(500))],
  ];
  form.webBkImoComs = document.cargo.dg.map((item, index) => {
    const row = { classType: '', unSeriseNo: '', quantity: null, property: '', packageCode: '', emergencySeq: '', imoQuantity: null,
      grossWeight: null, netWeight: null, packagingCode: '', cargoSize: null, casNo1: '', casNo2: '', casNo3: '', temperature: '',
      intakeNum: '', contactName: '', contactNumber: '', contactTypeCode: '', approveKey: '', id: '', rowStatus: 4, componentDesc: '',
      emergencyTelNo: '', label: '', packageDesc: '', flashPoint: null, rateBase: null, isPolutionFlag: null, additionalRemark: '',
      limitQuantity: null, sadt: '', sapt: '', maxStorageTemperature: '' };
    const path = name => `cargo.dg.${index}.${name}`, label = name => `危险品 · 序号 ${index + 1} · ${core.dgLabels[name]}`;
    for (const [name, target, clean] of columns) write.set(row, target, path(name), label(name), item[name], clean);
    write.set({}, 'casNo', path('casNo'), label('casNo'), item.casNo, value => {
      const parts = /^(\d{2,6})-(\d{2})-(\d)$/.exec(text(value));
      if (!parts) throw new FieldError(`CAS 编号「${text(value)}」格式不正确，请核对。`);
      [, row.casNo1, row.casNo2, row.casNo3] = parts;
    });
    const packing = list(lists.dgPackageTypes).find(option => option.packageCode === row.packageCode);
    if (packing) row.packageName = packing.packageName;
    if (!blank(item.packageDesc) && packing && !same(packing.packageName, item.packageDesc)) {
      write.pending.push({ path: path('packageDesc'),
        message: `${label('packageDesc')} · SITC 自动回填「${packing.packageName}」与资料「${text(item.packageDesc)}」不符，请核对。` });
    }
    return row;
  });
}

function writeSpecial(state, document, kit, write) {
  const { form, lists } = state, { core } = kit;
  const string = rule => value => cleanText(value, rule), amount = rule => value => cleanNumber(value, rule);
  const over = { digits: 3, max: 9999999.999 }, side = { digits: 2, max: 9999.99 };
  const columns = [
    ['equipmentType', 'containerType', value => choose(boxTypes(lists), 'containerType', value, kit)],
    ['length', 'akLength', amount(side)], ['width', 'akWidth', amount(side)], ['height', 'akHigth', amount(side)],
    ['cargoWeight', 'akNetWeight', amount({ digits: 3, max: 99999999999.999 })], ['quantity', 'quantity', amount({ max: 9999999999 })],
    ['commodityName', 'commodityName', string({ ...code(500), only: /[a-zA-Z ]/ })],
    ['overLengthFront', 'overFront', amount(over)], ['overLengthBack', 'overAfter', amount(over)],
    ['overWidthLeft', 'overPortside', amount(over)], ['overWidthRight', 'overStarboard', amount(over)],
    ['overHeight', 'overHeight', amount(over)],
    ['isWallsFold', 'isWallsFold', ticked], ['isPointCover', 'isPointCover', ticked],
    ['stowageRequired', 'stowageRequired', string(code(500))], ['specialLoadRequired', 'specialLoadRequired', string(code(500))],
    ['securingMethod', 'securingMethod', string(code(200))], ['cellphone', 'cellphone', string(code(20))],
    ['other', 'other', string(code(500))],
    ['oceanFreight', 'oceanFreight', amount(over)],
  ];
  form.webBkAkComs = core.specialRows(document).map((item, index) => {
    const row = { containerType: null, akLength: null, akWidth: null, akHigth: null, akGrossWeight: null, akNetWeight: null, quantity: null,
      commodityName: null, overFront: null, overAfter: null, overPortside: null, overStarboard: null, overHeight: null, isWallsFold: 0,
      isPointCover: 0, stowageRequired: null, specialLoadRequired: null, securingMethod: null, cellphone: null, oceanFreight: null,
      other: null };
    const path = name => `cargo.special.${index}.${name}`, label = name => `特种箱 · 序号 ${index + 1} · ${core.specialFields[name][0]}`;
    for (const [name, target, clean] of columns) write.set(row, target, path(name), label(name), item[name], clean);
    // SITC adds the tare of the box type to the cargo weight by itself.
    const tare = list(lists.containerTypes).find(type => type.equipmentCode === row.containerType)?.tareWeight;
    row.akGrossWeight = Number(((Number(row.akNetWeight) || 0) + (Number(tare) || 0)).toFixed(3));
    if (!blank(item.totalWeight) && row.containerType && row.akNetWeight && Number(item.totalWeight) !== row.akGrossWeight) {
      write.pending.push({ path: path('totalWeight'),
        message: `${label('totalWeight')} · SITC 自动回填「${row.akGrossWeight}」与资料「${text(item.totalWeight)}」不符，请核对。` });
    }
    return row;
  });
}

const reeferPath = (index, name) => index ? `cargo.extraReefers.${index - 1}.${name}` : `cargo.reefer.${name}`;

function writeReefer(state, document, kit, write) {
  const units = [{ value: 'C', labels: ['C', '摄氏度'] }, { value: 'F', labels: ['F', '华氏度'] }];
  const limits = value => cleanNumber(value, { max: 9999999, negative: true });
  const columns = [
    ['temperatureDegree', '温度单位', 'rateBase', value => choose(units, 'flashPointUnit', value, kit)],
    ['temperature', '冻柜温度', 'temperature', value => cleanTemperature(value)],
    ['maxTemperature', '最高温度', 'maxTemperature', limits], ['minTemperature', '最低温度', 'minTemperature', limits],
    ['ventilation', '通风口', 'intakeNum', value => cleanText(value, code(20))],
    ['humidity', '湿度', 'humidity', value => cleanText(value, code(10))],
  ];
  state.form.webBkReeferComs = kit.core.reeferRows(document).map((item, index) => {
    const row = { rateBase: '', temperature: null, maxTemperature: null, minTemperature: null, intakeNum: null, humidity: null };
    for (const [name, label, target, clean] of columns) {
      write.set(row, target, reeferPath(index, name), `冷箱信息 · 序号 ${index + 1} · ${label}`, item[name], clean);
    }
    return row;
  });
}

function writeSoc(state, document, ports, kit, write) {
  const { form, lists } = state;
  const directions = numbered(dictionary(lists, 'DOC_SOCRETURN')), loads = numbered(dictionary(lists, 'MKT_SOC_FULL_EMPTY'));
  const sizes = dictionary(lists, 'SOC_CONTAINER_SIZE');
  const columns = [
    ['direction', '方向', 'direction', value => choose(directions, 'direction', value, kit)],
    ['returnToPort', '还箱港代码', 'returnToPort', value => {
      const port = ports.get(value);
      if (!port?.code) throw new FieldError(port?.error || `SITC 港口字典没有「${text(value)}」，请核对。`);
      return port.code;
    }],
    ['returnToPortName', '还箱港名称', 'returnToPortName', value => cleanText(value, code(30))],
    ['contactPerson', '联系人', 'contactPerson', value => cleanText(value, code(50))],
    ['containerManager', '箱属公司', 'containerManager', value => cleanText(value, code(20))],
    ['fullEmptyType', 'SOC空重类型', 'fullEmptyType', value => choose(loads, 'fullEmptyType', value, kit)],
    ['containerSize', '箱尺寸', 'containerSize', value => choose(sizes, 'containerSize', value, kit)],
  ];
  form.webBkSocComs = document.cargo.soc.map((item, index) => {
    const row = { direction: '', returnToPort: '', returnToPortName: ports.get(item.returnToPort)?.name || '', contactPerson: '',
      containerManager: 'SOC', fullEmptyType: '', containerSize: '' };
    for (const [name, label, target, clean] of columns) {
      write.set(row, target, `cargo.soc.${index}.${name}`, `SOC · 序号 ${index + 1} · ${label}`, item[name], clean);
    }
    return row;
  });
}

function writeHanging(state, document, kit, write) {
  const bars = [{ value: 0, labels: ['0', 'Horizontal bar', '单杠'] }, { value: 1, labels: ['1', 'Parallel bars', '双杠'] }];
  const columns = [
    ['containerType', '箱型代码', 'containerType', value => choose(boxTypes(state.lists), 'containerType', value, kit)],
    ['quantity', '数量', 'quantity', value => cleanNumber(value, { max: 9999999 })],
    ['type', '类型', 'type', value => choose(bars, 'hangerType', value, kit)],
    ['rope', '绳子', 'rope', value => cleanNumber(value, { max: 99999 })],
    ['ties', '绳结个数', 'ties', value => cleanNumber(value, { max: 99999 })],
  ];
  state.form.webBkHgComs = document.cargo.hanging.map((item, index) => {
    const row = { containerType: '', quantity: null, type: '', rope: null, ties: null };
    for (const [name, label, target, clean] of columns) {
      write.set(row, target, `cargo.hanging.${index}.${name}`, `挂衣箱 · 序号 ${index + 1} · ${label}`, item[name], clean);
    }
    return row;
  });
}

const sectionFlags = { dg: 'dgCheckFlag', reefer: 'rfCheckFlag', special: 'akCheckFlag', soc: 'socCheckFlag', hanging: 'hgCheckFlag' };
const refusedSocPrefixes = 'TDIU HDXU IRSU BANU FURU ALXU SBAU XBIU AGIU KGNU PESU XANU FMCU BGCU DAMU AKKU LCTU LSLU PARU RSPU XNIU ' +
  'WOSU CILU FESU FCCU BYTU CBKU CGVU MAAU NMKU RZZU SSFU SSGU TPPU TRZU VDXU KGSU PAPU MIOU';

// Writes one customer document to a freshly opened form. ports answers SOC return ports already looked up at SITC.
export function writeDocument(state, { document, plan, issues = [], ports = new Map() }, kit) {
  const { form } = state, { core, tracking } = kit, notes = [], write = writer(state);
  const remark = text(document.fields.remark);
  if (tracking.taskMarkers(remark).length) throw new Error('客户资料备注含助手任务标记，请移除后重新导入。');
  writeHead(state, document, plan, kit, write, notes);
  writeParties(state, document, kit, write);
  writeContainers(state, document, issues, kit, write);
  for (const [name, flag] of Object.entries(sectionFlags)) form[flag] = core.sectionEnabled(document, name) ? 1 : 0;
  if (form.dgCheckFlag && document.cargo.dg.length) writeDangerous(state, document, kit, write);
  if (form.akCheckFlag && document.cargo.special?.length) writeSpecial(state, document, kit, write);
  if (form.rfCheckFlag) writeReefer(state, document, kit, write);
  if (form.socCheckFlag && document.cargo.soc?.length) writeSoc(state, document, ports, kit, write);
  if (form.hgCheckFlag && document.cargo.hanging?.length) writeHanging(state, document, kit, write);
  // The marker finds this booking again in 我的订舱. It is written even when a long customer remark must be shortened first.
  const marker = `ASSISTANT TASK: ${plan.taskId}`;
  form.remark = marker.toUpperCase();
  const filled = write.written;
  write.set(form, 'remark', 'fields.remark', fieldLabel(core, 'fields.remark'), remark && `${remark}\n${marker}`,
    value => cleanText(value, code(2000)));
  return { pending: write.pending, notes, filledCount: filled };
}

// --- What SITC requires before it takes a booking ---

function requiredFields(state) {
  const { form, bookingNumbers = {} } = state, pending = [];
  const need = (path, label, filled) => { if (!filled) pending.push({ path, label }); };
  need('fields.commodity', '货描', !blank(form.cargoDesc));
  need('fields.grossWeight', '毛重', form.cargoGrossWeight !== null);
  need('fields.payType', '付费方式', form.paidType !== '');
  need('fields.billType', '单证类型', !blank(form.deliveryDocumentMethod));
  need('fields.transportTerms', '运输条款', !blank(form.transportationTerms));
  need('routing.providedPOR', '接货地 POR', !blank(form.por));
  need('fields.packageType', '包装类型', !blank(form.cargoPackageType));
  need('fields.packageDesc', '包装描述', !blank(form.cargoPackageDesc));
  need('fields.freeTime', 'F/T 审批号', !blank(form.freeTimeNo));
  need(undefined, '海运单协议号（请在 SITC 官网填写）', form.deliveryDocumentMethod !== 2 || !blank(form.wbillNo));
  need(undefined, '订舱号（该起运港须在 SITC 官网手工填写）', bookingNumbers.bkNoFlag !== false || !blank(form.bkNo));
  if (isThai(form.pol)) {
    need('fields.commodityName', '品名名称', !blank(form.commodityName));
    need('fields.actualShipper', '实际发货人', !blank(form.actualShipper));
  }
  if (/^MY/.test(form.pol) || form.webBkRoutingComs.some(row => text(row.portTo).includes('MYKUA'))) {
    need('fields.hsCode', 'HS CODE', !blank(form.hsCodeCn));
  }
  return pending;
}

function requiredRows(state, { core }) {
  const { form, lists } = state, pending = [];
  const need = (path, label, value) => { if (blank(value)) pending.push({ path, label }); };
  form.webBkPreContainerComs.forEach((row, index) => {
    need(`containers.${index}.type`, '箱型', row.containerType);
    need(`containers.${index}.quantity`, '数量', row.quantity);
    need(`containers.${index}.cargoType`, '货类', row.cargoTypeCode);
  });
  if (form.tsFlag) form.webBkRoutingComs.forEach((row, index) => {
    const columns = [['tripNumber', '程次'], ['lineType', '干支线'], ['serviceLineCode', '航线'], ['vesselCode', '船舶代码'],
      ['vesselName', '船舶名称'], ['voyageNo', '航次'], ...(row.lineType === 1 ? [['voyageLeg', '航段']] : []),
      ['portFrom', '起始港'], ['portTo', '抵达港'], ['carrier', '承运人']];
    for (const [name, label] of columns) {
      if (blank(row[name]) || Number.isNaN(row[name])) pending.push({ kind: 'schedule-field', label: `${label}（中转第 ${index + 1} 段）` });
    }
  });
  const controlled = new Set(dictionary(lists, 'DOC_DG_UN_TEMPERATURE').map(option => option.value));
  const dangerous = { imoClass: 'classType', unNo: 'unSeriseNo', packageGroup: 'packageDesc', packageType: 'packageCode',
    properShippingName: 'property', chemicalName: 'componentDesc', emsCode: 'emergencySeq', emergencyTel: 'emergencyTelNo',
    quantity: 'quantity', grossWeight: 'grossWeight', netWeight: 'netWeight', packagingCode: 'packagingCode', size: 'cargoSize',
    contactName: 'contactName', contactNumber: 'contactNumber', contactType: 'contactTypeCode', limitedQuantity: 'limitQuantity' };
  form.webBkImoComs.forEach((row, index) => {
    const path = name => `cargo.dg.${index}.${name}`;
    for (const [name, target] of Object.entries(dangerous)) need(path(name), core.dgLabels[name], row[target]);
    need(path('casNo'), core.dgLabels.casNo, row.casNo1 && row.casNo2 && row.casNo3);
    if (row.unSeriseNo && !/^\d{4}$/.test(row.unSeriseNo)) {
      pending.push({ path: path('unNo'), label: 'UN No', validationError: 'UN 编号须为四位数字。' });
    }
    if (form.rfCheckFlag || controlled.has(row.unSeriseNo)) {
      for (const name of core.dgTemperatureKeys) need(path(name), core.dgLabels[name], row[name]);
    }
    if (/^3/.test(row.classType)) {
      need(path('flashPoint'), core.dgLabels.flashPoint, row.flashPoint);
      need(path('flashPointUnit'), core.dgLabels.flashPointUnit, row.rateBase);
    }
  });
  form.webBkReeferComs.forEach((row, index) => {
    need(reeferPath(index, 'temperatureDegree'), '温度单位', row.rateBase);
    need(reeferPath(index, 'temperature'), '冻柜温度', row.temperature);
    need(reeferPath(index, 'ventilation'), '通风口', row.intakeNum);
    if (row.intakeNum && !/(?:%|CBM\/H|CLOSED)$/.test(row.intakeNum)) {
      pending.push({ path: reeferPath(index, 'ventilation'), label: '通风口', validationError: '通风口单位必须为“%”、“CBM/H”或“CLOSED”。' });
    }
    if (row.humidity && !row.humidity.endsWith('%')) {
      pending.push({ path: reeferPath(index, 'humidity'), label: '湿度', validationError: '湿度须以“%”结尾。' });
    }
  });
  const special = { equipmentType: 'containerType', length: 'akLength', width: 'akWidth', height: 'akHigth', cargoWeight: 'akNetWeight',
    quantity: 'quantity', commodityName: 'commodityName', overLengthFront: 'overFront', overLengthBack: 'overAfter',
    overWidthLeft: 'overPortside', overWidthRight: 'overStarboard', overHeight: 'overHeight' };
  form.webBkAkComs.forEach((row, index) => {
    for (const [name, target] of Object.entries(special)) need(`cargo.special.${index}.${name}`, core.specialFields[name][0], row[target]);
  });
  form.webBkSocComs.forEach((row, index) => {
    need(`cargo.soc.${index}.direction`, '方向', row.direction);
    if (isThai(form.pol)) need(`cargo.soc.${index}.contactPerson`, '联系人', row.contactPerson);
    if (row.direction !== 0) need(`cargo.soc.${index}.fullEmptyType`, 'SOC空重类型', row.fullEmptyType);
  });
  form.webBkHgComs.forEach((row, index) => {
    need(`cargo.hanging.${index}.containerType`, '箱型代码', row.containerType);
    need(`cargo.hanging.${index}.quantity`, '数量', row.quantity);
  });
  return pending;
}

const quantities = rows => rows.reduce((total, row) => {
  if (row.containerType && row.quantity) total[row.containerType] = (total[row.containerType] || 0) + row.quantity;
  return total;
}, {});

// The checks SITC's page runs between its own form validation and the save request, with its own wording.
function crossChecks(state) {
  const { form } = state, found = [];
  const refuse = (path, message) => found.push({ path, message });
  const party = (type, sequence) => partyText(form, type, sequence);
  if (!form.tsFlag && form.por !== form.pol) refuse('routing.providedPOR', '当接货地与装货港不同时，须勾选中转并添加支线程次。');
  if (!form.tsFlag && form.del !== form.pod) refuse('route.delCode', '当卸货港与目的港不同时，须勾选中转并添加支线程次。');
  if (isThai(form.pol)) {
    if (!party(0, '1')) refuse('fields.shipper', '发货人不能为空。');
    if (!party(1, '1')) refuse('fields.consignee', '收货人不能为空。');
  }
  if (!form.vesselCode || !form.voyageNo) refuse('route.legs', '请先进行船期选择！SITC 未返回船舶代码或航次。');
  if (!form.tsFlag && form.webBkRoutingComs.length > 1) refuse('route.legs', '非中转，不能输入两条中转信息！');
  if (form.tsFlag && form.webBkRoutingComs.length < 2) refuse('route.legs', '如果中转打勾，则中转信息必须大于等于两条。');
  if (!form.webBkRoutingComs.some(row => row.lineType === 1)) refuse('route.legs', '必须要有一条干线。');
  const trips = form.webBkRoutingComs.map(row => Number(row.tripNumber)).sort((left, right) => left - right);
  if (trips.some((trip, index) => index && trip !== trips[index - 1] + 1)) refuse('route.legs', '程次信息中序号不连贯！');
  const boxes = form.webBkPreContainerComs, has = codes => boxes.some(row => codes.includes(row.cargoTypeCode));
  const columns = ['containerType', 'cargoTypeCode', 'pickUpDate', 'returnDate', 'pickUpDepot', 'returnDepot'];
  const signature = row => JSON.stringify(columns.map(name => String(row[name] ?? '')));
  if (new Set(boxes.map(signature)).size !== boxes.length) refuse('containers', '下货纸信息不可以重复，重复数据数量自行累加。');
  const equipment = boxes.some(row => /FR|OT|OH|FH/.test(row.containerType));
  const hanging = has(['0005', '0006']), dangerous = has(['0003', '0004', '0022']), frozen = has(['0002']);
  const pair = (needed, active, rows, path, missing, unexpected) => {
    if (needed && !rows.length) refuse(path, missing);
    if (!needed && active && rows.length) refuse(path, unexpected);
  };
  pair(hanging, form.hgCheckFlag, form.webBkHgComs, 'cargo.hanging',
    '货类为单挂衣/双挂衣，请勾选挂衣箱并录入相应信息！', '挂衣箱勾选时，货类需为单挂衣/双挂衣！');
  pair(equipment, form.akCheckFlag, form.webBkAkComs, 'cargo.special',
    '箱型为FR/OT/OH/FH，特种箱信息需勾选并录入相应信息！', '特种箱信息勾选时，箱型需为FR/OT/OH/FH！');
  pair(dangerous, form.dgCheckFlag, form.webBkImoComs, 'cargo.dg',
    '货类为全危/半危/空箱半危时，请勾选危险品并录入相应信息！', '危险品勾选时，货类需为全危/半危/空箱半危！');
  pair(frozen, form.rfCheckFlag && !equipment && !dangerous, form.webBkReeferComs, 'cargo.reefer',
    '货类为冻货时，冷箱信息需要勾选并录入信息！', '冷箱信息勾选时，货类需要是冻货！');
  const types = boxes.map(row => row.containerType);
  if (form.akCheckFlag && form.webBkAkComs.length) {
    if (form.webBkAkComs.some(row => !types.includes(row.containerType))) refuse('cargo.special', '特种箱信息中的箱型必须与下货纸箱型匹配！');
    const total = quantities(boxes);
    for (const [type, count] of Object.entries(quantities(form.webBkAkComs))) {
      if (total[type] !== undefined && total[type] !== count) refuse('cargo.special', `${type}：特种箱信息中的箱量必须与下货纸箱量匹配！`);
    }
  }
  if (form.hgCheckFlag && form.webBkHgComs.some(row => !types.includes(row.containerType))) {
    refuse('cargo.hanging', '挂衣箱信息中的箱型必须与下货纸箱型匹配！');
  }
  boxes.forEach((row, index) => {
    if (row.cargoTypeCode === '0002' && !/HR|RF/.test(row.containerType)) {
      refuse(`containers.${index}.type`, '下货纸中冻货类型只能选HR和RF箱型！');
    }
  });
  const empty = form.bookingType === 2 || has(['0014']);
  if (form.cargoGrossWeight === 0 && !empty) refuse('fields.grossWeight', '订舱类型 / 箱型不是空箱，毛重不能为 0。');
  return found;
}

const uploaded = form => list(form.webBkImoComFiles).some(file => file.rowStatus !== 8);

// Everything that still stops SITC from saving this form, each with the path of its field where the document has one.
export function missingItems(state, kit) {
  const pending = [...state.refused || []], known = new Set(pending.map(item => item.path).filter(Boolean));
  const add = item => {
    if (item.path && known.has(item.path) || pending.some(other => other.message === item.message)) return;
    pending.push(item);
  };
  for (const item of [...requiredFields(state), ...requiredRows(state, kit)]) add({ ...kit.rules.missingFieldNotice(item) });
  for (const item of crossChecks(state)) if (!pending.some(other => other.message === item.message)) pending.push(item);
  if (state.form.dgCheckFlag && !uploaded(state.form)) add({ path: 'attachments.msds', message: '危险品：MSDS附件需要上传。' });
  return pending;
}

// What SITC's page asks the person to confirm in a dialog of its own.
export function formNotices({ form }) {
  const empty = form.bookingType === 2 || form.webBkPreContainerComs.some(row => row.cargoTypeCode === '0014'), notices = [];
  if (empty && form.cargoGrossWeight) notices.push('SITC 提示：订舱类型 / 箱型是空箱，请确认毛重是否应为 0。');
  if (form.socCheckFlag && form.webBkSocComs.length) {
    notices.push(`SITC 拒绝接载以下箱号前缀的 SOC 箱，请确保箱号非以下前缀再订舱：${refusedSocPrefixes}。`);
  }
  return notices;
}

const headNumbers = ['cargoQuantity', 'cargoGrossWeight', 'cargoNetWeight', 'cargoSize'];
const rowNumbers = {
  webBkPreContainerComs: ['quantity'], webBkImoComs: ['quantity', 'grossWeight', 'netWeight', 'flashPoint', 'cargoSize'],
  webBkReeferComs: ['maxTemperature', 'minTemperature'], webBkHgComs: ['quantity', 'rope', 'ties'],
  webBkAkComs: ['akLength', 'akWidth', 'akHigth', 'akNetWeight', 'akGrossWeight', 'quantity', 'overFront', 'overAfter', 'overPortside',
    'overStarboard', 'overHeight', 'oceanFreight'],
};

// The form as SITC's page holds it: its number inputs turn an empty optional value into 0.
export function wireForm(form) {
  const copy = clone(form);
  for (const name of headNumbers) copy[name] ??= 0;
  for (const [rows, names] of Object.entries(rowNumbers)) for (const row of copy[rows]) for (const name of names) row[name] ??= 0;
  return copy;
}

// The body of SITC's save request. With status 11 SITC takes the booking as submitted.
export function savePayload(form) {
  const body = wireForm(form);
  body.webBkExtendComs = [{ porName: body.porName, polName: body.polName, podName: body.podName, delName: body.delName,
    landWaterPor: body.landWaterPor || '', bookingFwdPerson: body.bookingFwdPerson || '', bookingFwdTel: body.bookingFwdTel || '',
    bookingFwdEmail: body.bookingFwdEmail || '', bookingFwdFax: '', delAgentFlag: body.delAgentFlag, rowStatus: 4,
    singleContainerFlag: body.singleContainerFlag, thirdAccountNo: '' }];
  body.webBkCargoComs = [{ commodityCode: body.webBkCargoComs[0].commodityCode, webBkImoComs: clone(body.webBkImoComs),
    webBkReeferComs: clone(body.webBkReeferComs), packageType: 'PKGS', packageDesc: 'PACKAGE(S)', cargoQuantity: 0, cargoSize: 0,
    shippingMark: 'N/M', rowStatus: 4 }];
  for (const name of deletable) {
    body[name] = [...body[name], ...body[deletedList(name)]];
    delete body[deletedList(name)];
  }
  body.status = 11;
  return body;
}

// The texts SITC checks for unsuitable wording before it saves, in the page's own order.
export function checkedTexts(form) {
  const party = (type, sequence) => partyText(form, type, sequence);
  return [
    ['发货人名称', 'SHIPPER', party(0, '1')], ['发货人地址', 'SHIP_ADDR', party(0, '2')], ['收货人名称', 'CNEE', party(1, '1')],
    ['收货人地址', 'CNEE_ADDR', party(1, '2')], ['通知人1名称', 'NOTIFY1', party(2, '1')], ['通知人1地址', 'NOT1_ADDR', party(2, '2')],
    ['货描', 'CARGO_DESC', form.cargoDesc], ['包装描述', 'PAC_DESC', form.cargoPackageDesc], ['品名名称', 'CARGO_DESC', form.commodityName],
  ].filter(([, , value]) => !blank(value))
    .map(([label, type, value]) => ({ label, body: { pol: form.pol, pod: form.pod, cargoDesc: value, type } }));
}
