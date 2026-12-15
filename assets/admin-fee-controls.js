import { fieldError } from './admin-writeback-view.js';
import { bindWritebackSuggestions } from './admin-writeback-suggestions.js';

export const categories = { dry: '干柜', reefer: '冻柜', special: '特种箱', dg: '危险品' };
export const terms = [['PPD', '预付 PPD'], ['CLL', '到付 CLL'], ['OTHER', '其他']];
let sequence = 0;
const uid = () => 'ilog-fee-' + ++sequence;

export function el(tag, className, ...children) {
  const node = document.createElement(tag);
  node.className = className || '';
  node.append(...children.filter(child => child != null));
  return node;
}

export function button(text, action, style = 'secondary') {
  const node = el('button', style, text);
  node.type = 'button';
  node.onclick = action;
  return node;
}

export const help = text => el('p', 'ilog-help', text);
export const row = (...children) => el('div', 'fee-row', ...children);
export const grid = (...children) => el('div', 'fee-grid', ...children);
export function check(text, checked, change) {
  const input = el('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.onchange = () => change(input.checked);
  return el('label', 'writeback-confirm', input, text);
}

export function field(title, value = '', options = {}) {
  const { type = 'text', required = true, hint, max = 120, test, change, optionalLabel } = options;
  const input = el(type === 'textarea' ? 'textarea' : 'input');
  if (type === 'textarea') input.rows = 4;
  else input.type = type;
  if (type === 'number') {
    input.min = String(options.min ?? 0);
    input.max = String(options.max ?? 999999999.99);
    input.step = '0.01';
    input.inputMode = 'decimal';
  } else input.maxLength = max;
  input.id = uid();
  input.autocomplete = 'off';
  input.value = value ?? '';
  input.required = required;
  const label = el('label', '', title);
  label.htmlFor = input.id;
  const error = el('p', 'ilog-error');
  error.id = input.id + '-error';
  error.hidden = true;
  const node = el('div', 'ilog-field', label, input, error);
  if (hint) {
    const note = help(hint);
    note.id = input.id + '-help';
    node.append(note);
  }
  input.setAttribute('aria-describedby', error.id + (hint ? ' ' + input.id + '-help' : ''));
  function setRequired(required) {
    input.required = required;
    label.replaceChildren(title);
    if (required && !optionalLabel) label.append(el('span', 'ilog-required', ' *'));
    if (!required && optionalLabel) label.append(el('span', 'ilog-optional', ' 选填'));
  }
  setRequired(required);
  const read = () => type === 'number' ? input.valueAsNumber : input.value.trim();
  const validate = () => {
    const raw = input.value.trim();
    const validity = input.validity;
    let message;
    if (validity.badInput) message = '请填写有效的' + title + '。';
    else if (!raw && input.required) message = '请填写' + title + '。';
    else if (validity.rangeUnderflow || validity.rangeOverflow) message = '请填写 ' + input.min + ' 至 ' + input.max + ' 的数值。';
    else if (validity.stepMismatch) message = '最多填写两位小数。';
    else if (raw) message = test?.(read());
    return fieldError(input, message || '');
  };
  input.onblur = validate;
  input.oninput = () => {
    change?.(read());
    if (!error.hidden) validate();
  };
  return { node, input, read, validate, setRequired };
}

// A single choice is inline for 2–4 candidates. Template and rule lists can cross this boundary on save.
export function choice(title, options, value, change) {
  const id = uid();
  let node, read;
  if (options.length >= 5) {
    const select = el('select');
    select.id = id;
    for (const [key, text] of options) select.add(new Option(text, key, false, key === value));
    const label = el('label', '', title);
    label.htmlFor = id;
    node = el('div', 'ilog-field', label, select);
    read = () => select.value;
  } else {
    node = el('fieldset', 'writeback-fields writeback-target', el('legend', '', title));
    for (const [key, text] of options) {
      const input = el('input');
      input.type = 'radio';
      input.name = id;
      input.value = key;
      input.checked = key === value;
      node.append(el('label', '', input, text));
    }
    read = () => node.querySelector(':checked')?.value;
  }
  node.onchange = () => change?.(read());
  return { node, read };
}

export function validateAll(fields) {
  const errors = fields.filter(control => !control.validate());
  errors[0]?.input.focus();
  return !errors.length;
}

export function customerField(item, { connected, request, signal }) {
  let id = item.custId || '', name = item.custName || '', timer, options = [], version = 0;
  const label = () => name || id;
  const control = field('客户', label(), {
    max: 256, optionalLabel: true, required: item.rpId === 'P',
    hint: connected ? '输入 SAP 编码或名称，选择香港 iLog 客商。应收留空时使用委托人。' : '尚未连接香港 iLog，可填写已核实的客户 ID。',
    test: () => connected ? (!id && '请从候选列表中选择客户。') : (!/^[A-Za-z0-9._@-]{1,128}$/.test(id) && '请填写有效的客户 ID。'),
  });
  const { input, node } = control;
  if (!connected) input.value = id;
  const info = help(id);
  info.setAttribute('role', 'status');
  node.append(info);
  if (connected) {
    const list = el('ul', 'writeback-suggestion-list');
    list.id = uid();
    list.hidden = true;
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', '香港 iLog 客商');
    const anchor = el('div', 'writeback-suggestion-anchor');
    input.before(anchor);
    anchor.append(input, list);
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', list.id);
    const suggest = bindWritebackSuggestions({
      input, list, signal, matches: () => options, choose(option) {
        id = option.id;
        name = option.label;
        input.value = label();
        info.textContent = option.detail;
        fieldError(input, '');
      },
    });
    input.addEventListener('input', () => {
      const query = input.value.trim();
      id = name = info.textContent = '';
      options = [];
      suggest.refresh();
      clearTimeout(timer);
      const key = ++version;
      if (!query || query.length > 64) return;
      timer = setTimeout(async () => {
        if (!input.isConnected || signal.aborted || document.activeElement !== input) return;
        info.textContent = '正在查询香港 iLog…';
        try {
          const result = await request('customers', { query });
          if (key !== version || signal.aborted) return;
          options = result.customers.map(customer => ({
            label: customer.custName || customer.custNameNative || customer.custId,
            id: customer.custId, detail: [customer.sapCode, customer.custId].filter(Boolean).join(' · '),
          }));
          info.textContent = options.length ? (options.length > 8 || !result.complete ? '仅显示前 8 项，请补充关键词。' : '') : '没有找到客商。';
          suggest.refresh();
        } catch (error) { if (key === version && !signal.aborted) info.textContent = error.message; }
      }, 300);
    });
  } else input.addEventListener('input', () => { id = input.value.trim(); name = info.textContent = ''; });
  return { ...control, customer: () => ({ custId: id, custName: name }) };
}

export function table(title, columns) {
  const body = el('tbody');
  const container = el('div', 'table-scroll', el('table', '', el('thead', '', el('tr', '', ...columns.map(title => {
    const th = el('th', '', title);
    th.scope = 'col';
    return th;
  }))), body));
  container.tabIndex = 0;
  container.setAttribute('role', 'region');
  container.setAttribute('aria-label', title);
  return { node: container, body, add(...cells) {
    const tr = el('tr', '', ...cells.map(cell => el('td', '', cell)));
    body.append(tr);
    return tr;
  } };
}
