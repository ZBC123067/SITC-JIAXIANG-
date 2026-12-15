import { button, categories, choice, customerField, el, field, grid, help, row, terms, validateAll } from './admin-fee-controls.js';

const currency = value => field('币种', value, { max: 3, optionalLabel: true, hint: '三位英文代码，例如 USD。',
  test: code => !/^[a-z]{3}$/i.test(code) && '请填写三位英文币种代码。' });
const price = (title, amount, options = {}) => field(title, amount, { type: 'number', optionalLabel: true, ...options });
const countries = raw => [...new Set(raw.toUpperCase().split(/[\s,，、]+/).filter(Boolean))];
const codes = (title, list) => field(title, list.join(', '), {
  required: false, optionalLabel: true, max: 1000, hint: '两位国家代码，用逗号分隔。',
  test: raw => countries(raw).some(code => !/^[A-Z]{2}$/.test(code)) && '请检查国家代码，例如 CN, VN。',
});
const section = (title, ...children) => el('section', 'fee-block', el('h3', '', title), ...children);

function categoryEditor(key, initial, showNear) {
  const bands = [
    ['near', '近洋国家'], ['far', '其他国家'],
  ].map(([name, title]) => {
    const fields = ['r20', 'r40', 'p20', 'p40'].map(id => {
      const label = (id.startsWith('r') ? '应收 ' : '应付 ') + id.slice(1) + ' 尺';
      return [id, price(label, initial[name]?.[id] ?? 0)];
    });
    const node = el('div', 'fee-prices', el('span', '', title), ...fields.map(([, field]) => field.node));
    return { node, name, fields };
  });
  const r = price('应收比例（%）', initial.r ?? 0, { max: 100 });
  const p = price('应付比例（%）', initial.p ?? 0, { max: 100 });
  const percent = grid(r.node, p.node);
  const mode = choice(categories[key], [['fixed', '每柜固定单价'], ['percent', '按运费 OF 比例']], initial.mode, refresh);
  const node = el('div', 'fee-category', mode.node, ...bands.map(b => b.node), percent);
  function refresh() {
    percent.hidden = mode.read() !== 'percent';
    bands.forEach(band => { band.node.hidden = !percent.hidden || (band.name === 'near' && !showNear()); });
  }
  refresh();
  return {
    node, refresh,
    controls: () => percent.hidden ? bands.filter(band => !band.node.hidden).flatMap(band => band.fields.map(([, f]) => f)) : [r, p],
    read() {
      if (!percent.hidden) return { mode: 'percent', r: r.read(), p: p.read() };
      const values = { mode: 'fixed' };
      for (const band of bands) {
        values[band.name] = band.node.hidden ? null : Object.fromEntries(band.fields.map(([id, input]) => [id, input.read()]));
      }
      return values;
    },
  };
}

export function rulesEditor({ view, save }) {
  const container = el('div', 'fee-stack');
  const editor = el('div', 'fee-stack');
  const customers = view.customers.map(customer => [customer.code, customer.code + ' · ' + customer.custName]);
  const initial = view.rules.find(item => item.id === view.batch?.activeRule) || view.rules[0];
  const versions = choice('参考版本', view.rules.map(rule => [rule.id, rule.effectiveFrom]), initial.id,
    id => render(view.rules.find(rule => rule.id === id)));
  function render(rule) {
    const from = field('生效月份', rule.effectiveFrom, { type: 'month', optionalLabel: true,
      hint: '更改月份可新增版本。相同月份将更新已有规则。', test: raw => !/^(19|20)\d\d-(0[1-9]|1[0-2])$/.test(raw) && '请填写有效的月份。' });
    const name = field('费用名称', rule.frtName, { optionalLabel: true });
    const unit = currency(rule.currency);
    const term = choice('付费方式', terms, rule.payTerm);
    const receive = choice('应收客户', customers, rule.receivable);
    const pay = choice('应付客户', [['', '无应付'], ...customers], rule.payable);
    const near = codes('近洋国家', rule.nearCountries);
    const skip = codes('免收国家', rule.skipCountries);
    const editors = Object.keys(categories).map(key => [key, categoryEditor(key, rule.categories[key], () => Boolean(near.read()))]);
    near.input.addEventListener('input', () => editors.forEach(([, band]) => band.refresh()));
    const submit = button('保存此版本', () => {
      if (!validateAll([from, name, unit, near, skip, ...editors.flatMap(([, band]) => band.controls())])) return;
      const exists = view.rules.some(rule => rule.effectiveFrom === from.read());
      if (exists && !window.confirm('更新 ' + from.read() + ' 生效的费用规则并重新计算当前表？已写入的费用保持不变。')) return;
      save('save-rule', { rule: { region: view.region, effectiveFrom: from.read(), frtName: name.read(),
        currency: unit.read(), payTerm: term.read(), receivable: receive.read(), payable: pay.read(),
        nearCountries: countries(near.read()), skipCountries: countries(skip.read()),
        categories: Object.fromEntries(editors.map(([key, band]) => [key, band.read()])) } }, '费用规则已保存，月度表已按所选版本重新计算。');
    }, 'primary');
    editor.replaceChildren(grid(from.node, name.node, unit.node), grid(term.node, near.node, skip.node),
      grid(receive.node, pay.node), ...editors.map(([, editor]) => editor.node),
      row(submit, button('恢复默认规则', () => {
        if (window.confirm('清除本账号当前地区的自定义版本，恢复默认规则并重新计算当前表？')) {
          save('reset-rules', {}, '已恢复默认规则。');
        }
      })));
  }
  container.append(versions.node, editor);
  render(initial);
  return container;
}

const blankLine = () => ({ rpId: 'R', frtName: '', currency: 'USD', unitPrice: '', quantity: 1, countStyle: 'BILL', payTerm: 'PPD' });

function templateLine(item, context, remove) {
  const customer = customerField(item, context);
  const side = choice('收付', [['R', '应收'], ['P', '应付']], item.rpId, value => customer.setRequired(value === 'P'));
  const name = field('费用名称', item.frtName, { optionalLabel: true });
  const unit = price('单价', item.unitPrice, { min: 0.01 });
  const code = currency(item.currency);
  const term = choice('付费方式', terms, item.payTerm);
  const qty = price('数量', item.quantity, { min: 0.01 });
  const box = field('箱型', item.boxType, { optionalLabel: true, required: false, max: 5,
    hint: '例如 20、40 或 40HC，留空适用所有箱型。', test: raw => !/^\d{2}([A-Z]{2,3})?$/i.test(raw) && '请填写箱长或完整箱型。' });
  const setStyle = value => { qty.node.hidden = value !== 'BILL'; box.node.hidden = value === 'BILL'; };
  const style = choice('计费方式', [['BILL', '按票'], ['QUANTITY', '按柜'], ['TEU', '按 TEU']], item.countStyle, setStyle);
  setStyle(item.countStyle);
  const title = el('strong');
  const node = el('div', 'fee-line', el('div', 'writeback-toolbar', title, button('删除此行', () => remove(line), 'secondary small')),
    grid(side.node, name.node, customer.node), grid(style.node, qty.node, box.node, unit.node), grid(code.node, term.node));
  const line = {
    node, title,
    fields: () => [name, customer, style.read() === 'BILL' ? qty : box, unit, code],
    read: () => ({ rpId: side.read(), frtName: name.read(), ...customer.customer(), countStyle: style.read(),
      quantity: style.read() === 'BILL' ? qty.read() : 1, boxType: style.read() === 'BILL' ? '' : box.read(),
      unitPrice: unit.read(), currency: code.read(), payTerm: term.read() }),
  };
  return line;
}

export function templateEditor(source, context, close) {
  const name = field('模板名称', source?.name, { max: 80, optionalLabel: true });
  const container = el('div', 'fee-stack');
  const lines = [];
  const update = () => {
    lines.forEach((line, i) => {
      line.title.textContent = '费用 ' + (i + 1);
      line.node.querySelector('button').disabled = lines.length < 2;
    });
    addButton.disabled = lines.length >= 100;
  };
  function remove(line) {
    lines.splice(lines.indexOf(line), 1);
    line.node.remove();
    update();
  }
  function add(item) {
    const line = templateLine(item, context, remove);
    lines.push(line);
    container.append(line.node);
    update();
    return line;
  }
  const addButton = button('添加费用行', () => add(blankLine()).fields()[0].input.focus());
  const submit = button('保存模板', () => {
    if (!validateAll([name, ...lines.flatMap(line => line.fields())])) return;
    const template = { id: source?.id, name: name.read(), items: lines.map(line => line.read()) };
    context.save('save-template', { template }, '费用模板已保存。');
  }, 'primary');
  (source?.items || [blankLine()]).forEach(add);
  return section(source?.id ? '编辑费用模板' : '新建费用模板', name.node, container, row(addButton, submit, button('取消编辑', close)));
}
