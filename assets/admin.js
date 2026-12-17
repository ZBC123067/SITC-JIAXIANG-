(() => {
  const $ = (id) => document.getElementById(id);
  const config = window.SITC_CLOUD_CONFIG || {};
  const configured = Boolean(
    window.supabase && config.supabaseUrl && config.supabasePublishableKey &&
    !String(config.supabaseUrl).includes("YOUR_PROJECT") &&
    !String(config.supabasePublishableKey).includes("YOUR_PUBLISHABLE")
  );
  /* The current handoff is explicitly a test console: it opens directly and
     stores changes on this device. Add ?mode=cloud only when cloud auth is
     deliberately being tested. */
  const testMode = new URLSearchParams(location.search).get("mode") !== "cloud";
  const TEST_DATASET_KEY = "sitc-jiaxiang-test-dataset-v12";
  const TEST_DRAFT_KEY = "sitc-jiaxiang-test-dataset-draft-v12";
  const TEST_AGREEMENT_KEY = "sitc-jiaxiang-test-agreements-v12";
  const TEST_AGREEMENT_DRAFT_KEY = "sitc-jiaxiang-test-agreements-draft-v12";

  let client = null;
  let user = null;
  let published = null;
  let draft = null;
  let agreements = [];
  let history = [];
  let bookings = [];
  let selectedBookingId = null;
  let toastTimer;
  let ilogSession = null;

  function toast(message) {
    const el = $("toast");
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
  }
  function msg(id, text, type = "") {
    const el = $(id);
    el.textContent = text;
    el.className = `message ${type}`.trim();
  }
  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
    }[c]));
  }
  function deep(value) { return JSON.parse(JSON.stringify(value)); }
  function destinationKeys(data = draft) { return (data?.destination_groups || []).flatMap((g) => g.ports); }
  function groupFor(destination) { return (draft?.destination_groups || []).find((g) => g.ports.includes(destination)); }
  function portName(key) { return draft?.ports?.[key]?.zh || key; }
  function formatDate(value) { return value ? new Date(value).toLocaleString() : "—"; }
  function setupClient() {
    if (testMode) return null;
    if (!configured) {
      $("setupBanner").classList.remove("hidden");
      return null;
    }
    client = window.supabase.createClient(config.supabaseUrl, config.supabasePublishableKey, {
      auth: { persistSession: true, autoRefreshToken: true }
    });
    return client;
  }
  async function verifyAdmin() {
    const { data, error } = await client.rpc("is_admin");
    if (error || !data) throw new Error("该账号没有管理员权限");
  }
  async function boot() {
    if (testMode) {
      await enterTestAdmin();
      return;
    }
    if (!setupClient()) return;
    const { data } = await client.auth.getSession();
    if (data.session) {
      user = data.session.user;
      await enterAdmin();
    }
    client.auth.onAuthStateChange((event, session) => {
      if (!session) {
        user = null;
        showLogin();
      } else if (user && user.id !== session.user.id) {
        // Drop the previous administrator's workspace and recheck access for the new session.
        user = null;
        showLogin();
        location.reload();
      }
    });
  }
  function showLogin() {
    ilogSession?.abort();
    ilogSession = null;
    $("loginView").classList.remove("hidden");
    $("adminView").classList.add("hidden");
  }
  async function enterAdmin() {
    try {
      await verifyAdmin();
      $("loginView").classList.add("hidden");
      $("adminView").classList.remove("hidden");
      await loadAll();
      if (location.hash === "#settings") showTab("settings");
      if (location.hash === "#rates") showTab("rates");
    } catch (error) {
      await client.auth.signOut();
      showLogin();
      msg("loginMessage", error.message, "error");
    }
  }

  function readTestValue(key, fallback) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || "null");
      return value ?? fallback;
    } catch { return fallback; }
  }
  function defaultTestAgreement() {
    return {
      id: "test-demo-agreement", code: "DEMO-SH-001", customer_name: "SITC JIAXIANG Demo",
      customer: "SITC JIAXIANG Demo", active: true, valid_from: null, valid_to: null,
      rates: deep(draft?.base_rates || {}), draft_rates: deep(draft?.base_rates || {}), published_rates: deep(draft?.base_rates || {})
    };
  }
  function persistTestAgreement(item, publishAgreement) {
    localStorage.setItem(TEST_AGREEMENT_DRAFT_KEY, JSON.stringify(agreements));
    if (!publishAgreement) return;
    const visible = readTestValue(TEST_AGREEMENT_KEY, []).filter(entry => entry.id !== item.id);
    // Retain an inactive marker so a disabled agreement cannot reappear
    // from the local reference table. No price is needed for that marker.
    visible.push(item.active ? { ...item, rates: item.published_rates } : { id: item.id, code: item.code, active: false });
    localStorage.setItem(TEST_AGREEMENT_KEY, JSON.stringify(visible));
  }
  async function enterTestAdmin() {
    user = { id: "test-admin", email: "test@sitc-jiaxiang.local" };
    try {
      draft = readTestValue(TEST_DRAFT_KEY, null) || readTestValue(TEST_DATASET_KEY, null);
      if (draft?.origin !== "Shanghai") {
        const response = await fetch("./data/fallback-public.json?v=shanghai-1", { cache: "no-store" });
        if (!response.ok) throw new Error("Unable to load test dataset");
        draft = await response.json();
      }
      draft.base_rates = draft.base_rates || {};
      draft.base_rate_periods = Array.isArray(draft.base_rate_periods) ? draft.base_rate_periods : [];
      draft.schedules = draft.schedules || {};
      const storedAgreements = readTestValue(TEST_AGREEMENT_DRAFT_KEY, null) || readTestValue(TEST_AGREEMENT_KEY, []);
      agreements = (storedAgreements.length ? storedAgreements : [defaultTestAgreement()]).map((item) => ({
        ...item, customer_name: item.customer_name || item.customer || "Test customer", customer: item.customer || item.customer_name || "Test customer",
        draft_rates: item.draft_rates || item.rates || {}, published_rates: item.published_rates || item.rates || {}, rates: item.rates || item.draft_rates || {}
      }));
      history = readTestValue("sitc-jiaxiang-test-history-v12", []);
      bookings = readTestValue("sitc-jiaxiang-test-bookings-v12", []);
      published = { version: "TEST", published_at: null };
      $("setupBanner").classList.add("hidden");
      $("loginView").classList.add("hidden");
      $("adminView").classList.remove("hidden");
      renderAll();
      $("logoutButton").hidden = true;
      showTab(location.hash === "#rates" ? "rates" : "settings");
    } catch (error) {
      $("adminView").classList.remove("hidden");
      toast(error.message);
    }
  }

  const cloudQueries = {
    snapshots: () => client.from("dataset_snapshots").select("*").order("created_at", { ascending: false }).limit(20),
    agreements: () => client.from("customer_agreements").select("*").order("customer_name"),
    agreement: (id) => client.from("customer_agreements").select("*").eq("id", id).maybeSingle(),
    history: () => client.from("audit_logs").select("*").order("created_at", { ascending: false }).limit(100),
    bookings: () => client.from("booking_requests").select("*,booking_containers(*)").order("submitted_at", { ascending: false }).limit(500)
  };
  // Only for entering the console. It replaces the draft and redraws every tab, so after a save
  // use the reloads below, which leave edits that are still unsaved in other tabs in place.
  async function loadAll() {
    if (testMode) { await enterTestAdmin(); return; }
    const [snapshotResult, agreementResult, historyResult, bookingResult] = await Promise.all([
      cloudQueries.snapshots(), cloudQueries.agreements(), cloudQueries.history(), cloudQueries.bookings()
    ]);
    const criticalError = snapshotResult.error || agreementResult.error;
    if (criticalError) throw criticalError;
    published = (snapshotResult.data || []).find((item) => item.status === "published") || null;
    const existingDraft = (snapshotResult.data || []).find((item) => item.status === "draft") || null;
    draft = deep(existingDraft?.data || published?.data || {});
    agreements = agreementResult.data || [];
    history = historyResult.data || [];
    bookings = bookingResult.error ? [] : (bookingResult.data || []);
    renderAll();
  }
  async function reloadBookings() {
    const { data, error } = await cloudQueries.bookings();
    if (error) throw error;
    bookings = data || [];
    renderBookings();
    renderStats();
  }
  // These two run after a save has succeeded. If one fails, the figures already shown stay,
  // so a completed save is never reported as an error.
  async function reloadPublished() {
    try {
      const { data, error } = await cloudQueries.snapshots();
      if (!error) published = (data || []).find((item) => item.status === "published") || null;
    } catch {}
    renderStats();
  }
  async function reloadHistory() {
    try {
      const { data, error } = await cloudQueries.history();
      if (!error) history = data || [];
    } catch {}
    renderHistory();
  }

  function renderStats() {
    const scheduleList = Object.values(draft?.schedules || {}).flat();
    const newBookings = bookings.filter((item) => item.status === "new").length;
    $("stats").innerHTML = [
      ["已发布版本", published?.version || "—"],
      ["目的港", destinationKeys().length],
      ["船期方案", scheduleList.length],
      ["客户协议", agreements.length],
      ["新订舱", newBookings]
    ].map(([label, value]) => `<div class="stat"><small>${label}</small><strong>${value}</strong></div>`).join("");
    $("workspaceStatus").textContent = testMode
      ? "本地预览 · 草稿保存在当前浏览器"
      : `${user?.email || ""} · ${published?.published_at ? "已发布 " + formatDate(published.published_at) : "尚未发布"}`;
  }
  // Redraws every tab from the loaded data, discarding what is typed but not yet collected.
  // Only for entering the console.
  function renderAll() {
    renderStats();
    ratesEditor.refresh();
    renderAgreements();
    renderAgreementPeriods();
    renderSchedules();
    renderBookings();
    renderHistory();
  }

  function renderAgreements() {
    $("agreementList").innerHTML = agreements.map(agreementCard).join("") || "<p>还没有客户协议。</p>";
  }
  // Adding or saving one agreement redraws only its own card. The other cards may hold unsaved edits.
  function appendAgreementCard(index) {
    const list = $("agreementList");
    if (!index) list.replaceChildren();
    list.insertAdjacentHTML("beforeend", agreementCard(agreements[index], index));
    const card = list.lastElementChild;
    renderAgreementPeriods([card]);
    renderStats();
    return card;
  }
  function replaceAgreementCard(index) {
    const current = document.querySelector(`.agreement-card[data-index="${index}"]`);
    const focused = current.contains(document.activeElement) ? document.activeElement : null;
    const button = ["data-save-agreement", "data-publish-agreement"].find((name) => focused?.hasAttribute(name));
    const lanesOpen = current.querySelector(".agreement-lanes")?.open;
    current.outerHTML = agreementCard(agreements[index], index);
    const card = document.querySelector(`.agreement-card[data-index="${index}"]`);
    renderAgreementPeriods([card]);
    if (lanesOpen) card.querySelector(".agreement-lanes")?.setAttribute("open", "");
    if (button) card.querySelector(`[${button}]`).focus({ preventScroll: true });
  }
  function agreementCard(agreement, index) {
    const rates = agreement.draft_rates || {};
    return `<article class="agreement-card" data-index="${index}">
      <div class="agreement-grid">
        <label>客户<input data-a="customer_name" value="${esc(agreement.customer_name)}"></label>
        <label>协议号<input data-a="code" value="${esc(agreement.code)}"></label>
        <label>生效日期<input data-a="valid_from" type="date" value="${agreement.valid_from || ""}"></label>
        <label>失效日期<input data-a="valid_to" type="date" value="${agreement.valid_to || ""}"></label>
        <fieldset class="agreement-status">
          <legend>状态</legend>
          <label><input type="radio" name="active-${index}" data-a="active" value="true" ${agreement.active ? "checked" : ""}>启用</label>
          <label><input type="radio" name="active-${index}" data-a="active" value="false" ${!agreement.active ? "checked" : ""}>停用</label>
        </fieldset>
      </div>
      <div class="matrix table-scroll"><table aria-label="各目的港协议价"><thead><tr><th>国家</th><th>目的港</th><th>20GP</th><th>40HC</th></tr></thead><tbody>
        ${destinationKeys().map((destination) => `<tr data-rate="${destination}"><td>${esc(groupFor(destination)?.zh || "")}</td><td>${esc(portName(destination))}</td><td><input aria-label="${esc(portName(destination))} 20GP" data-r="rate20" type="number" value="${rates[destination]?.rate20 ?? ""}"></td><td><input aria-label="${esc(portName(destination))} 40HC" data-r="rate40" type="number" value="${rates[destination]?.rate40 ?? ""}"></td></tr>`).join("")}
      </tbody></table></div>
      ${SitcAgreementImport.matrix(rates.__lanes, esc)}
      <div class="actions"><button class="secondary" data-save-agreement="${index}">保存协议草稿</button><button class="primary" data-publish-agreement="${index}">发布协议价</button></div>
      <p>最后更新：${formatDate(agreement.updated_at)} · 最后发布：${formatDate(agreement.published_at)}</p>
    </article>`;
  }
  function renderAgreementPeriods(cards = document.querySelectorAll(".agreement-card")) {
    cards.forEach((card) => {
      const index = Number(card.dataset.index);
      const rates = agreements[index]?.draft_rates || {};
      const periods = Array.isArray(rates.__periods) ? rates.__periods : [];
      const options = destinationKeys().map((destination) => `<option value="${esc(destination)}">${esc(portName(destination))}</option>`).join("");
      const box = document.createElement("section");
      box.className = "agreement-periods";
      box.innerHTML = `<div class="agreement-period-head">
        <strong>协议价格期（按开船日生效）</strong>
        <button class="secondary small" type="button" data-add-agreement-period="${index}">新增价格期</button>
      </div>
      <div class="table-scroll">
        <table aria-label="协议价格期">
          <thead><tr><th>目的港</th><th>生效日期</th><th>失效日期</th><th>20GP</th><th>40HC</th><th>操作</th></tr></thead>
          <tbody>${periods.map((period, periodIndex) => `<tr data-agreement-period="${periodIndex}">
            <td><select data-ap="destination" aria-label="目的港">${options}</select></td>
            <td><input data-ap="valid_from" aria-label="生效日期" type="date" value="${esc(period.valid_from || "")}"></td>
            <td><input data-ap="valid_to" aria-label="失效日期" type="date" value="${esc(period.valid_to || "")}"></td>
            <td><input data-ap="rate20" aria-label="20GP" type="number" min="0" value="${period.rate20 ?? ""}"></td>
            <td><input data-ap="rate40" aria-label="40HC" type="number" min="0" value="${period.rate40 ?? ""}"></td>
            <td><button class="danger small" type="button" data-remove-agreement-period="${index}:${periodIndex}">删除</button></td>
          </tr>`).join("") || '<tr><td colspan="6" class="table-empty"><span>暂无价格期</span></td></tr>'}</tbody>
        </table>
      </div>`;
      const current = card.querySelector(".agreement-periods");
      if (current) current.replaceWith(box);
      else card.querySelector(".actions")?.before(box);
      periods.forEach((period, periodIndex) => {
        const select = box.querySelector(`[data-agreement-period="${periodIndex}"] [data-ap="destination"]`);
        if (select) select.value = period.destination || destinationKeys()[0] || "";
      });
    });
  }
  function agreementFromCard(index) {
    const card = document.querySelector(`.agreement-card[data-index="${index}"]`);
    const base = agreements[index];
    const value = (field) => card.querySelector(`[data-a="${field}"]`).value;
    const rates = { ...base.draft_rates };
    const lanes = SitcAgreementImport.read(card, rates.__lanes);
    if (lanes) rates.__lanes = lanes;
    card.querySelectorAll("tr[data-rate]").forEach((row) => {
      const rate20 = row.querySelector('[data-r="rate20"]').value;
      const rate40 = row.querySelector('[data-r="rate40"]').value;
      if (rate20 || rate40) rates[row.dataset.rate] = { ...rates[row.dataset.rate], rate20: rate20 ? Number(rate20) : null, rate40: rate40 ? Number(rate40) : null };
      else if (rates[row.dataset.rate]?.rate20 != null || rates[row.dataset.rate]?.rate40 != null) delete rates[row.dataset.rate];
    });
    const periodAmount = (row, field) => {
      const amount = row.querySelector(`[data-ap="${field}"]`).valueAsNumber;
      return Number.isFinite(amount) ? amount : null;
    };
    const periods = [...card.querySelectorAll("tr[data-agreement-period]")].map((row) => ({
      destination: row.querySelector('[data-ap="destination"]').value,
      valid_from: row.querySelector('[data-ap="valid_from"]').value || null,
      valid_to: row.querySelector('[data-ap="valid_to"]').value || null,
      rate20: periodAmount(row, "rate20"),
      rate40: periodAmount(row, "rate40")
    })).filter((period) => period.destination && period.valid_from);
    if (periods.length) rates.__periods = periods;
    else delete rates.__periods;
    return {
      id: base.id || null, code: value("code").trim().toUpperCase(), customer_name: value("customer_name").trim(),
      active: card.querySelector('[data-a="active"]:checked').value === "true", valid_from: value("valid_from") || null, valid_to: value("valid_to") || null, rates
    };
  }
  async function saveAgreement(index, publishAgreement = false) {
    try {
      if (!SitcAgreementImport.validate(document.querySelector(`.agreement-card[data-index="${index}"]`))) return;
      const agreement = agreementFromCard(index);
      if (testMode) {
        agreements[index] = {
          ...agreements[index], ...agreement, id: agreement.id || agreements[index]?.id || `test-agreement-${Date.now()}`,
          customer: agreement.customer_name, customer_name: agreement.customer_name,
          draft_rates: deep(agreement.rates), published_rates: publishAgreement ? deep(agreement.rates) : (agreements[index]?.published_rates || {})
        };
        persistTestAgreement(agreements[index], publishAgreement);
        toast(publishAgreement ? "协议价格已发布到本机测试数据" : "协议草稿已保存");
        replaceAgreementCard(index);
        return;
      }
      const { data, error } = await client.rpc("save_agreement_draft", {
        p_id: agreement.id, p_code: agreement.code, p_customer_name: agreement.customer_name,
        p_active: agreement.active, p_valid_from: agreement.valid_from, p_valid_to: agreement.valid_to, p_rates: agreement.rates
      });
      if (error) throw error;
      if (publishAgreement) {
        const { error: publishError } = await client.rpc("publish_agreement", { p_id: data });
        if (publishError) throw publishError;
      }
      toast(publishAgreement ? "协议价已发布" : "协议草稿已保存");
      // Read back the saved row for its id and timestamps. If it cannot be read, show what was submitted.
      const id = data || agreement.id;
      let saved = null;
      try { saved = (await cloudQueries.agreement(id)).data; } catch {}
      agreements[index] = saved || { ...agreements[index], ...agreement, id, draft_rates: agreement.rates };
      replaceAgreementCard(index);
      await reloadHistory();
    } catch (error) { toast(error.message); }
  }

  // The schedule editor shows one page of destinations at a time (about 30 schedules), so opening and editing it
  // lays out a page rather than every schedule. A destination's schedules always stay together on one page.
  const SCHEDULE_PAGE_SIZE = 30;
  let schedulePage = 0;
  function schedulePages() {
    const pages = [];
    let current = [], count = 0;
    for (const destination of destinationKeys()) {
      const size = Math.max(1, (draft.schedules[destination] || []).length);
      if (current.length && count + size > SCHEDULE_PAGE_SIZE) { pages.push(current); current = []; count = 0; }
      current.push(destination); count += size;
    }
    if (current.length) pages.push(current);
    return pages.length ? pages : [[]];
  }
  function schedulePager(pages, place) {
    const total = destinationKeys().reduce((sum, destination) => sum + (draft.schedules[destination] || []).length, 0);
    const options = pages.map((page, index) => {
      const count = page.reduce((sum, destination) => sum + (draft.schedules[destination] || []).length, 0);
      const range = page.length ? [portName(page[0]), page.length > 1 ? portName(page.at(-1)) : ""].filter(Boolean).join(" – ") : "—";
      return `<option value="${index}"${index === schedulePage ? " selected" : ""}>第 ${index + 1} 页 · ${esc(range)} · ${count} 个方案</option>`;
    }).join("");
    return `<nav class="schedule-pager" aria-label="船期分页${place === "bottom" ? "（底部）" : ""}">
      <button type="button" class="secondary small" data-schedule-page="prev"${schedulePage === 0 ? " disabled" : ""}>‹ 上一页</button>
      <label><span class="schedule-pager-label">跳到</span><select data-schedule-jump aria-label="选择船期页">${options}</select></label>
      <button type="button" class="secondary small" data-schedule-page="next"${schedulePage >= pages.length - 1 ? " disabled" : ""}>下一页 ›</button>
      ${place === "top" ? `<span class="schedule-pager-total">共 ${total} 个方案 · ${destinationKeys().length} 个目的港 · ${pages.length} 页</span>` : ""}
    </nav>`;
  }
  function renderSchedules({ destination, animate = false } = {}) {
    const pages = schedulePages();
    if (destination) { const found = pages.findIndex((page) => page.includes(destination)); if (found >= 0) schedulePage = found; }
    schedulePage = Math.min(Math.max(0, schedulePage), pages.length - 1);
    const editor = $("scheduleEditor");
    editor.innerHTML = schedulePager(pages, "top") + `<div class="schedule-page">${pages[schedulePage].map((key) => {
      const schedules = draft.schedules[key] || [];
      return `<section class="schedule-group" data-destination="${key}"><h3>${esc(portName(key))}<button class="secondary small" data-add-to="${key}">＋ 新方案</button></h3>${schedules.map((schedule, index) => scheduleCard(key, schedule, index)).join("") || "<p>暂无船期。</p>"}</section>`;
    }).join("")}</div>` + (pages.length > 1 ? schedulePager(pages, "bottom") : "");
    if (animate) editor.querySelector(".schedule-page").classList.add("is-entering");
  }
  function showSchedulePage(page) {
    collectSchedules();
    schedulePage = page;
    renderSchedules({ animate: true });
    $("scheduleEditor").closest(".panel").scrollIntoView({ block: "start" });
    $("scheduleEditor").querySelector(".schedule-pager select")?.focus({ preventScroll: true });
  }
  function addDraftSchedule(destination) {
    if (!destination) return;
    const origin = draft.origin || "Shanghai";
    const prefix = draft.ports[origin]?.code?.slice(2) || "SHA";
    draft.schedules[destination] ||= [];
    draft.schedules[destination].push({ id: `${prefix}-${Date.now()}-${draft.schedules[destination].length}`, origin, destination, days: 1, transfers: 0, etd: "", eta: "", legs: [] });
    renderSchedules({ destination });
  }
  function scheduleCard(destination, schedule, index) {
    const legs = schedule.legs || [];
    const columns = [
      ["from", "起点"], ["to", "终点"], ["vessel", "船名"], ["voyage", "航次"], ["service", "航线"],
      ["depart", "离港时间"], ["arrive", "抵港时间"], ["duration", "航程"], ["terminalTo", "目的码头"]
    ];
    return `<article class="schedule-card-admin" data-dest="${destination}" data-index="${index}">
      <div class="schedule-fields">
        <label>方案 ID<input data-s="id" value="${esc(schedule.id)}"></label>
        <label>开船日 ETD<input data-s="etd" value="${esc(schedule.etd)}"></label>
        <label>到港日 ETA<input data-s="eta" value="${esc(schedule.eta)}"></label>
        <label>天数<input data-s="days" type="number" value="${schedule.days}"></label>
        <label>中转次数<input data-s="transfers" type="number" value="${schedule.transfers}"></label>
      </div>
      <div class="legs table-scroll">
        <table aria-label="${esc(portName(destination))}船段">
          <thead><tr>${columns.map(([, label]) => `<th scope="col">${label}</th>`).join("")}<th scope="col">操作</th></tr></thead>
          <tbody>${legs.map((leg, legIndex) => `<tr class="leg-row" data-leg="${legIndex}">
            ${columns.map(([field, label]) => `<td><input data-l="${field}" aria-label="第 ${legIndex + 1} 段${label}" value="${esc(leg[field])}"></td>`).join("")}
            <td><button class="danger small" data-delete-leg="${legIndex}" aria-label="删除第 ${legIndex + 1} 个船段">移除</button></td>
          </tr>`).join("") || '<tr><td class="table-empty" colspan="10"><span>暂无船段</span></td></tr>'}</tbody>
        </table>
      </div>
      <div class="actions"><button class="secondary small" data-add-leg="${index}">＋ 添加船段</button><button class="danger small" data-delete-schedule="${index}">删除方案</button></div>
    </article>`;
  }
  function collectSchedules() {
    // Only the shown page is in the editor; the other destinations keep their draft schedules.
    const output = { ...draft.schedules };
    document.querySelectorAll(".schedule-group").forEach((group) => {
      const destination = group.dataset.destination;
      const existing = draft.schedules[destination] || [];
      output[destination] = [...group.querySelectorAll(".schedule-card-admin")].map((card) => {
        const get = (field) => card.querySelector(`[data-s="${field}"]`).value.trim();
        const id = get("id");
        const previous = existing.find((schedule) => schedule.id === id);
        const legs = [...card.querySelectorAll(".leg-row")].map((row) => {
          const value = (field) => row.querySelector(`[data-l="${field}"]`).value.trim();
          const from = value("from"), to = value("to"), vessel = value("vessel"), voyage = value("voyage");
          const leg = previous?.legs?.find((entry) => entry.from === from && entry.to === to && entry.vessel === vessel && entry.voyage === voyage && entry.depart === value("depart") && entry.arrive === value("arrive"));
          return { ...leg, from, to, vessel, voyage, service: value("service"), depart: value("depart"), arrive: value("arrive"), duration: value("duration"), terminalTo: value("terminalTo") };
        });
        return { ...previous, id, origin: draft.origin || "Shanghai", destination, days: Number(get("days")), transfers: Number(get("transfers")), etd: get("etd"), eta: get("eta"), legs };
      });
    });
    draft.schedules = output;
  }

  function bookingContainerSummary(booking) {
    return (booking.booking_containers || []).map((item) => `${item.container_type} × ${item.quantity}`).join(" / ") || "—";
  }
  function filteredBookings() {
    const status = $("bookingStatusFilter")?.value || "all";
    return status === "all" ? bookings : bookings.filter((item) => item.status === status);
  }
  const bookingLabels = { new: "新申请", confirmed: "已确认", rejected: "已拒绝", completed: "已完成" };
  const emailLabels = { sent: "已发送", failed: "发送失败", pending: "待发送", not_configured: "未配置" };
  function renderBookings() {
    const rows = filteredBookings();
    $("bookingsBody").innerHTML = rows.map((booking) => `<tr>
      <td><b>${esc(booking.temporary_bl_no || "—")}</b></td><td><b>${esc(booking.booking_no)}</b></td><td>${formatDate(booking.submitted_at)}</td>
      <td>${esc(booking.origin_name)} → ${esc(booking.destination_name)}<br><small>${esc(booking.schedule_id)}</small></td>
      <td>${esc(booking.agreement_customer || "公开表价")}<br><small>${esc(booking.agreement_code || "PUBLIC")}</small></td>
      <td>${esc(bookingContainerSummary(booking))}</td><td>${esc(booking.shipper_name)}</td>
      <td>${esc(booking.contact_name)}<br><small>${esc(booking.contact_email)}</small></td>
      <td class="email-${esc(booking.email_status)}">${esc(emailLabels[booking.email_status] || booking.email_status || "—")}</td>
      <td><span class="booking-state status-${esc(booking.status)}">${esc(bookingLabels[booking.status] || booking.status || "—")}</span></td>
      <td><button class="booking-row-button" data-view-booking="${booking.id}">查看</button></td>
    </tr>`).join("");
    $("bookingsEmpty").hidden = rows.length > 0;
    if (selectedBookingId) {
      const selected = rows.find((item) => item.id === selectedBookingId);
      if (selected) renderBookingDetail(selected);
      else closeBookingDetail();
    }
  }
  function closeBookingDetail() {
    selectedBookingId = null;
    $("bookingDetail").hidden = true;
    $("bookingsBody").querySelector(".is-selected")?.classList.remove("is-selected");
  }
  function renderBookingDetail(booking) {
    selectedBookingId = booking.id;
    $("bookingDetail").hidden = false;
    $("bookingsBody").querySelectorAll("[data-view-booking]").forEach(button => {
      button.closest("tr").classList.toggle("is-selected", button.dataset.viewBooking === booking.id);
    });
    const price = booking.price_snapshot || {};
    const terms = booking.terms_snapshot || {};
    const route = (booking.route_ports || []).map((item) => item.name || item.key).join(" → ");
    const vessels = (booking.vessels || []).map((item) => `${item.vessel || ""} ${item.voyage || ""}`.trim()).join(" → ");
    $("bookingDetail").innerHTML = `<div class="detail-heading"><h3>${esc(booking.temporary_bl_no || booking.booking_no)}</h3><button class="secondary small" id="closeBookingDetail" aria-label="关闭申请详情">收起</button></div><div class="detail-meta">申请号：${esc(booking.booking_no)} · 提交：${formatDate(booking.submitted_at)} · 邮件：${esc(emailLabels[booking.email_status] || booking.email_status || "—")}</div>
      <div class="detail-grid">
        <div class="detail-box"><small>航线</small><b>${esc(route)}</b></div><div class="detail-box"><small>船期</small><b>${esc(booking.schedule_id)}<br>${esc(vessels)}</b></div>
        <div class="detail-box"><small>ETD / ETA</small><b>${esc(booking.etd)}<br>${esc(booking.eta)}</b></div><div class="detail-box"><small>运价</small><b>20GP USD ${price.rate20 ?? "—"}<br>40HC USD ${price.rate40 ?? "—"}</b></div>
        <div class="detail-box"><small>客户 / 协议</small><b>${esc(booking.customer_company_name || booking.agreement_customer || "公开表价")}<br>${esc(booking.agreement_code || "PUBLIC")}</b></div><div class="detail-box"><small>条款</small><b>${esc(terms.includes || "")}<br>FT ${esc(terms.ft || "")}</b></div>
        <div class="detail-box"><small>客户 Reply-To / CC</small><b>${esc(booking.customer_sender_email || booking.contact_email)}<br>${esc((booking.customer_cc_emails || []).join(", ") || "—")}</b></div><div class="detail-box"><small>船司 To / CC</small><b>${esc((booking.admin_to_emails || []).join(", ") || booking.recipient_email || "—")}<br>${esc((booking.admin_cc_emails || []).join(", ") || "—")}</b></div>
      </div>
      <div class="detail-section"><h4>箱型箱量</h4>${(booking.booking_containers || []).map((item) => `<span class="container-chip">${esc(item.container_type)} × ${item.quantity} · USD ${Number(item.line_amount || 0).toLocaleString()}</span>`).join("")}</div>
      <div class="detail-section"><h4>货物资料</h4><p><b>发货人：</b>${esc(booking.shipper_name)}<br><b>品名：</b>${esc(booking.cargo_name)}<br><b>HS：</b>${esc(booking.hs_code)}<br><b>总毛重：</b>${booking.gross_weight} ${esc(booking.weight_unit)}</p></div>
      <div class="detail-section"><h4>联系人</h4><p>${esc(booking.contact_name)} · ${esc(booking.contact_phone)}<br>${esc(booking.contact_email)}</p></div>
      <div class="detail-section"><h4>备注</h4><p>${esc(booking.remarks || "—")}</p></div>
      <div class="booking-status-editor"><label>处理状态<select id="detailBookingStatus"><option value="new" ${booking.status === "new" ? "selected" : ""}>新申请</option><option value="confirmed" ${booking.status === "confirmed" ? "selected" : ""}>已确认</option><option value="rejected" ${booking.status === "rejected" ? "selected" : ""}>已拒绝</option><option value="completed" ${booking.status === "completed" ? "selected" : ""}>已完成</option></select></label><label>处理备注<textarea id="detailBookingNotes">${esc(booking.status_notes || "")}</textarea></label><button class="primary" data-update-booking="${booking.id}">保存处理状态</button></div>`;
  }
  async function updateBookingStatus(id) {
    try {
      const status = $("detailBookingStatus").value;
      const notes = $("detailBookingNotes").value.trim();
      if (testMode) {
        bookings = bookings.map((item) => item.id === id ? { ...item, status, status_notes: notes, updated_at: new Date().toISOString() } : item);
        localStorage.setItem("sitc-jiaxiang-test-bookings-v12", JSON.stringify(bookings));
        toast("订舱状态已更新");
        renderBookings();
        renderStats();
        return;
      }
      const { error } = await client.from("booking_requests").update({ status, status_notes: notes, updated_by: user.id, updated_at: new Date().toISOString() }).eq("id", id);
      if (error) throw error;
      await client.from("audit_logs").insert({ actor_id: user.id, actor_email: user.email, action: "update_status", entity_type: "booking", entity_id: id, notes: `${status}: ${notes}` });
      toast("订舱状态已更新");
      // The status is saved. If the list cannot be reloaded now, it updates on the next refresh.
      await Promise.all([reloadBookings().catch(() => {}), reloadHistory()]);
    } catch (error) { toast(error.message); }
  }
  function csvCell(value) { const text = String(value ?? ""); return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text; }
  function exportBookingsCsv() {
    const header = ["Temporary B/L","Booking No","Submitted","Status","Email Status","Origin","Destination","Schedule ID","ETD","ETA","Customer","Customer Code","Agreement","Containers","Shipper","Commodity","HS Code","Gross Weight","Contact","Phone","Contact Email","Customer Reply-To","Customer CC","Carrier To","Carrier CC","Remarks"];
    const lines = filteredBookings().map((booking) => [booking.temporary_bl_no||"",booking.booking_no,booking.submitted_at,booking.status,booking.email_status,booking.origin_name,booking.destination_name,booking.schedule_id,booking.etd,booking.eta,booking.customer_company_name||booking.agreement_customer||"PUBLIC",booking.customer_code||"",booking.agreement_code||"PUBLIC",bookingContainerSummary(booking),booking.shipper_name,booking.cargo_name,booking.hs_code,`${booking.gross_weight} ${booking.weight_unit}`,booking.contact_name,booking.contact_phone,booking.contact_email,booking.customer_sender_email||"",(booking.customer_cc_emails||[]).join(";"),(booking.admin_to_emails||[]).join(";"),(booking.admin_cc_emails||[]).join(";"),booking.remarks||""]);
    const csv = "\ufeff" + [header, ...lines].map((row) => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a"); link.href = url; link.download = `SITC_One_Bookings_${new Date().toISOString().slice(0,10)}.csv`; link.click(); URL.revokeObjectURL(url);
  }

  function renderHistory() {
    $("historyBody").innerHTML = history.map(item => `<tr>
      <td>${formatDate(item.created_at)}</td><td>${esc(item.actor_email || "—")}</td>
      <td>${esc(item.action)}</td><td>${esc(item.entity_type)}</td><td>${esc(item.notes || "—")}</td>
    </tr>`).join("");
    $("historyEmpty").hidden = history.length > 0;
  }
  async function saveDraft() {
    try {
      collectSchedules();
      const notes = $("publishNotes").value.trim();
      if (testMode) {
        localStorage.setItem(TEST_DRAFT_KEY, JSON.stringify(draft));
        history.unshift({ created_at: new Date().toISOString(), actor_email: user.email, action: "save_draft", entity_type: "dataset", notes: notes || "Test draft saved" });
        localStorage.setItem("sitc-jiaxiang-test-history-v12", JSON.stringify(history.slice(0, 100)));
        msg("publishMessage", "测试草稿已保存到本机。", "ok");
        ratesEditor.status("草稿已保存在本机，发布后订舱前台才能读取。");
        toast("草稿已保存");
        renderHistory();
        return;
      }
      const { error } = await client.rpc("save_dataset_draft", { p_data: draft, p_notes: notes });
      if (error) throw error;
      msg("publishMessage", "草稿已保存，客户前台尚未改变。", "ok"); toast("草稿已保存");
      ratesEditor.status("草稿已保存，发布后订舱前台才能读取。");
      // Keep the draft just saved. Reloading it would also redraw the agreement cards and booking details.
      renderStats();
      await reloadHistory();
    } catch (error) { msg("publishMessage", error.message, "error"); ratesEditor.status(error.message, true); }
  }
  async function publish() {
    try {
      collectSchedules();
      const notes = $("publishNotes").value.trim();
      if (testMode) {
        localStorage.setItem(TEST_DRAFT_KEY, JSON.stringify(draft));
        localStorage.setItem(TEST_DATASET_KEY, JSON.stringify(draft));
        history.unshift({ created_at: new Date().toISOString(), actor_email: user.email, action: "publish_test", entity_type: "dataset", notes: notes || "Test data published on this device" });
        localStorage.setItem("sitc-jiaxiang-test-history-v12", JSON.stringify(history.slice(0, 100)));
        msg("publishMessage", "测试数据已发布到本机首页；刷新前台即可读取。", "ok");
        ratesEditor.status("已发布到本机测试前台，刷新订舱页面即可读取。");
        toast("测试数据已发布");
        renderHistory();
        return;
      }
      const { error } = await client.rpc("publish_dataset", { p_data: draft, p_notes: notes });
      if (error) throw error;
      msg("publishMessage", "已发布，客户刷新后会读取最新数据。", "ok"); toast("发布成功");
      ratesEditor.status("已发布，客户刷新后即可读取最新价格。");
      await Promise.all([reloadPublished(), reloadHistory()]);
    } catch (error) { msg("publishMessage", error.message, "error"); ratesEditor.status(error.message, true); }
  }

  function showTab(tab) {
    if (tab !== "settings" && ilogSession) $("tab-settings").dispatchEvent(new Event("ilog-hide"));
    document.querySelectorAll("#tabs [role=tab]").forEach(button => {
      const selected = button.dataset.tab === tab;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    document.querySelectorAll(".tab").forEach(section => {
      const active = section.id === `tab-${tab}`;
      section.classList.toggle("active", active);
      section.inert = !active;
    });
    if (tab !== "settings" || !user) return;
    if (ilogSession) {
      $("tab-settings").dispatchEvent(new Event("ilog-show"));
      return;
    }

    const session = new AbortController();
    ilogSession = session;
    import("./admin-ilog.js?v=20").then(({ mountIlogSettings }) => {
      if (!session.signal.aborted) mountIlogSettings({ client, userId: user.id, signal: session.signal });
    }).catch(() => {
      if (session.signal.aborted) return;
      ilogSession = null;
      msg("ilog-gate-note", "无法载入 iLog 配置，请重新打开系统设置。", "error");
    });
  }

  $("tabs").addEventListener("keydown", event => {
    const tabs = [...$("tabs").querySelectorAll("[role=tab]")];
    const current = tabs.indexOf(event.target);
    if (current < 0) return;
    const next = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const button = tabs[(next + tabs.length) % tabs.length];
    button.focus({ preventScroll: true });
    button.click();
  });

  document.addEventListener("click", async (event) => {
    const tab = event.target.closest("[data-tab]");
    if (tab) {
      showTab(tab.dataset.tab);
      if (!tab.closest("#tabs")) $("nav-" + tab.dataset.tab).focus({ preventScroll: true });
      if ($("tabs").getBoundingClientRect().top <= 0) window.scrollTo({ top: 0 });
      return;
    }
    if (event.target.dataset.saveAgreement !== undefined) await saveAgreement(Number(event.target.dataset.saveAgreement), false);
    if (event.target.dataset.publishAgreement !== undefined) await saveAgreement(Number(event.target.dataset.publishAgreement), true);
    if (event.target.dataset.addAgreementPeriod !== undefined) {
      const index = Number(event.target.dataset.addAgreementPeriod);
      const staged = agreementFromCard(index);
      agreements[index].draft_rates = staged.rates;
      const destination = destinationKeys()[0] || "";
      const base = staged.rates[destination] || draft.base_rates[destination] || {};
      agreements[index].draft_rates.__periods = Array.isArray(agreements[index].draft_rates.__periods) ? agreements[index].draft_rates.__periods : [];
      agreements[index].draft_rates.__periods.push({ destination, valid_from: new Date().toISOString().slice(0, 10), valid_to: null, rate20: base.rate20 ?? null, rate40: base.rate40 ?? null });
      renderAgreementPeriods([event.target.closest(".agreement-card")]); return;
    }
    if (event.target.dataset.removeAgreementPeriod !== undefined) {
      const [agreementIndex, periodIndex] = event.target.dataset.removeAgreementPeriod.split(":").map(Number);
      const staged = agreementFromCard(agreementIndex);
      agreements[agreementIndex].draft_rates = staged.rates;
      agreements[agreementIndex].draft_rates.__periods.splice(periodIndex, 1);
      renderAgreementPeriods([event.target.closest(".agreement-card")]); return;
    }
    if (event.target.dataset.addTo) {
      collectSchedules();
      addDraftSchedule(event.target.dataset.addTo);
    }
    if (event.target.dataset.deleteSchedule !== undefined) {
      const card = event.target.closest(".schedule-card-admin");
      collectSchedules(); draft.schedules[card.dataset.dest].splice(Number(card.dataset.index), 1); renderSchedules();
    }
    const pageStep = event.target.closest("[data-schedule-page]")?.dataset.schedulePage;
    if (pageStep) showSchedulePage(schedulePage + (pageStep === "next" ? 1 : -1));
    if (event.target.dataset.addLeg !== undefined) {
      collectSchedules();
      const card = event.target.closest(".schedule-card-admin");
      const destination = card.dataset.dest; const index = Number(card.dataset.index);
      const schedule = draft.schedules[destination][index];
      schedule.legs.push({ from: schedule.origin, to: destination, vessel: "", voyage: "", service: "", depart: "", arrive: "", duration: "", terminalTo: draft.ports[destination]?.terminal || "" });
      renderSchedules();
    }
    if (event.target.dataset.deleteLeg !== undefined) {
      const card = event.target.closest(".schedule-card-admin");
      const destination = card.dataset.dest; const index = Number(card.dataset.index); const legIndex = Number(event.target.dataset.deleteLeg);
      collectSchedules(); draft.schedules[destination][index].legs.splice(legIndex, 1); renderSchedules();
    }
    if (event.target.dataset.viewBooking) {
      const booking = bookings.find(item => item.id === event.target.dataset.viewBooking);
      if (booking) {
        renderBookingDetail(booking);
        $("closeBookingDetail").focus({ preventScroll: true });
        $("bookingDetail").scrollIntoView({ block: "nearest" });
      }
    }
    if (event.target.id === "closeBookingDetail") {
      const trigger = $("bookingsBody").querySelector(".is-selected [data-view-booking]");
      closeBookingDetail();
      trigger?.focus();
    }
    if (event.target.dataset.updateBooking) await updateBookingStatus(event.target.dataset.updateBooking);
  });

  $("loginForm").addEventListener("submit", async (event) => {
    event.preventDefault(); msg("loginMessage", "登录中…");
    const { data, error } = await client.auth.signInWithPassword({ email: $("loginEmail").value.trim(), password: $("loginPassword").value });
    if (error) msg("loginMessage", error.message, "error"); else { user = data.user; await enterAdmin(); }
  });
  $("logoutButton").onclick = async () => {
    ilogSession?.abort();
    ilogSession = null;
    await import("./ilog-connection-fields.js").then(module => module.clearIlogLogin(client)).catch(() => {});
    await client.auth.signOut();
  };
  $("openFrontend").onclick = () => { try{ location.href = new URL("./index.html", location.href).href; }catch{ location.href = "./index.html"; } };
  $("saveDraftButton").onclick = saveDraft;
  $("publishButton").onclick = publish;
  $("addAgreementButton").onclick = () => {
    const rates = {}; destinationKeys().forEach((destination) => { const rate=draft.base_rates[destination]; if(rate)rates[destination]={rate20:rate.rate20,rate40:rate.rate40}; });
    const index = agreements.push({ id: null, code: "NEW-CUSTOMER", customer_name: "New Customer", active: true, valid_from: null, valid_to: null, draft_rates: rates, published_rates: {} }) - 1;
    appendAgreementCard(index);
  };
  $("addScheduleButton").onclick = () => {
    collectSchedules();
    addDraftSchedule(destinationKeys()[0]);
  };
  $("scheduleEditor").addEventListener("change", (event) => {
    if (event.target.matches("[data-schedule-jump]")) showSchedulePage(Number(event.target.value));
  });
  $("bookingStatusFilter").onchange = renderBookings;
  $("refreshBookingsButton").onclick = async () => {
    if (testMode) {
      bookings = readTestValue("sitc-jiaxiang-test-bookings-v12", []);
      renderBookings();
      renderStats();
      return;
    }
    try { await reloadBookings(); } catch (error) { toast(error.message); }
  };
  $("exportBookingsButton").onclick = exportBookingsCsv;

  const ratesEditor = window.SitcAdminRates.mount({
    getDraft: () => draft, esc, toast, saveDraft, publish, testMode
  });
  const getAccessToken = async () => testMode ? "" : (await client.auth.getSession()).data.session?.access_token;
  SitcAgreementImport.mount({
    esc, getAccessToken,
    onApply(code, merge) {
      let card = [...document.querySelectorAll(".agreement-card")].find(node =>
        node.querySelector('[data-a="code"]').value.trim().toUpperCase() === code);
      if (!card) {
        card = appendAgreementCard(agreements.push({ id: null, code, customer_name: "", active: true, draft_rates: {}, published_rates: {} }) - 1);
      }
      if (!SitcAgreementImport.validate(card)) return "请先核对该协议中已有的多起运港价格。";
      const draftRates = agreements[Number(card.dataset.index)].draft_rates ||= {};
      draftRates.__lanes = merge(SitcAgreementImport.read(card, draftRates.__lanes));
      card.querySelector(".agreement-lanes")?.remove();
      card.querySelector(".actions").insertAdjacentHTML("beforebegin", SitcAgreementImport.matrix(draftRates.__lanes, esc));
      card.querySelector(".agreement-lanes").open = true;
      requestAnimationFrame(() => card.scrollIntoView({ block: "start" }));
      toast("协议卖价已填入，请核对客户、有效期及条款后保存草稿。");
    }
  });
  window.SitcRateImport?.mount({
    host: $("rateImportHost"), getDraft: () => draft,
    getAccessToken,
    onChange: () => { ratesEditor.refresh(); ratesEditor.changed(); }
  });
  boot();
})();
