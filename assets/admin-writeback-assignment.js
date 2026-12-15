import { fieldError, regionNames } from './admin-writeback-view.js';
import { validateConnectionField } from './ilog-connection-fields.js';

const controlCharacters = /[\x00-\x1f\x7f]/;

export function wireAssignment({ container, id, api, canSearch, changed, signal }) {
  const get = key => document.getElementById(`${id}-${key}`);
  const radios = [...container.querySelectorAll(`input[name="${id}-region"]`)];
  const region = () => radios.find(radio => radio.checked)?.value || '';
  const regionError = get('region-error');
  const principal = get('principal');
  const sales = get('sales');
  const department = get('department');
  const departmentField = get('department-field');
  const account = get('account');
  let connectionRevision;
  function setConnection(result) {
    connectionRevision = result?.connectionRevision;
    account.hidden = !result?.account;
    account.textContent = result?.account
      ? `${regionNames[region()]} · 写入账号 ${result.account} · 操作员 ID ${result.operator}` : '';
  }
  const validatePrincipal = () => fieldError(principal, principal.value.trim() && !controlCharacters.test(principal.value)
    ? '' : '请输入完整的 iLog 委托人名称。');
  const validateSales = () => fieldError(sales, validateConnectionField('sales', { sales: sales.value }));
  const validateDepartment = () => fieldError(department,
    validateConnectionField('department', { department: department.value, region: region() }));
  const updateRegion = () => {
    regionError.hidden = true;
    radios.forEach(radio => radio.removeAttribute('aria-invalid'));
    departmentField.hidden = region() !== 'TH';
    if (departmentField.hidden) {
      department.value = '';
      fieldError(department, '');
    }
  };
  const search = connectPrincipalSearch({ principal, region, api, canSearch, changed, signal });

  container.addEventListener('input', event => {
    if (radios.includes(event.target)) updateRegion();
    if (event.target === principal || radios.includes(event.target)) search.reset();
    if (event.target === principal) search.schedule();
    if (event.target === principal && principal.hasAttribute('aria-invalid')) validatePrincipal();
    if (event.target === sales && sales.hasAttribute('aria-invalid')) validateSales();
    if (event.target === department && department.hasAttribute('aria-invalid')) validateDepartment();
    changed();
  }, { signal });
  principal.addEventListener('blur', validatePrincipal, { signal });
  sales.addEventListener('blur', validateSales, { signal });
  department.addEventListener('blur', validateDepartment, { signal });

  return {
    setConnection,
    validate() {
      const target = region();
      regionError.textContent = '请选择目标组织。';
      regionError.hidden = Boolean(target);
      radios.forEach(radio => {
        if (target) radio.removeAttribute('aria-invalid');
        else radio.setAttribute('aria-invalid', 'true');
      });
      const errors = [!target && radios[0], !validatePrincipal() && principal, !validateSales() && sales,
        !validateDepartment() && department];
      return errors.find(Boolean);
    },
    payload() {
      const target = region();
      return { region: target, principalName: principal.value.trim(), sales: sales.value.trim(), connectionRevision,
        ...(target === 'TH' && { department: department.value.trim() }), ...search.selection() };
    },
    reset() {
      radios.forEach(radio => { radio.checked = false; });
      updateRegion();
      for (const input of [principal, sales, department]) {
        input.value = '';
        fieldError(input, '');
      }
      search.reset();
    },
    closeSuggestions: search.close,
  };
}

function connectPrincipalSearch({ principal, region, api, canSearch, changed, signal }) {
  const list = document.createElement('ul');
  list.id = `${principal.id}-customers`;
  list.className = 'writeback-customers';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'iLog 客商');
  list.hidden = true;
  principal.after(list);
  principal.setAttribute('role', 'combobox');
  principal.setAttribute('aria-autocomplete', 'list');
  principal.setAttribute('aria-controls', list.id);
  principal.setAttribute('aria-expanded', 'false');
  let pending;
  let requestVersion = 0;
  let customers = [];
  let current = -1;
  let selected;

  function close() {
    clearTimeout(pending);
    requestVersion++;
    customers = [];
    current = -1;
    list.replaceChildren();
    list.hidden = true;
    principal.setAttribute('aria-expanded', 'false');
    principal.removeAttribute('aria-activedescendant');
  }

  function select(index) {
    const customer = customers[index];
    if (!customer) return;
    selected = customer;
    principal.value = customer.custName || customer.custNameNative;
    fieldError(principal, '');
    close();
    changed();
  }

  function schedule() {
    const query = principal.value.trim();
    if (!canSearch() || query.length < 2 || query.length > 64 || !region() || selected) return;
    const version = requestVersion;
    pending = setTimeout(async () => {
      try {
        const result = await api('principals', { region: region(), query });
        if (version !== requestVersion || signal.aborted) return;
        customers = result.customers.filter(customer => customer.custName || customer.custNameNative).slice(0, 12);
        if (!customers.length) return;
        list.replaceChildren(...customers.map((customer, index) => {
          const item = document.createElement('li');
          item.id = `${list.id}-${index}`;
          item.dataset.index = index;
          item.setAttribute('role', 'option');
          item.setAttribute('aria-selected', 'false');
          const label = customer.custName || customer.custNameNative;
          const name = document.createElement('span');
          const match = label.toLowerCase().indexOf(query.toLowerCase());
          if (match === -1) name.textContent = label;
          else {
            const highlight = document.createElement('mark');
            highlight.textContent = label.slice(match, match + query.length);
            name.append(label.slice(0, match), highlight, label.slice(match + query.length));
          }
          const code = document.createElement('small');
          code.textContent = customer.sapCode || '';
          item.append(name, code);
          return item;
        }));
        list.hidden = false;
        principal.setAttribute('aria-expanded', 'true');
      } catch {
        // A full customer name can still be matched by the iLog preflight.
      }
    }, 300);
  }

  principal.addEventListener('focus', schedule, { signal });
  principal.addEventListener('blur', close, { signal });
  principal.addEventListener('keydown', event => {
    if (event.key === 'Escape') return close();
    if (list.hidden) return;
    if (event.key === 'Enter' && current >= 0) {
      event.preventDefault();
      return select(current);
    }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const last = customers.length - 1;
    current = event.key === 'ArrowDown' ? (current >= last ? 0 : current + 1) : (current <= 0 ? last : current - 1);
    [...list.children].forEach((item, index) => item.setAttribute('aria-selected', String(index === current)));
    const active = list.children[current];
    principal.setAttribute('aria-activedescendant', active.id);
    active.scrollIntoView({ block: 'nearest' });
  }, { signal });
  list.addEventListener('pointerdown', event => event.preventDefault(), { signal });
  list.addEventListener('click', event => {
    const option = event.target.closest('[data-index]');
    if (option) select(Number(option.dataset.index));
  }, { signal });
  signal.addEventListener('abort', close, { once: true });
  return {
    close,
    reset() { selected = undefined; close(); },
    schedule,
    selection() { return selected ? { principalId: selected.custId, principalCode: selected.sapCode } : {}; },
  };
}
