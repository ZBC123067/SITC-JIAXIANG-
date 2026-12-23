import { describeRows, fieldError, showMessage, regionNames } from './admin-writeback-view.js';
import { showPasswordStrength } from './ilog-connection-fields.js';

export const siStates = { submitted: '补料已提交', submitting: '补料提交中', uncertain: '补料待核对', rejected: '补料未提交' };
const captions = {
  vessName: '船名', voyNo: '航次', mblNo: '船东提单号', mblBkNo: 'SITC 订舱号', payTerm: '付款方式',
  movement: '运输条款', releaseMode: '放单方式', cargo: '货物', shipper: '发货人', consignee: '收货人',
  notifier: '通知人', partnerName: '名称', partnerAddress: '地址', partnerTel: '电话', partnerFax: '传真',
  partnerEmail: '邮箱', partnerContact: '联系人', cargoDescription: '货描', cargoMarksNumber: '唛头',
  noOfPackages: '件数', packageType: '包装', cargoGrossWeight: '毛重', cargoGrossCube: '体积',
  cargoNetWeight: '净重', hsCode: 'HS 编码', commodityName: '品名', containerNo: '箱号', sealNo: '封号',
};
export function comparison(panel, result) {
  panel.hidden = false;
  panel.innerHTML = `<h3>核对补料差异</h3><p class="writeback-account"></p>
    <div class="table-scroll" tabindex="0"><table><thead><tr><th>字段</th><th>iLog 原单</th><th>SITC 补料</th></tr></thead><tbody></tbody></table></div>
    <p class="message writeback-message"></p>`;
  const identity = panel.querySelector('.writeback-account');
  identity.hidden = !result.account;
  identity.textContent = [result.recordNo, result.account, result.operator].filter(Boolean).join(' · ');
  const table = panel.querySelector('tbody');
  for (const diff of result.differences || []) {
    const row = table.insertRow();
    const label = diff.field.split('.').map(part => captions[part] || part).join(' · ');
    for (const value of [label, diff.stored || '（空或未返回）', diff.sent]) row.insertCell().textContent = value;
  }
  panel.querySelector('.table-scroll').hidden = !table.rows.length;
  panel.querySelector('.message').textContent = [result.differences?.length === 0 ? '本次提交字段与原单一致。' : '',
    ...(result.warnings || [])].filter(Boolean).join(' ');
}

function actionButton(text, listener) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary small';
  button.textContent = text;
  button.addEventListener('click', listener);
  return button;
}

export function mountOrders({ get, api, run, signal, access, current, refresh, isBusy, reconcile }) {
  const form = get('order-form');
  const reference = get('order-reference');
  const status = get('order-status');
  const results = get('order-results');
  const instructions = get('instructions');
  const feedback = get('instructions-status');
  const holder = get('receipts');
  const sourceForm = get('source-form');
  const validate = () => fieldError(reference, /^[a-z0-9][a-z0-9_./-]{0,63}$/i.test(reference.value.trim())
    ? '' : '请填写完整编号，只能包含字母、数字、连字符、下划线、点或斜线。');
  const resetResults = () => {
    results.replaceChildren();
    showMessage(status, '');
  };
  if (sourceForm) {
    const input = get('source-pass'), eye = get('source-eye'), feedback = get('source-status');
    const update = () => showPasswordStrength(input, get('source-strength'), get('source-level'), eye, '口令');
    const validatePassword = () => fieldError(input, input.value.trim().length >= 10 && input.value.length <= 256
      ? '' : '请输入 10 至 256 位独立口令。');
    const reset = () => {
      input.value = '';
      input.type = 'password';
      fieldError(input, '');
      update();
    };
    input.addEventListener('input', () => {
      update();
      if (input.hasAttribute('aria-invalid')) validatePassword();
    }, { signal });
    input.addEventListener('blur', validatePassword, { signal });
    eye.addEventListener('click', () => {
      input.type = input.type === 'password' ? 'text' : 'password';
      update();
    }, { signal });
    get('source').addEventListener('toggle', event => { if (!event.target.open) reset(); }, { signal });
    form.addEventListener('input', () => { reset(); showMessage(feedback, ''); }, { signal });
    sourceForm.addEventListener('submit', event => {
      event.preventDefault();
      if (isBusy() || !access().bookingSourceAvailable) return;
      const numberOk = validate(), passwordOk = validatePassword();
      if (!numberOk) return reference.focus();
      if (!passwordOk) return input.focus();
      const region = form.elements.namedItem('order-region').value;
      const number = reference.value.trim();
      run(feedback, '正在核对原单与补料…', async () => {
        try {
          const data = await api('booking-source', { region, reference: number, password: input.value });
          if (signal.aborted) return;
          if (data.backup?.format !== 'SITC_JIAXIANG_BACKUP' || data.region !== access().ebookingAccount.region)
            throw new Error('任务或订舱地区未核实，请重新读取。');
          const link = document.createElement('a');
          link.href = URL.createObjectURL(new Blob([JSON.stringify(data.backup)], { type: 'application/json' }));
          link.download = 'SITC-iLog-' + new Date().toISOString().slice(0, 10) + '.json';
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 30000);
          showMessage(feedback, ['已生成单票任务。请用同一 SITC 账号在本机「新建订舱 → 任务备份与迁移」中导入。',
            ...(data.warnings || [])].join(' '));
        } finally { reset(); }
      });
    }, { signal });
  }
  if (!access().lookupAvailable) status.textContent = '部署并连接 iLog 后可查询原单。';
  reference.addEventListener('blur', validate, { signal });
  form.addEventListener('input', () => {
    if (reference.hasAttribute('aria-invalid')) validate();
    resetResults();
  }, { signal });
  get('order-current').addEventListener('click', () => {
    reference.value = current()?.booking.bookingNo || '';
    form.requestSubmit();
  }, { signal });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (isBusy() || !access().lookupAvailable) return;
    if (!validate()) return reference.focus();
    const region = form.elements.namedItem('order-region').value;
    resetResults();
    run(status, '正在查询 iLog…', async () => {
      const data = await api('lookup', { region, reference: reference.value.trim() });
      showMessage(status, `${regionNames[region]} · 精确匹配 ${data.matches.length} 票。`);
      for (const item of data.matches) {
        const list = document.createElement('dl');
        list.className = 'writeback-summary writeback-materials';
        describeRows([['业务编号', item.bkNo], ['作业单编号', item.jobOrderId], ['订舱号', item.mblBkNo],
          ['船东提单号', item.mblNo], ['状态', item.status], ['船名航次', [item.vessel, item.voyage].join(' ')],
          ['开航日', item.etd], ['业务类型', item.businessType]], list);
        results.append(list);
      }
    });
  }, { signal });

  function clear() {
    instructions.replaceChildren();
    instructions.hidden = true;
    showMessage(feedback, '');
  }

  function handleInstructions(job, checking) {
    if (isBusy()) return;
    clear();
    const { booking, revision } = current();
    const input = { bookingNo: booking.bookingNo, revision, region: job.region, id: job.id };
    run(feedback, '正在重读 SITC 补料并核对 iLog 原单…', async () => {
      const result = await api(checking ? 'check-instructions' : 'review-instructions', input);
      comparison(instructions, result);
      if (checking) {
        showMessage(feedback, result.message, !result.verified);
        await refresh();
        return;
      }
      showMessage(feedback, '');
      const consent = document.createElement('label');
      consent.className = 'writeback-confirm';
      consent.innerHTML = '<input type="checkbox">已确认出运，核对过原单、补料差异及写入账号，同意正式提交本票补料。';
      const checkbox = consent.querySelector('input');
      const submit = actionButton('正式提交补料', () => {
        if (isBusy() || !checkbox.checked || current()?.revision !== revision) return;
        consent.remove();
        submit.remove();
        run(feedback, '正在正式提交，请勿关闭页面…', async () => {
          try {
            const receipt = await api('submit-instructions', { ...input, approval: result.approval,
              confirmed: true, shippingConfirmed: true });
            comparison(instructions, receipt);
            showMessage(feedback, receipt.message, !receipt.verified);
          } catch (error) {
            if (!error.status || error.status >= 500) throw new Error('补料结果待核对，请先复查原单，勿重复提交。');
            throw error;
          } finally { await refresh(); }
        });
      });
      submit.className = 'primary';
      submit.disabled = true;
      checkbox.addEventListener('input', () => { submit.disabled = !checkbox.checked; });
      instructions.append(consent, submit);
      instructions.scrollIntoView({ block: 'nearest' });
    });
  }

  function render() {
    const source = current();
    holder.replaceChildren();
    const jobs = source?.receipts?.filter(job => job.state !== 'failed') || [];
    holder.hidden = !jobs.length;
    for (const job of jobs) {
      const line = document.createElement('div');
      const label = document.createElement('span');
      label.textContent = [regionNames[job.region], job.recordNo || job.ilogId, job.state === 'written' ? '已回写' : '待核对',
        siStates[job.instructionsState]].filter(Boolean).join(' · ');
      line.append(label, actionButton('核对 iLog 原单', () => { clear(); reconcile(job.id, feedback); }));
      if (job.state === 'written' && job.jobOrderId && access().instructionsAvailable && !source.booking.manualReasons?.length) {
        const checking = ['submitted', 'submitting', 'uncertain'].includes(job.instructionsState);
        line.append(actionButton(checking ? '复查补料' : '对比并提交补料', () => handleInstructions(job, checking)));
      }
      holder.append(line);
    }
  }
  function updateControls() {
    const busy = isBusy();
    for (const item of form.elements) item.disabled = busy || !access().lookupAvailable;
    if (sourceForm) for (const item of sourceForm.elements) item.disabled = busy || !access().bookingSourceAvailable;
    get('order-current').hidden = !current();
    holder.querySelectorAll('button').forEach(item => { item.disabled = busy; });
  }
  return { clear, render, updateControls };
}
