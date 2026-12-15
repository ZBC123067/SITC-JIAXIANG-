import { accountRegions, defaultBusinessType, validateConnectionField } from './ilog-connection-fields.js';
export { validateConnectionField };

const preferences = ['businessType', 'sales', 'department', 'enabled'];

function connectionStatus(connection) {
  if (!connection) return ['unset', '未连接'];
  if (!connection.enabled) return ['inactive', '已停用'];
  if (connection.verification === 'failed') return ['failed', '测试失败'];
  if (connection.verification === 'verified') {
    if (connection.canWrite === false) return ['saved', '仅可读取'];
    return ['verified', connection.account ? '已连接' : '已验证'];
  }
  return ['saved', connection.account ? '未核验' : '待验证'];
}

function accessText(connection) {
  if (!connection?.account) return '当前沿用已保存的 API 配置。绑定账号后将自动更新操作员。';
  if (connection.verification === 'untested') return '示例账号尚未核验，部署后可连接 iLog。';
  if (connection.verification === 'failed') return '连接测试失败，请检查授权后重试。';
  if (connection.canWrite === false) return '当前仅可读取，回写需开通 booking:write 权限。';
  return connection.canWrite ? '已获订舱读取和建单权限。' : '已获订舱读取权限，建单权限将在预检时核对。';
}

export function mountIlogSettings({ client, userId, signal }) {
  const get = id => document.getElementById(id);
  const form = get('ilog-form');
  const password = get('password');
  const regionOptions = [...document.querySelectorAll('#ilog-settings input[name="region"]')];
  const connections = new Map();
  const drafts = new Map();
  const endpoint = client ? './api/ilog/connections' : './api/ebooking/ilog/connections';
  const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
  const formatTime = value => value ? dateFormat.format(new Date(value)) : '—';
  let owner;
  let region;
  let mode;
  let busy = false;
  let connecting = true;
  let usingSavedAccount = false;

  // Passwords never enter the draft map, including when switching organizations.
  function readDraft() {
    return {
      connecting, account: get('account').value.trim(), enabled: get('enabled').checked,
      businessType: get('businessType').value, sales: get('sales').value.trim(),
      department: region === 'TH' ? get('department').value.trim() : '',
    };
  }

  function feedback(content, type = '') {
    const element = get('ilog-feedback');
    element.textContent = content;
    element.dataset.tone = type;
    element.className = `message ${type}`.trim();
  }

  function displayError(name, message) {
    const input = get(name);
    const error = get(`error-${name}`);
    if (!input || !error) return;
    error.textContent = message;
    error.hidden = !message;
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  function updatePassword() {
    const value = password.value;
    const groups = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter(pattern => pattern.test(value)).length;
    const level = !value ? 0 : value.length < 8 ? 1 : Math.min(4, groups + Number(value.length >= 12));
    const meter = get('secret-strength');
    meter.value = level;
    meter.dataset.level = level;
    get('secret-strength-label').textContent = ['未输入密码', '较弱', '一般', '较强', '强'][level];
    const toggle = get('secret-toggle');
    const visible = password.type === 'text';
    toggle.setAttribute('aria-label', visible ? '隐藏密码' : '显示密码');
    toggle.setAttribute('aria-pressed', String(visible));
    toggle.title = visible ? '隐藏密码' : '显示密码';
  }

  function clearPassword() {
    password.value = '';
    password.type = 'password';
    updatePassword();
  }

  function updateButtons() {
    const saved = connections.get(region);
    const draft = readDraft();
    const dirty = connecting || preferences.some(name => draft[name] !== saved?.[name]);
    get('ilog-fields').disabled = !mode || busy;
    get('ilog-save').disabled = !dirty || busy || !mode;
    get('ilog-test').disabled = busy || dirty || mode !== 'server';
    get('ilog-test').title = dirty ? '请先保存设置' : '测试公司 API 登录和组织授权';
    regionOptions.forEach(option => { option.disabled = !mode || busy; });
  }

  function setBusy(value) {
    busy = value;
    form.setAttribute('aria-busy', String(value));
    updateButtons();
  }

  function setStatus(element, connection) {
    const [tone, label] = connectionStatus(connection);
    element.dataset.status = tone;
    element.textContent = label;
  }

  function render() {
    const saved = connections.get(region);
    const values = drafts.get(region) || saved;
    const preview = mode === 'preview';
    connecting = !saved || Boolean(values?.connecting);
    regionOptions.forEach(option => { option.checked = option.value === region; });
    for (const code of [owner.region, 'HK']) {
      const status = get(code === 'HK' ? 'region-status-HK' : 'region-status-local');
      const connection = connections.get(code);
      setStatus(status, connection);
      if (connection?.account) status.textContent = connection.account + ' · ' + status.textContent;
    }
    setStatus(get('ilog-status'), saved);
    for (const name of [...preferences, 'account', 'password']) displayError(name, '');
    get('ilog-updated').textContent = formatTime(saved?.updatedAt);
    get('ilog-verified').textContent = formatTime(saved?.verifiedAt);
    get('ilog-profile').hidden = connecting;
    get('ilog-login').hidden = !connecting;
    get('ilog-bound-account').textContent = saved?.account || '未绑定';
    get('ilog-operator').textContent = saved?.operator || '—';
    get('ilog-office').textContent = saved?.officeId || '—';
    get('ilog-access').textContent = accessText(saved);
    get('ilog-reconnect').textContent = preview ? '修改示例账号' : saved?.account ? '重新连接或更换账号' : '绑定 iLog 账号';
    get('ilog-mode-note').hidden = !preview || !connecting;
    get('ilog-demo-password').hidden = !preview;
    get('help-password').textContent = preview ? '预览时密码不会发送或保存。' : '仅用于本次核验，系统不保存密码。';
    get('account').value = values?.account || '';
    usingSavedAccount = Boolean(saved?.account && saved.account === values?.account);
    get('account').required = connecting;
    password.required = connecting && !preview;
    clearPassword();
    get('businessType').value = values?.businessType || defaultBusinessType(region);
    get('sales').value = values?.sales || '';
    get('ilog-department').hidden = region !== 'TH';
    get('department').value = region === 'TH' ? values?.department || '' : '';
    get('enabled').checked = values?.enabled ?? true;
    get('ilog-cancel').hidden = !saved || !connecting;
    get('ilog-test').hidden = preview || connecting;
    get('ilog-save').textContent = !connecting ? '保存设置' : preview ? '保存示例配置' : '连接并保存';
    updateButtons();
  }

  async function request(path = '', { method = 'GET', body } = {}) {
    const headers = { Accept: 'application/json' };
    if (method !== 'GET') headers['X-Ebooking-Account'] = owner.id;
    if (body) headers['Content-Type'] = 'application/json';
    if (client) {
      const { data } = await client.auth.getSession();
      if (!data.session?.access_token || data.session.user?.id !== userId) {
        throw Object.assign(new Error('管理员账号已变更，请刷新页面并重新登录。'), { status: 401 });
      }
      headers.Authorization = `Bearer ${data.session.access_token}`;
    }
    const response = await fetch(endpoint + path, {
      method, headers, cache: 'no-store', signal, credentials: 'same-origin', redirect: 'error',
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.headers.get('Content-Type')?.includes('application/json')) {
      throw new Error('无法连接配置服务，请通过项目服务打开页面。');
    }
    const payload = await response.json();
    if (!response.ok) {
      const error = new Error(payload.message || '操作失败，请稍后重试。');
      error.status = response.status;
      error.payload = payload;
      throw error;
    }
    return payload;
  }

  function clearAccount() {
    owner = mode = region = undefined;
    form.reset();
    clearPassword();
    connections.clear();
    drafts.clear();
    get('ilog-layout').hidden = get('ilog-current').hidden = true;
    get('ilog-gate').hidden = false;
    for (const id of ['ilog-owner', 'ilog-local-label', 'region-status-local', 'region-status-HK',
      'ilog-bound-account', 'ilog-office', 'ilog-operator', 'ilog-updated', 'ilog-verified']) get(id).textContent = '';
    get('ilog-local').value = '';
    feedback('');
    updateButtons();
  }

  function showGate(error) {
    clearAccount();
    get('ilog-gate-note').textContent = error instanceof TypeError ? '无法连接配置服务，请重试。' : error.message;
    get('ilog-signin').hidden = Boolean(client) || error.status !== 401;
    get('ilog-reload').hidden = false;
  }

  async function loadAccount() {
    if (busy || signal.aborted || get('tab-settings').inert) return;
    setBusy(true);
    try {
      const payload = await request();
      if (signal.aborted) return;
      const [local] = accountRegions(payload);
      if (!local) throw new Error('无法确认 e-booking 账号和订舱地区，请刷新后重试。');
      const current = payload.ebookingAccount;
      const switched = owner?.id !== current.id || owner.region !== local;
      if (switched) {
        clearAccount();
        owner = current;
        region = local;
        get('ilog-local').value = local;
        get('ilog-local-label').textContent = { TH: '嘉祥泰国', ID: '印尼', MY: '西马' }[local];
        get('ilog-owner').textContent = owner.sitcLoginId;
      }
      const fresh = new Map(payload.connections.filter(item => item.region === local || item.region === 'HK')
        .map(item => [item.region, item]));
      const changed = [local, 'HK'].some(code => connections.get(code)?.revision !== fresh.get(code)?.revision);
      mode = payload.mode;
      if (switched || changed) {
        if (!switched) {
          drafts.set(region, readDraft());
          for (const code of [local, 'HK']) {
            if (connections.get(code)?.revision !== fresh.get(code)?.revision) drafts.delete(code);
          }
          feedback('连接配置已更新，请核对后再操作。');
        }
        connections.clear();
        for (const [code, connection] of fresh) connections.set(code, connection);
        render();
      }
      get('ilog-gate').hidden = true;
      get('ilog-layout').hidden = get('ilog-current').hidden = false;
    } catch (error) {
      if (!signal.aborted) showGate(error);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  regionOptions.forEach(option => option.addEventListener('change', () => {
    if (!option.checked) return;
    drafts.set(region, readDraft());
    region = option.value;
    feedback('');
    render();
  }, { signal }));

  get('ilog-reconnect').addEventListener('click', () => {
    drafts.set(region, { ...readDraft(), connecting: true });
    render();
    get('account').focus();
    feedback(mode === 'preview' ? '' : '新账号核验通过后才会替换原连接。');
  }, { signal });
  get('ilog-cancel').addEventListener('click', () => {
    drafts.delete(region);
    render();
    get('ilog-reconnect').focus();
    feedback('');
  }, { signal });

  function validate(name) {
    const values = { ...readDraft(), region, password: password.value };
    const error = name === 'password' && !password.required && !password.value ? '' : validateConnectionField(name, values);
    displayError(name, error);
    return !error;
  }

  get('account').addEventListener('input', () => {
    const saved = connections.get(region);
    if (!saved?.account) return;
    const matches = saved.account === get('account').value.trim();
    if (matches === usingSavedAccount) return;
    usingSavedAccount = matches;
    // A replacement operator should not silently inherit another person's sales or department.
    for (const name of ['sales', 'department']) {
      get(name).value = matches ? saved[name] : '';
      displayError(name, '');
    }
  }, { signal });

  for (const name of ['account', 'password', ...preferences]) {
    const input = get(name);
    input.addEventListener('blur', () => { if (mode && !busy) validate(name); }, { signal });
    input.addEventListener('input', () => {
      if (input.hasAttribute('aria-invalid')) validate(name);
      if (input === password) updatePassword();
      updateButtons();
    }, { signal });
  }
  get('secret-toggle').addEventListener('click', () => {
    password.type = password.type === 'password' ? 'text' : 'password';
    updatePassword();
  }, { signal });
  window.addEventListener('pagehide', clearPassword, { signal });
  get('tab-settings').addEventListener('ilog-hide', clearPassword, { signal });
  get('tab-settings').addEventListener('ilog-show', loadAccount, { signal });
  get('ilog-reload').addEventListener('click', loadAccount, { signal });
  window.addEventListener('focus', loadAccount, { signal });
  window.addEventListener('pageshow', event => { if (event.persisted) loadAccount(); }, { signal });

  async function submit(test = false) {
    if (busy || !mode) return;
    const saved = connections.get(region);
    let body;
    if (!test) {
      const names = connecting ? ['account', 'password', ...preferences] : preferences;
      const invalid = names.filter(name => !validate(name));
      if (invalid.length) {
        get(invalid[0]).focus();
        feedback('请检查表单标出的字段。', 'error');
        return;
      }
      const values = readDraft();
      body = Object.fromEntries(preferences.map(name => [name, values[name]]));
      body.revision = saved?.revision ?? null;
      if (connecting) {
        body.account = values.account;
        if (mode === 'server') body.password = password.value;
        clearPassword();
      }
    }
    const bind = connecting && !test;
    const verifying = bind && mode === 'server';
    const suffix = test ? '/test' : bind ? '/connect' : '';
    setBusy(true);
    feedback(test ? '正在测试连接…' : verifying ? '正在核验 iLog 账号和组织授权…' : '正在保存…');
    try {
      const { connection, message } = await request('/' + region + suffix, { method: test || bind ? 'POST' : 'PATCH', body });
      if (signal.aborted) return;
      connections.set(region, connection);
      drafts.delete(region);
      render();
      const success = verifying ? '账号和组织授权核验通过，已保存。' : mode === 'preview' ? '示例配置已保存，未连接 iLog。' : '设置已保存。';
      feedback(message || success, 'ok');
    } catch (error) {
      if (signal.aborted) return;
      if ([401, 403].includes(error.status) || error.payload?.code === 'ebooking-account-changed') {
        showGate(error);
        return;
      }
      if (error.payload?.connection) {
        connections.set(region, error.payload.connection);
        drafts.delete(region);
        render();
      }
      const errors = Object.entries(error.payload?.errors || {});
      errors.forEach(([name, message]) => displayError(name, message));
      feedback(error instanceof TypeError ? '无法连接配置服务，请重试。' : error.message, 'error');
      setBusy(false);
      if (errors.length) get(errors[0][0])?.focus();
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    void submit();
  }, { signal });
  get('ilog-test').addEventListener('click', () => submit(true), { signal });

  signal.addEventListener('abort', clearAccount, { once: true });
  void loadAccount();
}
