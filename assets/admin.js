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
  const TEST_DRAFT_KEY = "sitc-jiaxiang-test-dataset-draft-v12";
  const TEST_AGREEMENT_DRAFT_KEY = "sitc-jiaxiang-test-agreements-draft-v12";

  let client = null;
  let user = null;
  let published = null;
  let draft = null;
  // The cloud version that the draft on this page builds on.
  let version = null;
  let agreements = [];
  let history = [];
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
  async function bundledDataset() {
    const response = await fetch("./data/fallback-public.json?v=shanghai-1", { cache: "no-cache" });
    if (!response.ok) throw new Error("无法载入站内船期和运价，请刷新页面。");
    return response.json();
  }
  async function enterTestAdmin() {
    user = { id: "test-admin", email: "test@sitc-jiaxiang.local" };
    try {
      draft = readTestValue(TEST_DRAFT_KEY, null) || SitcTestData.dataset();
      if (draft?.origin !== "Shanghai") draft = await bundledDataset();
      draft.base_rates = draft.base_rates || {};
      draft.base_rate_periods = Array.isArray(draft.base_rate_periods) ? draft.base_rate_periods : [];
      draft.schedules = draft.schedules || {};
      const storedAgreements = readTestValue(TEST_AGREEMENT_DRAFT_KEY, null) || SitcTestData.agreements();
      agreements = (storedAgreements.length ? storedAgreements : [defaultTestAgreement()]).map((item) => ({
        ...item, customer_name: item.customer_name || item.customer || "Test customer", customer: item.customer || item.customer_name || "Test customer",
        draft_rates: item.draft_rates || item.rates || {}, published_rates: item.published_rates || item.rates || {}, rates: item.rates || item.draft_rates || {}
      }));
      history = readTestValue("sitc-jiaxiang-test-history-v12", []);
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
    snapshots: () => client.from("dataset_snapshots").select("*").neq("status", "archived"),
    agreements: () => client.from("customer_agreements").select("*").order("customer_name"),
    history: () => client.from("audit_logs").select("*").order("created_at", { ascending: false }).limit(100)
  };
  // Only for entering the console. It replaces the draft and redraws every tab, so after a save
  // use reloadHistory, which leaves edits that are still unsaved in other tabs in place.
  async function loadAll() {
    if (testMode) { await enterTestAdmin(); return; }
    const [snapshotResult, agreementResult, historyResult] = await Promise.all([
      cloudQueries.snapshots(), cloudQueries.agreements(), cloudQueries.history()
    ]);
    const criticalError = snapshotResult.error || agreementResult.error;
    if (criticalError) throw criticalError;
    const current = snapshotResult.data || [];
    published = current.find((item) => item.status === "published") || null;
    const source = current.find((item) => item.status === "draft") || published;
    version = source?.version ?? null;
    // A new cloud project is empty. It starts with the schedules and rates that come with the site.
    draft = source ? deep(source.data) : await bundledDataset();
    agreements = agreementResult.data || [];
    history = historyResult.data || [];
    renderAll();
  }
  // Saves on top of the version this page has loaded. If someone else has saved since then, the person
  // sees who and when, and decides whether to replace that version.
  async function saveCloud(procedure, args) {
    const { data, error } = await client.rpc(procedure, args);
    if (!error) return data;
    if (error.code !== "PT409") throw error;
    const other = JSON.parse(error.details);
    const note = `${other.by || "其他管理员"} 已于 ${formatDate(other.at)} 保存新版本。`;
    if (!confirm(`${note}用当前页面的内容替换？`)) throw new Error(`尚未保存。${note}刷新页面可查看，当前修改会丢失。`);
    return saveCloud(procedure, { ...args, p_version: other.version });
  }
  // Runs after a save has succeeded. If it fails, the entries already shown stay,
  // so a completed save is never reported as an error.
  async function reloadHistory() {
    try {
      const { data, error } = await cloudQueries.history();
      if (!error) history = data || [];
    } catch {}
    renderHistory();
  }

  function renderStats() {
    const scheduleList = Object.values(draft?.schedules || {}).flat();
    $("stats").innerHTML = [
      ["已发布版本", published?.version || "—"],
      ["目的港", destinationKeys().length],
      ["船期方案", scheduleList.length],
      ["客户协议", agreements.length]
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
    schedules.render();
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
          draft_rates: deep(agreement.rates), updated_at: new Date().toISOString(),
          ...(publishAgreement ? { published_rates: deep(agreement.rates), published_at: new Date().toISOString() } : {})
        };
        localStorage.setItem(TEST_AGREEMENT_DRAFT_KEY, JSON.stringify(agreements));
        if (publishAgreement) SitcTestData.publishAgreement(agreements[index]);
        toast(publishAgreement ? `协议价已发布到本机测试前台，${SitcTestData.DAYS} 天后失效` : "协议草稿已保存");
        replaceAgreementCard(index);
        return;
      }
      agreements[index] = await saveCloud("save_agreement", {
        p_id: agreement.id, p_code: agreement.code, p_customer_name: agreement.customer_name,
        p_active: agreement.active, p_valid_from: agreement.valid_from, p_valid_to: agreement.valid_to,
        p_rates: agreement.rates, p_version: agreements[index].version ?? null, p_publish: publishAgreement
      });
      toast(publishAgreement ? "协议价已发布" : "协议草稿已保存");
      replaceAgreementCard(index);
      await reloadHistory();
    } catch (error) { toast(error.message); }
  }

  function renderHistory() {
    $("historyBody").innerHTML = history.map(item => `<tr>
      <td>${formatDate(item.created_at)}</td><td>${esc(item.actor_email || "—")}</td>
      <td>${esc(item.action)}</td><td>${esc(item.entity_type)}</td><td>${esc(item.notes || "—")}</td>
    </tr>`).join("");
    $("historyEmpty").hidden = history.length > 0;
  }
  // Counts the edits to rates and schedules, so one made while a save is running still counts as unsaved.
  let edits = 0, savedEdits = 0;
  function draftChanged() {
    if (edits++ === savedEdits) draftStatus("当前修改尚未保存。保存草稿后可继续编辑，发布后前台生效。");
  }
  // Rates and schedules belong to one draft, so both tabs show its state.
  function draftStatus(message, type = "") {
    msg("publishMessage", message, type);
    ratesEditor.status(message, type === "error");
    schedules.status(message, type === "error");
  }
  const unsaved = () => edits !== savedEdits || Boolean(document.querySelector(".agreement-card[data-unsaved]"));
  function logTest(action, notes) {
    history.unshift({ created_at: new Date().toISOString(), actor_email: user.email, action, entity_type: "dataset", notes });
    localStorage.setItem("sitc-jiaxiang-test-history-v12", JSON.stringify(history.slice(0, 100)));
    renderHistory();
  }
  async function saveDraft() {
    const at = edits;
    try {
      schedules.collect();
      const notes = $("publishNotes").value.trim();
      const open = SitcAdminSchedules.check(draft).length ? "船期中有需要修改的内容，发布前请先处理。" : "";
      if (testMode) {
        localStorage.setItem(TEST_DRAFT_KEY, JSON.stringify(draft));
        logTest("save_draft", notes || "Test draft saved");
        draftStatus("草稿已保存在本机，发布后订舱前台才能读取。" + open, "ok");
      } else {
        version = await saveCloud("save_dataset", { p_data: draft, p_notes: notes, p_version: version, p_publish: false });
        draftStatus("草稿已保存，发布后订舱前台才能读取。" + open, "ok");
        // Keep the draft just saved. Reloading it would also redraw the agreement cards.
        renderStats();
        await reloadHistory();
      }
      savedEdits = at;
      toast("草稿已保存");
    } catch (error) { draftStatus(error.message, "error"); }
  }
  // Every way to publish comes through here, so customers never get a schedule that fails its check.
  function schedulesReady() {
    const open = schedules.review();
    if (!open) return true;
    draftStatus(`有 ${open} 个船期方案需要修改，尚未发布。`, "error");
    showTab("schedules");
    schedules.focusProblem();
    return false;
  }
  function askToPublish() {
    const scope = testMode ? "本机测试前台" : "客户前台";
    if (schedulesReady() && confirm(`将当前运价及船期草稿一并发布到${scope}？`)) publish();
  }
  async function publish() {
    if (!schedulesReady()) return;
    const at = edits;
    try {
      const notes = $("publishNotes").value.trim();
      if (testMode) {
        localStorage.setItem(TEST_DRAFT_KEY, JSON.stringify(draft));
        SitcTestData.publishDataset(draft);
        logTest("publish_test", notes || "Test data published on this device");
        draftStatus(`已发布到本机测试前台，刷新订舱页面即可读取，${SitcTestData.DAYS} 天后失效。`, "ok");
        savedEdits = at;
        toast("测试数据已发布");
        return;
      }
      version = await saveCloud("save_dataset", { p_data: draft, p_notes: notes, p_version: version, p_publish: true });
      published = { version, published_at: new Date().toISOString() };
      draftStatus("已发布，客户刷新后即可读取最新船期和价格。", "ok");
      savedEdits = at;
      toast("发布成功");
      renderStats();
      await reloadHistory();
    } catch (error) { draftStatus(error.message, "error"); }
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
    import("./admin-ilog.js?v=21").then(({ mountIlogSettings }) => {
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
      event.target.closest(".agreement-card").dataset.unsaved = "";
      const staged = agreementFromCard(index);
      agreements[index].draft_rates = staged.rates;
      const destination = destinationKeys()[0] || "";
      const base = staged.rates[destination] || draft.base_rates[destination] || {};
      agreements[index].draft_rates.__periods = Array.isArray(agreements[index].draft_rates.__periods) ? agreements[index].draft_rates.__periods : [];
      agreements[index].draft_rates.__periods.push({ destination, valid_from: SitcRates.chinaDay(), valid_to: null, rate20: base.rate20 ?? null, rate40: base.rate40 ?? null });
      renderAgreementPeriods([event.target.closest(".agreement-card")]); return;
    }
    if (event.target.dataset.removeAgreementPeriod !== undefined) {
      const [agreementIndex, periodIndex] = event.target.dataset.removeAgreementPeriod.split(":").map(Number);
      event.target.closest(".agreement-card").dataset.unsaved = "";
      const staged = agreementFromCard(agreementIndex);
      agreements[agreementIndex].draft_rates = staged.rates;
      agreements[agreementIndex].draft_rates.__periods.splice(periodIndex, 1);
      renderAgreementPeriods([event.target.closest(".agreement-card")]); return;
    }
  });

  $("loginForm").addEventListener("submit", async (event) => {
    event.preventDefault(); msg("loginMessage", "登录中…");
    const { data, error } = await client.auth.signInWithPassword({ email: $("loginEmail").value.trim(), password: $("loginPassword").value });
    if (error) msg("loginMessage", error.message, "error"); else { user = data.user; await enterAdmin(); }
  });
  window.addEventListener("beforeunload", (event) => {
    if (!unsaved()) return;
    event.preventDefault();
    event.returnValue = "";
  });
  $("logoutButton").onclick = async () => {
    if (unsaved() && !confirm("有未保存的修改，退出后会丢失。仍要退出？")) return;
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
  // An agreement card is redrawn when it has been saved, which also clears its mark.
  $("agreementList").addEventListener("input", (event) => { event.target.closest(".agreement-card").dataset.unsaved = ""; });
  const ratesEditor = window.SitcAdminRates.mount({
    getDraft: () => draft, esc, toast, saveDraft, publish: askToPublish, onChange: draftChanged
  });
  const schedules = SitcAdminSchedules.mount({
    editor: $("scheduleEditor"), status: $("schedulesStatus"), addButton: $("addScheduleButton"),
    getDraft: () => draft, esc, onChange: draftChanged
  });
  $("schedulesSave").onclick = saveDraft;
  $("schedulesPublish").onclick = askToPublish;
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
      card.dataset.unsaved = "";
      requestAnimationFrame(() => card.scrollIntoView({ block: "start" }));
      toast("协议卖价已填入，请核对客户、有效期及条款后保存草稿。");
    }
  });
  window.SitcRateImport?.mount({
    host: $("rateImportHost"), getDraft: () => draft,
    getAccessToken,
    onChange: () => { ratesEditor.refresh(); draftChanged(); }
  });
  boot();
})();
