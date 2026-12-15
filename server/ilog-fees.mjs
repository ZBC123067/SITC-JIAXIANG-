import Fees from './vendor/ilog-fees.cjs';
import Templates from './vendor/ilog-fee-templates.cjs';
import IlogApi from './vendor/ilog-api-client.cjs';
import { IlogWritebackError, loadConnection, makeIlogClient, mapProviderError, receiveWith } from './ilog-api.mjs';
import { digest, same } from './ilog-review.mjs';
import { feeWorkspace, monthlyRows, exportFeeWorkbook } from './ilog-fee-workspace.mjs';

const settleOffice = 'SJXHK';
const conflict = message => new IlogWritebackError(409, message);
const invalid = message => new IlogWritebackError(422, message);
const recheck = '费用写入结果待复查，请先核对 iLog 原单，勿重复写入。';
const upper = value => typeof value === 'string' ? value.trim().toUpperCase() : '';
const refOf = value => {
  const reference = upper(value);
  if (!IlogApi.validReference(reference)) throw invalid('请输入完整的 iLog 业务编号或提单号。');
  return reference;
};
const sameFee = (record, item) => record.rpId === item.rpId &&
  [record.frtName, record.frtNameEn].some(name => same(name, item.frtName)) &&
  (!item.custId || same(record.custId, item.custId)) &&
  upper(record.ctnSizeType) === upper(item.ctnSizeType) &&
  same(record.settleCurrency || record.quoteCurrency, item.settleCurrency) &&
  Number(record.quantity) === item.quantity && Math.abs(Number(record.quoteAmount) - item.quoteAmount) < 0.005 &&
  (!record.payTerm || (record.payTerm === 'OTHERS' ? 'OTHER' : record.payTerm) === item.payTerm) &&
  (record.unitPrice == null || Math.abs(Number(record.unitPrice) - item.unitPrice) < 0.005);

function matchingFreightIds(records, items) {
  const remaining = [...records];
  const ids = [];
  for (const item of items) {
    const index = remaining.findIndex(row => sameFee(row, item));
    if (index < 0) return null;
    const [{ freightId }] = remaining.splice(index, 1);
    ids.push(IlogApi.validUserCode(freightId) ? freightId : '');
  }
  return items.length ? ids : null;
}

export const verifyFees = (records, items) => Boolean(matchingFreightIds(records, items));

async function provider(options, workspace) {
  if (options.preview || !workspace.connected) throw conflict('请在部署环境核验并启用香港 iLog 连接后再操作。');
  const { store, loginScope = {}, requestProvider } = options;
  const credentials = await loadConnection(store, 'HK');
  if (credentials.revision !== workspace.connection.revision) throw conflict('香港 iLog 连接已变化，请刷新后重试。');
  const client = makeIlogClient({ store, credentials, requestProvider, loginScope });
  const send = receiveWith(requestProvider);
  const post = async (operation, body, token) => {
    await client.checkAccessToken(token);
    const reply = await send({ method: 'POST', url: IlogApi.BASE_URL + '/reconciliations/freights/' + operation,
      timeout: 120000, token, body: JSON.stringify(body) });
    let value;
    try { value = JSON.parse(reply.body); } catch { /* no trusted receipt */ }
    const code = String(value?.code ?? '');
    const expired = reply.status === 401 || /^(ILG_)?401$/.test(code);
    if (expired) await IlogApi.clearLogin(loginScope, 'hk', token);
    return { value, code, expired, status: reply.status };
  };

  async function readFees(order) {
    const { bkNo, jobOrderId, etd } = order;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(etd) || !Number.isFinite(Date.parse(etd)) ||
        new Date(etd).toISOString().slice(0, 10) !== etd) throw conflict('开航日无效，无法查重。');
    const window = Fees.etdWindow(etd);
    const query = { Rpid: 'NN', REFNO: bkNo, Audit: '2', CompStatus: '2', SettleOffice: settleOffice,
      'ETD From': window.from, 'ETD To': window.to };
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await client.accessToken('hk', credentials);
      const { status, code, value, expired } = await post('get', query, token);
      if (expired && !attempt) continue;
      const data = value?.data;
      const rows = data?.records;
      if (status !== 200 || code !== '0' || !Array.isArray(rows) || (data.dataSource && data.dataSource !== 'ILOG_FREIGHT') ||
          (data.total != null && Number(data.total) !== rows.length) || Number(data.pages) > 1 || Number(data.pageNum) > 1 ||
          rows.some(row => !row || (row.bkNo && !same(row.bkNo, bkNo)) || (row.jobOrderId && !same(row.jobOrderId, jobOrderId)) ||
            (!row.bkNo && !row.jobOrderId) || !['R', 'P'].includes(row.rpId) || !upper(row.frtName))) {
        throw conflict('无法核实香港 iLog 这票的完整费用明细，未继续写入。');
      }
      return rows;
    }
  }

  return {
    client, credentials, readFees,
    async match(reference) {
      const matches = await client.feeBookings(reference);
      if (!matches.length) return { state: 'nomatch', message: '未找到 iLog 原单。' };
      if (matches.length !== 1) return { state: 'multiple', message: '匹配多票，请使用唯一业务编号。' };
      const [order] = matches;
      if (!IlogApi.validReference(order.bkNo) || !IlogApi.validUserCode(order.jobOrderId)) throw conflict('缺少 iLog 业务或作业单编号。');
      return { ...order, bkNo: upper(order.bkNo), etd: order.etd.slice(0, 10) };
    },
    async append(plan, token) {
      const [body] = Fees.chunkRequests([{ bkNo: plan.bkNo, items: plan.items }], { settleOffice, user: credentials.operator });
      const { status, value, code } = await post('import', body, token);
      const data = value?.data;
      const group = data?.groups?.[0];
      if ([400, 403, 200].includes(status) && ['ILG_400', 'ILG_403_OFFICE_AUTH_FAILED', 'ILG_403'].includes(code) &&
          (data == null || (Array.isArray(data.errors) && Object.keys(data).every(key => key === 'errors')))) {
        return { state: 'rejected', message: 'iLog 已拒绝本票费用，请检查授权、客商及费用项目后重新匹配。' };
      }
      const ar = plan.items.filter(item => item.rpId === 'R').length;
      const counts = block => block?.arCount === ar && block.apCount === plan.items.length - ar;
      const accepted = status === 200 && code === '0' && data?.importMode === 'APPEND' && data.deletedCount === 0 &&
        data.groupCount === 1 && data.groups?.length === 1 && same(group?.bkNo, plan.bkNo) &&
        same(group?.jobOrderId, plan.jobOrderId) && group.deletedCount === 0 && !data.errors?.length &&
        counts(data) && counts(group);
      if (!accepted) return { state: 'uncertain', message: recheck };
      const records = await readFees(plan);
      const freightIds = matchingFreightIds(records, plan.items);
      return freightIds ? { state: 'written', freightIds, message: '费用已追加，回读一致。' }
        : { state: 'uncertain', message: recheck };
    },
  };
}

function monthlyPlan(workspace, input) {
  const { batch, rules } = workspace.data;
  const entry = batch?.entries.find(row => row.key === input.key);
  if (!entry) throw invalid('请选择已导入的提单。');
  const view = monthlyRows({ ...batch, entries: [entry] }, rules);
  const [{ inScope, fee }] = view.batch.entries;
  if (!inScope || fee.skip || fee.issues.length || !fee.lines.length) throw invalid('请核对业务员范围、箱型箱量和运费后再匹配。');
  return { reference: refOf(entry.bl), fee, entry, rule: view.rule, workspace: 'monthly', version: workspace.monthly.version };
}

async function prepare(workspace, input, remote) {
  const template = input.templateId && workspace.list.find(item => item.id === input.templateId);
  if (input.templateId && !template) throw invalid('请先选择本账号的费用模板。');
  const source = template ? { reference: refOf(input.reference), workspace: workspace.library, version: workspace.templates.version }
    : monthlyPlan(workspace, input);
  const order = await remote.match(source.reference);
  if (order.state) return order;
  if (order.lockState !== 'U') return { state: 'locked', message: '订舱已锁定或未能确认解锁状态。' };
  if (!template && ![order.mblNo, order.hblNo].some(value => same(value, source.reference))) {
    throw conflict('原单提单号与导入表不一致，请先核对。');
  }
  const boxes = Templates.parseCtnTotal(order.boxes);
  const plan = { reference: source.reference, workspace: source.workspace, version: source.version, bkNo: order.bkNo,
    sourceId: template ? template.id : workspace.data.batch.importedAt,
    jobOrderId: order.jobOrderId, etd: order.etd || source.entry?.etd, boxes, warnings: [] };
  const records = await remote.readFees(plan);
  if (template) {
    if (template.items.some(item => item.countStyle !== 'BILL') && (!boxes.length ||
        order.boxes.split(/[,，;；+\s]+/).filter(Boolean).some(piece => !Templates.parseCtnTotal(piece).length))) {
      throw conflict('iLog 箱量未能完整识别，请核对按柜或按 TEU 的计费条件。');
    }
    const { lines, warnings } = Templates.linesFor(template, boxes);
    if (!lines.length) throw invalid('模板与本票箱型没有匹配的收费行。');
    const pending = lines.filter(line => !Templates.holds(records, line, false) &&
      !Templates.holds(records.map(row => ({ ...row, frtName: row.frtNameEn })), line, false));
    plan.items = Templates.importItems(pending);
    plan.omitted = lines.length - pending.length;
    plan.warnings = warnings;
  } else {
    const { fee, rule } = source;
    const existing = Fees.existingSides([...records, ...records.map(row => ({ ...row, frtName: row.frtNameEn }))], rule);
    plan.items = Fees.ruleItems(fee.lines, ['R', 'P'].filter(side => !existing.has(side)), rule);
    plan.omitted = fee.lines.length - plan.items.length;
    if (order.boxes) {
      if (order.boxes.split(/[,，;；+\s]+/).filter(Boolean).some(piece => !Templates.parseCtnTotal(piece).length)) {
        throw conflict('iLog 箱型箱量未能完整识别，请核对原单。');
      }
      const counts = rows => rows.map(row => row.type + '*' + row.qty).sort().join(',');
      if (counts(boxes) !== counts(source.entry.boxes)) throw conflict('iLog 箱型箱量与月度表不一致，请核对原单。');
    } else {
      plan.warnings.push('iLog 原单未返回箱型箱量。当前按月度表计算，请先核实原单和计费数量。');
    }
  }
  if (!plan.items.length) return { state: 'done', bkNo: plan.bkNo, message: '应录费用均已存在，已跳过。' };
  const keys = plan.items.map(item => [item.rpId, item.frtName, item.custId, item.ctnSizeType].join('|'));
  if (new Set(keys).size !== keys.length) throw invalid('模板在本票生成了重复费用行，请检查箱型和客户。');
  if (keys.length > Fees.MAX_ITEMS || plan.items.some(item => !(item.quantity > 0 && item.quoteAmount > 0 && item.quoteAmount <= 999999999.99))) {
    throw invalid('请核对费用行数、数量和金额。');
  }
  return { ...plan, state: 'matched', approval: digest([workspace.version, plan]) };
}

const edits = ['import', 'options', 'remove', 'save-rule', 'reset-rules', 'save-template', 'delete-template'];
const operations = ['capture', 'customers', 'match', 'write', 'recheck', 'export'];

async function checkReceipt(remote, workspace, fees, id) {
  if (typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) throw invalid('请选择费用回执。');
  const original = await fees.find(workspace.library, id);
  if (!original || original.officeId !== remote.credentials.officeId) throw conflict('当前账号没有对应的费用回执。');
  if (!['uncertain', 'sending'].includes(original.state)) throw conflict('请刷新费用回执，核对最新状态。');
  const ids = matchingFreightIds(await remote.readFees(original), original.items);
  if (!ids) return { state: 'uncertain', message: recheck };
  const receipt = await fees.settle(workspace.library, id, 'written', ids);
  if (!receipt) throw conflict('请刷新费用回执，核对最新状态。');
  return { state: receipt.state, receipt, message: '费用回读一致，已确认写入。' };
}

async function appendApproved(workspace, remote, fees, plan, input) {
  if (plan.state !== 'matched' || input.approval !== plan.approval) {
    throw conflict('原单、箱量或待录费用有变化，请重新匹配并核对。');
  }
  const { credentials } = remote;
  const token = await remote.client.accessToken('hk', credentials, 'freight');
  // Only the server's fresh plan may enter the ledger. Claim before sending, including across sessions.
  const claim = await fees.claim(workspace.library, credentials, plan);
  if (!claim) throw conflict('连接或费用版本已变化，或本票已有录入记录。请先复查回执。');
  let result;
  try { result = await remote.append(plan, token); }
  catch { result = { state: 'uncertain', message: recheck }; }
  const receipt = await fees.settle(workspace.library, claim.id, result.state, result.freightIds);
  if (!receipt) throw conflict('请刷新费用回执，核对最新状态。');
  return { ...result, receipt };
}

export async function handleFees(action, input, options) {
  if (!options.scope || !options.fees) throw new IlogWritebackError(403, '请先绑定当前 e-booking 账号。');
  const workspace = await feeWorkspace(options);
  if (!action) return { ...options.scope, ...await workspace.view() };
  if (edits.includes(action)) {
    await workspace.update(action, input);
    return { ...options.scope, ...await (await feeWorkspace(options)).view() };
  }
  if (!operations.includes(action)) throw new IlogWritebackError(404, '找不到费用操作。');
  workspace.check(input);
  if (action === 'export') return exportFeeWorkbook(await workspace.view(), input);
  if (action === 'write' && (input.confirmed !== true || !input.approval)) throw invalid('请先核对并确认本次费用。');
  try {
    const remote = await provider(options, workspace);
    if (action === 'recheck') return await checkReceipt(remote, workspace, options.fees, input.id);
    if (action === 'customers') {
      const { customers, complete } = await remote.client.findCustomers('hk', input.query);
      return { customers, complete };
    }
    if (action === 'capture') {
      const order = await remote.match(refOf(input.reference));
      if (order.state) throw conflict(order.message);
      const rows = await remote.readFees(order);
      const { name, items } = Templates.fromRecords(rows, { bkNo: order.bkNo });
      if (!items.length || items.length > 100) throw invalid('本票没有可提取的正数费用，或费用超过 100 行。');
      return { template: { name, items }, omitted: rows.length - items.length };
    }
    const plan = await prepare(workspace, input, remote);
    return action === 'match' ? plan : await appendApproved(workspace, remote, options.fees, plan, input);
  } catch (error) {
    const known = mapProviderError(error);
    if (known instanceof IlogWritebackError) throw known;
    throw new IlogWritebackError(502, action === 'write' ? recheck : '香港 iLog 费用查询失败，请稍后重试。');
  }
}
