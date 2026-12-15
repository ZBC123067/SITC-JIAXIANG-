import { parentPort, workerData } from 'node:worker_threads';
import XLSX from './vendor/sitc-materials/vendor/xlsx.full.min.cjs';
import Fees from './vendor/ilog-fees.cjs';

// Run the spreadsheet parser outside the HTTP event loop. Do not expand formatting-only ranges.
export function parseFeeWorkbook(buffer, fileName) {
  const workbook = XLSX.read(buffer, { type: 'buffer', cellFormula: false, cellText: false, cellHTML: false });
  let count = 0;
  const sheets = workbook.SheetNames.map(name => {
    const sheet = workbook.Sheets[name];
    const rows = [];
    for (const key of Object.keys(sheet)) {
      if (!/^[A-Z]+\d+$/.test(key) || sheet[key]?.v == null) continue;
      const { r, c } = XLSX.utils.decode_cell(key);
      if (r >= 50000 || c >= 1024 || ++count > 2_000_000) throw new RangeError();
      const row = rows[r] ??= [];
      row[c] = sheet[key].v;
    }
    return [name, Array.from(rows, row => row || [])];
  });
  const book = Fees.readWorkbook(sheets, fileName);
  const entries = Fees.groupShipments(book);
  if (!entries.length || entries.length > 10000) throw new RangeError();
  const months = new Map();
  for (const entry of entries) {
    const month = Fees.monthOf(entry);
    if (month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) months.set(month, 1 + (months.get(month) || 0));
    if (entry.boxes.some(({ qty }) => !Number.isSafeInteger(qty) || qty < 1 || qty > 999999)) entry.unknownBoxes = true;
    if (entry.bl.length > 64 || entry.sales.length > 256 || entry.boxes.length > 100) throw new RangeError();
  }
  const month = [...months].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  const sales = Fees.salesSummary(entries).map(item => item.name).filter(name => Fees.defaultSales(book.region, name));
  const batch = { fileName, sheet: book.sheet, month, entries, sales, region: book.region, receivableOnly: false,
    ruleId: '', importedAt: new Date().toISOString() };
  if (Buffer.byteLength(JSON.stringify(batch)) > 10 * 1024 * 1024) throw new RangeError();
  return batch;
}

function writeReport({ batch, receipts, progress }) {
  const book = XLSX.utils.book_new();
  const pending = new Map(progress);
  const latest = new Map([...receipts].reverse().map(item => [item.reference, item]));
  const states = { written: '回读一致', rejected: '已拒绝', sending: '待核实', uncertain: '待复查',
    matched: '已匹配', done: '已有费用', locked: '已锁定', multiple: '匹配多票', nomatch: '未找到', failed: '匹配失败' };
  const rows = [['提单号', '分单', '业务员', 'ETD', 'ATD', '目的地', '箱型箱量', '类别', 'OF(USD)', 'OF 来源', '应收', '应付',
    '应收明细', '应付明细', '规则版本', 'iLog 业务编号', '跳过行数', '状态', '说明', '回执时间', 'iLog 费用 ID']];
  for (const entry of batch.entries.filter(item => item.inScope)) {
    const { fee } = entry;
    const report = pending.get(entry.key) || {};
    const receipt = latest.get(entry.bl);
    const lines = side => fee.lines.filter(line => line.side === side).map(line =>
      line.type + ' ' + line.qty + '×' + line.unitPrice + '=' + line.amount).join(' / ');
    const status = receipt?.state || report.state;
    rows.push([entry.bl, entry.parts.filter(part => part !== entry.bl).join(' '), entry.sales, entry.etd, entry.atd,
      entry.dest, entry.boxes.map(box => box.qty + '×' + box.type).join(', '),
      fee.categories.map(key => Fees.CATEGORY_NAMES[key]).join('、'), fee.of ?? '', fee.ofSource, fee.receivable, fee.payable,
      lines('R'), lines('P'), batch.activeRule, receipt?.bkNo || report.bkNo || '', report.omitted ?? '',
      Object.hasOwn(states, status) && (receipt || !['written', 'rejected', 'sending'].includes(status)) ? states[status] :
        fee.skip ? '跳过' : fee.issues.length ? '待核对' : '未匹配',
      fee.skip || fee.issues.join('、') || report.message || '', receipt?.updatedAt || '', receipt?.freightIds.join(' ') || '']);
  }
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet['!cols'] = rows[0].map((_, i) => ({ wch: [1, 12, 13, 18, 19, 20].includes(i) ? 34 : 17 }));
  sheet['!autofilter'] = { ref: sheet['!ref'] };
  XLSX.utils.book_append_sheet(book, sheet, '费用核对');
  const detail = [['提单号', '业务编号', '状态', '回执时间', '费用 ID', '收付', '费用', '客户 ID', '箱型', '数量', '单价', '币种', '金额']];
  for (const receipt of receipts) receipt.items.forEach((item, index) => detail.push([
    receipt.reference, receipt.bkNo, states[receipt.state], receipt.updatedAt, receipt.freightIds[index] || '',
    item.rpId === 'R' ? '应收' : '应付', item.frtName, item.custId || '', item.ctnSizeType || '', item.quantity,
    item.unitPrice, item.settleCurrency, item.quoteAmount,
  ]));
  if (detail.length > 1) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(detail), '录入回执');
  return { base64: XLSX.write(book, { type: 'base64', bookType: 'xlsx', compression: true }) };
}

if (parentPort && workerData?.batch) {
  try { parentPort.postMessage(writeReport(workerData)); }
  catch { parentPort.postMessage({ error: '生成费用核对表失败，请检查表内数据。' }); }
} else if (parentPort && workerData?.feeWorkbook) {
  try { parentPort.postMessage({ batch: parseFeeWorkbook(Buffer.from(workerData.feeWorkbook), workerData.name) }); }
  catch (error) {
    parentPort.postMessage({ error: error instanceof RangeError ? '请确认费用表有数据，且合并后不超过 10,000 票。'
      : '未能识别费用表，请上传泰国「出口数据」或印尼 Raw Data 工作表，核对提单号和箱型箱量列。' });
  }
}
