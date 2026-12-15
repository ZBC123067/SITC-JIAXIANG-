/* SITC JIAXIANG · Unified Live API Bridge (V19)
 * Non-destructively connects the SITC Live API engines (server/lib/*) into main's original UI:
 *   1. Vessel Movement tab (#vesselView) -> /api/sitc/vessels/search & /api/sitc/vessel-movement
 *   2. Official B/L Tracking 2.0 (in-place inside #trackingView) -> /api/tracking/* & TGL 13-col .xlsx
 *   3. East Malaysia / Brunei Live V21 Schedules + 218 Market Rates + 5 Customer Agreements (84 lanes,
 *      selling-only) + Samsung .xlsx export + Rate/Agreement Maintenance Modal inside #scheduleView
 * Leaves 100% of main's Shanghai workflow, OOG pricing, e-booking assistant & iLog workbench untouched.
 */

import { parseBatchBlInput, TRACKING_STEPS } from "./tracking-status.js";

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

function toast(msg) {
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(window.__lvToastTimer);
  window.__lvToastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

async function copyTextSafe(text, okMsg = "已复制") {
  const payload = String(text || "").trim();
  if (!payload) return false;
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(payload);
      toast(okMsg);
      return true;
    }
  } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = payload;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    if (ok) {
      toast(okMsg);
      return true;
    }
  } catch {}
  return false;
}

const LIVE_ORIGINS = [
  { code: "MYKCH", label: "古晋 · MYKCH（SITC 官方实时）" },
  { code: "MYBTU", label: "民都鲁 · MYBTU（SITC 官方实时）" },
  { code: "MYBKI", label: "亚庇 · MYBKI（SITC 官方实时）" },
  { code: "BNMUA", label: "文莱摩拉港 · BNMUA（SITC 官方实时）" }
];

const state = {
  networkPorts: {},
  ratesStore: { items: [], origins: [], warnings: [] },
  ratesIndex: new Map(),
  agreementsAdminStore: { items: [], agreements: [], warnings: [] },
  activeAgreement: null,
  live: {
    origin: "",
    destination: "",
    spanWeeks: 3,
    modeTab: "direct",
    schedules: [],
    direct: [],
    trans: [],
    selectedId: null,
    qty20: 1,
    qty40: 0,
    loading: false,
    abortCtrl: null
  },
  vessel: {
    query: "",
    cycleOffset: 0,
    data: null,
    timer: null
  },
  tracking: {
    running: false,
    abortCtrl: null,
    items: [],
    selectedBlNo: null
  },
  admin: {
    mode: "public",
    originFilter: "ALL",
    codeFilter: "ALL",
    search: ""
  }
};

function todayIso() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function addDaysIso(iso, days) {
  const ms = Date.parse(`${String(iso || todayIso()).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(ms)) return todayIso();
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

function fmtShortDt(iso) {
  const s = String(iso || "").trim().replace("T", " ");
  return s ? s.slice(0, 16) : "—";
}

function portLabel(code) {
  const c = String(code || "").toUpperCase();
  const rec = state.networkPorts[c];
  return rec ? `${rec.port_name_cn || rec.port_name || c}` : c;
}

// ============================================================================
// 1. TAB SWITCHING INTEGRATION (Vessel Movement 3rd Tab)
// ============================================================================
function wireVesselTabNavigation() {
  const tabs = document.querySelectorAll(".nav-tab");
  tabs.forEach((btn) => {
    btn.addEventListener("click", () => {
      const view = btn.dataset.view;
      const vesselView = $("vesselView");
      if (!vesselView) return;
      if (view === "vessel") {
        tabs.forEach((b) => {
          const active = b.dataset.view === "vessel";
          b.classList.toggle("active", active);
          b.setAttribute("aria-pressed", String(active));
        });
        $("scheduleView")?.classList.remove("active");
        $("trackingView")?.classList.remove("active");
        vesselView.classList.add("active");
        $("floatingCard")?.classList.remove("show");
        if ($("workspaceTitle")) $("workspaceTitle").textContent = "船舶动态";
        $("lvVesselInput")?.focus();
      } else {
        vesselView.classList.remove("active");
      }
    });
  });
}

function jumpToVessel(vesselName) {
  const clean = String(vesselName || "").trim();
  if (!clean) return;
  document.querySelector('.nav-tab[data-view="vessel"]')?.click();
  if ($("lvVesselInput")) $("lvVesselInput").value = clean;
  state.vessel.cycleOffset = 0;
  queryVesselMovement(clean, 0);
}

// ============================================================================
// 2. VESSEL MOVEMENT (OFFICIAL REALTIME ATA/ATB/ATD)
// ============================================================================
async function queryVesselSuggestions(q) {
  const box = $("lvVesselSuggest");
  if (!box) return;
  const clean = String(q || "").trim();
  if (clean.length < 2) {
    box.hidden = true;
    return;
  }
  try {
    const resp = await fetch(apiUrl(`api/sitc/vessels/search?q=${encodeURIComponent(clean)}`));
    const data = await resp.json();
    const list = Array.isArray(data.vessels) ? data.vessels : [];
    if (!list.length) {
      box.hidden = true;
      return;
    }
    box.innerHTML = list.slice(0, 10).map((v) => `
      <button type="button" class="lv-suggest-item" data-v-name="${esc(v.vessel_name || v.name || "")}">
        <strong>${esc(v.vessel_name || v.name || "")}</strong>
        <span class="lv-caption">${esc(v.vessel_code || v.code || "")}</span>
      </button>`).join("");
    box.hidden = false;
    box.querySelectorAll("[data-v-name]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const name = btn.dataset.vName;
        if ($("lvVesselInput")) $("lvVesselInput").value = name;
        box.hidden = true;
        state.vessel.cycleOffset = 0;
        queryVesselMovement(name, 0);
      });
    });
  } catch {
    box.hidden = true;
  }
}

async function queryVesselMovement(vesselName, cycleOffset = 0) {
  const name = String(vesselName || $("lvVesselInput")?.value || "").trim();
  const host = $("lvVesselResult");
  if (!name || !host) return;
  state.vessel.query = name;
  state.vessel.cycleOffset = cycleOffset;
  $("lvVesselSuggest") && ($("lvVesselSuggest").hidden = true);
  host.hidden = false;
  host.innerHTML = `<div class="lv-panel"><span class="lv-muted">正在直连 SITC 官网查询 ${esc(name)} 船舶动态…</span></div>`;

  try {
    const qs = new URLSearchParams({ vesselName: name });
    if (cycleOffset !== 0) qs.set("cycleOffset", String(cycleOffset));
    const resp = await fetch(apiUrl(`api/sitc/vessel-movement?${qs.toString()}`), { cache: "no-store" });
    const data = await resp.json();
    if (!resp.ok || !data?.ok) {
      host.innerHTML = `<div class="lv-panel"><span class="lv-muted">${esc(data?.message || "未查询到该船舶动态，请核对船名")}</span></div>`;
      return;
    }
    const calls = Array.isArray(data.calls) ? data.calls : (Array.isArray(data.movements) ? data.movements : []);
    if (!calls.length) {
      host.innerHTML = `<div class="lv-panel"><span class="lv-muted">当前周期暂无 ${esc(name)} 的挂靠记录，可尝试切换上一周期或下一周期。</span></div>`;
      return;
    }
    const statusMap = {
      berthed: { label: "在港靠泊", cls: "ok" },
      underway: { label: "航行中", cls: "direct" },
      planned: { label: "计划靠泊", cls: "transfer" }
    };
    const st = statusMap[data.operational_status || data.status] || { label: "官方动态", cls: "direct" };
    const vesselDisplay = data.vessel?.name || data.vessel_name || name;

    host.innerHTML = `
      <div class="lv-panel">
        <div class="lv-head">
          <div>
            <strong>${esc(vesselDisplay)}</strong>
            <span class="lv-tag ${st.cls}" style="margin-left:8px">${st.label}</span>
          </div>
          <span class="lv-caption">数据来源：SITC 官网 Vessel Movement · 绿色为实际 ATA/ATB/ATD</span>
        </div>
        <div class="table-wrap">
          <table class="lv-table">
            <thead>
              <tr>
                <th>航次</th>
                <th>港口</th>
                <th>挂靠码头</th>
                <th>到港 ETA / ATA</th>
                <th>靠泊 ETB / ATB</th>
                <th>离港 ETD / ATD</th>
                <th>更新时间</th>
              </tr>
            </thead>
            <tbody>
              ${calls.map((c) => {
                const arr = c.ata || c.arrival_actual;
                const ber = c.atb || c.berth_actual;
                const dep = c.atd || c.departure_actual;
                const voy = c.voyageNo || c.voyage || c.voyage_no || "—";
                const pName = c.portNameCn || c.port_name_cn || c.portName || c.port_name || c.port || "—";
                const pCode = c.portCode || c.port_code || "";
                const term = c.terminalCode || c.terminal || c.terminal_name || "—";
                const upd = c.updatedDtmLoc || c.updated_at || c.updateTime || "";
                return `
                  <tr>
                    <td><strong>${esc(voy)}</strong></td>
                    <td>${esc(pName)} <span class="lv-caption">${esc(pCode)}</span></td>
                    <td>${esc(term)}</td>
                    <td>${arr ? `<span class="lv-actual-time">${esc(fmtShortDt(arr))}</span>` : esc(fmtShortDt(c.eta || c.arrival_plan))}</td>
                    <td>${ber ? `<span class="lv-actual-time">${esc(fmtShortDt(ber))}</span>` : esc(fmtShortDt(c.etb || c.berth_plan))}</td>
                    <td>${dep ? `<span class="lv-actual-time">${esc(fmtShortDt(dep))}</span>` : esc(fmtShortDt(c.etd || c.departure_plan))}</td>
                    <td class="lv-caption">${esc(fmtShortDt(upd))}</td>
                  </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>`;
  } catch (err) {
    host.innerHTML = `<div class="lv-panel"><span class="lv-muted">船舶动态接口暂时繁忙，请稍后重试（${esc(err?.message || "网络异常")}）。</span></div>`;
  }
}

function wireVesselMovementUi() {
  const form = $("lvVesselForm");
  const input = $("lvVesselInput");
  if (!form || !input) return;

  input.addEventListener("input", () => {
    clearTimeout(state.vessel.timer);
    state.vessel.timer = setTimeout(() => queryVesselSuggestions(input.value), 220);
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    state.vessel.cycleOffset = 0;
    queryVesselMovement(input.value, 0);
  });
  $("lvVmPrevBtn")?.addEventListener("click", () => {
    if (state.vessel.query || input.value.trim()) {
      queryVesselMovement(state.vessel.query || input.value, state.vessel.cycleOffset - 1);
    }
  });
  $("lvVmNowBtn")?.addEventListener("click", () => {
    if (state.vessel.query || input.value.trim()) {
      queryVesselMovement(state.vessel.query || input.value, 0);
    }
  });
  $("lvVmNextBtn")?.addEventListener("click", () => {
    if (state.vessel.query || input.value.trim()) {
      queryVesselMovement(state.vessel.query || input.value, state.vessel.cycleOffset + 1);
    }
  });
}

// ============================================================================
// 3. OFFICIAL B/L TRACKING 2.0 (IN-PLACE UPGRADE INSIDE #trackingView)
// ============================================================================
function renderSingleTrackingIntoMainDom(item) {
  const resEl = $("trackingResult");
  if (!resEl) return;
  resEl.classList.remove("hidden");

  if (!item || item.status !== "found") {
    if ($("trackUpdated")) {
      $("trackUpdated").textContent = item?.status === "not_found"
        ? "SITC 官方未查到此提单号，请核对"
        : (item?.message || "官方接口暂时繁忙，请稍后重试");
    }
    if ($("progressRail")) $("progressRail").innerHTML = "";
    if ($("trackSummary")) $("trackSummary").innerHTML = "";
    if ($("trackRouteList")) $("trackRouteList").innerHTML = "";
    if ($("sailingBody")) $("sailingBody").innerHTML = "";
    if ($("containerBody")) $("containerBody").innerHTML = "";
    return;
  }

  const queriedAt = fmtShortDt(item.queriedAt || new Date().toISOString());
  if ($("trackUpdated")) $("trackUpdated").textContent = `数据来源：SITC 官方 · 查询时间 ${queriedAt}`;

  const steps = Array.isArray(item.steps) && item.steps.length ? item.steps : TRACKING_STEPS.map((s) => ({ ...s, done: false, current: false, time: "" }));
  if ($("progressRail")) {
    $("progressRail").innerHTML = steps.map((st) => `
      <div class="progress-step ${st.done ? "done" : ""} ${st.current ? "current" : ""}">
        <strong>${esc(st.label || st.name || st.key)}</strong>
        <span>${esc(st.time ? fmtShortDt(st.time).slice(5) : "—")}</span>
      </div>`).join("");
  }

  const s0 = item.summary || {};
  const legs = Array.isArray(item.sailing) && item.sailing.length ? item.sailing : (Array.isArray(item.legs) ? item.legs : []);
  const cntrs = Array.isArray(item.containers) ? item.containers : [];
  if ($("trackSummary")) {
    $("trackSummary").innerHTML = `
      <div><small>提单号 B/L</small><strong class="lv-mono">${esc(item.blNo)}</strong></div>
      <div><small>当前状态</small><strong>${esc(item.currentStepLabel || s0.currentStepLabel || "—")}</strong></div>
      <div><small>航线 Route</small><strong>${esc(s0.pol || legs[0]?.pol || "—")} → ${esc(s0.pod || legs[legs.length - 1]?.pod || "—")}</strong></div>
      <div><small>箱量</small><strong>${esc(String(cntrs.length || s0.containerCount || 0))} 箱</strong></div>`;
  }

  if ($("trackRouteList")) {
    $("trackRouteList").innerHTML = legs.map((lg, idx) => `
      <div class="lv-caption">
        第 ${idx + 1} 程：<strong>${esc(lg.vessel || "—")} ${esc(lg.voyage || "")}</strong> · ${esc(lg.pol || "—")} (${esc(fmtShortDt(lg.atd || lg.etd))}) → ${esc(lg.pod || "—")} (${esc(fmtShortDt(lg.ata || lg.eta))})
      </div>`).join("") || `<span class="lv-caption">暂无航段明细</span>`;
  }

  if ($("sailingBody")) {
    $("sailingBody").innerHTML = legs.map((lg) => `
      <tr>
        <td>${esc(lg.vessel || "—")}</td>
        <td>${esc(lg.voyage || "—")}</td>
        <td>${esc(lg.pol || "—")}</td>
        <td>${esc(fmtShortDt(lg.etd))}</td>
        <td>${lg.atd ? `<span class="lv-actual-time">${esc(fmtShortDt(lg.atd))}</span>` : "—"}</td>
        <td>${esc(lg.pod || "—")}</td>
        <td>${esc(fmtShortDt(lg.eta))}</td>
        <td>${lg.ata ? `<span class="lv-actual-time">${esc(fmtShortDt(lg.ata))}</span>` : esc(fmtShortDt(lg.etb || ""))}</td>
      </tr>`).join("") || `<tr><td colspan="8">暂无船期记录</td></tr>`;
  }

  if ($("containerBody")) {
    $("containerBody").innerHTML = cntrs.map((c, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td class="lv-mono">${esc(c.containerNo || c.cntrNo || "—")}</td>
        <td class="lv-mono">${esc(c.sealNo || "—")}</td>
        <td>${esc(c.voyage || "—")}</td>
        <td>${esc(c.type || c.cntrType || "—")}</td>
        <td>${esc(c.qty ?? "1")}</td>
        <td>${esc(c.measurement ?? c.volume ?? "—")}</td>
        <td>${esc(c.grossWeight ?? c.weight ?? "—")}</td>
        <td>${esc(c.currentStatus || c.status || "—")}</td>
      </tr>`).join("") || `<tr><td colspan="9">暂无集装箱明细</td></tr>`;
  }
}

function renderBatchTrackingPanel() {
  const listEl = $("lvBatchResultList");
  const retryBtn = $("lvBatchRetryBtn");
  const exportBtn = $("exportBatchTrackingExcelButton");
  if (!listEl) return;

  const items = state.tracking.items;
  const okCount = items.filter((x) => x.status === "found").length;
  const nfCount = items.filter((x) => x.status === "not_found").length;
  const errCount = items.filter((x) => x.status === "error").length;

  if ($("lvBatchStatsText")) {
    $("lvBatchStatsText").textContent = `已完成 ${items.length} 票 · 成功 ${okCount} · 未找到 ${nfCount} · 失败 ${errCount}`;
  }
  if (retryBtn) retryBtn.hidden = errCount === 0 || state.tracking.running;
  if (exportBtn) exportBtn.disabled = items.length === 0;

  listEl.innerHTML = items.map((it) => {
    const tagCls = it.status === "found" ? "ok" : (it.status === "not_found" ? "transfer" : "warn");
    const tagTxt = it.status === "found"
      ? (it.currentStepLabel || "已查到")
      : (it.status === "not_found" ? "未找到" : "查询失败");
    const active = state.tracking.selectedBlNo === it.blNo ? "active" : "";
    const legs = Array.isArray(it.sailing) && it.sailing.length ? it.sailing : (it.legs || []);
    const sub = it.status === "found"
      ? `${legs[0]?.pol || it.summary?.pol || "—"} → ${legs[legs.length - 1]?.pod || it.summary?.pod || "—"} · ${it.containers?.length || 0} 箱`
      : (it.message || "请核对提单号或点击重试");
    return `
      <div class="lv-batch-item ${active}" data-lv-bl="${esc(it.blNo)}">
        <div>
          <strong class="lv-mono">${esc(it.blNo)}</strong>
          <div class="lv-caption">${esc(sub)}</div>
        </div>
        <span class="lv-tag ${tagCls}">${esc(tagTxt)}</span>
      </div>`;
  }).join("");

  listEl.querySelectorAll("[data-lv-bl]").forEach((row) => {
    row.addEventListener("click", () => {
      const bl = row.dataset.lvBl;
      state.tracking.selectedBlNo = bl;
      const found = state.tracking.items.find((x) => x.blNo === bl);
      if (found) renderSingleTrackingIntoMainDom(found);
      renderBatchTrackingPanel();
    });
  });
}

async function runOfficialTrackingQuery(blNumbers, { merge = false } = {}) {
  const list = Array.isArray(blNumbers) ? blNumbers : [];
  if (!list.length) {
    toast("请输入有效的提单号（8–30 位字母数字）");
    return;
  }
  if (list.length > 100) {
    toast("单次最多查询 100 票提单，请分批查询");
    return;
  }
  if (state.tracking.abortCtrl) state.tracking.abortCtrl.abort();
  const ctrl = new AbortController();
  state.tracking.abortCtrl = ctrl;
  state.tracking.running = true;
  if (!merge) state.tracking.items = [];

  const progWrap = $("lvBatchProgressWrap");
  const progFill = $("lvBatchProgressFill");
  const cancelBtn = $("lvBatchCancelBtn");
  if (progWrap) progWrap.hidden = false;
  if (cancelBtn) cancelBtn.hidden = false;
  if (progFill) progFill.style.width = "4%";
  if ($("lvBatchStatsText")) $("lvBatchStatsText").textContent = `正在直连 SITC 官方接口查询 0 / ${list.length}…`;

  try {
    const resp = await fetch(apiUrl("api/tracking/query"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ blNumbers: list }),
      signal: ctrl.signal
    });
    if (!resp.ok || !resp.body) {
      const errJson = await resp.json().catch(() => ({}));
      throw new Error(errJson.message || `HTTP ${resp.status}`);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let doneCount = 0;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        let evt;
        try { evt = JSON.parse(line); } catch { continue; }
        if (evt.type === "item" && evt.item) {
          doneCount += 1;
          const idx = state.tracking.items.findIndex((x) => x.blNo === evt.item.blNo);
          if (idx >= 0) state.tracking.items[idx] = evt.item;
          else state.tracking.items.push(evt.item);
          if (progFill) progFill.style.width = `${Math.min(100, Math.round((doneCount / list.length) * 100))}%`;
          if (list.length === 1 || !state.tracking.selectedBlNo) {
            state.tracking.selectedBlNo = evt.item.blNo;
            renderSingleTrackingIntoMainDom(evt.item);
          }
          renderBatchTrackingPanel();
        }
      }
    }
    toast(`查询完成：共 ${state.tracking.items.length} 票`);
  } catch (err) {
    if (err.name === "AbortError") toast("已取消提单查询");
    else toast(err.message || "提单查询失败，请稍后重试");
  } finally {
    state.tracking.running = false;
    state.tracking.abortCtrl = null;
    if (cancelBtn) cancelBtn.hidden = true;
    renderBatchTrackingPanel();
  }
}

async function exportOfficialTrackingTglXlsx() {
  if (!state.tracking.items.length) {
    // If user pasted B/Ls and clicked export directly, query first!
    const parsed = parseBatchBlInput($("batchBlInput")?.value || "");
    if (!parsed.valid.length) {
      toast("请先输入或查询提单号后再导出");
      return;
    }
    await runOfficialTrackingQuery(parsed.valid);
    if (!state.tracking.items.length) return;
  }
  try {
    const resp = await fetch(apiUrl("api/export/tracking-xlsx"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: state.tracking.items })
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `SITC提单跟踪_${todayIso().replace(/-/g, "")}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast("已导出 TGL 13 列提单跟踪 Excel");
  } catch (err) {
    toast(err.message || "导出 Excel 失败");
  }
}

function wireOfficialTrackingUpgrade() {
  // Remove hardcoded demo B/L value from main's tracking view
  const blInput = $("blInput");
  if (blInput && /^SITBBNGG261003$/i.test(blInput.value.trim())) {
    blInput.value = "";
    blInput.placeholder = "输入 SITC 提单号查询官方实时动态";
  }
  const helper = document.querySelector("#trackingForm .helper");
  if (helper) {
    helper.textContent = "直连 SITC 官方提单接口，无演示数据；下方支持一次粘贴最多 100 个提单号批量查询并导出 TGL 13 列 Excel。";
  }

  // Intercept single B/L submit
  $("trackingForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    const parsed = parseBatchBlInput($("blInput")?.value || "");
    if (!parsed.valid.length) {
      toast("请输入有效提单号（8–30 位字母数字）");
      return;
    }
    runOfficialTrackingQuery(parsed.valid.slice(0, 1));
  }, true);

  // Batch count up to 100
  const batchTa = $("batchBlInput");
  if (batchTa) {
    batchTa.placeholder = "每行一个提单号（支持空格、逗号、Excel 列粘贴，单次最多 100 票）";
    batchTa.addEventListener("input", (e) => {
      e.stopImmediatePropagation();
      const parsed = parseBatchBlInput(batchTa.value);
      if ($("batchBlCount")) $("batchBlCount").textContent = `${parsed.valid.length} / 100`;
    }, true);
  }

  $("lvBatchQueryBtn")?.addEventListener("click", () => {
    const parsed = parseBatchBlInput($("batchBlInput")?.value || "");
    if (!parsed.valid.length) {
      toast("请先在上方粘贴提单号或导入文件");
      return;
    }
    runOfficialTrackingQuery(parsed.valid);
  });

  $("lvBatchCancelBtn")?.addEventListener("click", () => state.tracking.abortCtrl?.abort());
  $("lvBatchRetryBtn")?.addEventListener("click", () => {
    const failed = state.tracking.items.filter((x) => x.status === "error").map((x) => x.blNo);
    if (failed.length) runOfficialTrackingQuery(failed, { merge: true });
  });

  $("lvBatchImportBtn")?.addEventListener("click", () => $("lvBatchFileInput")?.click());
  $("lvBatchFileInput")?.addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("读取文件失败"));
        reader.readAsDataURL(f);
      });
      const resp = await fetch(apiUrl("api/tracking/parse-file"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: f.name, mimeType: f.type || "", base64 })
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) throw new Error(data?.message || "导入失败");
      if ($("batchBlInput")) {
        $("batchBlInput").value = (data.valid || []).join("\n");
        if ($("batchBlCount")) $("batchBlCount").textContent = `${(data.valid || []).length} / 100`;
      }
      toast(`已从文件识别 ${(data.valid || []).length} 个提单号`);
    } catch (err) {
      toast(err.message || "导入提单文件失败");
    }
  });

  // Intercept main's batch export button to output genuine TGL 13-col .xlsx
  $("exportBatchTrackingExcelButton")?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    exportOfficialTrackingTglXlsx();
  }, true);
}

// ============================================================================
// 4. EAST MALAYSIA / BRUNEI LIVE SCHEDULES + AUTO QUOTATION + AGREEMENTS
// ============================================================================
async function loadLiveRatesAndNetwork() {
  const [netRes, ratesRes] = await Promise.allSettled([
    fetch(apiUrl("api/sitc/live/network"), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    fetch(apiUrl("api/rates"), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))
  ]);
  if (netRes.status === "fulfilled" && netRes.value?.ports) {
    state.networkPorts = netRes.value.ports;
    populateLiveDestOptions();
  }
  if (ratesRes.status === "fulfilled" && ratesRes.value?.ok) {
    applyRatesStore(ratesRes.value);
  }
}

function applyRatesStore(payload) {
  state.ratesStore = payload || { items: [], origins: [], warnings: [] };
  const idx = new Map();
  for (const it of state.ratesStore.items || []) {
    if (it?.originCode && it?.podCode) {
      idx.set(`${String(it.originCode).toUpperCase()}|${String(it.podCode).toUpperCase()}`, it);
    }
  }
  state.ratesIndex = idx;
}

function lookupPublicRate(pol, pod) {
  const aliases = { CNTSN: "CNTXG", CNSHG: "CNSHA", IDBTH: "IDBAT", THBMT: "THBKK", PHMNL: "PHMNS" };
  const p1 = String(pol || "").toUpperCase();
  const p2 = String(pod || "").toUpperCase();
  const rec = state.ratesIndex.get(`${p1}|${p2}`) || state.ratesIndex.get(`${p1}|${aliases[p2] || p2}`);
  if (!rec || !Number.isFinite(Number(rec.rate20)) || !Number.isFinite(Number(rec.rate40))) {
    return { hasRate: false, isAgreement: false };
  }
  return { ...rec, rate20: Number(rec.rate20), rate40: Number(rec.rate40), hasRate: true, isAgreement: false };
}

function populateLiveDestOptions(filterText = "") {
  const sel = $("lvDestSelect");
  if (!sel) return;
  const q = String(filterText || "").trim().toLowerCase();
  const ports = Object.values(state.networkPorts || {})
    .filter((p) => p?.port_code && p.port_code !== state.live.origin)
    .filter((p) => {
      if (!q) return true;
      const hay = `${p.port_code} ${p.port_name || ""} ${p.port_name_cn || ""} ${p.country_code || ""} ${p.subregion || ""}`.toLowerCase();
      return hay.includes(q);
    })
    .sort((a, b) => String(a.country_code || "ZZ").localeCompare(String(b.country_code || "ZZ")) || String(a.port_name_cn || a.port_code).localeCompare(String(b.port_name_cn || b.port_code), "zh"));

  const currentVal = state.live.destination;
  const grouped = new Map();
  for (const p of ports) {
    const grp = p.subregion || p.country_code || "Other";
    if (!grouped.has(grp)) grouped.set(grp, []);
    grouped.get(grp).push(p);
  }
  let html = `<option value="">选择目的港（支持 135 港）…</option>`;
  for (const [grp, list] of grouped.entries()) {
    html += `<optgroup label="${esc(grp)}">${list.map((p) =>
      `<option value="${esc(p.port_code)}" ${p.port_code === currentVal ? "selected" : ""}>${esc(p.port_name_cn || p.port_name || p.port_code)} · ${esc(p.port_code)}</option>`
    ).join("")}</optgroup>`;
  }
  sel.innerHTML = html;
}

async function resolveLiveAgreementForCurrentLane() {
  const code = String($("agreementInput")?.value || "").trim().toUpperCase();
  if (!code || !state.live.origin || !state.live.destination) {
    state.activeAgreement = null;
    renderLiveQuoteAndDetail();
    return;
  }
  try {
    const qs = new URLSearchParams({
      code,
      origin: state.live.origin,
      destination: state.live.destination
    });
    const resp = await fetch(apiUrl(`api/agreements/lookup?${qs.toString()}`), { cache: "no-store" });
    const data = await resp.json();
    state.activeAgreement = { ...data, code };
    if (data?.valid && data?.matched) {
      if (data.rate20 === null && data.rate40 !== null) {
        state.live.qty20 = 0;
        if (state.live.qty40 === 0) state.live.qty40 = 1;
      } else if (data.rate40 === null && data.rate20 !== null) {
        state.live.qty40 = 0;
        if (state.live.qty20 === 0) state.live.qty20 = 1;
      }
    }
  } catch {
    state.activeAgreement = null;
  }
  renderLiveQuoteAndDetail();
}

async function fetchLiveSchedules() {
  const pol = state.live.origin;
  const pod = state.live.destination;
  if (!pol || !pod) return;

  if (state.live.abortCtrl) state.live.abortCtrl.abort();
  const ctrl = new AbortController();
  state.live.abortCtrl = ctrl;
  state.live.loading = true;
  const statusEl = $("lvSchedStatus");
  if (statusEl) statusEl.textContent = "正在秒开快照船期并核验官网航线代码与码头…";

  const dateFrom = $("departureDate")?.value || todayIso();
  const dateTo = addDaysIso(dateFrom, state.live.spanWeeks * 7);

  const loadPhase = async (fastFlag) => {
    const qs = new URLSearchParams({ origin: pol, destination: pod, dateFrom, dateTo, fast: fastFlag });
    const resp = await fetch(apiUrl(`api/sitc/live/schedules?${qs.toString()}`), { cache: "no-store", signal: ctrl.signal });
    const data = await resp.json();
    if (!resp.ok || !data?.ok) throw new Error(data?.message || `HTTP ${resp.status}`);
    const direct = Array.isArray(data.direct) ? data.direct : [];
    const trans = [
      ...(Array.isArray(data.transshipment1) ? data.transshipment1 : (Array.isArray(data.transshipment_1) ? data.transshipment_1 : [])),
      ...(Array.isArray(data.transshipment2) ? data.transshipment2 : (Array.isArray(data.transshipment_2) ? data.transshipment_2 : []))
    ];
    state.live.direct = direct;
    state.live.trans = trans;
    state.live.schedules = [...direct, ...trans];
    if (direct.length === 0 && trans.length > 0) state.live.modeTab = "trans";
    else if (direct.length > 0) state.live.modeTab = "direct";
    const activeList = state.live.modeTab === "direct" ? direct : trans;
    if (activeList.length && !activeList.some((s) => s.id === state.live.selectedId)) {
      state.live.selectedId = activeList[0].id;
    } else if (!activeList.length) {
      state.live.selectedId = null;
    }
    renderLiveScheduleList();
    await resolveLiveAgreementForCurrentLane();
  };

  try {
    await loadPhase("1");
    if (statusEl) statusEl.textContent = "快照已秒开 · 后台正在补全 SITC 官网航线代码与挂靠码头…";
    await loadPhase("0");
    if (statusEl) statusEl.textContent = `已同步 SITC 官方船期（直达 ${state.live.direct.length} · 中转 ${state.live.trans.length}，每班一程优选 1–2 方案）`;
  } catch (err) {
    if (err.name !== "AbortError" && statusEl) {
      statusEl.textContent = err.message || "船期查询异常，请稍后重试";
    }
  } finally {
    state.live.loading = false;
  }
}

function renderLiveScheduleList() {
  const listEl = $("lvSchedList");
  const dBtn = $("lvTabDirectBtn");
  const tBtn = $("lvTabTransBtn");
  if (!listEl) return;

  if (dBtn) {
    dBtn.textContent = `直达 (${state.live.direct.length})`;
    dBtn.classList.toggle("active", state.live.modeTab === "direct");
  }
  if (tBtn) {
    tBtn.textContent = `中转 (${state.live.trans.length})`;
    tBtn.classList.toggle("active", state.live.modeTab === "trans");
  }

  const activeList = state.live.modeTab === "direct" ? state.live.direct : state.live.trans;
  if (!activeList.length) {
    listEl.innerHTML = `<div class="lv-muted">当前查询范围内暂无班期，可尝试延长查询周数（如四周内/五周内）或联系口岸确认中转。</div>`;
    renderLiveQuoteAndDetail();
    return;
  }

  listEl.innerHTML = activeList.map((s) => {
    const leg0 = s.legs?.[0] || {};
    const svc = (s.legs || []).map((l) => l.serviceLineCode).filter(Boolean).join("→");
    const active = s.id === state.live.selectedId ? "active" : "";
    const crossWarn = s.has_cross_terminal_transfer ? `<span class="lv-tag warn">⚠️ 跨码头换船</span>` : "";
    const transferLine = s.transfers > 0
      ? `中转 · 经 ${(s.transshipment_ports || []).map(portLabel).join("、")} 换船`
      : "直达班轮";
    return `
      <article class="lv-sched-card ${active}" data-lv-sched-id="${esc(s.id)}">
        <div class="lv-sched-top">
          <div>
            ${svc ? `<span class="lv-svc-badge">${esc(svc)}</span>` : ""}
            <button type="button" class="lv-vessel-btn" data-lv-jump-vessel="${esc(leg0.vessel || "")}" title="点击直查该船实时动态">${esc(leg0.vessel || "SITC")} ${esc(leg0.voyage || "")}</button>
          </div>
          <span class="lv-tag ${s.transfers > 0 ? "transfer" : "direct"}">${s.transfers > 0 ? `中转 ${s.transfers} 次` : "直达"}</span>
        </div>
        <div class="lv-time-row">
          <span><strong>${esc(s.origin)}</strong> ${esc(fmtShortDt(s.etd).slice(5))}</span>
          <span class="lv-caption">${esc(String(s.days ?? "—"))} 天</span>
          <span>${esc(fmtShortDt(s.eta).slice(5))} <strong>${esc(s.destination)}</strong></span>
        </div>
        <div class="lv-head">
          <span class="lv-caption">${esc(transferLine)}</span>
          ${crossWarn}
        </div>
      </article>`;
  }).join("");

  listEl.querySelectorAll("[data-lv-sched-id]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest("[data-lv-jump-vessel]")) return;
      state.live.selectedId = card.dataset.lvSchedId;
      renderLiveScheduleList();
      renderLiveQuoteAndDetail();
    });
  });
  listEl.querySelectorAll("[data-lv-jump-vessel]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      jumpToVessel(btn.dataset.lvJumpVessel);
    });
  });
}

function getEffectiveLiveRate() {
  const ag = state.activeAgreement;
  if (
    ag?.valid &&
    ag?.matched &&
    ag.originCode === state.live.origin &&
    (ag.podCode === state.live.destination || ag.queryPod === state.live.destination)
  ) {
    return { ...ag, hasRate: ag.rate20 !== null || ag.rate40 !== null, isAgreement: true };
  }
  return lookupPublicRate(state.live.origin, state.live.destination);
}

function renderLiveQuoteAndDetail() {
  const box = $("lvQuoteAndDetail");
  if (!box) return;
  const sched = state.live.schedules.find((s) => s.id === state.live.selectedId) || null;
  if (!sched) {
    box.innerHTML = "";
    return;
  }

  const rate = getEffectiveLiveRate();
  const ag = state.activeAgreement;
  const enteredCode = String($("agreementInput")?.value || "").trim().toUpperCase();
  let agNotice = "";
  if (enteredCode && ag) {
    if (ag.valid && !ag.matched) agNotice = `<span class="lv-tag transfer">协议 ${esc(enteredCode)} 未覆盖此航线，以下参考公开市场价</span>`;
    else if (!ag.valid) agNotice = `<span class="lv-tag warn">未找到协议号 ${esc(enteredCode)}，以下参考公开市场价</span>`;
  }

  let quoteHtml = "";
  if (rate.hasRate) {
    const has20 = rate.rate20 !== null && rate.rate20 !== undefined && Number.isFinite(Number(rate.rate20));
    const has40 = rate.rate40 !== null && rate.rate40 !== undefined && Number.isFinite(Number(rate.rate40));
    const q20 = has20 ? Math.max(0, state.live.qty20) : 0;
    const q40 = has40 ? Math.max(0, state.live.qty40) : 0;
    const total = (has20 ? q20 * Number(rate.rate20) : 0) + (has40 ? q40 * Number(rate.rate40) : 0);
    const ddText = [rate.originDd ? `起运港 ${rate.originDd}` : "", rate.destDd ? `目的港 ${rate.destDd}` : ""].filter(Boolean).join(" · ");

    quoteHtml = `
      <div class="lv-quote-box ${rate.isAgreement ? "is-agreement" : ""}">
        <div class="lv-head">
          <div>
            <span class="lv-tag ${rate.isAgreement ? "ok" : "direct"}">${rate.isAgreement ? `协议价 · ${esc(rate.agreementCode)}` : "公开市场表价"}</span>
            ${rate.includes ? `<span class="lv-tag ok">${esc(rate.includes)}</span>` : ""}
            ${rate.via ? `<span class="lv-tag transfer">VIA ${esc(rate.via)}</span>` : ""}
            ${ddText ? `<span class="lv-tag dd">D&D: ${esc(ddText)}</span>` : ""}
            ${agNotice}
          </div>
          <button type="button" class="lv-btn primary" id="lvCopyQuoteBtn">复制正式报价</button>
        </div>
        <div class="lv-quote-grid">
          <div class="lv-price-col">
            <small>20'GP</small>
            <strong>${has20 ? `USD ${esc(String(rate.rate20))}` : "未约定"}</strong>
          </div>
          <div class="lv-price-col">
            <small>40'GP / 40'HC</small>
            <strong>${has40 ? `USD ${esc(String(rate.rate40))}` : "未约定"}</strong>
          </div>
          <div class="lv-qty-row">
            <span class="lv-qty-stepper">20'GP <button type="button" data-lv-q="20:-1" ${has20 ? "" : "disabled"}>−</button><b>${q20}</b><button type="button" data-lv-q="20:1" ${has20 ? "" : "disabled"}>+</button></span>
            <span class="lv-qty-stepper">40'HC <button type="button" data-lv-q="40:-1" ${has40 ? "" : "disabled"}>−</button><b>${q40}</b><button type="button" data-lv-q="40:1" ${has40 ? "" : "disabled"}>+</button></span>
            <span class="lv-price-col"><small>海运费合计</small><strong>USD ${total.toLocaleString()}</strong></span>
          </div>
        </div>
        ${rate.formulaBreakdown ? `<span class="lv-caption">公式构成：${esc(rate.formulaBreakdown)}</span>` : ""}
      </div>`;
  } else {
    quoteHtml = `
      <div class="lv-quote-box">
        <div class="lv-head">
          <span class="lv-muted">该航线暂未维护公开运价${agNotice ? ` · ${agNotice}` : "，可在上方输入客户协议号或前往运价维护后台录入。"}</span>
          <button type="button" class="lv-btn" id="lvOpenAdminFromEmptyBtn">维护运价</button>
        </div>
      </div>`;
  }

  // Build 8-column rotation table
  const legRows = [];
  (sched.legs || []).forEach((leg, legIdx) => {
    const calls = Array.isArray(leg.portCalls) ? [...leg.portCalls].sort((a, b) => Number(a.itemNo) - Number(b.itemNo)) : [];
    calls.forEach((c, idx) => {
      const role = legIdx === 0 && idx === 0
        ? "起运港"
        : legIdx === sched.legs.length - 1 && idx === calls.length - 1
          ? "目的港"
          : (idx === calls.length - 1 && legIdx < sched.legs.length - 1) ? "中转换船" : "途经港";
      legRows.push({
        portCode: c.portCode,
        terminal: c.terminalName || c.terminalCode || "—",
        role,
        eta: fmtShortDt(c.eta).slice(5),
        etd: fmtShortDt(c.etd).slice(5),
        svc: leg.serviceLineCode || "",
        vessel: leg.vessel || "",
        voyage: leg.voyage || ""
      });
    });
  });

  box.innerHTML = `
    ${quoteHtml}
    <div class="lv-panel">
      <div class="lv-head">
        <strong>航线挂靠表（${esc(portLabel(sched.origin))} → ${esc(portLabel(sched.destination))}）</strong>
        <span class="lv-caption">点击蓝色船名自动查询官网实时动态</span>
      </div>
      <div class="table-wrap">
        <table class="lv-table">
          <thead>
            <tr>
              <th>#</th><th>港口</th><th>挂靠码头 (Terminal)</th><th>节点</th><th>ETA</th><th>ETD</th><th>航线 / 船名航次</th>
            </tr>
          </thead>
          <tbody>
            ${legRows.map((r, i) => `
              <tr>
                <td>${i + 1}</td>
                <td><strong>${esc(portLabel(r.portCode))}</strong> <span class="lv-caption">${esc(r.portCode)}</span></td>
                <td>${esc(r.terminal)}</td>
                <td>${esc(r.role)}</td>
                <td>${esc(r.eta)}</td>
                <td>${esc(r.etd)}</td>
                <td>${r.svc ? `<span class="lv-svc-badge">${esc(r.svc)}</span>` : ""}<button type="button" class="lv-vessel-btn" data-lv-jump-vessel="${esc(r.vessel)}">${esc(r.vessel)} ${esc(r.voyage)}</button></td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>
    </div>`;

  box.querySelectorAll("[data-lv-q]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [sz, d] = btn.dataset.lvQ.split(":");
      if (sz === "20") state.live.qty20 = Math.max(0, state.live.qty20 + Number(d));
      else state.live.qty40 = Math.max(0, state.live.qty40 + Number(d));
      renderLiveQuoteAndDetail();
    });
  });
  box.querySelectorAll("[data-lv-jump-vessel]").forEach((btn) => {
    btn.addEventListener("click", () => jumpToVessel(btn.dataset.lvJumpVessel));
  });
  $("lvOpenAdminFromEmptyBtn")?.addEventListener("click", () => openRateAdminModal("public"));
  $("lvCopyQuoteBtn")?.addEventListener("click", () => {
    const vesselStr = (sched.legs || []).map((l) => `${l.serviceLineCode ? `[${l.serviceLineCode}] ` : ""}${l.vessel} ${l.voyage}`).join(" → ");
    const r20 = rate.rate20 !== null && rate.rate20 !== undefined ? `USD ${rate.rate20}` : "未约定";
    const r40 = rate.rate40 !== null && rate.rate40 !== undefined ? `USD ${rate.rate40}` : "未约定";
    const txt = [
      `【SITC JIAXIANG 船期与海运报价】`,
      `航线: ${portLabel(sched.origin)}(${sched.origin}) → ${portLabel(sched.destination)}(${sched.destination})`,
      `船名航次: ${vesselStr}`,
      `ETD ${fmtShortDt(sched.etd)} → ETA ${fmtShortDt(sched.eta)} (${sched.days ?? "—"} 天)`,
      rate.isAgreement ? `协议号: ${rate.agreementCode}` : `价格类型: 公开市场表价`,
      `海运费: 20'GP ${r20} | 40'GP/HC ${r40}${rate.includes ? ` (${rate.includes})` : ""}`,
      rate.via ? `中转港 VIA: ${rate.via}` : "",
      (rate.originDd || rate.destDd) ? `D&D 免箱: ${[rate.originDd ? `起运港 ${rate.originDd}` : "", rate.destDd ? `目的港 ${rate.destDd}` : ""].filter(Boolean).join(" · ")}` : ""
    ].filter(Boolean).join("\n");
    copyTextSafe(txt, "已复制正式海运报价");
  });
}

async function exportLiveScheduleSamsungXlsx() {
  if (!state.live.schedules.length) {
    toast("请先查询东马实时船期后再导出");
    return;
  }
  try {
    const resp = await fetch(apiUrl("api/export/schedules-xlsx"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        origin: state.live.origin,
        destination: state.live.destination,
        schedules: state.live.schedules
      })
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `SITC船期_${state.live.origin}_${state.live.destination}_${todayIso().replace(/-/g, "")}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast("已导出客户版船期 Excel");
  } catch (err) {
    toast(err.message || "导出船期失败");
  }
}

function toggleEastMalaysiaLiveMode(originCode) {
  const isLive = LIVE_ORIGINS.some((o) => o.code === originCode);
  const panel = $("lvEastMyPanel");
  const shanghaiList = $("scheduleList");
  const shanghaiSec = document.querySelector("#scheduleView .section-title");
  if (!panel) return;

  if (!isLive) {
    state.live.origin = "";
    panel.hidden = true;
    if (shanghaiList) shanghaiList.hidden = false;
    if (shanghaiSec) shanghaiSec.hidden = false;
    return;
  }

  state.live.origin = originCode;
  panel.hidden = false;
  if (shanghaiList) shanghaiList.hidden = true;
  if (shanghaiSec) shanghaiSec.hidden = true;
  populateLiveDestOptions($("lvDestSearch")?.value || "");
  if (state.live.destination) fetchLiveSchedules();
}

// ============================================================================
// 5. UNIFIED RATE & AGREEMENT MAINTENANCE MODAL (EAST MY + 5 AGREEMENTS)
// ============================================================================
async function openRateAdminModal(mode = "public") {
  const modal = $("lvRateAdminModal");
  if (!modal) return;
  state.admin.mode = mode;
  modal.hidden = false;
  renderAdminModalContent();
  const [r1, r2] = await Promise.allSettled([
    fetch(apiUrl("api/rates"), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    fetch(apiUrl("api/agreements"), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))
  ]);
  if (r1.status === "fulfilled" && r1.value?.ok) applyRatesStore(r1.value);
  if (r2.status === "fulfilled" && r2.value?.ok) state.agreementsAdminStore = r2.value;
  renderAdminModalContent();
}

function renderAdminModalContent() {
  const isPub = state.admin.mode === "public";
  $("lvAdminModePublic")?.classList.toggle("active", isPub);
  $("lvAdminModeAg")?.classList.toggle("active", !isPub);
  const host = $("lvAdminModalBody");
  if (!host) return;

  if (isPub) {
    const items = state.ratesStore.items || [];
    const origins = state.ratesStore.origins || [];
    const warnings = state.ratesStore.warnings || [];
    const q = state.admin.search.trim().toLowerCase();
    const rows = items.filter((it) => {
      if (state.admin.originFilter !== "ALL" && it.originCode !== state.admin.originFilter) return false;
      if (!q) return true;
      return `${it.originCode} ${it.podCode} ${it.podNameEn || ""} ${it.podNameCn || ""} ${it.area || ""}`.toLowerCase().includes(q);
    });

    host.innerHTML = `
      <div class="lv-head">
        <div class="lv-chip-row">
          <button type="button" class="lv-chip ${state.admin.originFilter === "ALL" ? "active" : ""}" data-a-orig="ALL">全部 (${items.length})</button>
          ${origins.map((o) => `<button type="button" class="lv-chip ${state.admin.originFilter === o.code ? "active" : ""}" data-a-orig="${esc(o.code)}">${esc(o.label)} (${o.count})</button>`).join("")}
        </div>
        <div class="lv-chip-row">
          <input type="search" class="lv-input" id="lvAdminSearchBox" value="${esc(state.admin.search)}" placeholder="搜索目的港或区域…" />
          <input type="file" id="lvPubUploadInput" hidden accept=".xlsx,.csv" />
          <button type="button" class="lv-btn primary" id="lvPubUploadBtn">上传价格表 (.xlsx/.csv)</button>
          <a class="lv-btn" href="${esc(apiUrl("api/rates/template-xlsx?mode=current"))}">导出当前表 (.xlsx)</a>
        </div>
      </div>
      ${warnings.length ? `<div class="lv-warn-banner"><strong>⚠️ 数据复核提示（${warnings.length} 项）：</strong>${warnings.slice(0, 4).map(esc).join("；")}</div>` : ""}
      <div class="table-wrap">
        <table class="lv-table">
          <thead><tr><th>起运港</th><th>目的港</th><th>区域</th><th>20'GP</th><th>40'HQ</th><th>公式 / 备注</th><th>操作</th></tr></thead>
          <tbody>
            ${rows.slice(0, 120).map((it) => `
              <tr data-r-pol="${esc(it.originCode)}" data-r-pod="${esc(it.podCode)}">
                <td><strong>${esc(it.originCode)}</strong></td>
                <td><strong>${esc(it.podNameCn || it.podNameEn)}</strong> <span class="lv-caption">${esc(it.podCode)}</span></td>
                <td>${esc(it.area || "")}</td>
                <td><input class="lv-input num" type="number" data-rf="rate20" value="${it.rate20 ?? ""}" /></td>
                <td><input class="lv-input num" type="number" data-rf="rate40" value="${it.rate40 ?? ""}" /></td>
                <td><input class="lv-input" type="text" data-rf="includes" value="${esc(it.includes || "INCL LSS")}" />${it.formulaBreakdown ? `<div class="lv-caption">${esc(it.formulaBreakdown)}</div>` : ""}</td>
                <td><button type="button" class="lv-btn primary" data-r-save="1">保存</button></td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>`;

    host.querySelectorAll("[data-a-orig]").forEach((b) => b.addEventListener("click", () => {
      state.admin.originFilter = b.dataset.aOrig;
      renderAdminModalContent();
    }));
    $("lvAdminSearchBox")?.addEventListener("input", (e) => {
      state.admin.search = e.target.value;
      renderAdminModalContent();
    });
    $("lvPubUploadBtn")?.addEventListener("click", () => $("lvPubUploadInput")?.click());
    $("lvPubUploadInput")?.addEventListener("change", async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      const base64 = await readFileAsDataUrl(f);
      const resp = await fetch(apiUrl("api/rates/import"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: f.name, mimeType: f.type, base64, mode: "replace_origins" })
      });
      const data = await resp.json();
      if (resp.ok && data?.ok) {
        applyRatesStore(data);
        renderAdminModalContent();
        renderLiveQuoteAndDetail();
        toast(`成功导入 ${data.imported_count} 条市场运价`);
      } else toast(data?.message || "导入失败");
    });
    host.querySelectorAll("[data-r-save]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const tr = btn.closest("tr");
        const originCode = tr.dataset.rPol;
        const podCode = tr.dataset.rPod;
        const origRec = items.find((x) => x.originCode === originCode && x.podCode === podCode) || {};
        const resp = await fetch(apiUrl("api/rates/item"), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...origRec,
            rate20: Number(tr.querySelector('[data-rf="rate20"]').value),
            rate40: Number(tr.querySelector('[data-rf="rate40"]').value),
            includes: tr.querySelector('[data-rf="includes"]').value.trim(),
            rateExpr: ""
          })
        });
        const data = await resp.json();
        if (resp.ok && data?.ok) {
          applyRatesStore(data);
          renderAdminModalContent();
          renderLiveQuoteAndDetail();
          toast(`已保存 ${originCode} → ${podCode}`);
        } else toast(data?.message || "保存失败");
      });
    });
    return;
  }

  // Agreement tab
  const store = state.agreementsAdminStore || { items: [], agreements: [], warnings: [] };
  const items = store.items || [];
  const ags = store.agreements || [];
  const warnings = store.warnings || [];
  const q = state.admin.search.trim().toLowerCase();
  const rows = items.filter((it) => {
    if (state.admin.codeFilter !== "ALL" && it.agreementCode !== state.admin.codeFilter) return false;
    if (!q) return true;
    return `${it.agreementCode} ${it.originCode} ${it.podCode} ${it.podNameEn || ""} ${it.podNameCn || ""} ${it.via || ""}`.toLowerCase().includes(q);
  });

  host.innerHTML = `
    <div class="lv-head">
      <div class="lv-chip-row">
        <button type="button" class="lv-chip ${state.admin.codeFilter === "ALL" ? "active" : ""}" data-a-code="ALL">全部协议 (${items.length})</button>
        ${ags.map((a) => `<button type="button" class="lv-chip ${state.admin.codeFilter === a.code ? "active" : ""}" data-a-code="${esc(a.code)}">${esc(a.code)} (${a.count})</button>`).join("")}
      </div>
      <div class="lv-chip-row">
        <input type="search" class="lv-input" id="lvAdminSearchBox" value="${esc(state.admin.search)}" placeholder="搜索协议号或港口…" />
        <input type="file" id="lvAgUploadInput" hidden accept=".xlsx,.csv" />
        <button type="button" class="lv-btn primary" id="lvAgUploadBtn">上传协议表 (.xlsx/.csv)</button>
        <a class="lv-btn" href="${esc(apiUrl("api/agreements/template-xlsx?mode=current"))}">导出协议表 (.xlsx)</a>
      </div>
    </div>
    ${warnings.length ? `<div class="lv-warn-banner"><strong>⚠️ 协议价复核提示：</strong>${warnings.map(esc).join("；")}</div>` : ""}
    <div class="table-wrap">
      <table class="lv-table">
        <thead><tr><th>协议号</th><th>起运港</th><th>目的港</th><th>VIA</th><th>卖价 20'GP</th><th>卖价 40'HC</th><th>底价 20'/40'（仅后台）</th><th>附加费 / D&D</th><th>操作</th></tr></thead>
        <tbody>
          ${rows.slice(0, 120).map((it) => `
            <tr data-ag-code="${esc(it.agreementCode)}" data-ag-pol="${esc(it.originCode)}" data-ag-pod="${esc(it.podCode)}">
              <td><strong>${esc(it.agreementCode)}</strong></td>
              <td>${esc(it.originCode)}</td>
              <td><strong>${esc(it.podNameCn || it.podNameEn)}</strong> <span class="lv-caption">${esc(it.podCode)}</span></td>
              <td><input class="lv-input" type="text" data-af="via" value="${esc(it.via || "")}" /></td>
              <td><input class="lv-input num" type="number" data-af="rate20" value="${it.rate20 ?? ""}" placeholder="—" /></td>
              <td><input class="lv-input num" type="number" data-af="rate40" value="${it.rate40 ?? ""}" placeholder="—" /></td>
              <td><input class="lv-input cost" type="number" data-af="cost20" value="${it.cost20 ?? ""}" placeholder="20底" /> <input class="lv-input cost" type="number" data-af="cost40" value="${it.cost40 ?? ""}" placeholder="40底" /></td>
              <td><input class="lv-input" type="text" data-af="includes" value="${esc(it.includes || "")}" />${(it.originDd || it.destDd) ? `<div class="lv-caption">${esc([it.originDd, it.destDd].filter(Boolean).join(" / "))}</div>` : ""}</td>
              <td><button type="button" class="lv-btn primary" data-ag-save="1">保存</button></td>
            </tr>`).join("")}
        </tbody>
      </table>
    </div>`;

  host.querySelectorAll("[data-a-code]").forEach((b) => b.addEventListener("click", () => {
    state.admin.codeFilter = b.dataset.aCode;
    renderAdminModalContent();
  }));
  $("lvAdminSearchBox")?.addEventListener("input", (e) => {
    state.admin.search = e.target.value;
    renderAdminModalContent();
  });
  $("lvAgUploadBtn")?.addEventListener("click", () => $("lvAgUploadInput")?.click());
  $("lvAgUploadInput")?.addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const base64 = await readFileAsDataUrl(f);
    const resp = await fetch(apiUrl("api/agreements/import"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: f.name, mimeType: f.type, base64, mode: "replace_codes" })
    });
    const data = await resp.json();
    if (resp.ok && data?.ok) {
      state.agreementsAdminStore = data;
      renderAdminModalContent();
      resolveLiveAgreementForCurrentLane();
      toast(`成功导入 ${data.imported_count} 条协议价`);
    } else toast(data?.message || "导入失败");
  });
  host.querySelectorAll("[data-ag-save]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const tr = btn.closest("tr");
      const agreementCode = tr.dataset.agCode;
      const originCode = tr.dataset.agPol;
      const podCode = tr.dataset.agPod;
      const origRec = items.find((x) => x.agreementCode === agreementCode && x.originCode === originCode && x.podCode === podCode) || {};
      const resp = await fetch(apiUrl("api/agreements/item"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...origRec,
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
        state.agreementsAdminStore = data;
        renderAdminModalContent();
        resolveLiveAgreementForCurrentLane();
        toast(`已保存协议 ${agreementCode} (${originCode} → ${podCode})`);
      } else toast(data?.message || "保存失败");
    });
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("读取文件失败"));
    reader.readAsDataURL(file);
  });
}

function wireEastMalaysiaScheduleBridge() {
  const originSel = $("originSelect");
  if (originSel) {
    for (const o of LIVE_ORIGINS) {
      if (![...originSel.options].some((opt) => opt.value === o.code)) {
        const opt = document.createElement("option");
        opt.value = o.code;
        opt.textContent = o.label;
        originSel.appendChild(opt);
      }
    }
    originSel.addEventListener("change", () => toggleEastMalaysiaLiveMode(originSel.value));
  }

  $("lvDestSearch")?.addEventListener("input", (e) => populateLiveDestOptions(e.target.value));
  $("lvDestSelect")?.addEventListener("change", (e) => {
    state.live.destination = e.target.value;
    state.live.selectedId = null;
    if (state.live.destination) fetchLiveSchedules();
  });
  document.querySelectorAll("[data-lv-span]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.live.spanWeeks = Number(btn.dataset.lvSpan) || 3;
      document.querySelectorAll("[data-lv-span]").forEach((b) => b.classList.toggle("active", b === btn));
      if (state.live.origin && state.live.destination) fetchLiveSchedules();
    });
  });
  $("lvTabDirectBtn")?.addEventListener("click", () => {
    state.live.modeTab = "direct";
    state.live.selectedId = state.live.direct[0]?.id || null;
    renderLiveScheduleList();
    renderLiveQuoteAndDetail();
  });
  $("lvTabTransBtn")?.addEventListener("click", () => {
    state.live.modeTab = "trans";
    state.live.selectedId = state.live.trans[0]?.id || null;
    renderLiveScheduleList();
    renderLiveQuoteAndDetail();
  });
  $("lvExportSchedBtn")?.addEventListener("click", exportLiveScheduleSamsungXlsx);
  $("lvOpenRateAdminBtn")?.addEventListener("click", () => openRateAdminModal("public"));
  $("lvOpenAgAdminBtn")?.addEventListener("click", () => openRateAdminModal("agreement"));
  $("lvAdminModePublic")?.addEventListener("click", () => { state.admin.mode = "public"; renderAdminModalContent(); });
  $("lvAdminModeAg")?.addEventListener("click", () => { state.admin.mode = "agreement"; renderAdminModalContent(); });
  $("lvAdminCloseBtn")?.addEventListener("click", () => { if ($("lvRateAdminModal")) $("lvRateAdminModal").hidden = true; });
  $("lvRateAdminModal")?.addEventListener("click", (e) => {
    if (e.target === $("lvRateAdminModal")) $("lvRateAdminModal").hidden = true;
  });

  // Sync main's #agreementInput & #departureDate with East Malaysia live panel
  let agTimer = null;
  $("agreementInput")?.addEventListener("input", () => {
    if (!state.live.origin) return;
    clearTimeout(agTimer);
    agTimer = setTimeout(() => resolveLiveAgreementForCurrentLane(), 320);
  });
  $("departureDate")?.addEventListener("change", () => {
    if (state.live.origin && state.live.destination) fetchLiveSchedules();
  });
}

// ============================================================================
// BOOT
// ============================================================================
function boot() {
  wireVesselTabNavigation();
  wireVesselMovementUi();
  wireOfficialTrackingUpgrade();
  wireEastMalaysiaScheduleBridge();
  loadLiveRatesAndNetwork();
  window.__SITC_LIVE_BRIDGE__ = {
    jumpToVessel,
    openRateAdminModal,
    fetchLiveSchedules,
    runOfficialTrackingQuery
  };
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
