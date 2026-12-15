import { describeBooking, fieldError, regionNames, showMessage, writebackView } from './admin-writeback-view.js';
import { accountRegions } from './ilog-connection-fields.js';
import { wireAssignment } from './admin-writeback-assignment.js';
import { mountWritebackBatch } from './admin-writeback-batch.js';
import { mountOrders, siStates } from './admin-writeback-orders.js';

const states = { writing: '处理中', written: '已回写', uncertain: '待核对', failed: '未写入' };
const bookingReference = /^[A-Z0-9][A-Z0-9_/-]{1,19}$/i;

export async function mountIlogWritebacks({ client, userId, historyOwner = userId, signal: pageSignal }) {
  const endpoint = client ? './api/ilog/writebacks' : './api/ebooking/ilog/writebacks';
  const session = new AbortController();
  const signal = AbortSignal.any([pageSignal, session.signal]);
  const workspace = document.getElementById('writeback-workspace');
  let capabilities;
  workspace.textContent = '正在读取当前 e-booking 账号的回写记录…';
  try {
    capabilities = await api();
  } catch (error) {
    closeWorkspace(error instanceof TypeError ? '无法连接 iLog 回写服务，请稍后重试。' : error.message);
    return;
  }
  if (signal.aborted) return;
  workspace.innerHTML = writebackView(capabilities);
  const get = id => document.getElementById(`writeback-${id}`);
  const lookup = get('lookup');
  const reference = get('reference');
  const form = get('form');
  const fields = get('fields');
  const confirmation = get('confirm');
  const preflightButton = get('preflight');
  const writeButton = get('submit');
  const records = get('records');
  const historyStatus = get('history-status');
  const modeButtons = ['single', 'batch', 'orders', 'fees'].map(key => [key, get(`mode-${key}`)]);
  let fees, loadingFees, mode = 'single';
  let source;
  let assignedBooking;
  let ready = false;
  let completed = false;
  let busy = false;
  let backgroundCheck;
  let retryTimer;
  const checkedAt = new Map();

  const assignment = wireAssignment({ container: fields, id: 'writeback', api, signal,
    canSearch: () => !busy && capabilities.principalsAvailable,
    changed() {
      clearPreflight();
      showMessage(get('message'), '');
      updateControls();
    },
  });
  const batch = mountWritebackBatch({ get, signal, api, run, loadRecords, client,
    historyOwner: client ? `${userId}:${capabilities.ebookingAccount.id}` : historyOwner,
    getAvailability: () => capabilities, isBusy: () => busy });
  const orders = mountOrders({ get, signal, api, run, reconcile, refresh: loadRecords,
    access: () => capabilities, current: () => source, isBusy: () => busy });

  function closeWorkspace(message) {
    if (signal.aborted) return;
    session.abort();
    const alert = document.createElement('p');
    alert.className = 'message error';
    alert.setAttribute('role', 'alert');
    alert.textContent = message;
    const reload = document.createElement('button');
    reload.className = 'secondary';
    reload.textContent = '重新载入';
    reload.addEventListener('click', () => location.reload(), { signal: pageSignal });
    workspace.replaceChildren(alert, reload);
  }

  function sessionError(status, message) {
    closeWorkspace(message);
    return Object.assign(new Error(message), { status });
  }

  function clearPreflight() {
    ready = false;
    confirmation.checked = false;
    assignment.setConnection();
  }

  function updateControls() {
    const region = assignment.payload().region;
    const existing = source?.receipts?.find(job => job.region === region && job.state !== 'failed');
    const manual = source?.booking.manualReasons?.length;
    const blocked = completed || existing || manual || source?.readOnly;
    const guidance = get('guidance');
    guidance.textContent = manual ? '本票请交由业务人员核对，明细仅供参考，不会自动写入。' :
      source?.readOnly ? '本机只读核对。正式预检和回写请使用已部署的管理员工作台。' :
      existing ? `${regionNames[region]}已有回执，请核对原单或处理补料。可选择其他组织。` : '';
    guidance.hidden = !guidance.textContent;
    reference.disabled = busy;
    get('read').disabled = !(capabilities.available || capabilities.localRead) || busy;
    get('locked-items').querySelectorAll('button').forEach(button => { button.disabled = busy; });
    fields.disabled = !source || completed || Boolean(manual) || source?.readOnly || busy;
    fields.querySelectorAll('input:not([type="radio"])').forEach(field => { field.disabled = Boolean(existing); });
    confirmation.disabled = !source || Boolean(blocked) || busy;
    preflightButton.disabled = !source || Boolean(blocked) || busy;
    writeButton.disabled = !ready || Boolean(blocked) || !confirmation.checked || busy;
    get('refresh').disabled = busy;
    modeButtons.forEach(([, button]) => { button.disabled = busy; });
    records.querySelectorAll('button').forEach(button => { button.disabled = busy; });
    batch.updateControls();
    orders.updateControls();
    fees?.updateControls();
  }

  async function api(action, payload, resource = endpoint) {
    signal.throwIfAborted();
    const headers = {};
    const account = capabilities?.ebookingAccount;
    if (account) headers['X-Ebooking-Account'] = account.id;
    if (client) {
      const { data } = await client.auth.getSession();
      if (!data.session?.access_token || data.session.user?.id !== userId) {
        throw sessionError(401, '管理后台会话已变更，请重新登录。');
      }
      headers.Authorization = `Bearer ${data.session.access_token}`;
    }
    if (payload) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${resource}${action ? '/' + action : ''}`, {
      method: payload ? 'POST' : 'GET', headers, body: payload && JSON.stringify(payload),
      signal, cache: 'no-store',
    });
    const value = await response.json().catch(() => null);
    signal.throwIfAborted();
    if (response.status === 401 || value?.code === 'ebooking-account-changed') {
      throw sessionError(response.status, '登录已失效或 e-booking 账号已变更，请重新登录或载入页面。');
    }
    if (!response.ok || !value) {
      const delay = value?.retryAfterMs;
      const note = value?.code === 'ILOG_LOGIN_RATE_LIMIT'
        ? (delay > 0 ? ` 请等待 ${Math.ceil(delay / 1000)} 秒再试。` : ' 额度恢复后可手动重试。') : '';
      throw Object.assign(new Error((value?.message || '无法连接 iLog 回写服务。') + note), {
        reason: value?.message,
        status: response.status, code: value?.code, retryAfterMs: delay, loginQuota: value?.loginQuota,
      });
    }
    if (!action) {
      const current = value.ebookingAccount;
      if (accountRegions(value).length !== 2 ||
          (account && (current.id !== account.id || current.region !== account.region || current.sitcLoginId !== account.sitcLoginId)) ||
          (!client && historyOwner && historyOwner !== `sitc:${current.sitcLoginId.toUpperCase()}`)) {
        throw sessionError(409, '无法确认当前 e-booking 账号及所属地区，请重新登录后载入。');
      }
    }
    return value;
  }

  async function loadRecords() {
    capabilities = await api();
    if (source) {
      const receipts = new Map((source.receipts || []).map(job => [job.id, job]));
      for (const job of capabilities.records) {
        if (job.bookingNo === source.booking.bookingNo && job.masterBlNo === source.booking.billNo) receipts.set(job.id, job);
      }
      source.receipts = Array.from(receipts.values());
      orders.render();
    }
    showRecords();
  }

  function showRecords() {
    const data = capabilities;
    displayRecords(records, data);
    const service = get('service');
    const queue = data.lockedQueue || [];
    get('locked-queue').hidden = !queue.length;
    get('locked-count').textContent = '已锁定，待回写（' + queue.length + '）';
    get('locked-items').replaceChildren(...queue.map(item => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary';
      button.textContent = [item.bookingNo, item.billNo, item.vessel, item.etd].filter(Boolean).join(' · ');
      button.dataset.bookingNo = item.bookingNo;
      return button;
    }));
    service.textContent = data.localRead ? '本地预览可按本账号只读核对 SITC 订舱和补料。正式回写需在部署环境操作。'
      : data.preview ? '本地预览。部署并配置 SITC 授权查询后可读取补料和写入 iLog。'
      : data.available ? '' : '服务器尚未启用 SITC 授权查询。已保存的回写记录仍可查看。';
    service.hidden = ['fees', 'orders'].includes(mode) || !service.textContent;
    batch.showAvailability();
    batch.syncReceipts(data.records);
  }

  async function run(status, progress, operation) {
    if (busy || signal.aborted) return;
    busy = true;
    clearTimeout(retryTimer);
    updateControls();
    showMessage(get('error'), '');
    showMessage(status, progress);
    try {
      await operation();
    } catch (error) {
      if (!signal.aborted) {
        showMessage(status, error.message, true);
        if (error.code === 'ILOG_LOGIN_RATE_LIMIT' && error.retryAfterMs > 0) countdown(status, error);
      }
    } finally {
      busy = false;
      if (!signal.aborted) {
        updateControls();
        if (status.classList.contains('error') && status.textContent && status !== get('error')) {
          showMessage(get('error'), status.textContent, true);
          const box = status.getBoundingClientRect();
          if (box.top > window.innerHeight - 40 || box.bottom < 0) get('error').focus();
        }
      }
    }
  }

  function countdown(status, error) {
    const until = Date.now() + error.retryAfterMs;
    const tick = () => {
      if (signal.aborted || !status.classList.contains('error')) return;
      const remaining = Math.ceil((until - Date.now()) / 1000);
      const text = remaining > 0 ? error.reason + ' 还需等待 ' + remaining + ' 秒。'
        : '等待已结束，请核对本票状态后手动继续。';
      if (get('error').textContent === status.textContent) showMessage(get('error'), text, true);
      showMessage(status, text, true);
      if (remaining > 0) retryTimer = setTimeout(tick, 1000);
    };
    tick();
  }

  const validateReference = () => fieldError(reference, bookingReference.test(reference.value.trim())
    ? '' : '请输入完整的 SITC 订舱号或船东提单号。');

  function clearSource() {
    source = undefined;
    clearPreflight();
    completed = false;
    form.hidden = true;
    orders.clear();
    get('empty').hidden = false;
    showMessage(get('message'), '');
  }

  const payload = () => ({ bookingNo: source.booking.bookingNo, revision: source.revision,
    shippingConfirmed: confirmation.checked, ...assignment.payload() });

  for (const [name, button] of modeButtons) {
    button.addEventListener('click', () => {
      mode = name;
      for (const [key, control] of modeButtons) {
        get(key).hidden = key !== name;
        control.setAttribute('aria-pressed', String(key === name));
      }
      showMessage(get('error'), '');
      get('service').hidden = ['fees', 'orders'].includes(mode) || !get('service').textContent;
      get('history').hidden = mode === 'fees';
      if (name === 'batch') void batch.loadCatalog();
      if (name === 'fees' && !fees && !loadingFees) {
        get('fees').textContent = '正在读取费用规则…';
        loadingFees = import('./admin-fees.js').then(async ({ mountFees }) => {
          if (signal.aborted) return;
          fees = await mountFees({ panel: get('fees'), signal, access: capabilities, run, isBusy: () => busy,
            api: (action, input) => api(action, input, endpoint.replace(/writebacks$/, 'fees')) });
        }).catch(error => {
          if (!signal.aborted) showMessage(get('fees'), error.message || '无法载入 iLog 费用。', true);
        }).finally(() => { loadingFees = null; });
      }
    }, { signal });
  }
  reference.addEventListener('blur', validateReference, { signal });
  reference.addEventListener('input', () => {
    if (reference.hasAttribute('aria-invalid')) validateReference();
    clearSource();
    showMessage(get('lookup-status'), '');
    updateControls();
  }, { signal });
  confirmation.addEventListener('input', () => {
    if (confirmation.checked && !ready) return preflight(true);
    updateControls();
  }, { signal });

  get('locked-items').addEventListener('click', event => {
    const number = event.target.closest('[data-booking-no]')?.dataset.bookingNo;
    if (!number || busy) return;
    reference.value = number;
    lookup.requestSubmit();
  }, { signal });
  lookup.addEventListener('submit', event => {
    event.preventDefault();
    if (!(capabilities.available || capabilities.localRead) || busy) return;
    if (!validateReference()) return reference.focus();
    clearSource();
    run(get('lookup-status'), '正在查询锁定单和补料…', async () => {
      source = await api('read', { reference: reference.value.trim().toUpperCase() });
      if (assignedBooking !== source.booking.bookingNo) {
        assignment.reset();
        assignedBooking = source.booking.bookingNo;
      }
      describeBooking(source.booking, get('booking'));
      orders.render();
      get('details').open = true;
      get('empty').hidden = true;
      form.hidden = false;
      showMessage(get('lookup-status'), `已读取 ${source.booking.bookingNo} 的锁定单和补料。`);
    });
  }, { signal });

  function preflight(onConfirmation) {
    if (!source || preflightButton.disabled || busy) return;
    const invalid = assignment.validate();
    if (invalid) {
      confirmation.checked = false;
      updateControls();
      return invalid.focus();
    }
    assignment.closeSuggestions();
    clearPreflight();
    const input = payload();
    confirmation.checked = onConfirmation;
    run(get('message'), '正在预检 iLog 资料…', async () => {
      try {
        const result = await api('preflight', input);
        if (result.ok !== true) throw new Error(result.message || 'iLog 预检未通过。');
        assignment.setConnection(result);
        ready = true;
        const next = onConfirmation ? '预检通过。请核对目标账号后点击「写入 iLog」。' : '预检通过。确认本票会出运后可写入 iLog。';
        showMessage(get('message'), [next, ...(result.warnings || [])].join(' '));
      } finally {
        if (!ready) confirmation.checked = false;
      }
    });
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    preflight(false);
  }, { signal });

  writeButton.addEventListener('click', () => {
    if (!ready || !source || writeButton.disabled || !confirmation.checked || busy) return;
    const input = payload();
    clearPreflight();
    run(get('message'), '正在写入 iLog 并核对回执…', async () => {
      try {
        const result = await api('write', input);
        if (result.job) {
          source.receipts = [...(source.receipts || []).filter(job => job.id !== result.job.id), result.job];
          orders.render();
        } else completed = true;
        showMessage(get('message'), [result.message, ...(result.warnings || [])].filter(Boolean).join(' '),
          result.job?.state !== 'written');
      } catch (error) {
        if (!isKnownFailure(error)) {
          completed = true;
          throw new Error('本次写入结果待核对。请先刷新回写记录并核对回执。');
        }
        throw error;
      } finally {
        if (!signal.aborted) await loadRecords().catch(error => showMessage(historyStatus, error.message, true));
      }
    });
  }, { signal });

  function reconcile(id, status = historyStatus) {
    run(status, '正在核对 iLog 原单…', async () => {
      const pending = backgroundCheck?.id === id && backgroundCheck.promise;
      const result = pending ? await pending.catch(error => {
        if (error.code !== 'ILOG_LOGIN_REQUIRED') throw error;
        return api('reconcile', { id });
      }) : await api('reconcile', { id });
      await loadRecords();
      showMessage(status, result.message, !result.verified);
    });
  }
  records.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || busy) return;
    if (button.dataset.readBooking) {
      get('mode-single').click();
      reference.value = button.dataset.readBooking;
      lookup.requestSubmit();
      lookup.scrollIntoView({ block: 'start' });
    } else if (button.dataset.writebackId) reconcile(button.dataset.writebackId);
  }, { signal });

  function refresh() {
    return run(historyStatus, '正在读取回写记录…', async () => {
      await loadRecords();
      showMessage(historyStatus, '回写记录已更新。');
    });
  }

  get('refresh').addEventListener('click', refresh, { signal });
  // Only recheck unresolved attempts while this workspace is visible. Never obtain a token in the background.
  async function recheckPending() {
    if (busy || backgroundCheck || signal.aborted || document.hidden || mode === 'fees') return;
    const now = Date.now();
    const pending = capabilities.records.filter(job => ['uncertain', 'writing'].includes(job.state) &&
      now - Date.parse(job.updatedAt) > 30000 && now - (checkedAt.get(job.id) || 0) > 90000)
      .sort((a, b) => (checkedAt.get(a.id) || 0) - (checkedAt.get(b.id) || 0));
    if (!pending.length) return;
    const { id } = pending[0];
    checkedAt.set(id, now);
    try {
      backgroundCheck = { id, promise: api('reconcile', { id, cachedOnly: true }) };
      const result = await backgroundCheck.promise;
      if (!signal.aborted && !busy && result.verified) {
        capabilities.records = capabilities.records.map(job => job.id === id ? result.job : job);
        if (source?.receipts) source.receipts = source.receipts.map(job => job.id === id ? result.job : job);
        showRecords();
        orders.render();
        updateControls();
        showMessage(historyStatus, result.job.bookingNo + ' · ' + result.message);
      }
    } catch { /* Keep the receipt for the next read or explicit verification. */ }
    finally { backgroundCheck = null; }
  }
  const checkTimer = capabilities.preview ? null : setInterval(recheckPending, 30000);
  signal.addEventListener('abort', () => { clearInterval(checkTimer); clearTimeout(retryTimer); }, { once: true });
  showRecords();
  updateControls();
}

function isKnownFailure(error) {
  return error.status >= 400 && error.status < 500;
}

function displayRecords(records, data) {
  const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' });
  const regions = accountRegions(data);
  const rows = data.records.filter(record => regions.includes(record.region)).map(record => {
    const row = document.createElement('tr');
    const date = new Date(record.updatedAt || NaN);
    for (const value of [regionNames[record.region], record.bookingNo, record.masterBlNo, record.ilogId || record.recordNo]) {
      row.insertCell().textContent = value || '—';
    }
    // The state is shown as a labelled badge; its colour repeats what the text says.
    const state = document.createElement('span');
    state.className = 'writeback-state';
    state.dataset.state = record.state || '';
    state.textContent = [states[record.state], siStates[record.instructionsState]].filter(Boolean).join(' · ');
    row.insertCell().append(state);
    row.insertCell().textContent = (!Number.isNaN(date.valueOf()) && dateFormat.format(date)) || '—';
    const actions = row.insertCell();
    if (!data.preview && ['uncertain', 'writing', 'written'].includes(record.state)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary small';
      button.dataset.writebackId = record.id;
      button.textContent = '核对原单';
      button.setAttribute('aria-label', `核对 iLog 回执 ${record.bookingNo}`);
      actions.append(button);
      if (data.instructionsAvailable && record.state === 'written') {
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'secondary small';
        open.dataset.readBooking = record.bookingNo;
        open.textContent = '读取补料';
        actions.append(open);
      }
    }
    return row;
  });
  if (!rows.length) {
    const row = document.createElement('tr');
    const cell = row.insertCell();
    cell.colSpan = 7;
    cell.className = 'writeback-empty-row';
    cell.textContent = '暂无回写记录。完成回写后，可在此查看处理状态和 iLog 业务编号。';
    rows.push(row);
  }
  records.replaceChildren(...rows);
}
