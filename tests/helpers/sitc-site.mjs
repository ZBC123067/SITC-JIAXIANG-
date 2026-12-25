// SITC's e-booking endpoints as this project calls them, answered from memory. No test reaches SITC itself.
import { chinaDay } from '../../server/lib/china-day.mjs';
import * as lists from './sitc-lists.mjs';

const origin = 'https://ebusiness.sitcline.com';

const ports = [
  ['THLCH', 'LAEM CHABANG', '林查班', 'TH'], ['THBKK', 'BANGKOK', '曼谷', 'TH'], ['THSHT', 'SAHATHAI', '', 'TH'],
  ['IDJKT', 'JAKARTA', '雅加达', 'ID'], ['IDBAT', 'BATAM', '巴淡', 'ID'], ['MYPKG', 'PORT KLANG', '巴生', 'MY'],
  ['CNSHA', 'SHANGHAI', '上海', 'CN'], ['CNNGB', 'NINGBO', '宁波', 'CN'], ['CNXMN', 'XIAMEN', '厦门', 'CN'], ['CNFOC', 'FUZHOU', '福州', 'CN'],
  ['CNTAO', 'QINGDAO', '青岛', 'CN'], ['HKHKG', 'HONG KONG', '香港', 'HK'], ['JPTYO', 'TOKYO', '东京', 'JP'],
].map(([portCode, portName, portNameCn, countryCode]) => ({ portCode, portName, portNameCn, countryCode }));
const portName = code => ports.find(port => port.portCode === code)?.portName || code;

// A calendar day counted from today, so that no test sailing is ever in the past.
export const day = offset => chinaDay(Date.now() + offset * 86400000);

// One leg as SITC's schedule search lists it. Times are the port's own clock, and only podEtaStr tells when the ship arrives.
export function sailing({ from = 'THLCH', to = 'CNSHA', vessel = 'SITC SHUNDE', code = 'SDE', voyage = '2701', leg = 'N',
  etd = `${day(10)} 10:00`, eta = `${day(17)} 08:00`, status = '3', lane = 'VTX1', terminal = 'B5', ...more } = {}) {
  return { voyagePlanId: `${code}-${voyage}${leg}-${from}-${to}`, vesselName: vessel, vesselCode: code, voyageNo: voyage, voyageLeg: leg,
    polHidden: from, podHidden: to, pol: portName(from), pod: portName(to), del: null, polEtdStr: `${etd}:00`, podEtaStr: `${eta}:00`,
    polEtaStr: `${etd}:00`, etd: `${etd}:00`, eta: null, podEta: null, status, serviceLineCode: lane, terminalCode: terminal,
    terminalCodeF: terminal, isTs: '0', lineType: '1', carrier: 'SIT', ...more };
}

// A through service. Some of its columns hold one line for each leg, the place of receipt is a name, and no column tells where the
// cargo changes ships: only the legs behind the row do.
export function transfer({ legs, ...more }) {
  const ocean = legs.filter(leg => leg.lineType === '1'), [first] = ocean, last = legs.at(-1), discharge = ocean.at(-1);
  const lines = name => legs.map(leg => leg[name]).join('\n');
  return { ...first, voyagePlanId: null, vesselCode: lines('vesselCode'), lineType: lines('lineType'), carrier: lines('carrier'),
    terminalCodeF: lines('terminalCodeF'), podHidden: discharge.podHidden, pod: discharge.pod, podEtaStr: discharge.podEtaStr,
    eta: discharge.podEtaStr, del: last.podHidden, por: legs[0].pol, pot: null, isTs: '1',
    routeList: legs.map(leg => ({ pol: leg.pol, pod: leg.pod, polCode: leg.polHidden, podCode: leg.podHidden, vesselCode: leg.vesselCode,
      vesselName: leg.vesselName, voyageNo: leg.voyageNo, voyageLeg: leg.voyageLeg, serviceLineCode: leg.serviceLineCode,
      terminalCodeF: leg.terminalCodeF, etd: leg.etd, eta: leg.podEtaStr, lineType: leg.lineType, carrier: leg.carrier })), ...more };
}

// A customer's booking letter that has everything SITC asks for.
export const letter = (changes = {}) => Object.entries({ Shipper: 'ACME EXPORT CO LTD', Consignee: 'SHANGHAI TRADING LTD', POL: 'LAEM CHABANG',
  POD: 'SHANGHAI', 'Actual Shipper': 'ACME EXPORT CO LTD', 'Pay Type': 'PREPAID', Commodity: 'PLASTIC TOYS', 'Container Type & Quantity': '1x40HC',
  'Gross Weight': '12000 KGS', 'Package Type': 'CARTONS', 'Package Description': 'CARTONS', 'Package Count': '100', Volume: '60', Remark: 'KEEP DRY',
  ...changes }).filter(([, value]) => value).map(([label, value]) => `${label}: ${value}`).join('\n');

const dateOf = value => String(value || '').slice(0, 10);
const listed = rows => ({ records: rows, totalRecord: rows.length, currentPage: 1 });

// replies: { '<last part of the path>': (body, request) => data | Response } answers one endpoint differently.
// Only the token of the latest sign-in is accepted. Giving the site another token ends that sign-in.
export function createSitcSite({ sailings = [sailing()], replies = {}, loginId = 'TESTUSER', token = 'eyJ0.signed+in/token=' } = {}) {
  const calls = [], bookings = new Map();
  let serial = 0;
  const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });

  const site = {
    origin, loginId, token, calls, bookings, sailings, replies,
    get session() {
      return { cookies: [{ name: 'Booking-Token', value: encodeURIComponent(site.token), domain: 'ebusiness.sitcline.com', path: '/', expires: -1,
        httpOnly: false, secure: false, sameSite: 'Lax' }], origins: [] };
    },
    json,
    refuse: (...errorMessages) => json({ success: false, errorMessages }, 500),
    // The requests sent to one endpoint so far, by the last part of its path.
    sent: name => calls.filter(call => call.name === name),
    fetch: async (address, { method = 'GET', headers = {}, body } = {}) => {
      const url = new URL(address);
      if (url.origin !== origin) throw new Error(`Unexpected request to ${url.origin}`);
      const parts = url.pathname.split('/'), name = replies[parts.at(-1)] || !/^[A-Z0-9]+$/.test(parts.at(-1)) ? parts.at(-1) : parts.at(-2);
      const request = { name, method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers, id: parts.at(-1),
        body: typeof body === 'string' ? JSON.parse(body) : body };
      calls.push(request);
      if (name !== 'queryListPort' && headers.Authorization !== site.token) return json({ success: false, errorCode: 10000 });
      const answer = replies[name] || answers[name];
      if (!answer) throw new Error(`The test site has no endpoint ${url.pathname}`);
      const reply = await answer(request.body, request);
      return reply instanceof Response ? reply : json({ success: true, data: reply });
    },
  };

  const listRow = ({ id, bkNo, blNo, status, remark, form, createTime }) => ({ bookingHeadWebComId: id, bkNo, blNo, status, remark, createTime,
    serviceLineCode: form.serviceLineCode, etdLatest: dateOf(form.saillingDate), latestEtdPol: `${form.saillingDate}.0`, etd: dateOf(form.etd),
    eta: dateOf(form.eta),
    vesselName: form.vesselName, vesselCode: form.vesselCode, voyageNo: form.voyageNo, voyageLeg: form.voyageLeg, pol: form.pol, pod: form.pod, del: form.del,
    crnt: form.webBkPreContainerComs.map(row => `${row.containerType}*${row.quantity}`).join(',') });

  const answers = {
    // This reply, the code lists and an uploaded file come as they are. Every other reply has success and data around it.
    getSessionAttrsAndNoPermits: () => json({ sessionAttrs: { loginUser: { accountNo: loginId, accountName: 'TEST COMPANY' } } }),
    queryListPort(_, { query }) {
      const wanted = query.portCode.replaceAll('%', '').toUpperCase();
      return listed(ports.filter(port => port.portCode === wanted || port.portName.includes(wanted)));
    },
    queryVoyagePlanPage(body) {
      return listed(site.sailings.filter(row => row.isTs === body.isTs && row.polHidden === body.pol &&
        (row.isTs === '1' ? row.del : row.podHidden) === body.pod && dateOf(row.polEtdStr) >= body.etd && dateOf(row.polEtdStr) <= body.etdTo));
    },
    validatePortPermission: () => true,
    queryNotice: () => ['请在截关前确认箱型箱量。'],
    autoGeneralBlNo: () => ({ bkNoFlag: true, blNoFlag: true }),
    getSaleByAccountNo: () => 'SALES01',
    getFreeTimeNo: () => 'NIL',
    queryPreContainerConfig: () => [{ containerTypes: null, cargoTypeCodes: null, pickUpDate: `${day(5)} 00:00:00`, returnDate: `${day(9)} 00:00:00`,
      pickUpDepot: 'LCB1', returnDepot: 'B5', stuffType: 'CY' }],
    queryListCode: (_, { query }) => query.type === 'EQUIPMENT' ? lists.equipment : lists.transportTerms,
    queryAll: () => lists.containerTypes,
    queryListCodeName: () => lists.cargoTypes,
    queryListPackageType: () => listed(lists.packageTypes),
    queryListPackageTypeDg: () => listed(lists.dgPackageTypes),
    getMultiDictCode: (_, { query }) => json(Object.fromEntries(query.codeTypes.split(',').map(type => [type, lists.dictionaries[type] || []]))),
    validateCargoDesc: () => null,
    validateBkContentRestrict: () => ({ errorCompulsion: '', errorTip: '' }),
    validateFeeInfo: () => '',
    uploadFile: body => json({ code: 200, fileId: 'file-1', fileName: body.get('file').name }),
    queryAutoImportConfig: () => null,
    saveWithChild: form => site.keep(form),
    loadBookingHeadWebInitProps(_, { id }) {
      const { form, status, bkNo, blNo } = bookings.get(id);
      return { ...form, bookingHeadWebComId: id, status, bkNo, blNo };
    },
    searhBookingHeadWebComHistory(body) {
      const has = (value, wanted) => !wanted || String(value).toUpperCase().includes(wanted.toUpperCase());
      return listed([...bookings.values()].filter(item => has(item.remark, body.remark) && has(item.bkNo, body.bkNo) && has(item.blNo, body.blNo) &&
        (!body.createdFrom || dateOf(item.createTime) >= body.createdFrom) &&
        (!body.createdTo || dateOf(item.createTime) <= body.createdTo)).map(listRow));
    },
  };
  // Stores a booking the way a save does, and returns what SITC answers to it. A leg without an arrival gets the one of the booking.
  site.keep = sent => {
    const form = { ...sent, webBkRoutingComs: sent.webBkRoutingComs.map(leg => ({ ...leg, eta: leg.eta || sent.eta })) };
    const id = String(1234567890123456700n + BigInt(++serial)), now = new Date(), two = value => String(value).padStart(2, '0');
    const createTime = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}:${two(now.getMinutes())}:00`;
    const bkNo = form.status === 10 ? '' : `EGBK270100${serial}`;
    bookings.set(id, { id, bkNo, blNo: '', status: form.status, remark: form.remark, form, createTime });
    return { bookingHeadWebComId: id, bkNo };
  };
  return site;
}
