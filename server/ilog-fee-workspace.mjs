import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import Fees from './vendor/ilog-fees.cjs';
import Templates from './vendor/ilog-fee-templates.cjs';
import IlogApi from './vendor/ilog-api-client.cjs';
import { IlogWritebackError } from './ilog-api.mjs';
import { digest } from './ilog-review.mjs';

const issue = message => new IlogWritebackError(422, message);
const changed = () => new IlogWritebackError(409, '费用表、模板或账号已变化，请刷新后重新核对。', 'FEE_VERSION_CHANGED');
const monthPattern = /^(?:19|20)\d{2}-(?:0[1-9]|1[0-2])$/;
const money = value => Number.isFinite(value) && value >= 0 && value <= 999999999.99 &&
  Math.abs(value * 100 - Math.round(value * 100)) < 0.0001;
const clean = (value, length) => typeof value === 'string' && !/[\x00-\x1f\x7f]/.test(value) &&
  value.trim().length <= length ? value.trim() : '';

export function readMonthlyFile({ name, base64 }) {
  const fileName = clean(name, 180);
  if (!/^[^\\/]+\.xlsx?$/i.test(fileName) || typeof base64 !== 'string' ||
      !/^[a-zA-Z0-9+/]+={0,2}$/.test(base64)) throw issue('请上传 .xls 或 .xlsx 格式的月度费用表。');
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > 25 * 1024 * 1024) throw new IlogWritebackError(413, '费用文件不能超过 25 MB。');
  if (!/^(?:504b0304|d0cf11e0a1b11ae1)/.test(bytes.subarray(0, 8).toString('hex'))) throw issue('文件格式无效，请核对 Excel 原件。');
  return workbookTask({ name: fileName, feeWorkbook: bytes });
}

export function exportFeeWorkbook({ batch, attempts }, { statuses = [] }) {
  if (!batch || !Array.isArray(statuses) || statuses.length > batch.entries.length) throw issue('请先导入月度表。');
  const progress = statuses.map(item => {
    if (!item || !IlogApi.validReference(item.key)) throw issue('无法识别核对记录。');
    return [item.key, { bkNo: clean(item.bkNo, 64), message: clean(item.message, 240),
      state: clean(item.state, 20), omitted: Number.isSafeInteger(item.omitted) ? item.omitted : '' }];
  });
  return workbookTask({ progress, batch, receipts: attempts.filter(row => row.sourceId === batch.importedAt) });
}

function workbookTask(workerData) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./ilog-fee-workbook.mjs', import.meta.url), {
      workerData, resourceLimits: { maxOldGenerationSizeMb: 512 }, execArgv: [],
    });
    const timer = setTimeout(() => {
      reject(issue('读取 Excel 超时，请缩小文件后重试。'));
      void worker.terminate();
    }, 30000);
    worker.once('message', result => result.error ? reject(issue(result.error)) : resolve(result.batch || result));
    worker.once('error', () => reject(issue('无法读取费用文件，请检查文件格式和大小。')));
    worker.once('exit', () => {
      clearTimeout(timer);
      reject(issue('未能读取费用文件。'));
    });
  });
}

function countries(value) {
  if (!Array.isArray(value) || value.length > 250 || value.some(code => typeof code !== 'string' || !/^[A-Z]{2}$/.test(code))) {
    throw issue('国家请填写两位英文代码，用逗号分隔。');
  }
  return [...new Set(value)];
}

export function checkedRule(input, region) {
  if (!input || input.region !== region || !['TH', 'ID'].includes(region)) throw issue('费用规则与当前订舱地区不符。');
  if (!monthPattern.test(input.effectiveFrom) || typeof input.effectiveFrom !== 'string' ||
      !Templates.PAY_TERMS.includes(input.payTerm) || !Object.hasOwn(Fees.CUSTOMERS, input.receivable) ||
      (input.payable !== '' && !Object.hasOwn(Fees.CUSTOMERS, input.payable))) throw issue('请核对生效月份、客户和付费方式。');
  const rule = { id: region + '-' + input.effectiveFrom, region, effectiveFrom: input.effectiveFrom,
    frtName: clean(input.frtName, 120).toUpperCase(), currency: clean(input.currency, 3).toUpperCase(),
    payTerm: input.payTerm, receivable: clean(input.receivable, 12), payable: clean(input.payable, 12),
    nearCountries: countries(input.nearCountries), skipCountries: countries(input.skipCountries), categories: {} };
  for (const key of Fees.CATEGORIES) {
    const category = input.categories?.[key];
    const invalid = () => issue('请核对' + Fees.CATEGORY_NAMES[key] + '的单价或比例，最多两位小数。');
    if (category?.mode === 'percent') {
      const { r, p } = category;
      if (![r, p].every(money)) throw invalid();
      rule.categories[key] = { mode: 'percent', r, p };
    } else if (category?.mode === 'fixed') {
      const price = name => {
        const band = category[name];
        if (name === 'near' && !rule.nearCountries.length && !band) return null;
        return Object.fromEntries(['r20', 'r40', 'p20', 'p40'].map(field => {
          if (!money(band?.[field])) throw invalid();
          return [field, band[field]];
        }));
      };
      rule.categories[key] = { mode: 'fixed', near: price('near'), far: price('far') };
    } else throw invalid();
  }
  const issues = Fees.validateRule(rule);
  if (issues.length) throw issue('请核对' + issues.join('、') + '。');
  return rule;
}

export function checkedTemplate(input) {
  if (!Array.isArray(input?.items) || !input.items.length || input.items.length > 100) throw issue('模板须有 1 至 100 行费用。');
  const items = input.items.map((row, i) => {
    if (!row || !['R', 'P'].includes(row.rpId) || !Object.hasOwn(Templates.COUNT_STYLES, row.countStyle) ||
        !Templates.PAY_TERMS.includes(row.payTerm) || !money(row.unitPrice) || !row.unitPrice ||
        (row.countStyle === 'BILL' && (!money(row.quantity) || !row.quantity)) ||
        (row.custId && !IlogApi.validUserCode(row.custId)) || !clean(row.frtName, 120) ||
        !clean(row.currency, 3) || (row.boxType && !clean(row.boxType, 5))) throw issue('请核对第 ' + (i + 1) + ' 行的费用、计费方式、客户和单价。');
    return Templates.normalizeItem({ ...row, custName: clean(row.custName, 256) });
  });
  const result = { id: input.id || randomUUID(), name: clean(input.name, 80), items };
  const issues = Templates.validateTemplate(result);
  if (issues.length) throw issue('请核对' + issues.join('、') + '。');
  return result;
}

function adjustBatch(batch, rules, input) {
  if (!batch || batch.importedAt !== input.importedAt) throw changed();
  if (input.ruleId && !rules.some(rule => rule.id === input.ruleId)) throw issue('请选择本地区的规则版本。');
  if (input.month && !monthPattern.test(input.month)) throw issue('请核对录入月份。');
  const available = new Set(Fees.salesSummary(batch.entries).map(item => item.name));
  if (!Array.isArray(input.sales) || input.sales.some(name => !available.has(name)) ||
      typeof input.receivableOnly !== 'boolean' || typeof input.ruleId !== 'string' || typeof input.month !== 'string') {
    throw issue('请核对本次录入的月份、规则和业务员范围。');
  }
  const keys = new Set(batch.entries.map(row => row.key));
  const overrides = new Map(Object.entries(input.overrides ?? {}));
  for (const [key, amount] of overrides) if (!keys.has(key) || !money(amount)) throw issue('请核对补录 OF，运费应为非负数，最多两位小数。');
  for (const entry of batch.entries) entry.ofOverride = overrides.get(entry.key) ?? null;
  Object.assign(batch, { month: input.month, ruleId: input.ruleId, receivableOnly: input.receivableOnly,
    sales: batch.region === 'TH' ? [...new Set(input.sales)] : [...available] });
}

export function monthlyRows(batch, rules) {
  if (!batch) return {};
  const rule = rules.find(item => item.id === batch.ruleId) || Fees.ruleFor(rules, batch.region, batch.month);
  const included = new Set(batch.sales);
  const entries = batch.entries.map(entry => {
    const inScope = batch.region !== 'TH' || included.has(Fees.normalSales(entry.sales) || '（空）');
    const fee = Fees.computeShipment(entry, rule, { receivableOnly: batch.receivableOnly, ofOverride: entry.ofOverride });
    if (fee.lines.some(line => !money(line.amount) || !money(line.unitPrice))) fee.issues.push('费用金额异常，请人工核对。');
    return { ...entry, inScope, fee };
  });
  return { rule, batch: { ...batch, entries, salesSummary: Fees.salesSummary(entries), activeRule: rule?.id } };
}

export async function feeWorkspace({ store, fees, scope, preview }) {
  const region = scope.ebookingAccount.region;
  const connection = await store.get('HK');
  const connected = Boolean(!preview && connection?.account && connection.enabled && connection.verification === 'verified');
  const library = 'templates-' + digest([connection?.officeId, connection?.operator, connection?.account]);
  const [monthly, templates] = await Promise.all([fees.load('monthly'), fees.load(library)]);
  const defaults = () => structuredClone(Fees.DEFAULT_RULES.filter(item => item.region === region));
  const data = monthly.data ?? { rules: defaults(), batch: null };
  const list = templates.data ?? [];
  const binding = digest([scope.ebookingAccount.id, region, library, connection?.revision]);
  const version = digest([binding, monthly.version, templates.version]);
  const check = input => { if (input.version !== version) throw changed(); };
  return {
    region, library, connected, connection, version, check,
    monthly, templates, data, list,
    async view() {
      const { batch } = monthlyRows(data.batch, data.rules);
      return { region, version, connected, account: connection?.account || '', operator: connected ? connection.operator : '',
        customers: Object.values(Fees.CUSTOMERS).map(({ code, custName }) => ({ code, custName })),
        rules: data.rules, batch, templates: list, attempts: await fees.recent(library, batch?.importedAt) };
    },
    async update(action, input) {
      check(input);
      if (action === 'save-template' || action === 'delete-template') {
        if (!connection?.account) throw issue('请先在系统设置连接香港 iLog，再保存本账号的模板。');
        const index = list.findIndex(item => item.id === input.template?.id);
        if (input.template?.id && index < 0) throw changed();
        if (action === 'delete-template') {
          if (index < 0) throw changed();
          list.splice(index, 1);
        } else {
          const template = checkedTemplate(input.template);
          if (index < 0) list.push(template);
          else list[index] = template;
        }
        if (!(await fees.save(library, list, templates.version))) throw changed();
        return;
      }
      if (!defaults().length) throw issue('西马暂未配置月度费用规则，可使用香港 iLog 费用模板。');
      if (action === 'import') {
        const batch = await readMonthlyFile(input);
        if (batch.region !== region) throw issue('月度表与当前 e-booking 账号的订舱地区不符，请检查文件。');
        data.batch = batch;
      } else if (action === 'options') {
        adjustBatch(data.batch, data.rules, input);
      } else if (action === 'save-rule') {
        const rule = checkedRule(input.rule, region);
        data.rules = [...data.rules.filter(item => item.id !== rule.id), rule].sort((a, b) => b.id.localeCompare(a.id));
      } else if (action === 'reset-rules') {
        data.rules = defaults();
        if (data.batch) data.batch.ruleId = '';
      } else if (action === 'remove') data.batch = null;
      else throw issue('找不到费用设置操作。');
      if (!(await fees.save('monthly', data, monthly.version))) throw changed();
    },
  };
}
