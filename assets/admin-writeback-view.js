import { accountRegions } from './ilog-connection-fields.js';
export const regionNames = { HK: '中国香港', TH: '泰国', ID: '印尼', MY: '西马', SH: '上海' };
const required = '<span class="ilog-required" aria-hidden="true">*</span>';

function field(id, label, { help = '', max = 128, required: mandatory = false, suggestions } = {}) {
  const input = `<input id="${id}" maxlength="${max}" autocomplete="off" spellcheck="false"
      aria-describedby="${id}-error${help ? ` ${id}-help` : ''}" ${mandatory ? 'required' : ''}
      ${suggestions ? `role="combobox" aria-autocomplete="list" aria-controls="${id}-options" aria-expanded="false"` : ''}>`;
  return `<div class="ilog-field">
    <label for="${id}">${label}${mandatory ? ` ${required}` : ''}</label>
    ${suggestions ? `<div class="writeback-suggestion-anchor">${input}
      <ul id="${id}-options" class="writeback-suggestion-list" role="listbox" aria-label="${suggestions}" hidden></ul>
    </div>` : input}
    <p class="ilog-error" id="${id}-error" hidden></p>
    ${help ? `<p class="ilog-help" id="${id}-help">${help}</p>` : ''}
  </div>`;
}

const step = number => `<span class="writeback-step" aria-hidden="true">${number}</span>`;

export function assignmentFields(id, access) {
  return `<fieldset class="writeback-fields writeback-target ilog-field-wide" aria-describedby="${id}-region-error">
    <legend>目标组织 ${required}</legend>
    ${accountRegions(access).map(region =>
      `<label><input name="${id}-region" type="radio" value="${region}" required> ${regionNames[region]}</label>`).join('')}
    <p class="ilog-error" id="${id}-region-error" hidden></p>
  </fieldset>
  ${field(`${id}-principal`, 'iLog 委托人', { required: true, max: 256, help: '填写目标组织的 iLog 客商名称。' })}
  ${field(`${id}-sales`, '业务员 <span class="ilog-optional">选填</span>', { help: '填写工号或完整姓名，留空使用该组织的默认业务员。' })}
  <div class="ilog-field-wide" id="${id}-department-field" hidden>
    ${field(`${id}-department`, '所在部门 <span class="ilog-optional">选填</span>', { help: '填写 20 位十六进制 iLog 部门 ID，留空使用默认部门。' })}
  </div>
  <p id="${id}-account" class="ilog-field-wide writeback-account" role="status" hidden></p>`;
}

export const writebackView = access => `
  <section class="panel wide writeback-panel" aria-label="回写工作区">
    <div class="writeback-toolbar">
      <div class="writeback-modes" role="group" aria-label="回写模式">
        <button type="button" class="secondary" id="writeback-mode-single" aria-pressed="true" aria-controls="writeback-single">单条回写</button>
        <button type="button" class="secondary" id="writeback-mode-batch" aria-pressed="false" aria-controls="writeback-batch">批量回写</button>
        <button type="button" class="secondary" id="writeback-mode-orders" aria-pressed="false" aria-controls="writeback-orders">iLog 查单</button>
        <button type="button" class="secondary" id="writeback-mode-fees" aria-pressed="false" aria-controls="writeback-fees">iLog 费用</button>
      </div>
      <p class="writeback-service-note" id="writeback-service" role="status" hidden></p>
    </div>
    <p class="message writeback-message error" id="writeback-error" role="alert" tabindex="-1"></p>

    <div id="writeback-single">
      <section class="writeback-section" aria-labelledby="writeback-lookup-title">
        <h3 id="writeback-lookup-title">${step(1)}查找订舱</h3>
        <details id="writeback-locked-queue" class="writeback-materials" open hidden>
          <summary id="writeback-locked-count"></summary>
          <p class="ilog-help">来自当前账号的已锁定订舱回执。选取一票可重新核对官网锁定状态及补料。</p>
          <div class="writeback-actions" id="writeback-locked-items"></div>
        </details>
        <form id="writeback-lookup" class="writeback-search" novalidate>
          ${field('writeback-reference', 'SITC 订舱号或船东提单号', { required: true, max: 20, help: '填写船公司签发的完整号码。' })}
          <button class="primary" id="writeback-read" type="submit" disabled>查询并读取补料</button>
        </form>
        <p id="writeback-lookup-status" class="message writeback-message" role="status" aria-atomic="true"></p>
      </section>

      <section class="writeback-section" aria-labelledby="writeback-execution-title">
        <h3 id="writeback-execution-title">${step(2)}核对并写入 iLog</h3>
        <p class="ilog-help" id="writeback-empty">读取补料后，可核对订舱明细、选择目标组织并填写回写资料。</p>
        <form id="writeback-form" novalidate hidden>
          <details class="writeback-materials" id="writeback-details" open>
            <summary>订舱与补料明细</summary>
            <dl id="writeback-booking" class="writeback-summary" aria-label="SITC 补料摘要"></dl>
          </details>
          <div id="writeback-receipts" class="writeback-receipts" hidden></div>
          <p id="writeback-guidance" class="writeback-account" hidden></p>
          <fieldset id="writeback-fields" class="writeback-fields ilog-form-grid writeback-assignment" disabled>
            <legend class="ilog-visually-hidden">iLog 录入资料</legend>
            ${assignmentFields('writeback', access)}
          </fieldset>
          <label class="writeback-confirm"><input id="writeback-confirm" type="checkbox" disabled> 我已核对补料，确认本票会出运。勾选后自动预检，点击「写入 iLog」才会建单。</label>
          <div class="actions ilog-form-actions">
            <button class="secondary" id="writeback-preflight" type="submit" disabled>预检</button>
            <button class="primary" id="writeback-submit" type="button" disabled>写入 iLog</button>
          </div>
          <p id="writeback-message" class="message writeback-message" role="status" aria-atomic="true"></p>
        </form>
        <section id="writeback-instructions" class="writeback-materials" aria-label="正式提交补料" hidden></section>
        <p id="writeback-instructions-status" class="message writeback-message" role="status"></p>
      </section>
    </div>

    <div id="writeback-batch" hidden>
      <section class="writeback-section" aria-labelledby="writeback-voyage-title">
        <h3 id="writeback-voyage-title">${step(1)}按船名航次查找订舱</h3>
        <form id="writeback-voyage" class="writeback-search writeback-voyage" novalidate>
          ${field('writeback-vessel', '船名', { required: true, max: 40, suggestions: '匹配船名' })}
          ${field('writeback-voyage-no', '航次', { required: true, max: 12, suggestions: '匹配航次' })}
          ${field('writeback-leg', '方向 <span class="ilog-optional">选填</span>', { max: 24, suggestions: '匹配方向', help: '例如 N、北向。留空不限。' })}
          <button class="primary" id="writeback-voyage-search" type="submit" disabled>查询航次</button>
        </form>
        <p id="writeback-voyage-status" class="message writeback-message" role="status" aria-atomic="true"></p>
        <details class="writeback-voyage-history" id="writeback-voyage-history" hidden>
          <summary>最近查询</summary>
          <ul id="writeback-voyage-history-list"></ul>
        </details>
      </section>
      <section class="writeback-section" id="writeback-batch-results" aria-labelledby="writeback-batch-title" hidden>
        <div class="writeback-results-heading">
          <div><h3 id="writeback-batch-title">${step(2)}批量回写清单</h3><p class="ilog-help">勾选已核对的订舱并逐票填写回写资料。</p></div>
          <label class="writeback-confirm"><input id="writeback-select-all" type="checkbox"> 全选可回写</label>
        </div>
        <div id="writeback-batch-list" class="writeback-batch-list"></div>
        <div class="writeback-batch-actions">
          <div id="writeback-pauses" class="writeback-receipts" hidden></div>
          <p id="writeback-batch-count" class="ilog-help"></p>
          <label class="writeback-confirm" id="writeback-batch-confirm-field" hidden><input id="writeback-batch-confirm" type="checkbox"> <span id="writeback-batch-confirm-label"></span></label>
          <div class="actions ilog-form-actions">
            <button class="secondary" id="writeback-batch-preflight" type="button" disabled>预检选中订舱</button>
            <button class="secondary" id="writeback-batch-retry" type="button" hidden>重试未写入的票</button>
            <button class="primary" id="writeback-batch-write" type="button" disabled>按队列写入 iLog</button>
          </div>
          <p id="writeback-batch-status" class="message writeback-message" role="status" aria-atomic="true"></p>
        </div>
        <section id="writeback-batch-si" class="writeback-section" hidden>
          <h3>${step(3)}按原单核对补料</h3>
          <p class="ilog-help">仅列出已回写并核实原单的订舱。补料提交前会逐票重读 SITC 并复核 iLog。</p>
          <div id="writeback-batch-si-list" class="writeback-batch-list"></div>
          <label class="writeback-confirm" id="writeback-batch-si-consent" hidden>
            <input id="writeback-batch-si-confirm" type="checkbox"> <span id="writeback-batch-si-label"></span>
          </label>
          <div class="actions ilog-form-actions">
            <button type="button" class="secondary" id="writeback-batch-si-review">核对所选补料</button>
            <button type="button" class="primary" id="writeback-batch-si-submit" disabled>逐票提交补料</button>
          </div>
          <p id="writeback-batch-si-status" class="message writeback-message" role="status"></p>
        </section>
      </section>
    </div>
    <div id="writeback-orders" class="writeback-section" hidden>
      <h3>查询 iLog 原单</h3>
      <form id="writeback-order-form" novalidate>
        <fieldset class="writeback-fields writeback-target">
          <legend>目标组织 ${required}</legend>
          ${accountRegions(access).map((region, i) =>
            `<label><input name="order-region" value="${region}" type="radio" ${i ? '' : 'checked'} required> ${regionNames[region]}</label>`).join('')}
        </fieldset>
        <div class="writeback-search">
          ${field('writeback-order-reference', '业务编号、SITC 订舱号或船东提单号', { required: true, max: 64, help: '仅显示完整编号精确匹配的原单。' })}
          <button class="primary" id="writeback-order-search" type="submit">查询 iLog</button>
        </div>
        <button type="button" class="secondary small" id="writeback-order-current" hidden>用当前票查询</button>
      </form>
      <p id="writeback-order-status" class="message writeback-message" role="status"></p>
      <div id="writeback-order-results"></div>
      ${access?.bookingSourceAvailable && accountRegions(access).length ? bookingTaskForm() : ''}
    </div>
    <div id="writeback-fees" hidden></div>
  </section>

  <section class="panel wide writeback-panel writeback-history" id="writeback-history" aria-labelledby="writeback-history-title">
    <div class="panel-head">
      <div class="writeback-history-title"><h3 id="writeback-history-title">回写记录</h3><p id="writeback-history-status" class="message writeback-message" role="status" aria-atomic="true"></p></div>
      <button type="button" class="secondary" id="writeback-refresh">刷新</button>
    </div>
    <div class="table-scroll" role="region" aria-labelledby="writeback-history-title" tabindex="0">
      <table><thead><tr><th scope="col">组织</th><th scope="col">SITC 订舱号</th><th scope="col">船东提单号</th><th scope="col">iLog 业务编号</th><th scope="col">状态</th><th scope="col">更新时间</th><th scope="col">操作</th></tr></thead>
      <tbody id="writeback-records"><tr><td colspan="7">正在读取回写记录…</td></tr></tbody></table>
    </div>
  </section>`;

export function describeBooking(booking, target) {
  const rows = [
    ['SITC 订舱号', booking.bookingNo], ['船东提单号', booking.billNo], ['SITC 状态', '已锁定'],
    ['船名航次', [booking.vessel, booking.voyage].filter(Boolean).join(' ')],
    ['装货港 → 卸货港', [booking.pol, booking.pod].filter(Boolean).join(' → ')],
    ['接货地 / 交货地', [booking.por, booking.del].filter(Boolean).join(' / ')],
    ['开航 / 到港', [booking.etd, booking.eta].filter(Boolean).join(' / ')],
    ['箱型箱量', (booking.containers || []).map(row => [`${row.type} × ${row.quantity}`, row.cargoType].filter(Boolean).join(' · ')).join(' / ')],
    ['实装箱及封号', (booking.equipment || []).map(row => [row.number, row.seal, row.type].filter(Boolean).join(' · ')).join('\n')],
    ['发货人', booking.parties?.shipper], ['收货人', booking.parties?.consignee],
    ['通知人', booking.parties?.notify], ['货物描述', booking.cargo, 'writeback-cargo'],
    ...(booking.details || []),
    ['补料提示', (booking.notes || []).join('\n'), 'writeback-cargo'],
    ['需人工核对', (booking.manualReasons || []).join('\n'), 'writeback-cargo'],
  ];
  describeRows(rows, target);
}

export function describeRows(rows, target) {
  target.replaceChildren(...rows.filter(([, value]) => value).map(([label, value, className]) => {
    const row = document.createElement('div');
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    if (className) row.className = className;
    term.textContent = label;
    description.textContent = value;
    row.append(term, description);
    return row;
  }));
}

export function showMessage(element, message, error = false) {
  element.textContent = message;
  element.classList.toggle('error', error);
}

function bookingTaskForm() {
  return `<details class="writeback-booking-source" id="writeback-source">
    <summary>从 iLog 原单创建订舱任务</summary>
    <p class="ilog-help">沿用上方组织和编号。请填完整业务编号或船东提单号。系统只读取原单和补料，不会提交订舱。</p>
    <form id="writeback-source-form" class="writeback-search" novalidate>
      <div class="ilog-field">
        <label for="writeback-source-pass">任务口令 ${required}</label>
        <div class="ilog-secret">
          <input id="writeback-source-pass" type="password" required minlength="10" maxlength="256" autocomplete="new-password"
            spellcheck="false" aria-describedby="writeback-source-pass-error writeback-source-help writeback-source-level">
          <button id="writeback-source-eye" type="button" aria-controls="writeback-source-pass" aria-label="显示口令" aria-pressed="false">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
              <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/>
              <path class="ilog-eye-slash" d="M3 3l18 18"/>
            </svg>
          </button>
        </div>
        <p class="ilog-error" id="writeback-source-pass-error" hidden></p>
        <div class="ilog-strength">
          <meter id="writeback-source-strength" min="0" max="4" value="0" low="2" high="3" optimum="4" aria-label="口令强度"></meter>
          <span id="writeback-source-level">未输入口令</span>
        </div>
        <p class="ilog-help" id="writeback-source-help">设置 10 至 256 位独立口令，导入时需要再次输入。请勿使用登录密码。</p>
      </div>
      <button class="primary" type="submit">下载加密任务</button>
    </form>
    <p id="writeback-source-status" class="message writeback-message" role="status"></p>
  </details>`;
}

export function fieldError(input, message) {
  const error = document.getElementById(`${input.id}-error`);
  error.textContent = message;
  error.hidden = !message;
  if (message) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
  return !message;
}
