/* SITC JIAXIANG · Admin Console Live Rate & Agreement Sync (V19.1)
 * Injects live server-persisted East Malaysia Market Rates (218 lanes) into admin.html#tab-rates
 * and 5 Customer Agreements (84 lanes, with admin-only floor costs) into admin.html#tab-agreements,
 * keeping 100% of main's Shanghai general/special/OOG/reefer admin tables intact.
 */

const $ = (id) => document.getElementById(id);

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function apiUrl(relPath) {
  const base = String(window.SITC_API_BASE_URL || "").trim().replace(/\/+$/, "");
  const clean = String(relPath || "").replace(/^\.\//, "").replace(/^\/+/, "");
  return base ? `${base}/${clean}` : `./${clean}`;
}

function showToast(msg) {
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(window.__admSyncToast);
  window.__admSyncToast = setTimeout(() => el.classList.remove("show"), 2600);
}

function readDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ""));
    r.onerror = () => reject(new Error("读取文件失败"));
    r.readAsDataURL(file);
  });
}

const syncState = {
  rates: { items: [], origins: [], warnings: [], updated_at: "" },
  agreements: { items: [], agreements: [], warnings: [], updated_at: "" },
  originFilter: "ALL",
  rateSearch: "",
  codeFilter: "ALL",
  agSearch: ""
};

async function fetchStores() {
  const [r1, r2] = await Promise.allSettled([
    fetch(apiUrl("api/rates"), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    fetch(apiUrl("api/agreements"), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))
  ]);
  if (r1.status === "fulfilled" && r1.value?.ok) syncState.rates = r1.value;
  if (r2.status === "fulfilled" && r2.value?.ok) syncState.agreements = r2.value;
}

function renderEastMyRatesSection() {
  const tab = $("tab-rates");
  if (!tab) return;
  let host = $("admEastMyRatesPanel");
  if (!host) {
    host = document.createElement("div");
    host.id = "admEastMyRatesPanel";
    host.className = "panel wide";
    host.style.marginBottom = "16px";
    tab.prepend(host);
  }
  const { items = [], origins = [], warnings = [] } = syncState.rates;
  const q = syncState.rateSearch.trim().toLowerCase();
  const rows = items.filter((it) => {
    if (syncState.originFilter !== "ALL" && it.originCode !== syncState.originFilter) return false;
    if (!q) return true;
    return `${it.originCode} ${it.podCode} ${it.podNameEn || ""} ${it.podNameCn || ""} ${it.area || ""}`.toLowerCase().includes(q);
  });

  host.innerHTML = `
    <div class="panel-head">
      <div>
        <h2>东马多起运港市场价（实时同步前台 · 共 ${items.length} 条）</h2>
        <p>覆盖亚庇 (MYBKI)、民都鲁 (MYBTU)、古晋 (MYKCH)，支持按表格上传 .xlsx / .csv 与公式加价自动重算。</p>
      </div>
      <div class="lv-chip-row">
        <input type="file" id="admRateUploadInp" hidden accept=".xlsx,.csv" />
        <button type="button" class="lv-btn primary" id="admRateUploadBtn">上传东马价格表 (.xlsx/.csv)</button>
        <a class="lv-btn" href="${esc(apiUrl("api/rates/template-xlsx?mode=current"))}">导出当前表 (.xlsx)</a>
      </div>
    </div>
    <div class="lv-head" style="margin-bottom:10px">
      <div class="lv-chip-row">
        <button type="button" class="lv-chip ${syncState.originFilter === "ALL" ? "active" : ""}" data-adm-orig="ALL">全部 (${items.length})</button>
        ${origins.map((o) => `<button type="button" class="lv-chip ${syncState.originFilter === o.code ? "active" : ""}" data-adm-orig="${esc(o.code)}">${esc(o.label)} (${o.count})</button>`).join("")}
      </div>
      <input type="search" class="lv-input" id="admRateSearchInp" value="${esc(syncState.rateSearch)}" placeholder="搜索目的港或区域…" />
    </div>
    ${warnings.length ? `<div class="lv-warn-banner" style="margin-bottom:10px"><strong>⚠️ 数据复核提示（${warnings.length} 项）：</strong>${warnings.slice(0, 6).map(esc).join("；")}</div>` : ""}
    <div class="table-scroll">
      <table class="lv-table">
        <thead><tr><th>起运港</th><th>目的港</th><th>区域</th><th>20'GP (USD)</th><th>40'HQ (USD)</th><th>公式 / 备注</th><th>操作</th></tr></thead>
        <tbody>
          ${rows.map((it) => `
            <tr data-pol="${esc(it.originCode)}" data-pod="${esc(it.podCode)}">
              <td><strong>${esc(it.originCode)}</strong></td>
              <td><strong>${esc(it.podNameCn || it.podNameEn)}</strong> <span class="lv-caption">${esc(it.podCode)}</span></td>
              <td>${esc(it.area || "")}</td>
              <td><input class="lv-input num" type="number" data-f="rate20" value="${it.rate20 ?? ""}" /></td>
              <td><input class="lv-input num" type="number" data-f="rate40" value="${it.rate40 ?? ""}" /></td>
              <td><input class="lv-input" type="text" data-f="includes" value="${esc(it.includes || "INCL LSS")}" />${it.formulaBreakdown ? `<div class="lv-caption">${esc(it.formulaBreakdown)}</div>` : ""}</td>
              <td><button type="button" class="lv-btn primary" data-adm-rsave="1">保存</button></td>
            </tr>`).join("")}
        </tbody>
      </table>
    </div>`;

  host.querySelectorAll("[data-adm-orig]").forEach((b) => b.addEventListener("click", () => {
    syncState.originFilter = b.dataset.admOrig;
    renderEastMyRatesSection();
  }));
  $("admRateSearchInp")?.addEventListener("input", (e) => {
    syncState.rateSearch = e.target.value;
    renderEastMyRatesSection();
  });
  $("admRateUploadBtn")?.addEventListener("click", () => $("admRateUploadInp")?.click());
  $("admRateUploadInp")?.addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const base64 = await readDataUrl(f);
    const resp = await fetch(apiUrl("api/rates/import"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: f.name, mimeType: f.type, base64, mode: "replace_origins" })
    });
    const data = await resp.json();
    if (resp.ok && data?.ok) {
      syncState.rates = data;
      renderEastMyRatesSection();
      showToast(`已导入 ${data.imported_count} 条东马市场价`);
    } else showToast(data?.message || "导入失败");
  });
  host.querySelectorAll("[data-adm-rsave]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const tr = btn.closest("tr");
      const orig = items.find((x) => x.originCode === tr.dataset.pol && x.podCode === tr.dataset.pod) || {};
      const resp = await fetch(apiUrl("api/rates/item"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...orig,
          rate20: Number(tr.querySelector('[data-f="rate20"]').value),
          rate40: Number(tr.querySelector('[data-f="rate40"]').value),
          includes: tr.querySelector('[data-f="includes"]').value.trim(),
          rateExpr: ""
        })
      });
      const data = await resp.json();
      if (resp.ok && data?.ok) {
        syncState.rates = data;
        renderEastMyRatesSection();
        showToast(`已保存 ${tr.dataset.pol} → ${tr.dataset.pod}`);
      } else showToast(data?.message || "保存失败");
    });
  });
}

function renderAgreementsSection() {
  const tab = $("tab-agreements");
  if (!tab) return;
  let host = $("admLiveAgreementsPanel");
  if (!host) {
    host = document.createElement("div");
    host.id = "admLiveAgreementsPanel";
    host.className = "panel wide";
    host.style.marginBottom = "16px";
    tab.prepend(host);
  }
  const { items = [], agreements = [], warnings = [] } = syncState.agreements;
  const q = syncState.agSearch.trim().toLowerCase();
  const rows = items.filter((it) => {
    if (syncState.codeFilter !== "ALL" && it.agreementCode !== syncState.codeFilter) return false;
    if (!q) return true;
    return `${it.agreementCode} ${it.originCode} ${it.podCode} ${it.podNameEn || ""} ${it.podNameCn || ""} ${it.via || ""}`.toLowerCase().includes(q);
  });

  host.innerHTML = `
    <div class="panel-head">
      <div>
        <h2>客户协议价实时库（共 ${agreements.length} 个协议 · ${items.length} 条航线）</h2>
        <p>演示环境，请勿导入真实协议或内部底价。</p>
      </div>
      <div class="lv-chip-row">
        <input type="file" id="admAgUploadInp" hidden accept=".xlsx,.csv" />
        <button type="button" class="lv-btn primary" id="admAgUploadBtn">上传协议表 (.xlsx/.csv)</button>
        <a class="lv-btn" href="${esc(apiUrl("api/agreements/template-xlsx?mode=current"))}">导出协议表 (.xlsx)</a>
      </div>
    </div>
    <div class="lv-head" style="margin-bottom:10px">
      <div class="lv-chip-row">
        <button type="button" class="lv-chip ${syncState.codeFilter === "ALL" ? "active" : ""}" data-adm-code="ALL">全部 (${items.length})</button>
        ${agreements.map((a) => `<button type="button" class="lv-chip ${syncState.codeFilter === a.code ? "active" : ""}" data-adm-code="${esc(a.code)}">${esc(a.code)} (${a.count})</button>`).join("")}
      </div>
      <input type="search" class="lv-input" id="admAgSearchInp" value="${esc(syncState.agSearch)}" placeholder="搜索协议号或港口…" />
    </div>
    ${warnings.length ? `<div class="lv-warn-banner" style="margin-bottom:10px"><strong>⚠️ 协议价复核提示：</strong>${warnings.map(esc).join("；")}</div>` : ""}
    <div class="table-scroll">
      <table class="lv-table">
        <thead><tr><th>协议号</th><th>起运港</th><th>目的港</th><th>VIA</th><th>卖价 20'GP</th><th>卖价 40'HC</th><th>底价 20'/40'（仅后台）</th><th>附加费 / D&D</th><th>操作</th></tr></thead>
        <tbody>
          ${rows.map((it) => `
            <tr data-code="${esc(it.agreementCode)}" data-pol="${esc(it.originCode)}" data-pod="${esc(it.podCode)}">
              <td><strong>${esc(it.agreementCode)}</strong></td>
              <td>${esc(it.originCode)}</td>
              <td><strong>${esc(it.podNameCn || it.podNameEn)}</strong> <span class="lv-caption">${esc(it.podCode)}</span></td>
              <td><input class="lv-input" type="text" data-af="via" value="${esc(it.via || "")}" /></td>
              <td><input class="lv-input num" type="number" data-af="rate20" value="${it.rate20 ?? ""}" placeholder="—" /></td>
              <td><input class="lv-input num" type="number" data-af="rate40" value="${it.rate40 ?? ""}" placeholder="—" /></td>
              <td><input class="lv-input cost" type="number" data-af="cost20" value="${it.cost20 ?? ""}" placeholder="20底" /> <input class="lv-input cost" type="number" data-af="cost40" value="${it.cost40 ?? ""}" placeholder="40底" /></td>
              <td><input class="lv-input" type="text" data-af="includes" value="${esc(it.includes || "")}" />${(it.originDd || it.destDd) ? `<div class="lv-caption">${esc([it.originDd, it.destDd].filter(Boolean).join(" / "))}</div>` : ""}</td>
              <td><button type="button" class="lv-btn primary" data-adm-asave="1">保存</button></td>
            </tr>`).join("")}
        </tbody>
      </table>
    </div>`;

  host.querySelectorAll("[data-adm-code]").forEach((b) => b.addEventListener("click", () => {
    syncState.codeFilter = b.dataset.admCode;
    renderAgreementsSection();
  }));
  $("admAgSearchInp")?.addEventListener("input", (e) => {
    syncState.agSearch = e.target.value;
    renderAgreementsSection();
  });
  $("admAgUploadBtn")?.addEventListener("click", () => $("admAgUploadInp")?.click());
  $("admAgUploadInp")?.addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const base64 = await readDataUrl(f);
    const resp = await fetch(apiUrl("api/agreements/import"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: f.name, mimeType: f.type, base64, mode: "replace_codes" })
    });
    const data = await resp.json();
    if (resp.ok && data?.ok) {
      syncState.agreements = data;
      renderAgreementsSection();
      showToast(`已导入 ${data.imported_count} 条客户协议价`);
    } else showToast(data?.message || "导入失败");
  });
  host.querySelectorAll("[data-adm-asave]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const tr = btn.closest("tr");
      const orig = items.find((x) => x.agreementCode === tr.dataset.code && x.originCode === tr.dataset.pol && x.podCode === tr.dataset.pod) || {};
      const resp = await fetch(apiUrl("api/agreements/item"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...orig,
          via: tr.querySelector('[data-af="via"]').value.trim(),
          rate20: tr.querySelector('[data-af="rate20"]').value.trim(),
          rate40: tr.querySelector('[data-af="rate40"]').value.trim(),
          cost20: tr.querySelector('[data-af="cost20"]').value.trim(),
          cost40: tr.querySelector('[data-af="cost40"]').value.trim(),
          includes: tr.querySelector('[data-af="includes"]').value.trim()
        })
      });
      const data = await resp.json();
      if (resp.ok && data?.ok) {
        syncState.agreements = data;
        renderAgreementsSection();
        showToast(`已保存协议 ${tr.dataset.code} (${tr.dataset.pol} → ${tr.dataset.pod})`);
      } else showToast(data?.message || "保存失败");
    });
  });
}

function renderOverviewSyncBanner() {
  const tab = $("tab-overview");
  if (!tab) return;
  let banner = $("admLiveSyncOverview");
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "admLiveSyncOverview";
    banner.className = "panel wide";
    banner.style.marginTop = "14px";
    tab.appendChild(banner);
  }
  const rateCount = (syncState.rates.items || []).length;
  const originCount = (syncState.rates.origins || []).length;
  const agCount = (syncState.agreements.agreements || []).length;
  const agLaneCount = (syncState.agreements.items || []).length;
  banner.innerHTML = `
    <div class="panel-head">
      <div>
        <h2>已同步实时业务数据（SITC 东马运价 & 协议库）</h2>
        <p>已无损同步至后台与前台：东马市场价 <strong>${rateCount}</strong> 条（${originCount} 个起运港：MYBKI / MYBTU / MYKCH），客户协议 <strong>${agCount}</strong> 套（共 <strong>${agLaneCount}</strong> 条航线，含后台底价隔离）。</p>
      </div>
      <div class="lv-chip-row">
        <button type="button" class="lv-btn primary" id="admJumpRatesBtn">管理东马市场价</button>
        <button type="button" class="lv-btn" id="admJumpAgBtn">管理客户协议价</button>
      </div>
    </div>`;
  $("admJumpRatesBtn")?.addEventListener("click", () => document.getElementById("nav-rates")?.click());
  $("admJumpAgBtn")?.addEventListener("click", () => document.getElementById("nav-agreements")?.click());
}

async function boot() {
  await fetchStores();
  renderOverviewSyncBanner();
  renderEastMyRatesSection();
  renderAgreementsSection();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
