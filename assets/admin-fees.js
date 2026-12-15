import { regionNames, showMessage } from './admin-writeback-view.js';
import { button, check, choice, el, field, grid, help, row, validateAll } from './admin-fee-controls.js';
import { rulesEditor, templateEditor } from './admin-fee-editors.js';
import { feeQueue, receiptList, unverified } from './admin-fee-queue.js';

const referencePattern = /^[a-z0-9][a-z0-9_./-]{0,63}$/i;
const references = text => [...new Set(text.toUpperCase().split(/[\s,，;；]+/).filter(Boolean))];
const readFile = (file, progress) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onprogress = event => { if (event.lengthComputable) progress.value = event.loaded / event.total; };
  reader.onerror = () => reject(new Error('无法读取该文件，请重新选择 Excel 原件。'));
  reader.onload = () => {
    progress.removeAttribute('value');
    resolve(reader.result.split(',')[1]);
  };
  reader.readAsDataURL(file);
});

function dropzone({ view, save, message, isBusy }) {
  const { batch } = view;
  const picker = el('input');
  picker.type = 'file';
  picker.accept = '.xls,.xlsx';
  picker.hidden = true;
  picker.setAttribute('aria-label', '月度费用表');
  const zone = button('', () => picker.click(), 'fee-drop');
  zone.append(el('strong', '', batch ? '选择或拖入新文件替换月度表' : '选择或拖入月度费用表'),
    el('span', '', (view.region === 'TH' ? '泰国「出口数据」，可附「财务数据」' : '印尼 Raw Data') + ' · .xls / .xlsx · 最大 25 MB'));
  const file = el('div', 'fee-file');
  const remove = button('删除文件', () => {
    if (window.confirm('移除当前账号的月度表？已写入的 iLog 费用和回执不受影响。')) save('remove', {}, '月度表已移除。');
  }, 'secondary small');
  function showFile(name, detail) {
    const progress = el('progress');
    progress.max = 1;
    progress.value = 1;
    progress.setAttribute('aria-label', name + ' 读取进度');
    file.replaceChildren(el('div', '', el('strong', '', name), help(detail)), progress, remove);
    file.hidden = false;
    return progress;
  }
  function restore() {
    if (batch) showFile(batch.fileName, batch.sheet + ' · 已合并为 ' + batch.entries.length + ' 票');
    else file.hidden = true;
  }
  restore();
  async function choose(files) {
    if (isBusy() || !files.length) return;
    const [source] = files;
    picker.value = '';
    if (files.length !== 1 || !/\.xlsx?$/i.test(source.name) || source.size > 25 * 1024 * 1024 || !source.size) {
      message('请一次选择一个有效的 .xls 或 .xlsx 文件，大小不超过 25 MB。', true);
      return;
    }
    if (batch && !window.confirm('替换当前月度表？请先导出需保留的核对表。已写入的费用和回执不受影响。')) return;
    const progress = showFile(source.name, '正在读取并合并分单…');
    progress.value = 0;
    await save('import', async () => ({ name: source.name, base64: await readFile(source, progress) }), '月度表已导入，请核对业务员范围及规则版本。');
    if (file.isConnected) restore();
  }
  picker.onchange = () => choose([...picker.files]);
  zone.ondragover = event => { event.preventDefault(); if (!isBusy()) zone.classList.add('dragging'); };
  zone.ondragleave = () => zone.classList.remove('dragging');
  zone.ondrop = event => {
    event.preventDefault();
    zone.classList.remove('dragging');
    choose([...event.dataTransfer.files]);
  };
  return el('div', 'fee-stack', picker, zone, file);
}

function monthly(context) {
  const { view, save, request, run, status, message } = context;
  const root = el('div', 'fee-stack', dropzone(context));
  const { batch } = view;
  if (!batch) {
    const rule = view.rules[0];
    root.append(help('当前规则 ' + rule.frtName + ' · ' + rule.currency +
      '。上传后会先合并分单并计算费用，原始 Excel 不保存在服务器。'));
    return root;
  }
  const ofInputs = new Map(batch.entries.filter(entry => entry.ofOverride != null).map(entry => [entry.key, String(entry.ofOverride)]));
  const selection = new Set(batch.sales);
  let queue;
  function edit() {
    apply.disabled = false;
    queue?.markDirty();
  }
  const month = field('录入月份', batch.month, { type: 'month', required: false, change: edit,
    hint: '按多数票的 ATD 或 ETD 预填，留空使用最新版本。' });
  const rule = choice('费用规则', [['', '按月份自动选择'], ...view.rules.map(item => [item.id, item.effectiveFrom])], batch.ruleId, edit);
  const only = check('只录应收', batch.receivableOnly, edit);
  const active = view.rules.find(item => item.id === batch.activeRule);
  const detail = help('已应用 ' + active.effectiveFrom + ' · ' + active.frtName + ' · 应收 ' + active.receivable +
    (active.payable && !batch.receivableOnly ? ' · 应付 ' + active.payable : ''));
  const apply = button('应用范围并重算', () => {
    if (!validateAll([month])) return;
    const overrides = {};
    for (const [key, raw] of ofInputs) {
      if (!raw) continue;
      const amount = Number(raw);
      if (amount < 0 || amount > 999999999.99 || !Number.isFinite(amount) || Math.abs(amount * 100 - Math.round(amount * 100)) > 0.0001) {
        message('请检查 ' + key + ' 补录的 OF，填写非负金额，最多两位小数。', true);
        return;
      }
      overrides[key] = amount;
    }
    save('options', { month: month.read(), ruleId: rule.read(), importedAt: batch.importedAt,
      sales: [...selection], receivableOnly: only.querySelector('input').checked, overrides }, '费用已重算，请重新匹配待录的票。');
  });
  apply.disabled = true;
  root.append(grid(month.node, rule.node, el('div', '', only, detail)));
  if (view.region === 'TH') {
    const summary = el('summary');
    const options = el('div', 'fee-sales');
    const title = () => { summary.textContent = '业务员范围 · 已选 ' + selection.size + ' / ' + batch.salesSummary.length + ' 人'; };
    function renderSales() {
      options.replaceChildren(...batch.salesSummary.map(({ name, count }) => check(name + '（' + count + '）', selection.has(name), checked => {
        if (checked) selection.add(name); else selection.delete(name);
        title();
        edit();
      })));
      title();
    }
    function select(predicate) {
      selection.clear();
      for (const { name } of batch.salesSummary) if (predicate(name)) selection.add(name);
      renderSales();
      edit();
    }
    renderSales();
    const buttons = row(button('默认范围', () => select(name => name.includes('ZHONG') && !['ZHONG', 'LOGI-ZHONG'].includes(name)), 'secondary small'),
      button('全选业务员', () => select(() => true), 'secondary small'), button('清空', () => select(() => false), 'secondary small'));
    const sales = el('details', 'writeback-materials', summary, help('默认选择含 ZHONG 的业务员，排除 ZHONG 和 LOGI-ZHONG。'), buttons, options);
    sales.open = !selection.size;
    root.append(sales);
  }
  function exportTable(statuses) {
    run(status, '正在生成 Excel 核对表…', async () => {
      const { base64 } = await request('export', { statuses });
      const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const anchor = el('a');
      anchor.download = 'iLog费用核对_' + batch.fileName.replace(/\.[^.]+$/, '') + '.xlsx';
      anchor.href = url;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      message('已生成费用核对表。');
    });
  }
  queue = feeQueue(context, { entries: batch.entries.filter(entry => entry.inScope), ofInputs, onEdit: edit, exportTable });
  root.append(row(apply, help('修改月份、业务员或补录 OF 后，请重算费用。重算会清除未写入的匹配结果。')), queue.node);
  return root;
}

function templates(context) {
  const { view, save, request, run, message, status } = context;
  const root = el('div', 'fee-stack');
  if (!view.account) {
    root.append(help('请先在「系统设置」绑定香港 iLog。模板按当前 e-booking 和香港 iLog 账号分别保存。'));
    return root;
  }
  const source = field('从订舱生成模板', '', { max: 64, hint: '填写香港 iLog 业务编号或提单号。',
    test: raw => !referencePattern.test(raw) && '请填写完整的业务编号或提单号。' });
  const content = el('div', 'fee-stack');
  const controls = el('div', 'fee-stack');
  function edit(item) {
    controls.hidden = true;
    content.replaceChildren(templateEditor(item, { ...context, connected: view.connected }, () => {
      controls.hidden = false;
      content.replaceChildren();
      message('');
    }));
  }
  const capture = button('读取这票费用', () => {
    if (!source.validate()) { source.input.focus(); return; }
    run(status, '正在读取香港 iLog 原单费用…', async () => {
      const result = await request('capture', { reference: source.read() });
      edit(result.template);
      message('已提取 ' + result.template.items.length + ' 行费用。' + (result.omitted ? '另有 ' + result.omitted + ' 行重复或非正数费用未采纳。' : '') +
        '请检查计费方式和客户后保存。');
    });
  });
  capture.disabled = !view.connected;
  controls.append(el('div', 'fee-source', source.node, row(capture, button('新建模板', () => edit(), 'primary'))));
  if (view.templates.length) {
    const summary = el('div', 'fee-stack');
    const active = view.templates.find(item => item.id === context.selectedTemplate) || view.templates[0];
    const select = choice('套用到订舱', view.templates.map(item => [item.id, item.name]), active.id, render);
    function render(id) {
      context.selectedTemplate = id;
      const item = view.templates.find(entry => entry.id === id);
      const queue = el('div');
      const list = field('业务编号或提单号', '', { type: 'textarea', max: 32000,
        hint: '每行一个，最多 500 票。编号相同的只匹配一次。', change: () => queue.replaceChildren(),
        test: text => {
          const values = references(text);
          if (!values.length || values.length > 500) return '请填写 1 至 500 个编号。';
          const bad = values.find(value => !referencePattern.test(value));
          return bad ? '请检查编号 ' + bad + '。' : '';
        } });
      const match = button('匹配并预览', () => {
        if (!list.validate()) { list.input.focus(); return; }
        const result = feeQueue(context, { templateId: id, entries: references(list.read()).map(bl => ({ bl })) });
        queue.replaceChildren(result.node);
        result.node.querySelector('[data-match-fees]').click();
      }, 'primary');
      match.disabled = !view.connected;
      const lines = item.items.map(line => help([line.rpId === 'R' ? '应收' : '应付', line.frtName, line.custName || line.custId || '委托人',
        { BILL: '按票 × ' + line.quantity, QUANTITY: '按柜', TEU: '按 TEU' }[line.countStyle], line.boxType, line.currency + ' ' + line.unitPrice, line.payTerm]
        .filter(Boolean).join(' · ')));
      summary.replaceChildren(row(button('编辑模板', () => edit(item), 'secondary small'),
        button('删除模板', () => {
          if (window.confirm('删除模板「' + item.name + '」？已经录入的费用不受影响。')) save('delete-template', { template: { id } }, '模板已删除。');
        }, 'secondary small')),
      el('details', 'writeback-materials', el('summary', '', item.name + ' · ' + lines.length + ' 行费用'), ...lines),
      list.node, row(match), queue);
    }
    render(active.id);
    controls.append(select.node, summary);
  } else controls.append(help('还没有模板。可从原单提取费用，也可以手工新建。'));
  root.append(controls, content);
  return root;
}

export async function mountFees({ panel, signal, api, isBusy, run }) {
  let view = await api();
  if (signal.aborted) return;
  const scope = el('p', 'writeback-account');
  const controls = el('fieldset', 'writeback-fields fee-stack');
  const navigation = el('div', 'fee-tabs');
  navigation.setAttribute('role', 'group');
  navigation.setAttribute('aria-label', '费用工具');
  const body = el('div', 'fee-stack');
  const status = el('p', 'message writeback-message');
  status.setAttribute('role', 'status');
  const message = (text, error) => showMessage(status, text, error);
  let stopRequested = false;
  const stop = button('处理完当前票后暂停', () => { stopRequested = true; stop.disabled = true; stop.textContent = '正在暂停…'; }, 'secondary small');
  stop.hidden = true;
  const info = el('div', 'fee-progress', status, stop);
  const tabs = new Map();
  let current = view.rules.length ? 'monthly' : 'templates';
  let controller;
  const modules = { monthly, templates, rules: rulesEditor, receipts: receiptList };
  const labels = { monthly: '月度表', templates: '费用模板', rules: '费用规则', receipts: '费用回执' };
  const request = (action, input) => api(action, { ...input, version: view.version });
  const context = { request, run, status, message, save, process, isBusy, remember };
  function remember(receipt) {
    view.attempts = [receipt, ...view.attempts.filter(item => item.id !== receipt.id)];
    for (const key of tabs.keys()) if (key !== current && ['monthly', 'templates', 'receipts'].includes(key)) tabs.delete(key);
    refreshButtons();
  }
  function refreshButtons() {
    const count = view.attempts.filter(unverified).length;
    for (const control of navigation.querySelectorAll('button')) {
      const key = control.dataset.mode;
      control.setAttribute('aria-pressed', String(key === current));
      control.textContent = labels[key] + (key === 'receipts' && count ? '（' + count + '）' : '');
    }
  }
  function open(key) {
    current = key;
    if (!tabs.has(key)) tabs.set(key, modules[key](context));
    body.replaceChildren(tabs.get(key));
    refreshButtons();
  }
  function render() {
    controller?.abort();
    controller = new AbortController();
    context.signal = AbortSignal.any([signal, controller.signal]);
    context.view = view;
    tabs.clear();
    scope.textContent = [regionNames[view.region] + ' · ' + view.ebookingAccount.sitcLoginId,
      view.account ? '香港 iLog · ' + view.account : '香港 iLog 未绑定', view.operator,
      view.connected ? '仅追加费用' : '当前可核算和导出。实际查单及录入需在部署环境启用并核验香港连接。'].filter(Boolean).join('　');
    navigation.replaceChildren();
    for (const [key, text] of Object.entries(labels)) {
      if (!view.rules.length && ['monthly', 'rules'].includes(key)) continue;
      const control = button(text, () => { message(''); open(key); }, 'secondary small');
      control.dataset.mode = key;
      navigation.append(control);
    }
    open(current);
  }
  function save(action, payload, done) {
    return run(status, action === 'import' ? '正在读取 Excel…' : '正在更新费用工作区…', async () => {
      const input = typeof payload === 'function' ? await payload() : payload;
      view = await request(action, input);
      if (action === 'save-template') context.selectedTemplate = input.template.id || view.templates.at(-1).id;
      render();
      message(done);
    });
  }
  function process(title, queue, operation, finish, writing = false) {
    if (!queue.length) return;
    run(status, title + '…', async () => {
      let handled = 0, succeeded = 0;
      stopRequested = false;
      stop.disabled = false;
      stop.textContent = '处理完当前票后暂停';
      stop.hidden = queue.length === 1;
      const warn = event => { event.preventDefault(); event.returnValue = ''; };
      if (writing) window.addEventListener('beforeunload', warn);
      info.classList.add('active');
      try {
        for (const item of queue) {
          if (stopRequested || signal.aborted) break;
          message(title + ' ' + (handled + 1) + ' / ' + queue.length + ' · ' + item.reference);
          if (await operation(item)) succeeded++;
          handled++;
        }
        message((handled < queue.length ? '已暂停。' : '') + title + '已处理 ' + handled + ' 票，' +
          (handled === succeeded ? '全部通过。' : (handled - succeeded) + ' 票需核对，请查看逐票结果。'), handled > succeeded);
      } finally {
        stop.hidden = true;
        info.classList.remove('active');
        window.removeEventListener('beforeunload', warn);
        if (!signal.aborted) finish();
      }
    });
  }
  const refresh = button('刷新费用', () => run(status, '正在刷新费用…', async () => {
    view = await api();
    render();
    message('已读取最新费用表和回执。');
  }), 'secondary small');
  controls.append(el('div', 'writeback-toolbar', navigation, refresh), scope, body);
  panel.className = 'writeback-section fee-stack';
  panel.replaceChildren(info, controls);
  function updateControls() { controls.disabled = isBusy(); }
  render();
  updateControls();
  return { updateControls };
}
