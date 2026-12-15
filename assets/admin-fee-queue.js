import { button, categories, check, el, field, help, row, table } from './admin-fee-controls.js';

const statuses = { pending: '待匹配', matched: '可追加', done: '已有费用', nomatch: '未找到原单', multiple: '匹配多票',
  locked: '已锁定', failed: '未通过', rejected: '已拒绝', uncertain: '待复查', sending: '待核实', written: '已写入' };
export const unverified = result => ['sending', 'uncertain'].includes(result?.state);
const money = amount => amount.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const boxes = items => items?.map(item => item.type + ' × ' + item.qty).join('，') || '—';
const side = code => code === 'R' ? '应收' : '应付';
const defaultPage = 40;

function totals(plans) {
  const sums = new Map();
  for (const { items } of plans) for (const item of items || []) {
    const key = side(item.rpId) + ' ' + item.settleCurrency;
    sums.set(key, (sums.get(key) || 0) + Math.round(item.quoteAmount * 100));
  }
  return [...sums].map(([key, cents]) => key + ' ' + money(cents / 100)).join(' · ');
}

function statusTag(state) {
  const tag = el('span', 'writeback-state', statuses[state] || state);
  tag.dataset.state = ['failed', 'rejected'].includes(state) ? 'failed' : unverified({ state }) ? 'uncertain' : state;
  return tag;
}

export function charges(order) {
  if (!order.items?.length) return null;
  const container = el('details', 'fee-breakdown', el('summary', '', totals([order])));
  order.items.forEach((item, index) => {
    container.append(el('div', '', [
      side(item.rpId), item.frtName, item.custId || '委托人', item.ctnSizeType, item.payTerm,
      item.quantity + ' × ' + money(item.unitPrice) + ' = ' + item.settleCurrency + ' ' + money(item.quoteAmount),
      order.freightIds?.[index],
    ].filter(Boolean).join(' · ')));
  });
  return container;
}

function resultCell(result) {
  const cell = el('div', 'fee-result', statusTag(result.state), result.bkNo ? el('strong', '', result.bkNo) : null, charges(result));
  if (result.omitted) cell.append(help('已有 ' + result.omitted + ' 行，已跳过。'));
  if (result.message) cell.append(help(result.message));
  for (const warning of result.warnings || []) cell.append(el('p', 'fee-warning', warning));
  return cell;
}

function monthlyDetail(entry) {
  const { fee } = entry;
  const details = el('details', 'fee-breakdown', el('summary', '', boxes(entry.boxes)));
  details.append(help([entry.parts.length > 1 && entry.parts.join('、'), entry.vessel, entry.voyage, entry.etd,
    fee.categories.map(key => categories[key]).join('、')].filter(Boolean).join(' · ')));
  for (const line of fee.lines) details.append(el('div', '', side(line.side) + ' ' + line.type + ' · ' +
    line.qty + ' × ' + money(line.unitPrice) + ' = ' + money(line.amount)));
  return details;
}

export function feeQueue(context, { entries, templateId, ofInputs, onEdit, exportTable }) {
  const { view, request, process, remember } = context;
  const monthly = Boolean(ofInputs);
  const batchId = view.batch?.importedAt;
  const currency = view.rules.find(rule => rule.id === view.batch?.activeRule)?.currency;
  const receipts = new Map();
  for (const receipt of [...view.attempts].reverse()) {
    if (unverified(receipt) || (monthly && receipt.sourceId === batchId)) receipts.set(receipt.reference, receipt);
  }
  const rows = entries.map(entry => {
    const reference = entry.bl;
    const reason = entry.fee?.skip || entry.fee?.issues.join('、');
    const result = receipts.get(reference) || { state: 'pending' };
    const blocked = Boolean(reason || unverified(result));
    return { entry, reference, result, reason, blocked, selected: !blocked && result.state !== 'written',
      source: monthly ? { key: entry.key } : { templateId, reference } };
  });
  let page = 0, dirty = false;
  let filter = 'all';
  const root = el('div', 'fee-stack');
  const count = el('strong');
  const sum = el('p', 'fee-totals');
  const confirmation = check('已核对所选业务编号、客户、金额及跳过项，确认向香港 iLog 追加费用。', false, update);
  const confirmed = confirmation.querySelector('input');
  const clearConfirmation = () => { confirmed.checked = false; update(); };
  const match = button('匹配 iLog 并查重', () => run('match'), 'secondary');
  match.dataset.matchFees = '';
  const write = button('写入 iLog', () => run('write'), 'primary');
  const actions = row(match, write);
  if (monthly) {
    const exportButton = button('导出核对表', () => exportTable(rows.map(({ entry, result }) => ({
      key: entry.key, bkNo: result.bkNo, state: result.state, omitted: result.omitted, message: result.message,
    }))));
    actions.append(exportButton);
  }
  const columns = monthly ? ['选择', '提单号 / 业务员', '目的地 / 箱量', 'OF (USD)', '应收 / 应付', '核对结果']
    : ['选择', '查询编号', 'iLog 箱量', '核对结果'];
  const list = table('费用明细', columns);
  const controls = el('div', 'writeback-toolbar');
  const prev = button('上一页', () => { page--; render(); }, 'secondary small');
  const next = button('下一页', () => { page++; render(); }, 'secondary small');
  const pageInfo = help('');
  const paging = row(prev, pageInfo, next);
  const selected = () => rows.filter(item => item.selected && !item.blocked);
  const ready = () => selected().filter(item => item.result.state === 'matched');
  const toMatch = () => selected().filter(item => !['matched', 'done'].includes(item.result.state));
  const filters = {
    all: ['全部', () => true],
    problem: ['需核对', item => Boolean(item.reason || ['failed', 'multiple', 'locked', 'rejected', 'nomatch'].includes(item.result.state) || unverified(item.result))],
    ready: ['可追加', item => item.result.state === 'matched'],
    written: ['已写入', item => item.result.state === 'written'],
  };
  const buttons = Object.entries(filters).map(([key, [title]]) => {
    const control = button(title, () => { filter = key; page = 0; render(); }, 'secondary small');
    control.dataset.filter = key;
    return control;
  });
  function selectGroup(checked) {
    rows.filter(filters[filter][1]).forEach(item => { item.selected = !item.blocked && checked; });
    clearConfirmation();
    render();
  }
  controls.append(row(...buttons), row(button('全选筛选结果', () => selectGroup(true), 'secondary small'),
    button('取消全选', () => selectGroup(false), 'secondary small')));
  function update() {
    const plans = ready().map(item => item.result);
    const remaining = toMatch().length;
    count.textContent = '已选 ' + selected().length + ' / ' + rows.length + ' 票 · 可追加 ' + plans.length + ' 票';
    sum.textContent = dirty ? '有未应用的修改，请先保存并重算。' : plans.length ? '本次追加合计 · ' + totals(plans)
      : '匹配后会列出每票可追加的费用，已有费用会跳过。';
    match.disabled = !remaining || !view.connected || dirty;
    match.textContent = remaining ? '匹配 iLog 并查重（' + remaining + '）' : '匹配 iLog 并查重';
    confirmed.disabled = !plans.length || dirty || !view.connected;
    write.disabled = confirmed.disabled || !confirmed.checked;
  }
  function updateResult(item) {
    if (!item.cell) return;
    item.cell.replaceChildren(item.reason ? el('span', 'fee-warning', item.reason) : resultCell(item.result));
    if (item.reason && item.result.state !== 'pending') item.cell.append(resultCell(item.result));
    if (!monthly) item.cell.previousElementSibling.textContent = boxes(item.result.boxes);
  }
  function render() {
    list.body.replaceChildren();
    const shown = rows.filter(filters[filter][1]);
    for (const control of buttons) control.setAttribute('aria-pressed', String(control.dataset.filter === filter));
    const pages = Math.max(1, Math.ceil(shown.length / defaultPage));
    page = Math.min(page, pages - 1);
    pageInfo.textContent = (page + 1) + ' / ' + pages;
    prev.disabled = page === 0;
    next.disabled = page + 1 === pages;
    paging.hidden = pages === 1;
    for (const item of rows) item.cell = null;
    for (const item of shown.slice(page * defaultPage, (page + 1) * defaultPage)) {
      const { entry, reference } = item;
      const selector = check('', item.selected, value => { item.selected = value; clearConfirmation(); });
      const checkbox = selector.querySelector('input');
      checkbox.setAttribute('aria-label', '选择 ' + reference);
      checkbox.disabled = item.blocked;
      const cells = [selector, el('div', '', el('strong', '', reference), help(entry.sales || ''))];
      if (monthly) {
        const freight = field('补录 OF', ofInputs.get(entry.key), { type: 'number', required: false,
          hint: entry.of == null ? '原表未提供' : money(entry.of) + ' · ' + entry.ofSource });
        freight.node.classList.add('fee-of');
        freight.input.setAttribute('aria-label', reference + ' 补录 OF');
        freight.input.addEventListener('input', () => {
          ofInputs.set(entry.key, freight.input.value);
          onEdit();
        });
        cells.push(el('div', '', entry.dest || '—', monthlyDetail(entry)), freight.node,
          el('div', 'fee-numbers', currency + ' ' + money(entry.fee.receivable), help(currency + ' ' + money(entry.fee.payable))));
      } else cells.push('—');
      const tr = list.add(...cells, '');
      item.cell = tr.lastElementChild;
      updateResult(item);
    }
    if (!shown.length) list.add('此范围暂无记录。').firstElementChild.colSpan = columns.length;
    update();
  }
  function run(action) {
    const writing = action === 'write';
    if (dirty || !view.connected || (writing && !confirmed.checked)) return;
    const queue = writing ? ready() : toMatch();
    clearConfirmation();
    process(writing ? '追加费用' : '匹配查重', queue, async item => {
      const plan = item.result;
      const payload = writing ? { ...item.source, approval: plan.approval, confirmed: true } : item.source;
      try {
        const result = await request(action, payload);
        item.result = result.receipt ? { ...result.receipt, message: result.message, omitted: plan.omitted } : result;
        if (result.receipt) remember(result.receipt);
        if (unverified(item.result)) item.blocked = true;
        if (['written', 'done'].includes(item.result.state) || item.blocked) item.selected = false;
        return ['matched', 'done', 'written'].includes(item.result.state);
      } catch (error) {
        const uncertain = writing && (!error.status || error.status >= 500);
        item.result = { state: uncertain ? 'uncertain' : 'failed', bkNo: plan.bkNo, message: uncertain
          ? '未收到确定回执，请刷新并复查后再处理。' : error.message };
        if (uncertain) { item.blocked = true; item.selected = false; }
        if (uncertain || error.status === 429 || error.code === 'FEE_VERSION_CHANGED' || !error.status || error.status >= 500) throw error;
        return false;
      } finally { updateResult(item); }
    }, render, writing);
  }
  if (monthly) {
    const valid = entries.filter(item => !item.fee.skip && !item.fee.issues.length);
    const total = name => valid.reduce((sum, { fee }) => sum + Math.round(fee[name] * 100), 0) / 100;
    root.append(el('p', 'writeback-account', '范围内 ' + entries.length + ' 票 · 可计算 ' + valid.length +
      ' 票 · 应收 ' + currency + ' ' + money(total('receivable')) + ' · 应付 ' + currency + ' ' + money(total('payable'))));
  }
  root.append(controls, list.node, paging, count, sum, confirmation, actions);
  render();
  return { node: root, markDirty() { dirty = true; clearConfirmation(); actions.lastElementChild.disabled = true; } };
}

export function receiptList({ view, process, request, remember }) {
  const container = el('div', 'fee-stack');
  const pending = () => view.attempts.filter(unverified);
  function recheck(rows) {
    process('复查回执', rows, async original => {
      const result = await request('recheck', { id: original.id });
      if (result.receipt) remember(result.receipt);
      return result.state === 'written';
    }, render);
  }
  function render() {
    const list = table('香港 iLog 费用回执', ['业务编号 / 原单', '收付明细 / 费用 ID', '回执时间', '状态', '操作']);
    for (const item of view.attempts) {
      const action = unverified(item) ? button('复查', () => recheck([item]), 'secondary small') : null;
      if (action) action.disabled = !view.connected;
      list.add(el('div', '', item.bkNo, help(item.reference)), charges(item), new Date(item.updatedAt).toLocaleString('zh-CN'),
        statusTag(item.state), action || '—');
    }
    const buttonAll = button('复查待核实（' + pending().length + '）', () => recheck(pending()));
    buttonAll.disabled = !view.connected || !pending().length;
    container.replaceChildren(el('div', 'writeback-toolbar', help('显示本批、全部待核实和最近 200 条回执。复查只读取费用，未确认前不会再次追加。'), buttonAll),
      view.attempts.length ? list.node : help('当前账号还没有费用回执。'));
  }
  render();
  return container;
}
