import { assignmentFields, describeBooking, fieldError, showMessage, regionNames } from './admin-writeback-view.js';
import { wireAssignment } from './admin-writeback-assignment.js';
import { batchInstructions } from './admin-writeback-instructions.js';
import { bindWritebackSuggestions } from './admin-writeback-suggestions.js';
import { directionCode, directionWord, directions, loadVoyageCatalog, loadVoyageHistory, rememberVoyage,
  validVessel, validVoyage, vesselName, voyageKey } from './admin-writeback-voyages.js';

const rowStates = { loaded: '补料已读取', ready: '预检通过', writing: '正在写入', written: '已回写',
  failed: '未写入', uncertain: '待核对', unavailable: '无法回写' };

export function mountWritebackBatch({ get, signal, api, run, loadRecords, getAvailability, isBusy, client, historyOwner }) {
  const form = get('voyage');
  const vessel = get('vessel');
  const voyage = get('voyage-no');
  const leg = get('leg');
  const voyageStatus = get('voyage-status');
  const section = get('batch-results');
  const selectAll = get('select-all');
  const confirmation = get('batch-confirm');
  const preflight = get('batch-preflight');
  const write = get('batch-write');
  const batchStatus = get('batch-status');
  const retry = get('batch-retry');
  const pauses = new Map();
  const paused = row => pauses.has(row.assignment?.payload().region);
  const existing = row => row.receipts?.find(record => record.region === row.assignment?.payload().region && record.state !== 'failed');
  let rows = [];
  let rowEvents;
  let searching = false;
  let searchedCriteria;
  const storageKey = historyOwner ? `sitc-ilog-voyage-history:${historyOwner}` : '';
  let history = loadVoyageHistory(storageKey);
  let catalog = [];
  let catalogRequest;
  const instructions = batchInstructions({ get, signal, api, run, loadRecords, getAvailability, isBusy, pauseCompany,
    paused: region => pauses.has(region) || !currentResults() });

  const isSelectable = row => Boolean(row.assignment) && ['loaded', 'ready', 'failed'].includes(row.state);
  const selectedRows = () => rows.filter(row => isSelectable(row) && row.checkbox.checked);
  const validateVessel = () => fieldError(vessel, validVessel(vesselName(vessel.value)) ? '' : '请输入有效的 SITC 船名或船舶代码。');
  const validateVoyage = () => fieldError(voyage, validVoyage(voyage.value.trim()) ? '' : '请输入有效的 SITC 航次。');
  const enteredTrip = () => voyage.value.trim().toUpperCase();
  const combinedTrip = () => /^(\d+)([NSEW])$/.exec(enteredTrip());
  const validateLeg = () => {
    const code = directionCode(leg.value);
    const combined = combinedTrip();
    if (code === null) return fieldError(leg, '请输入 N、S、E、W 或对应的方向名称。');
    return fieldError(leg, combined && code && code !== combined[2] ? '方向须与航次末尾的方向一致。' : '');
  };
  const voyageCriteria = () => {
    const combined = combinedTrip();
    const code = directionCode(leg.value);
    return { vesselName: vesselName(vessel.value), voyage: combined?.[1] || enteredTrip(),
      leg: code === '' && combined ? combined[2] : code };
  };
  const currentResults = () => searchedCriteria === JSON.stringify(voyageCriteria());

  const pairs = () => [...new Map([...history, ...catalog].map(record => [voyageKey(record), record])).values()];
  const formatVoyage = record => record.voyage + record.leg;
  const findVessels = query => [...new Set(pairs().map(record => record.vesselName))]
    .filter(name => name.includes(vesselName(query))).map(label => ({ label }));
  const findVoyages = query => {
    const name = vesselName(vessel.value);
    return pairs().filter(record => (!name || record.vesselName.includes(name)) && formatVoyage(record).includes(query.toUpperCase()))
      .map(record => ({ label: formatVoyage(record), detail: record.vesselName, record }));
  };
  const findDirections = query => directions.filter(direction => direction.aliases.some(alias =>
    directionWord(alias).startsWith(directionWord(query)))).map(direction => ({
    label: direction.label, detail: [direction.code, direction.english].filter(Boolean).join(' · '), code: direction.code,
  }));

  const suggestions = [
    bindWritebackSuggestions({ input: vessel, list: get('vessel-options'), matches: findVessels, signal,
      choose({ label }) { vessel.value = label; criteriaChanged(); } }),
    bindWritebackSuggestions({ input: voyage, list: get('voyage-no-options'), matches: findVoyages, signal,
      choose({ record }) { applyCriteria(record); } }),
    bindWritebackSuggestions({ input: leg, list: get('leg-options'), matches: findDirections, signal,
      choose({ code }) { leg.value = code; criteriaChanged(); } }),
  ];

  function loadCatalog() {
    catalogRequest ??= loadVoyageCatalog(client, signal).then(records => {
      catalog = records;
      suggestions.forEach(control => control.refresh());
    });
    return catalogRequest;
  }

  function applyCriteria(record) {
    suggestions.forEach(control => control.close());
    vessel.value = record.vesselName;
    voyage.value = record.voyage;
    leg.value = record.leg;
    criteriaChanged();
  }

  function renderHistory() {
    get('voyage-history').hidden = !history.length;
    const format = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    get('voyage-history-list').replaceChildren(...history.map(record => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary';
      button.textContent = `${record.vesselName} ${formatVoyage(record)}`;
      button.disabled = isBusy();
      button.addEventListener('click', () => {
        applyCriteria(record);
        const search = get('voyage-search');
        if (!search.disabled) search.focus();
      }, { signal });
      const detail = document.createElement('span');
      detail.textContent = `${format.format(new Date(record.searchedAt))} · ${record.count} 票`;
      item.append(button, detail);
      return item;
    }));
  }
  renderHistory();

  function updateControls() {
    const busy = isBusy();
    const available = Boolean(getAvailability().voyageAvailable);
    const selected = selectedRows();
    const selectable = rows.filter(isSelectable);
    const ready = selected.filter(row => row.state === 'ready' && !paused(row) && !existing(row));
    get('voyage-search').disabled = busy || !available;
    for (const input of [vessel, voyage, leg]) input.disabled = busy;
    get('voyage-history-list').querySelectorAll('button').forEach(button => { button.disabled = busy; });
    selectAll.disabled = busy || !selectable.length;
    selectAll.checked = selected.length > 0 && selected.length === selectable.length;
    selectAll.indeterminate = selected.length > 0 && selected.length < selectable.length;
    get('batch-count').textContent = `已选 ${selected.length} 票${ready.length ? `，${ready.length} 票预检通过` : ''}`;
    get('batch-confirm-field').hidden = !ready.length;
    get('batch-confirm-label').textContent = `我已核对补料，确认预检通过的 ${ready.length} 票均会出运。`;
    confirmation.disabled = busy;
    preflight.disabled = busy || !available || !currentResults() || !selected.some(row => row.state !== 'ready' && !paused(row) && !existing(row));
    retry.hidden = !selected.some(row => row.state === 'failed' && !existing(row));
    retry.disabled = busy || !available || !currentResults() || !selected.some(row => row.state === 'failed' && !existing(row) &&
      !pauses.get(row.assignment.payload().region)?.until);
    write.disabled = busy || !available || !currentResults() || !ready.length || !confirmation.checked;

    rows.forEach(row => {
      row.checkbox.disabled = busy || !isSelectable(row);
      row.fields.disabled = busy || !isSelectable(row);
      row.fields.hidden = !row.checkbox.checked || !isSelectable(row);
    });
    for (const pause of pauses.values()) pause.button.disabled = busy || Boolean(pause.until);
    instructions.update();
  }

  function pauseCompany(region, error) {
    if (error.code !== 'ILOG_LOGIN_RATE_LIMIT' || pauses.has(region)) return;
    const panel = get('pauses');
    const line = document.createElement('div');
    const note = document.createElement('span');
    const button = document.createElement('button');
    button.className = 'secondary small';
    button.type = 'button';
    button.textContent = '继续该公司队列';
    button.disabled = true;
    const unsent = selectedRows().filter(row => row.assignment.payload().region === region && row.state === 'loaded');
    const pause = { button, until: error.retryAfterMs > 0 ? Date.now() + error.retryAfterMs : 0 };
    pauses.set(region, pause);
    instructions.reset();
    function resume() {
      clearTimeout(pause.timer);
      pauses.delete(region);
      line.remove();
      panel.hidden = !pauses.size;
      resetConfirmation();
      instructions.reset();
    }
    pause.resume = resume;
    function tick() {
      if (signal.aborted) return;
      const seconds = Math.ceil((pause.until - Date.now()) / 1000);
      if (pause.until && seconds <= 0) {
        if (isBusy()) { pause.timer = setTimeout(tick, 1000); return; }
        resume();
        const remaining = selectedRows().filter(row => unsent.includes(row) && row.state === 'loaded' &&
          row.assignment.payload().region === region && !existing(row));
        if (remaining.length && !document.hidden && !section.hidden && !section.closest('[hidden]') && currentResults()) {
          preflightRows(remaining);
          return;
        }
        showMessage(batchStatus, regionNames[region] + '已结束等待，请重新预检或确认出运。');
        return;
      }
      note.textContent = regionNames[region] + '登录受限，未发送的票保留在队列。' +
        (pause.until ? `还需等待 ${seconds} 秒。` : '未提供恢复时间，额度恢复后可继续。');
      if (pause.until) pause.timer = setTimeout(tick, 1000);
    }
    button.addEventListener('click', () => {
      if (isBusy() || pause.until) return;
      resume();
      const remaining = selectedRows().filter(row => row.assignment.payload().region === region && row.state === 'loaded');
      if (remaining.length) void preflightRows(remaining);
      else showMessage(batchStatus, '已恢复该公司队列。请确认出运后写入，失败票可单独重试。');
    });
    panel.hidden = false;
    line.append(note, button);
    panel.append(line);
    tick();
  }
  signal.addEventListener('abort', () => pauses.forEach(item => clearTimeout(item.timer)), { once: true });

  function showAvailability() {
    if (getAvailability().voyageAvailable || searching) return;
    const message = getAvailability().available ? 'SITC 授权查询尚未开通按船名航次查询。' : '';
    showMessage(voyageStatus, message);
  }

  function setState(row, state, detail = '') {
    row.state = state;
    if (state !== 'ready' && state !== 'writing') row.assignment?.setConnection();
    if (state === 'written' || state === 'uncertain') row.checkbox.checked = false;
    row.status.dataset.state = state;
    row.status.textContent = [rowStates[state], detail].filter(Boolean).join(' · ');
  }

  function resetConfirmation() {
    confirmation.checked = false;
    showMessage(batchStatus, '');
    updateControls();
  }

  function showRows(bookings) {
    rowEvents?.abort();
    rowEvents = new AbortController();
    const rowSignal = AbortSignal.any([signal, rowEvents.signal]);
    const list = get('batch-list');
    list.replaceChildren();
    rows = bookings.map(({ booking, revision, error, receipts = [] }, index) => {
      const id = `writeback-row-${index}`;
      const element = document.createElement('article');
      element.className = 'writeback-batch-item';
      element.innerHTML = `<div class="writeback-row-heading">
        <label class="writeback-confirm"><input type="checkbox"><span class="writeback-row-reference"><strong></strong><small></small></span></label>
        <div class="writeback-row-state" role="status"></div>
      </div>
      <div class="writeback-row-body" hidden>
        <details class="writeback-materials"><summary>订舱与补料明细</summary><dl class="writeback-summary"></dl></details>
        <fieldset class="writeback-fields ilog-form-grid writeback-assignment" hidden>
          <legend class="ilog-visually-hidden">iLog 录入资料</legend>${assignmentFields(id, getAvailability())}
        </fieldset>
      </div>`;
      const checkbox = element.querySelector('input[type="checkbox"]');
      const fields = element.querySelector('.writeback-assignment');
      const status = element.querySelector('.writeback-row-state');
      const row = { booking, revision, checkbox, fields, status, receipts, assignment: null };
      element.querySelector('strong').textContent = booking.billNo || booking.bookingNo;
      if (booking.billNo) element.querySelector('small').textContent = booking.bookingNo;
      list.append(element);
      if (revision && !error) {
        element.querySelector('.writeback-row-body').hidden = false;
        describeBooking(booking, element.querySelector('dl'));
        if (booking.manualReasons?.length) {
          setState(row, 'unavailable', booking.manualReasons.join(' '));
          return row;
        }
        if (getAvailability().localRead) {
          setState(row, 'loaded', '本机只读核对');
          return row;
        }
        setState(row, 'loaded', receiptLabel(row));
        row.assignment = wireAssignment({ container: fields, id, api, signal: rowSignal,
          canSearch: () => !isBusy() && getAvailability().principalsAvailable,
          changed() { setState(row, 'loaded', receiptLabel(row)); resetConfirmation(); },
        });
        checkbox.addEventListener('input', resetConfirmation, { signal: rowSignal });
      } else {
        setState(row, 'unavailable', error || '补料未读全。');
      }
      return row;
    });
    section.hidden = !rows.length;
    instructions.sync(rows);
    resetConfirmation();
  }

  function receiptLabel(row) {
    return row.receipts.filter(record => record.state !== 'failed').map(record =>
      regionNames[record.region] + '已有回执 ' + (record.recordNo || '待核对')).join(' · ');
  }

  function syncReceipts(records) {
    for (const row of rows.filter(item => item.assignment)) {
      const saved = new Map(row.receipts.map(job => [job.id, job]));
      for (const record of records) {
        if (record.bookingNo === row.booking.bookingNo && record.masterBlNo === row.booking.billNo) saved.set(record.id, record);
      }
      row.receipts = [...saved.values()];
      const job = existing(row);
      if (job && (row.state === 'uncertain' || row.state === 'writing' || row.state === 'written')) {
        setState(row, job.state === 'written' ? 'written' : 'uncertain', receiptLabel(row));
      } else if (job && isSelectable(row)) {
        setState(row, 'loaded', receiptLabel(row));
        confirmation.checked = false;
      }
    }
    instructions.sync(rows);
  }

  const fields = [[vessel, validateVessel], [voyage, validateVoyage], [leg, validateLeg]];
  function criteriaChanged() {
    fields.forEach(([input, validate]) => { if (input.hasAttribute('aria-invalid')) validate(); });
    if (rows.length) {
      confirmation.checked = false;
      instructions.reset();
      showMessage(voyageStatus, currentResults() ? `查到 ${rows.length} 票订舱。` : '查询条件已修改。请先查询新航次。');
      updateControls();
    }
  }

  for (const [input, validate] of fields) {
    input.addEventListener('blur', validate, { signal });
    input.addEventListener('input', criteriaChanged, { signal });
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (isBusy() || !getAvailability().voyageAvailable) return;
    const invalid = [!validateVessel() && vessel, !validateVoyage() && voyage, !validateLeg() && leg].find(Boolean);
    if (invalid) return invalid.focus();
    suggestions.forEach(control => control.close());
    const criteria = voyageCriteria();
    searchedCriteria = undefined;
    showRows([]);
    searching = true;
    run(voyageStatus, '正在查找航次并读取 SITC 补料…', async () => {
      try {
        const result = await api('voyage', criteria);
        searchedCriteria = JSON.stringify(criteria);
        showRows(result.bookings);
        const count = result.bookings.length;
        history = rememberVoyage(history, criteria, count);
        if (storageKey) {
          try { localStorage.setItem(storageKey, JSON.stringify(history)); } catch {}
        }
        renderHistory();
        showMessage(voyageStatus, count ? `查到 ${count} 票订舱。` : '未找到该船名航次的订舱。');
      } finally {
        searching = false;
      }
    });
  }, { signal });

  selectAll.addEventListener('input', () => {
    rows.filter(isSelectable).forEach(row => { row.checkbox.checked = selectAll.checked; });
    resetConfirmation();
  }, { signal });
  confirmation.addEventListener('input', updateControls, { signal });

  const rowPayload = (row, shippingConfirmed) => ({ bookingNo: row.booking.bookingNo, revision: row.revision,
    shippingConfirmed, ...row.assignment.payload() });

  function preflightRows(candidates) {
    candidates = candidates.filter(row => !paused(row) && !existing(row));
    if (!candidates.length || !currentResults()) return;
    const invalid = candidates.map(row => row.assignment.validate()).find(Boolean);
    if (invalid) {
      showMessage(batchStatus, '请补齐所选订舱的回写资料。', true);
      return invalid.focus();
    }
    confirmation.checked = false;
    run(batchStatus, '正在逐票预检…', async () => {
      for (const [index, row] of candidates.entries()) {
        if (signal.aborted) return;
        if (paused(row)) continue;
        showMessage(batchStatus, `正在预检第 ${index + 1} / ${candidates.length} 票…`);
        try {
          const result = await api('preflight', rowPayload(row, false));
          if (result.ok !== true) throw new Error(result.message || 'iLog 预检未通过。');
          row.assignment.setConnection(result);
          setState(row, 'ready', (result.warnings || []).join(' '));
        } catch (error) {
          setState(row, 'failed', error.message);
          pauseCompany(row.assignment.payload().region, error);
          if ([401, 403].includes(error.status)) throw error;
        }
      }
      const count = selectedRows().filter(row => row.state === 'ready' && !paused(row) && !existing(row)).length;
      const failure = candidates.find(row => row.state === 'failed');
      showMessage(batchStatus, [count ? `预检通过 ${count} 票，确认出运后可写入。` : '所选订舱暂无法写入。', failure?.status.textContent].filter(Boolean).join(' '), Boolean(failure) || !count);
    });
  }

  preflight.addEventListener('click', () => {
    if (!preflight.disabled) preflightRows(selectedRows().filter(row => row.state !== 'ready'));
  }, { signal });
  retry.addEventListener('click', () => {
    if (retry.disabled) return;
    const failed = selectedRows().filter(row => row.state === 'failed' && !existing(row));
    for (const row of failed) {
      const pause = pauses.get(row.assignment.payload().region);
      if (pause && !pause.until) pause.resume();
    }
    preflightRows(failed);
  }, { signal });

  write.addEventListener('click', () => {
    if (write.disabled) return;
    const queue = selectedRows().filter(row => row.state === 'ready' && !paused(row) && !existing(row));
    confirmation.checked = false;
    run(batchStatus, '正在启动批量回写…', async () => {
      const warnOnLeave = event => { event.preventDefault(); event.returnValue = ''; };
      window.addEventListener('beforeunload', warnOnLeave, { signal });
      try {
        for (const [index, row] of queue.entries()) {
          if (signal.aborted) return;
          if (paused(row)) continue;
          showMessage(batchStatus, `正在写入第 ${index + 1} / ${queue.length} 票，请保持此页面打开。`);
          setState(row, 'writing');
          try {
            const result = await api('write', rowPayload(row, true));
            const state = result.job?.state;
            if (result.job) row.receipts = [...row.receipts.filter(item => item.id !== result.job.id), result.job];
            pauseCompany(row.assignment.payload().region, result);
            setState(row, ['written', 'failed'].includes(state) ? state : 'uncertain', result.message);
          } catch (error) {
            const known = error.status >= 400 && error.status < 500;
            pauseCompany(row.assignment.payload().region, error);
            setState(row, known ? 'failed' : 'uncertain', known ? error.message : '请先刷新回写记录并核对回执。');
            if ([401, 403].includes(error.status)) throw error;
          }
        }
      } finally {
        window.removeEventListener('beforeunload', warnOnLeave);
        if (!signal.aborted) await loadRecords().catch(() => {});
      }
      const written = queue.filter(row => row.state === 'written').length;
      const uncertain = queue.filter(row => row.state === 'uncertain').length;
      const problem = queue.find(row => ['failed', 'uncertain'].includes(row.state));
      const detail = problem ? problem.booking.bookingNo + ' · ' + problem.status.textContent : '';
      showMessage(batchStatus, `已回写 ${written} 票，待核对 ${uncertain} 票，未写入 ${queue.length - written - uncertain} 票。` + detail, written !== queue.length);
    });
  }, { signal });

  return { updateControls, showAvailability, loadCatalog, syncReceipts };
}
