// One new booking at SITC, worked through the endpoints behind its booking page instead of the page itself.
// The functions answer like their namesakes in vendor/sitc-assistant, so the assistant reads both the same way.
// Nothing here repeats a save that SITC may have received.
import { SitcApiError, sitcOrigin, siteText } from './sitc-api-client.mjs';
import { applyDepots, checkedTexts, formContext, formNotices, freshForm, isThai, missingItems, openForm, sameData, savePayload, siteTime,
  wireForm, writeDocument } from './sitc-api-form.mjs';
import { prepareFirstLeg, verifyLegs, verifyPreparedItinerary, writeLegs } from './sitc-api-legs.mjs';

const head = '/ebusiness/webBookingHeadCom';
const detailPath = '#/bookingSpace/bookingSpaceDetail';
// SITC's own order: the number in its replies is the position of the word its page shows.
const statusLabels = ['PENDING', 'ACCEPTED', 'WAITING', 'CANCELED', 'BKG LOCKED', 'BKG UNLOCKED', 'M/F COMPLETED', 'FRT COMPLETED',
  'CHANGING', 'CANCELING', 'DRAFT', 'APPLYING', 'M/F LOCKED'];
const accepted = new Set(['ACCEPTED', 'BKG LOCKED', 'APPLYING']);
const numberKeys = ['applicationNo', 'carrierBookingNo', 'billOfLadingNo'];
const checkAgain = '请先到「我的订舱」核对，避免重复提交。';
const wrongPage = '当前页面未找到明确对应的记录；请打开同票详情或列表。';

const text = value => String(value ?? '').trim();
const clone = value => JSON.parse(JSON.stringify(value));
const same = (left, right) => text(left).toUpperCase() === text(right).toUpperCase();
const minutes = value => (siteTime(value) || '').slice(0, 16);
const lines = value => siteText(value).split('\n').filter(Boolean);
// The sailing on the open form no longer belongs to this request. The bridge answers with a new search.
const stale = message => Object.assign(new Error(message), { stale: true });
// SITC's ids can exceed what a JSON number holds exactly. Such a number is not an id any more.
const recordId = value => (typeof value === 'number' ? Number.isSafeInteger(value) : /^\d{1,22}$/.test(value ?? '')) ? String(value) : '';

const dictionaryTypes = ['DELIVERY_DOCMENT_METHOD', 'PAID_TYPE', 'DOC_DG_DIVISION_PACKAGING_GROUP', 'DOC_DG_UN_TEMPERATURE',
  'MKT_SOC_FULL_EMPTY', 'SOC_CONTAINER_SIZE', 'DOC_SOCRETURN'];

async function readLists(client) {
  const page = { pageSize: 1000, currentPage: 1 };
  const read = (path, query) => client.data(path, { query: { ...page, ...query } });
  const [equipment, containerTypes, cargoTypes, transportTerms, packages, dgPackages, dictionaries] = await Promise.all([
    read('/ebusiness/autocomplete/queryListCode', { type: 'EQUIPMENT' }),
    read('/ebusiness/cdmContainerType/queryAll'),
    read('/ebusiness/autocomplete/queryListCodeName', { type: 'CARGO_TYPE' }),
    read('/ebusiness/autocomplete/queryListCode', { type: 'SERVICE_MODE' }),
    read('/ebusiness/autocomplete/queryListPackageType'),
    read('/ebusiness/autocomplete/queryListPackageTypeDg'),
    client.dictionaries(dictionaryTypes),
  ]);
  const lists = { equipment, containerTypes, cargoTypes, transportTerms, packageTypes: packages?.records, dgPackageTypes: dgPackages?.records };
  const needed = [equipment, cargoTypes, transportTerms, lists.packageTypes, dictionaries?.DELIVERY_DOCMENT_METHOD, dictionaries?.PAID_TYPE];
  if (Object.values(lists).some(item => !Array.isArray(item)) || needed.some(item => !item?.length)) {
    throw new Error('SITC 订舱选项未能完整读取，请稍后重试。');
  }
  return { ...lists, dictionaries };
}

// What every booking of one signed-in account shares: SITC's option lists and the account number its form asks for.
export function createSitcAccount(client, { now = Date.now, maxAge = 10 * 60000 } = {}) {
  const kept = new Map();
  const keep = (name, read) => {
    const entry = kept.get(name);
    if (entry && now() - entry.at < maxAge) return entry.value;
    const value = read();
    kept.set(name, { at: now(), value });
    value.catch(() => { if (kept.get(name)?.value === value) kept.delete(name); });
    return value;
  };
  return {
    lists: () => keep('lists', () => readLists(client)),
    accountNo: () => keep('accountNo', async () => text((await client.sessionUser()).accountNo)),
  };
}

// Where SITC's page carries on after a refusal, so does this. An unanswered request still stops the step.
const unlessRefused = (request, fallback) => request.catch(error => {
  if (error.kind !== 'refused') throw error;
  return typeof fallback === 'function' ? fallback(error) : fallback;
});

// --- 我的订舱: finding a saved booking again ---

const historyQuery = { pol: '', pod: '', bkNo: '', etd: '', etdTo: '', currentPage: 1, pageSize: 100, blNo: '', remark: '', status: '',
  vesselCode: '', vesselName: '', vesselNameCn: '', voyageNo: '', voyageLeg: '', createdFrom: '', createdTo: '', preLock: '' };
const statusLabel = value => /^\d+$/.test(text(value)) ? statusLabels[Number(value)] || text(value) : text(value);
const voyageText = (voyage, leg) => voyage && /^[NSEW]$/i.test(leg) && !/^[A-Z0-9-]+[A-Z]$/i.test(voyage) ? voyage + leg.toUpperCase() : voyage;
const taskRemark = taskId => `ASSISTANT TASK: ${taskId.toUpperCase()}`;
const padded = (parts, separator) => parts.map(part => String(part).padStart(2, '0')).join(separator);
const localDay = date => padded([date.getFullYear(), date.getMonth() + 1, date.getDate()], '-');
const localTime = date => `${localDay(date)} ${padded([date.getHours(), date.getMinutes(), date.getSeconds()], ':')}`;

// A row of the list in the words of the page's own columns, read by the rules the page reader uses.
function listRow(row, route, tracking) {
  const cells = { 'BK NO.': row.bkNo, 'B/L NO.': row.blNo, Remark: row.remark, Status: statusLabel(row.status), 'Create Time': row.createTime,
    Lane: row.serviceLineCode, Vessel: row.vesselName, 'Voyage No': voyageText(text(row.voyageNo), text(row.voyageLeg)),
    'POL ETD Latest': row.etdLatest, 'POL ETD Org': row.latestEtdPol || row.etd, 'POD ETA': row.eta, POL: row.pol, POD: row.pod, DEL: row.del,
    'Container Type & Quantity': row.crnt };
  const id = recordId(row.bookingHeadWebComId);
  return { ...tracking.rowData(Object.keys(cells), Object.values(cells).map(text), route), id };
}

// The task marker finds a booking whose number is not known yet. Its creation day narrows the search.
function markerQuery(taskId, referenceDay) {
  const created = new Date(referenceDay ?? Date.now()), query = { remark: taskRemark(taskId) };
  if (!Number.isFinite(+created)) return query;
  const [createdFrom, createdTo] = [-1, 1].map(days => localDay(new Date(created.getFullYear(), created.getMonth(), created.getDate() + days)));
  return { ...query, createdFrom, createdTo };
}

async function findRows({ client, kit }, query, expected) {
  const data = await client.data(`${head}/searhBookingHeadWebComHistory`, { method: 'POST', body: { ...historyQuery, ...query } });
  if (!Array.isArray(data?.records)) throw new Error('SITC「我的订舱」没有返回可核实的数据，请稍后重试。');
  const total = data.totalRecord ?? data.total;
  if (total == null ? data.records.length >= historyQuery.pageSize : Number(total) > data.records.length) {
    throw new Error('SITC 跟踪查到多页结果，无法核实唯一同票，请在我的订舱核对。');
  }
  return data.records.map(row => listRow(row, expected.route, kit.tracking)).filter(row => kit.tracking.matches(row, expected));
}

const rowKey = ({ id, siteBookingNo }) => id || siteBookingNo;

function listRecord({ remark, containerText, id, ...row }, ids, { core, tracking }) {
  const seen = Object.fromEntries([...numberKeys, 'siteBookingNo'].filter(key => row[key]).map(key => [key, row[key]]));
  if (same(row.status, 'DRAFT') && /^\d{15,22}$/.test(id)) seen.draftId = id;
  if (!Object.keys(seen).length) return null;
  // A number that is only known from before is not evidence found in this row.
  const lookupOnlyIdentifiers = numberKeys.filter(key => !row[key] && ids[key]);
  // SITC writes 40HC*1 as well as 1*40HC.
  const boxes = containerText.replace(/(^|[,;+、\n]\s*)(\d{2}[A-Z0-9]{2,3})\s*[x×*]\s*(\d+)(?=\s*(?:$|[,;+、\n]))/gi, '$1$3*$2');
  return { ...row, ...seen, ...Object.fromEntries(lookupOnlyIdentifiers.map(key => [key, ids[key]])),
    containers: [...core.parseText(`Container Type& Quantity: ${boxes}`).containers || []],
    confirmationVerified: /^(?:ACCEPTED|CONFIRMED|BOOKING CONFIRMED)$/i.test(row.status),
    source: { kind: 'sitc-visible', verified: true, recordIdentity: seen, ...(lookupOnlyIdentifiers.length ? { lookupOnlyIdentifiers } : {}),
      taskMarker: tracking.taskMarkers(remark)[0], url: tracking.url, observedAt: new Date().toISOString() } };
}

// The one row of 我的订舱 that belongs to a saved task, by its numbers or by the task marker in its remark.
export async function lookupBooking(access, expected) {
  const { taskId, identifiers: ids = {}, lookupReference: hint, referenceDay } = expected || {};
  if (!/^[A-Z0-9_-]{1,160}$/i.test(taskId || '')) throw new Error('缺少本票任务标记。');
  const number = hint || ids.siteBookingNo || ids.carrierBookingNo || ids.billOfLadingNo;
  const byBooking = hint ? expected.lookupWebsite || /^(?:EGBK|BKSIT)/i.test(hint) : Boolean(ids.siteBookingNo || ids.carrierBookingNo);
  const find = async query => (await findRows(access, query, expected))
    .filter(row => !hint || [...numberKeys, 'siteBookingNo'].some(key => same(row[key], hint)));
  const marked = markerQuery(taskId, referenceDay);
  let rows = await find(!number ? marked : byBooking ? { bkNo: number } : { blNo: number });
  if (!rows.length && !number && ids.applicationNo) rows = await find({ bkNo: ids.applicationNo });
  // SITC can give a booking a new number. Its marker still finds it.
  else if (!rows.length && !hint && ids.siteBookingNo && !ids.carrierBookingNo) rows = await find(marked);
  if (rows.length > 1) throw new Error('我的订舱返回多条同票记录，请核对编号。');
  if (!rows.length) return { ok: true, pending: true };
  const record = listRecord(rows[0], ids, access.kit);
  return record ? { ok: true, record } : { ok: true, matched: true, siteCreatedAt: rows[0].siteCreatedAt, status: rows[0].status };
}

// --- The booking form ---

// The values the bridge sets from the chosen sailing are left out: they follow the route, which is compared by itself.
function declared({ region, fields, containers, cargo, routing }) {
  const { vessel, etd, ...rest } = fields, { providedPOR, ...via } = routing || {};
  return clone({ region, fields: rest, containers, cargo, routing: via });
}

export function createSitcBooking({ client, kit, account, navigate }) {
  const { core, portal, ports, rules, tracking } = kit, dictionaryPorts = new Map();
  let state, writing = false;

  const context = () => state ? formContext(state, kit) : undefined;

  // One booking is written by one action at a time.
  async function exclusive(action) {
    if (writing) throw new Error('本票正在处理，请稍候。');
    writing = true;
    try {
      return await action();
    } finally {
      writing = false;
    }
  }

  async function readPort(name) {
    if (!dictionaryPorts.has(name)) dictionaryPorts.set(name, await rules.readSitePort(name));
    return dictionaryPorts.get(name);
  }

  // The same search as SITC's 选船期追加路径.
  async function searchLegs({ from, to, start, end }) {
    const rows = [], pageSize = 100;
    for (let currentPage = 1; currentPage <= 5; currentPage++) {
      const data = await client.data('/ebusiness/svlVoyagePlan/queryVoyagePlanPage', { method: 'POST', body: { etdTo: end, pol: from, pod: to,
        etd: start, pageSize, vesselCode: '', voyageNo: '', voyageLeg: '', eta: '', etaTo: '', serviceLineCode: '', isTs: '0', pot: '', por: '',
        currentPage } });
      if (!Array.isArray(data?.records)) throw new Error('SITC 船期接口未返回记录。');
      rows.push(...data.records);
      if (data.records.length < pageSize || rows.length >= Number(data.totalRecord ?? NaN)) return rows;
    }
    throw new Error(`SITC ${from}→${to} 的船期过多，未能完整核对，请核对查询日期。`);
  }
  const lookups = { readPort, searchLegs };

  const portAllowed = async pol =>
    await client.data(`/sitceb-system-service/ebSysAccountRolePort/validatePortPermission/${encodeURIComponent(pol)}`) === true;

  // Thai depots belong to one voyage. SITC refuses the question for a voyage without a table.
  async function readDepots({ vesselCode, voyageNo, voyageLeg, por, pol }) {
    const body = { vesselCode, voyageNo, voyageLeg, por, pol };
    if (!isThai(pol) || Object.values(body).some(value => !text(value))) return null;
    return unlessRefused(client.data('/ebusiness/docPreContainerConfig/queryPreContainerConfig', { method: 'POST', body }), null);
  }

  async function readFreeTime({ por, del, agreementNo, etd }) {
    if (!text(agreementNo)) return '';
    return text(await unlessRefused(client.data(`${head}/getFreeTimeNo`, { method: 'POST', body: { por, del, agreementNo, etd } }), ''));
  }

  async function readSales(pordCode) {
    const accountNo = await account.accountNo();
    return unlessRefused(client.data('/sitceb-system-service/ebSysAccountRolePort/getSaleByAccountNo', { query: { accountNo, pordCode } }), '');
  }

  // The steps of SITC's 订舱 button: booking right, route notice, then the new form with what the page looks up for it.
  // The page shows the notice in a dialog. Here it stays beside the form until the booking is saved.
  async function open(route, row, taskId, firstLegOnly) {
    const pol = text(row.polHidden).toUpperCase();
    if (!/^(?:TH|ID|MY)/.test(pol)) throw new Error('接口订舱目前支持泰国、印尼和马来西亚起运港，其他起运港请在 SITC 官网订舱。');
    if (!await portAllowed(pol)) throw new Error(`当前 SITC 账号没有 ${pol} 的订舱权限。`);
    const form = openForm(row);
    const [notice, numbers, sales, freeTime, depots, lists] = await Promise.all([
      client.data('/ebusiness/webNoticeConfig/queryNotice', { method: 'POST', body: { pol: row.polHidden,
        del: String(row.isTs) === '1' ? row.del : row.podHidden, singleContainerFlag: 0 } }).then(rules.noticeText).catch(() => ''),
      client.data(`${head}/autoGeneralBlNo/${encodeURIComponent(pol)}`), readSales(pol), readFreeTime(form), readDepots(form), account.lists(),
    ]);
    if (typeof numbers?.bkNoFlag !== 'boolean') throw new Error('SITC 未返回该起运港的订舱号规则，请稍后重试。');
    form.sales = sales;
    if (freeTime && freeTime !== 'NIL') form.freeTimeNo = freeTime;
    const url = `${sitcOrigin}/${detailPath}?bookingInfo=${encodeURIComponent(JSON.stringify({ ...row, extend: false }))}`;
    state = { taskId, route: clone(route), firstLegOnly, url, base: form, form: clone(form), lists, depots, bookingNumbers: numbers,
      notices: notice ? [`SITC 航线提示 · ${notice}`] : [], midnights: new Set(), estimatedFeeder: '', refused: [] };
    navigate(url);
  }

  async function selectSchedule(route, taskId, firstLegOnly = false) {
    try {
      if (state) {
        if (!text(taskId) || state.taskId !== taskId || state.firstLegOnly !== firstLegOnly || !sameData(state.route, route)) {
          throw stale('当前明细与所选任务、船期行的打开记录不一致。');
        }
        return { ok: true, context: context(),
          logs: [{ stage: '进入订舱', message: '已核对本票所选航次先前打开的同一张新建明细，继续填写。' }] };
      }
      const row = portal.apiSchedule(route);
      if (!row) throw stale('当前页面没有本次所选船期行的查询记录。');
      if (firstLegOnly && (!text(taskId) || route.mode !== 'DIRECT' || !same(route.podCode, route.delCode) || !route.bookable)) {
        throw new Error('SITC 当前表单与本票选中的首程不一致，请重新查询首程。');
      }
      if (!route.bookable) throw new Error('此船期当前不可订。');
      await exclusive(() => open(route, clone(row), taskId, firstLegOnly));
      return { ok: true, context: context(), logs: [{ stage: '进入订舱', message: `已打开 ${route.vessel} / ${route.etd} 的 SITC 新建订舱。` }] };
    } catch (error) {
      return { ok: false, error: error.message, needsFreshSearch: error.stale === true, context: context() };
    }
  }

  async function prepareFirstLegTransfer(request) {
    try {
      if (!state) throw stale('SITC 当前表单与本票选中的首程不一致，请重新查询首程。');
      const logs = await exclusive(() => prepareFirstLeg(state, request, kit, lookups));
      return { ok: true, context: context(), logs };
    } catch (error) {
      return { ok: false, beforeSave: true, error: error.message, logs: [], context: context() };
    }
  }

  // The request must still describe the sailing whose form is open here.
  function checkBound(request) {
    const route = request?.route?.evidence?.firstLeg || request?.route, selected = state?.route;
    if (!selected || state.taskId !== request.taskId || selected.id !== route?.id || !selected.evidence.rowSignature ||
        selected.evidence.rowSignature !== route.evidence?.rowSignature ||
        ['mode', 'polCode', 'delCode', 'porCode', 'vessel', 'etd'].some(name => selected[name] !== route[name])) {
      throw stale('请先重新选择本次查询中的可订航次。');
    }
  }

  async function returnPorts(document) {
    const found = new Map(), names = core.sectionEnabled(document, 'soc') ? (document.cargo.soc || []).map(item => item.returnToPort) : [];
    for (const name of new Set(names.filter(name => text(name)))) {
      found.set(name, await readPort(name).catch(error => ({ error: error.message })));
    }
    return found;
  }

  async function writeForm(request) {
    const logs = [];
    checkBound(request);
    let plan = portal.createPlan(request, context());
    const firstLeg = plan.route.evidence.firstLeg;
    if (firstLeg) verifyPreparedItinerary(state, plan, context(), kit);
    const issues = core.validate(plan.document, { route: plan.route, context: context(), attachments: plan.attachments })
      .filter(issue => issue.level === 'error');
    if (issues.length) logs.push({ stage: '待补资料', message: [...new Set(issues.map(issue => issue.message))].join('\n') });
    const document = portal.documentForPrefill(plan.document, issues);

    // Written on a copy of the opened form. The form in use changes only when everything below holds.
    let next = { ...state, form: freshForm(state), midnights: new Set(state.midnights), refused: [], checks: undefined, gap: '' };
    if (plan.transfer && !same(next.form.por, plan.ports.por)) {
      next.form.por = plan.ports.por;
      next.form.porName = plan.route.evidence.query?.por?.name || next.form.porName;
    }
    let itinerary = null, extra = {};
    if (plan.transfer && !firstLeg && text(plan.document.routing?.providedPOT)) {
      const trial = { ...next, form: clone(next.form) };
      itinerary = await writeLegs(trial, plan, kit, lookups);
      logs.push(...itinerary.logs);
      // An itinerary with a gap cannot be saved. The opened service stays on the form and the gap is reported.
      if (itinerary.skipped) next.gap = itinerary.skipped.message;
      else next = trial;
    }
    if (next.form.vesselCode !== state.form.vesselCode || next.form.voyageNo !== state.form.voyageNo ||
        next.form.voyageLeg !== state.form.voyageLeg || next.form.por !== state.form.por) next.depots = await readDepots(next.form);
    const written = writeDocument(next, { document, plan, issues, ports: await returnPorts(document) }, kit);
    applyDepots(next.form, next.depots);
    logs.push(...written.notes);
    next.refused = written.pending;
    next.document = declared(request.document);
    next.route = clone(state.route);

    let current = formContext(next, kit);
    if (itinerary && !next.gap) {
      const legs = verifyLegs({ path: itinerary.path, transferVessel: itinerary.transferVessel }, current, kit);
      if (!current.vessel || !same(current.pol, plan.ports.pol) || !same(current.del, plan.ports.del)) {
        throw new Error('SITC 中转首程船名、起运港或最终目的港回读不一致，请核对。');
      }
      const discharge = legs.find(leg => same(leg.to, current.pod)), [{ etd }] = legs;
      if (!discharge) throw new Error(`SITC 表头卸货港 ${current.pod || '（空）'} 不在中转路径 ${itinerary.path.join(' → ')} 中，请核对。`);
      if (etd !== plan.route.etd && !plan.allowFirstLegDateShift) throw new Error('ETD 日期与资料/真实船期不一致。');
      const update = { vessel: current.vessel, etd, legs, eta: legs.at(-1).eta, podCode: discharge.to, podEta: discharge.eta };
      request = { ...request, route: { ...request.route, ...update },
        document: { ...request.document, fields: { ...request.document.fields, vessel: update.vessel, etd } } };
      Object.assign(next.route, clone(update));
      extra = { potVessel: update.vessel, potEtd: etd, potLegs: legs, potPodCode: update.podCode, potPodEta: update.podEta };
    }
    current = formContext(next, kit);
    plan = portal.createPlan(request, current);

    const known = new Set(issues.map(issue => issue.path));
    const pending = next.gap ? [{ message: next.gap }] : missingItems(next, kit).filter(item => !item.path || !known.has(item.path));
    if (pending.length) logs.push({ stage: 'SITC 表单待核对', message: pending.map(item => item.message).join('\n') });
    logs.push({ stage: '回读检查', message: `已填写并回读 ${written.filledCount} 个字段。` });
    state = next;
    if (next.gap) current.transferLegs = itinerary.skipped.legs;
    return { ok: true, beforeSave: true, partial: Boolean(issues.length || pending.length), pending, skipped: next.gap ? [next.gap] : [],
      filledCount: written.filledCount, logs, context: current, ...extra };
  }

  async function fill(request) {
    const failed = error => ({ ok: false, beforeSave: true, error, pending: [], logs: [], context: context() });
    if (request?.mode !== 'fill' || request.fillAvailable !== true) return failed('当前连接仅支持 SITC 表单预填与回读。');
    if (request.attachments?.length) return failed('请在危险品附件栏上传 MSDS 原件。');
    if (state?.attempted) return failed('这张 SITC 表单已有提交尝试，请先核对官网记录。');
    try {
      return await exclusive(() => writeForm(request));
    } catch (error) {
      return failed(error.message);
    }
  }

  function checkDeclaration(document, attachment) {
    const rows = state.form.webBkImoComs;
    if (!core.sectionEnabled(document, 'dg') || !document.cargo.dg?.length) throw new Error('请先填写本票危险品明细。');
    if (rows.length !== document.cargo.dg.length) throw new Error('SITC 危险品明细行数已变化，请重新核对。');
    document.cargo.dg.forEach((item, index) => {
      if (!/^\d{4}$/.test(item.unNo) || rows[index].unSeriseNo !== item.unNo || !core.matchesMSDS(attachment, document, index, true)) {
        throw new Error(`请核对 SITC 危险品第 ${index + 1} 行 UN 与本票 MSDS。`);
      }
    });
  }

  function checkItinerary(plan, current) {
    if (plan.route.evidence.firstLeg) return verifyPreparedItinerary(state, plan, current, kit);
    if (!plan.transfer || !text(plan.document.routing?.providedPOT)) return undefined;
    const via = core.transferPortNames(plan.document.routing.providedPOT).map(name => name.toUpperCase())
      .map(name => ports.resolve(name).port?.code || dictionaryPorts.get(name)?.code);
    if (!via.length || via.some(port => !port) || !plan.route.legs?.length || !rules.sameTransferLegs(current.transferLegs, plan.route.legs)) {
      throw new Error('请核对本票中转航段和托书中转港顺序。');
    }
    const path = [plan.ports.pol, ...via, plan.ports.del];
    const legs = verifyLegs({ path, transferVessel: plan.route.vessel }, current, kit);
    if (legs[0].etd !== plan.route.etd) throw new Error('中转首程开航日与所选航次不一致。');
    return legs;
  }

  // Everything that must hold before a file or the booking itself goes to SITC. Nothing is sent from here.
  function checkPrepared(request, uploading = false) {
    checkBound(request);
    if (state.attempted) throw new Error('这张 SITC 表单已有提交尝试，请先核对官网记录。');
    if (state.gap) throw new Error(state.gap);
    const current = context(), { taskId, route, document, requireExactLetterVessel, letterVessel } = request;
    const plan = portal.createPlan({ taskId, route, document, requireExactLetterVessel, letterVessel, mode: 'fill', fillAvailable: true },
      current);
    checkItinerary(plan, current);
    if (plan.testOnly || core.isTestDocument({ fields: { remark: state.form.remark, commodity: state.form.cargoDesc } }, plan.taskId)) {
      throw new Error('测试资料不能提交到正式 SITC 系统。');
    }
    if (plan.transfer !== current.transfer) throw new Error('SITC 表单的运输模式与所选航次不符。');
    if (plan.transfer && !same(current.por, plan.ports.por)) throw new Error('SITC 表单的接货地与所选航次不符。');
    if (state.document && !sameData(declared(document), state.document)) throw new Error('本票资料与 SITC 表单回读不一致，请重新填写。');
    const dangerous = core.sectionEnabled(plan.document, 'dg');
    if (!uploading) {
      if (state.upload && !dangerous) throw new Error('请核对本票 MSDS 上传状态和对应的危险品明细，勿重复上传。');
      if (state.upload) checkDeclaration(plan.document, state.upload);
    }
    if (state.document || uploading) {
      if (current.taskMarkers.length !== 1 || !same(current.taskMarkers[0], taskId)) throw new Error('请先填入本票资料并核对任务标记。');
    }
    const pending = missingItems(state, kit);
    if (!state.document && !pending.length) pending.push({ message: '请先填入本票资料。' });
    return { plan, pending, context: current };
  }

  // Uploading only stores the file. It joins a booking when that booking is saved, so a failed upload can be repeated.
  async function uploadPrepared(request, attachment) {
    try {
      return await exclusive(async () => {
        const { plan } = checkPrepared(request, true);
        if (state.upload) throw new Error('本票已有 MSDS 上传尝试，请先到官网核对附件。');
        portal.attachmentPlan(attachment);
        if (!attachment.id || attachment.reviewed !== true) throw new Error('请先人工核对原件。');
        checkDeclaration(plan.document, attachment);
        const { base64, ...original } = attachment, bytes = Buffer.from(base64, 'base64');
        if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw new Error('MSDS 原件为空或超过 SITC 的 10 MB 限制。');
        const { fileId, fileName } = await client.upload({ bytes, name: attachment.name, type: attachment.mimeType });
        const time = localTime(new Date());
        state.form.webBkImoComFiles = [{ fileName, createdDtmLoc: time, fileKey: fileId }];
        state.upload = original;
        state.checks = undefined;
        return { ok: true, uploaded: { id: attachment.id, name: attachment.name, time } };
      });
    } catch (error) {
      return { ok: false, beforeUpload: true, error: error.message };
    }
  }

  // The questions SITC's page asks before it submits. refused stops the submission as it does there. notices are
  // what the page would ask the person to confirm, or a check of the wording that SITC's page passes over when it fails.
  async function askSite() {
    const form = wireForm(state.form), post = (name, body) => client.data(`${head}/${name}`, { method: 'POST', body });
    const [allowed, texts, content, fees] = await Promise.all([
      portAllowed(form.pol),
      Promise.all(checkedTexts(form).map(async ({ label, body }) =>
        lines(await unlessRefused(post('validateCargoDesc', body), error => error.message)).map(line => `SITC 内容提示 · ${label}：${line}`))),
      unlessRefused(post('validateBkContentRestrict', form), ({ status, message }) =>
        status < 300 ? { errorCompulsion: message } : { errorTip: message }),
      post('validateFeeInfo', form),
    ]);
    return {
      refused: [...(allowed ? [] : [`当前 SITC 账号没有 ${form.pol} 的订舱权限。`]),
        ...lines(content?.errorCompulsion).map(line => `SITC 强制要求 · ${line}`), ...lines(fees).map(line => `SITC 费用检查 · ${line}`)],
      notices: [...texts.flat(), ...lines(content?.errorTip).map(line => `SITC 提示 · ${line}`)],
    };
  }

  async function reviewPrepared(request) {
    try {
      return await exclusive(async () => {
        const { pending, context: current } = checkPrepared(request), notices = [...state.notices, ...formNotices(state)];
        if (!pending.length) {
          // The same form gets the same answers. A save asks again.
          state.checks ||= await askSite();
          pending.push(...state.checks.refused.map(message => ({ message })));
          notices.push(...state.checks.notices);
        }
        const ready = !pending.length;
        return { ok: true, readyToSubmit: ready, beforeSave: true, pending, notices, context: current };
      });
    } catch (error) {
      return { ok: false, readyToSubmit: false, beforeSave: true, error: error.message };
    }
  }

  // The saved booking as SITC returns it. Without that answer the form it has just accepted stands in.
  async function savedRecord() {
    const { id, bookingNo, lane, eta } = state.saved, current = context();
    const reply = id ? await client.data(`${head}/loadBookingHeadWebInitProps/${id}`).catch(() => null) : null;
    const saved = reply && [undefined, null, id].includes(reply.bookingHeadWebComId?.toString()) ? reply : {};
    const site = listRow({ ...saved, bkNo: text(saved.bkNo) || bookingNo, bookingHeadWebComId: id }, undefined, tracking);
    const shown = site.status.toUpperCase();
    const status = accepted.has(shown) || shown === 'DRAFT' ? shown : 'SUBMITTED';
    const recordIdentity = Object.fromEntries([...numberKeys, 'siteBookingNo'].filter(key => site[key]).map(key => [key, site[key]]));
    if (status === 'DRAFT' && /^\d{15,22}$/.test(id)) recordIdentity.draftId = id;
    const boxes = saved.webBkPreContainerComs?.length ? saved.webBkPreContainerComs : state.form.webBkPreContainerComs;
    return { ...recordIdentity, status, routeName: text(saved.serviceLineCode) || lane, vessel: site.vessel || current.vessel,
      etd: minutes(saved.saillingDate) || current.etd, eta,
      containers: boxes.map(row => ({ type: text(row.containerType), quantity: row.quantity, cargoType: text(row.cargoTypeCode) })),
      source: { kind: 'sitc-visible', verified: true, recordIdentity, taskMarker: tracking.taskMarkers(text(saved.remark))[0],
        url: id ? `${sitcOrigin}/${detailPath}?id=${id}&type=Look` : tracking.url, observedAt: new Date().toISOString() } };
  }

  // The bridge records the attempt before this runs. beforeSave: true is only returned when SITC holds no new booking.
  async function save(request) {
    const failed = (error, more) => ({ ok: false, beforeSave: true, submissionConfirmed: false, error, ...more });
    const unknown = message => ({ ok: false, beforeSave: false, submissionConfirmed: false, error: `${message} ${checkAgain}` });
    if (state?.attempted) return unknown('这张 SITC 表单已有提交尝试。');
    // Every booking of this task that SITC already lists. Whatever appears beside them after the save is its result.
    const marked = () => findRows({ client, kit }, markerQuery(state.taskId), { taskId: state.taskId });
    let checked, earlier;
    try {
      checked = checkPrepared(request);
      if (checked.pending.length) return failed('请补齐 SITC 必填资料后重新核对。', { readyToSubmit: false, pending: checked.pending });
      const shown = state.checks?.notices || [];
      [state.checks, earlier] = await Promise.all([askSite(), marked()]);
      const fresh = [...state.checks.refused, ...state.checks.notices.filter(item => !shown.includes(item))];
      if (fresh.length) return failed('SITC 有新的提示，请核对后再确认。', { pending: fresh.map(message => ({ message })) });
    } catch (error) {
      return failed(error.message);
    }

    const { plan, context: current } = checked, known = new Set(earlier.map(rowKey));
    let saved;
    state.attempted = true;
    try {
      const { success, data } = await client.request(`${head}/saveWithChild`,
        { method: 'POST', body: savePayload(state.form), timeout: 120000 });
      saved = { id: recordId(data?.bookingHeadWebComId), bookingNo: text(data?.bkNo) };
      // Without a number the booking can only be found by its task marker.
      if (success !== true || !saved.id && !saved.bookingNo) throw new SitcApiError('unavailable', 'SITC 未确认本次保存结果。');
    } catch (error) {
      // SITC turned the request away before reading the booking, or never received it.
      if (['login', 'verification', 'busy'].includes(error.kind) || error.unsent) {
        state.attempted = false;
        return failed(error.message);
      }
      const rows = await marked().then(found => found.filter(row => !known.has(rowKey(row)))).catch(() => null);
      if (error.kind === 'refused' && rows && !rows.length) {
        state.attempted = false;
        return failed(`SITC 未接受本次保存：${error.message}`);
      }
      if (rows?.length !== 1) return unknown(error.message);
      saved = { id: rows[0].id, bookingNo: rows[0].siteBookingNo };
    }

    state.saved = { ...saved, lane: plan.route.lane, eta: current.eta || plan.route.eta };
    // SITC's page makes this call after every submission. The booking is already saved, whatever it answers.
    if (saved.id) await client.request(`/ebusiness/webAutoImportConfig/queryAutoImportConfig/${saved.id}`).catch(() => {});
    const record = await savedRecord();
    if (record.status === 'DRAFT') return unknown('SITC 只保存了草稿，本票尚未提交。');
    return { ok: true, beforeSave: false, submissionConfirmed: true, record };
  }

  async function submitPrepared(request) {
    try {
      return await exclusive(() => save(request));
    } catch (error) {
      const sent = state?.attempted === true;
      return { ok: false, beforeSave: !sent, submissionConfirmed: false, error: sent ? `${error.message} ${checkAgain}` : error.message };
    }
  }

  // Reads back the booking that was saved from this form. Any other booking is found in 我的订舱.
  async function capture(expected = {}) {
    if (!state?.saved || !same(expected.taskId, state.taskId)) return { ok: false, error: wrongPage, records: [], context: context() };
    try {
      const record = await savedRecord();
      return { ok: true, record, records: [record], context: context() };
    } catch (error) {
      return { ok: false, error: error.message, records: [], context: context() };
    }
  }

  return { context, selectSchedule, prepareFirstLegTransfer, fill, reviewPrepared, uploadPrepared, submitPrepared, capture };
}
