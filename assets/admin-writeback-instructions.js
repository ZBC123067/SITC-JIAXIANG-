import { comparison, siStates } from './admin-writeback-orders.js';
import { regionNames, showMessage } from './admin-writeback-view.js';

// An approval always belongs to one booking, one original iLog order and one version of its SI.
export function batchInstructions({ get, signal, api, run, loadRecords, getAvailability, isBusy, pauseCompany, paused }) {
  const section = get('batch-si');
  const list = get('batch-si-list');
  const consent = get('batch-si-consent');
  const label = get('batch-si-label');
  const confirm = get('batch-si-confirm');
  const review = get('batch-si-review');
  const submit = get('batch-si-submit');
  const status = get('batch-si-status');
  let rows = [];
  const selected = () => rows.filter(item => item.checkbox.checked && !item.locked && !paused(item.job.region));
  const ready = () => selected().filter(item => item.approval);
  function update() {
    const count = ready().length;
    const busy = isBusy();
    label.textContent = '已逐票核实出运、原单和差异，确认正式提交通过核对的 ' + count + ' 票补料。';
    consent.hidden = !count;
    confirm.disabled = busy || !count;
    review.disabled = busy || !selected().some(item => !item.approval);
    submit.disabled = busy || !count || !confirm.checked;
    for (const item of rows) {
      item.checkbox.disabled = busy || item.locked || paused(item.job.region);
      item.check.disabled = busy || paused(item.job.region);
    }
  }
  function reset() {
    confirm.checked = false;
    update();
  }
  function make(row, job) {
    const holder = document.createElement('article');
    holder.className = 'writeback-batch-item';
    holder.innerHTML = '<div class="writeback-row-heading"><label class="writeback-confirm"><input type="checkbox"><span></span></label>' +
      '<button type="button" class="secondary small" hidden>复查补料</button></div>' +
      '<p class="message writeback-message" role="status"></p><section class="writeback-materials" hidden></section>';
    const checkbox = holder.querySelector('input');
    const check = holder.querySelector('button');
    const feedback = holder.querySelector('.message');
    const panel = holder.querySelector('section');
    const item = { holder, checkbox, check, job, panel, feedback, row,
      locked: ['submitting', 'uncertain', 'submitted'].includes(job.instructionsState),
      input: { id: job.id, bookingNo: job.bookingNo, region: job.region, revision: row.revision } };
    holder.querySelector('span').textContent = [job.masterBlNo, job.bookingNo, regionNames[job.region], job.ilogId,
      siStates[job.instructionsState]].filter(Boolean).join(' · ');
    checkbox.oninput = () => {
      if (!checkbox.checked) { item.approval = null; panel.hidden = true; }
      reset();
    };
    check.hidden = !item.locked;
    check.onclick = () => run(feedback, '正在复查原单…', async () => {
      const result = await api('check-instructions', item.input);
      comparison(panel, result);
      showMessage(feedback, result.message, !result.verified);
      if (result.verified && job.instructionsState !== 'submitted') {
        await loadRecords();
        showMessage(status, job.bookingNo + ' · ' + result.message);
      }
    });
    return item;
  }
  function sync(bookings) {
    const before = new Map(rows.map(item => [item.job.id, item]));
    const next = [];
    if (getAvailability().instructionsAvailable) {
      for (const row of bookings) {
        if (!row.assignment || !row.revision || row.booking.manualReasons?.length) continue;
        for (const job of row.receipts) {
          if (job.state !== 'written' || !job.jobOrderId || job.bookingNo !== row.booking.bookingNo ||
              job.masterBlNo !== row.booking.billNo) continue;
          const previous = before.get(job.id);
          next.push(previous?.row === row && previous.job.revision === job.revision ? previous : make(row, job));
        }
      }
    }
    section.hidden = !next.length;
    if (next.length === rows.length && next.every((item, index) => item === rows[index])) return;
    rows = next;
    list.replaceChildren(...rows.map(item => item.holder));
    showMessage(status, '');
    reset();
  }
  function execute(writing) {
    if (isBusy() || (writing && !confirm.checked)) return;
    const queue = writing ? ready() : selected().filter(item => !item.approval);
    if (!queue.length) return;
    confirm.checked = false;
    const title = writing ? '提交补料' : '核对补料';
    run(status, '正在' + title + '…', async () => {
      let passed = 0;
      const warn = event => { event.preventDefault(); event.returnValue = ''; };
      if (writing) window.addEventListener('beforeunload', warn);
      try {
        for (const [index, item] of queue.entries()) {
          if (signal.aborted) return;
          if (paused(item.job.region)) continue;
          showMessage(status, title + ' ' + (index + 1) + ' / ' + queue.length + ' · ' + item.job.bookingNo);
          const approval = item.approval;
          item.approval = null;
          try {
            if (writing) {
              const result = await api('submit-instructions', { ...item.input, approval, confirmed: true, shippingConfirmed: true });
              item.checkbox.checked = false;
              item.locked = result.job?.instructionsState !== 'rejected';
              item.check.hidden = !item.locked;
              if (result.job) item.row.receipts = item.row.receipts.map(job => job.id === result.job.id ? result.job : job);
              if (result.verified) passed++;
              showMessage(item.feedback, result.message, !result.verified);
            } else {
              const result = await api('review-instructions', item.input);
              comparison(item.panel, result);
              item.approval = result.approval;
              showMessage(item.feedback, '已核对原单，请查看下方的差异与账号。');
              passed++;
            }
          } catch (error) {
            const uncertain = writing && (!error.status || error.status >= 500);
            if (uncertain) { item.locked = true; item.check.hidden = false; item.checkbox.checked = false; }
            showMessage(item.feedback, uncertain ? '提交结果未核实，请先复查原单，勿重复提交。' : error.message, true);
            pauseCompany(item.job.region, error);
            if ([401, 403].includes(error.status)) throw error;
          }
        }
      } finally {
        window.removeEventListener('beforeunload', warn);
        if (writing && !signal.aborted) await loadRecords();
      }
      showMessage(status, title + '通过 ' + passed + ' / ' + queue.length + ' 票。' +
        (passed < queue.length ? '请查看各票状态和回执。' : ''), passed !== queue.length);
    });
  }
  confirm.addEventListener('input', update, { signal });
  review.addEventListener('click', () => execute(false), { signal });
  submit.addEventListener('click', () => execute(true), { signal });
  return { sync, update, reset };
}
