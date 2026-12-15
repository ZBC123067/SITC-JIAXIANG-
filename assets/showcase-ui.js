/* SITC JIAXIANG · P10-R3.1 Showcase UI Module (ES Module)
 * Orchestrates:
 *   - B2/C5: Quick origin chips (config-driven) & Home Empty State
 *   - C3: Desktop Horizontal Port Rotation Timeline + Mobile Vertical Collapsible Timeline
 *   - D: Estimated Vessel Position (positionAt, 4 states, 1x/10x/50x simulation without redrawing polylines)
 *   - E: Contact Port slide-over drawer / Bottom Sheet / inline empty card + WeChat-safe 3-tier copy
 *   - F: Capabilities check (auto-hide image/camera when OCR disabled + accurate privacy notice)
 *   - H2-H6: Official B/L Tracking 2.0 (unified single/batch, NDJSON streaming progress, 8-step timeline, 3-sheet .xlsx export)
 */

import {
  buildVoyageTrack,
  currentWallClockAsCalendarMs,
  parseOfficialCalendarMs,
  positionAt,
  VOYAGE_POSITION_DISCLAIMER
} from "./voyage-position.js?v=30";

import {
  parseBatchBlInput,
  TRACKING_STEPS
} from "./tracking-status.js?v=30";

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getBridge() {
  return window.__SITC_APP_BRIDGE__ || null;
}

function apiUrl(relPath) {
  const b = getBridge();
  if (b && typeof b.apiUrl === "function") return b.apiUrl(relPath);
  const base = String(window.SITC_API_BASE_URL || "").trim().replace(/\/+$/, "");
  const clean = String(relPath || "").replace(/^\.\//, "").replace(/^\/+/, "");
  return base ? `${base}/${clean}` : `./${clean}`;
}

function showToast(msg) {
  const b = getBridge();
  if (b && typeof b.showToast === "function") {
    b.showToast(msg);
    return;
  }
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(window.__sxToastTimer);
  window.__sxToastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

/**
 * WeChat-safe 3-tier copy utility:
 *   1. navigator.clipboard.writeText
 *   2. document.execCommand('copy')
 *   3. Manual select-all modal (#sxCopyFallbackModal)
 */
async function safeCopyText(text, successMsg = "已复制到剪贴板") {
  const payload = String(text || "").trim();
  if (!payload) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function" && window.isSecureContext) {
      await navigator.clipboard.writeText(payload);
      showToast(successMsg);
      return true;
    }
  } catch {}

  try {
    const ta = document.createElement("textarea");
    ta.value = payload;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, payload.length);
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    if (ok) {
      showToast(successMsg);
      return true;
    }
  } catch {}

  const modal = $("sxCopyFallbackModal");
  const ta = $("sxCopyFallbackTextarea");
  if (modal && ta) {
    ta.value = payload;
    modal.classList.remove("hidden");
    setTimeout(() => {
      ta.focus();
      ta.select();
    }, 30);
  }
  return false;
}

const WEEKDAYS_CN = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function formatTlDateDay(iso) {
  const ms = parseOfficialCalendarMs(iso);
  if (!Number.isFinite(ms)) return { dateDay: "—", hm: "" };
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return {
    dateDay: `${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${WEEKDAYS_CN[d.getUTCDay()]}`,
    hm: `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`
  };
}

function formatCalendarClock(ms) {
  if (!Number.isFinite(ms)) return "—";
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

function daysBetweenCalendar(aIso, bIso) {
  const ma = parseOfficialCalendarMs(aIso);
  const mb = parseOfficialCalendarMs(bIso);
  if (!Number.isFinite(ma) || !Number.isFinite(mb) || mb <= ma) return null;
  const days = (mb - ma) / 86_400_000;
  if (days < 1) return "不足1天";
  return `${Math.max(1, Math.round(days))} 天`;
}

// ============================================================================
// STATE
// ============================================================================
const uiState = {
  quickPorts: null,
  portContacts: null,
  capabilities: null,
  showAllEastMyChips: false,
  currentSchedule: null,
  currentTrack: null,
  tlViewMode: "timeline", // "timeline" | "table"
  lastEstPos: null,
  simMode: "now", // "now" | "play"
  simPlaying: false,
  simCursorMs: null,
  simRafId: null,
  simLastFrameTs: 0,
  simMarker: null,
  tracking: {
    running: false,
    abortCtrl: null,
    items: [],
    selectedBlNo: null,
    stepFilter: "all",
    showAllContainers: false,
    cntrStatusFilter: "all",
    detailLoadingKey: null
  }
};

// ============================================================================
// 1. LOAD CONFIGS & CAPABILITIES (B2, E1, F4/F5/F6)
// ============================================================================
async function loadShowcaseConfigs() {
  const [quickRes, contactsRes, capRes] = await Promise.allSettled([
    fetch("./assets/config/quick-ports.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    fetch("./assets/config/port-contacts.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    fetch(apiUrl("api/intake/capabilities"), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))
  ]);

  if (quickRes.status === "fulfilled" && quickRes.value) {
    uiState.quickPorts = quickRes.value;
    const map = {};
    for (const p of [...(quickRes.value.quick_origins || []), ...(quickRes.value.quick_destinations || [])]) {
      if (p?.code) {
        map[p.code.toUpperCase()] = {
          port_code: p.code.toUpperCase(),
          port_name: p.label_en || p.code.toUpperCase(),
          port_name_cn: p.label || p.label_en || p.code.toUpperCase(),
          country_code: p.code.slice(0, 2).toUpperCase(),
          region: "SEA",
          coordinate_verified: true
        };
      }
    }
    window.__SITC_QUICK_PORT_NAMES__ = map;
  }
  if (contactsRes.status === "fulfilled" && contactsRes.value) uiState.portContacts = contactsRes.value;
  if (capRes.status === "fulfilled" && capRes.value) {
    uiState.capabilities = capRes.value;
    applyIntakeCapabilities(capRes.value);
  }
}

function applyIntakeCapabilities(cap) {
  if (!cap) return;
  const ocrAvailable = cap.ocr_available !== false;
  if (!ocrAvailable) {
    // F5: Gracefully hide image/camera buttons if server runtime cannot run OCR
    $("intakeCameraBtn")?.classList.add("hidden");
    const fileInp = $("intakeFileInput");
    if (fileInp) {
      fileInp.setAttribute("accept", ".pdf,.xlsx,.csv,.docx,.txt,.eml,application/pdf");
    }
  }
  const pasteHint = document.querySelector("#intakePastePanel .intake-paste-foot small");
  if (pasteHint && cap.privacy_notice) {
    pasteHint.textContent = cap.privacy_notice;
  }
}

// ============================================================================
// 2. HOME EMPTY STATE & QUICK ORIGIN CHIPS (B2 + C5)
// ============================================================================
function renderHomeEmptyState({ container, origin = "", recentQueries = [], portsMap = {} }) {
  if (!container) return;
  const b = getBridge();
  const quickList = uiState.quickPorts?.quick_origins || [
    { code: "MYKCH", label: "古晋", featured: true },
    { code: "MYBTU", label: "民都鲁", featured: true },
    { code: "MYBKI", label: "亚庇", featured: true },
    { code: "CNSHA", label: "上海", featured: true }
  ];
  const visibleOrigins = uiState.showAllEastMyChips
    ? quickList
    : quickList.filter((p) => p.featured !== false);
  const extraCount = quickList.length - quickList.filter((p) => p.featured !== false).length;

  const quickDestList = uiState.quickPorts?.quick_destinations || [
    { code: "CNSHA", label: "上海" },
    { code: "MYKCH", label: "古晋" },
    { code: "MYBTU", label: "民都鲁" },
    { code: "CNSHK", label: "蛇口" }
  ];

  const privacyLine = uiState.capabilities?.privacy_notice || "";
  const ocrAvailable = uiState.capabilities?.ocr_available !== false;

  const recentHtml = recentQueries.length
    ? `
      <div>
        <div class="sx-chip-section-title"><span>最近查询</span></div>
        <div class="sx-quick-chips">
          ${recentQueries.slice(0, 5).map((r) => {
            const p1 = portsMap[r.origin]?.port_name_cn || r.origin;
            const p2 = portsMap[r.destination]?.port_name_cn || r.destination;
            return `<button type="button" class="sx-port-chip" data-home-lane="${escapeHtml(r.origin)}|${escapeHtml(r.destination)}">${escapeHtml(p1)} → ${escapeHtml(p2)}</button>`;
          }).join("")}
        </div>
      </div>`
    : "";

  const destPromptHtml = origin
    ? `
      <div>
        <div class="sx-chip-section-title"><span>已选起运港 ${escapeHtml(b?.portName(origin) || origin)} · 请选择常用目的港</span></div>
        <div class="sx-quick-chips">
          ${quickDestList.filter((d) => d.code !== origin).map((d) => `
            <button type="button" class="sx-port-chip" data-home-dest="${escapeHtml(d.code)}">
              <span>${escapeHtml(d.label)}</span><small>${escapeHtml(d.code)}</small>
            </button>`).join("")}
        </div>
      </div>`
    : "";

  container.innerHTML = `
    <div class="sx-home-empty" data-home-empty="1">
      <div class="sx-home-hero">
        <h2>选择起运港与目的港，即刻查看 SITC 东南亚航线船期</h2>
        <p>只需两步选择，结果自动呈现；支持直达与中转方案对比、动态航线预览与一键联系口岸。</p>
      </div>

      <div>
        <div class="sx-chip-section-title">
          <span>快捷起运港（东马 · 上海）</span>
          ${extraCount > 0 ? `<button type="button" class="sx-mini-copy-btn" id="sxToggleMoreOriginsBtn">${uiState.showAllEastMyChips ? "收起" : `更多东马港 +${extraCount}`}</button>` : ""}
        </div>
        <div class="sx-quick-chips">
          ${visibleOrigins.map((p) => `
            <button type="button" class="sx-port-chip ${origin === p.code ? "active" : ""}" data-home-origin="${escapeHtml(p.code)}" style="${origin === p.code ? "border-color:var(--sx-brand);background:var(--sx-brand-soft);color:var(--sx-brand)" : ""}">
              <span>${escapeHtml(p.label)}</span><small>${escapeHtml(p.code)}</small>
            </button>`).join("")}
        </div>
      </div>

      ${destPromptHtml}
      ${recentHtml}

      <div class="sx-upload-home-card">
        <strong>已有订舱托书或货代资料？</strong>
        <p>直接上传 PDF / Excel / Word${ocrAvailable ? " / 图片" : ""} 或粘贴货物信息，系统自动识别起运港、目的港与货物信息并查询船期。</p>
        <div class="sx-upload-home-btns">
          <button type="button" class="sx-act-btn primary" id="sxHomeUploadBtn" style="min-height:40px">上传订舱资料</button>
          <button type="button" class="sx-act-btn" id="sxHomePasteBtn" style="min-height:40px">粘贴托书 / 一句话查</button>
        </div>
        ${privacyLine ? `<div class="sx-privacy-note">${escapeHtml(privacyLine)}</div>` : ""}
      </div>
    </div>`;

  container.querySelector("#sxToggleMoreOriginsBtn")?.addEventListener("click", () => {
    uiState.showAllEastMyChips = !uiState.showAllEastMyChips;
    renderHomeEmptyState({ container, origin, recentQueries, portsMap });
  });

  container.querySelectorAll("[data-home-origin]").forEach((btn) => {
    btn.addEventListener("click", () => {
      b?.selectPort("origin", btn.dataset.homeOrigin, { triggerSearch: true });
    });
  });

  container.querySelectorAll("[data-home-dest]").forEach((btn) => {
    btn.addEventListener("click", () => {
      b?.selectPort("destination", btn.dataset.homeDest, { triggerSearch: true });
    });
  });

  container.querySelectorAll("[data-home-lane]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [o, d] = String(btn.dataset.homeLane || "").split("|");
      if (o && d) b?.applyLane(o, d);
    });
  });

  container.querySelector("#sxHomeUploadBtn")?.addEventListener("click", () => $("intakeFileInput")?.click());
  container.querySelector("#sxHomePasteBtn")?.addEventListener("click", () => {
    const pastePanel = $("intakePastePanel");
    if (pastePanel) {
      pastePanel.classList.remove("hidden");
      $("intakePasteTextarea")?.focus();
    }
  });
}

// ============================================================================
// 3. HORIZONTAL (DESKTOP) & VERTICAL (MOBILE) PORT ROTATION TIMELINE (C3)
// ============================================================================
function extractRotationNodes(schedule, portsMap = {}) {
  const legs = Array.isArray(schedule?.legs) && schedule.legs.length ? schedule.legs : [];
  const nodes = [];

  legs.forEach((leg, legIdx) => {
    const vesselLabel = `${leg.vessel || leg.vessel_name || ""} ${leg.voyage || leg.voyage_number || ""}`.trim();
    const calls = Array.isArray(leg.fullRotation) && leg.fullRotation.length >= 2
      ? leg.fullRotation
      : (Array.isArray(leg.port_calls) && leg.port_calls.length >= 2
        ? leg.port_calls
        : [
            { portCode: leg.from || leg.origin, etd: leg.depart || leg.etd, eta: null },
            { portCode: leg.to || leg.destination, eta: leg.arrive || leg.eta, etd: null }
          ]);

    // Slice fullRotation between leg.from and leg.to when fullRotation contains earlier/later ports
    const fromCode = String(leg.from || leg.origin || "").toUpperCase();
    const toCode = String(leg.to || leg.destination || "").toUpperCase();
    let startIdx = calls.findIndex((c) => String(c.portCode || c.port_code || "").toUpperCase() === fromCode);
    let endIdx = -1;
    for (let i = Math.max(0, startIdx); i < calls.length; i += 1) {
      if (String(calls[i].portCode || calls[i].port_code || "").toUpperCase() === toCode) {
        endIdx = i;
        break;
      }
    }
    const sliced = (startIdx >= 0 && endIdx > startIdx) ? calls.slice(startIdx, endIdx + 1) : calls;

    sliced.forEach((c, idx) => {
      const code = String(c.portCode || c.port_code || "").toUpperCase();
      const info = portsMap[code] || {};
      const cn = info.port_name_cn || c.portNameCn || c.portName || code;
      const en = info.port_name || c.portName || code;
      const isOrigin = legIdx === 0 && idx === 0;
      const isDest = legIdx === legs.length - 1 && idx === sliced.length - 1;
      const isTransferArrival = legIdx < legs.length - 1 && idx === sliced.length - 1;
      const isTransferDeparture = legIdx > 0 && idx === 0;

      if (isTransferDeparture && nodes.length > 0) {
        // Merge with previous leg's arrival transfer node
        const prev = nodes[nodes.length - 1];
        prev.role = "transfer";
        prev.nextEtd = c.etd || leg.depart || leg.etd || null;
        prev.nextVesselLabel = vesselLabel;
        prev.nextLegIndex = legIdx;
        prev.dwellText = daysBetweenCalendar(prev.eta, prev.nextEtd);
        return;
      }

      const role = isOrigin ? "origin" : (isDest ? "destination" : (isTransferArrival ? "transfer" : "intermediate"));
      nodes.push({
        portCode: code,
        portNameCn: cn,
        portNameEn: en,
        role,
        legIndex: legIdx,
        vesselLabel,
        eta: c.eta || null,
        etd: c.etd || null,
        nextEtd: null,
        nextVesselLabel: null,
        dwellText: (!isOrigin && !isDest && c.eta && c.etd) ? daysBetweenCalendar(c.eta, c.etd) : null
      });
    });
  });

  return nodes;
}

function renderDesktopHorizontalTimeline(schedule, portsMap = {}, estPos = null) {
  const summaryEl = $("sxTimelineSummary");
  const trackEl = $("sxTimelineTrack");
  if (!summaryEl || !trackEl) return;

  if (!schedule) {
    summaryEl.innerHTML = `<span>选择左侧船期，即可查看逐港到港顺序与预估航位</span>`;
    trackEl.innerHTML = `<div class="sx-tl-empty">请在顶部选择起运港与目的港查看官方船期到港顺序</div>`;
    return;
  }

  uiState.lastEstPos = estPos || null;
  const b = getBridge();
  const originCn = b?.portName(schedule.origin) || schedule.origin;
  const destCn = b?.portName(schedule.destination) || schedule.destination;
  const isTransfer = (schedule.transfers || 0) > 0;
  const vesselsHtml = (schedule.legs || []).map((l) => {
    const vName = String(l.vessel || "").trim();
    const full = `${vName} ${l.voyage || ""}`.trim();
    if (!vName) return escapeHtml(full);
    return `<button type="button" class="sx-vessel-link" data-jump-vessel="${escapeHtml(vName)}" title="点击查看 ${escapeHtml(vName)} 船舶动态">${escapeHtml(full)}</button>`;
  }).join(` <span class="sx-vessel-sep">→</span> `);
  const daysText = schedule.days !== null && schedule.days !== undefined ? `总航程 ${schedule.days} 天` : "";

  summaryEl.innerHTML = `
    <span class="sx-tl-route-title">${escapeHtml(schedule.origin)} ${escapeHtml(originCn)} → ${escapeHtml(schedule.destination)} ${escapeHtml(destCn)}</span>
    <span class="sx-tl-badge ${isTransfer ? "transfer" : "direct"}">${isTransfer ? `中转 ${schedule.transfers} 次` : "直达"}</span>
    ${daysText ? `<span style="color:var(--sx-muted);font-weight:500">${escapeHtml(daysText)}</span>` : ""}
    <span class="sx-tl-vessels-wrap">· ${vesselsHtml}</span>`;

  const nodes = extractRotationNodes(schedule, portsMap);
  const prevBtn = $("sxTlPrevBtn");
  const nextBtn = $("sxTlNextBtn");
  const scrollWrap = $("sxTlScrollWrap");
  if (!nodes.length) {
    trackEl.classList.remove("is-compact", "is-table-mode");
    trackEl.innerHTML = `<div class="sx-tl-empty">暂无挂靠港序明细</div>`;
    prevBtn?.classList.add("hidden");
    nextBtn?.classList.add("hidden");
    return;
  }

  // Table Mode (SITC ebusiness style compact call table)
  if (uiState.tlViewMode === "table") {
    trackEl.classList.remove("is-compact");
    trackEl.classList.add("is-table-mode");
    prevBtn?.classList.add("hidden");
    nextBtn?.classList.add("hidden");
    const roleLabel = (role) => (role === "origin" ? "起运港" : role === "destination" ? "目的港" : role === "transfer" ? "中转换船" : "途经港");
    const rowsHtml = nodes.map((n, idx) => {
      const vRaw = String(n.vesselLabel || "").trim();
      const vOnly = vRaw.split(/\s+/).slice(0, -1).join(" ") || vRaw;
      const vesselBtn = vRaw
        ? `<button type="button" class="sx-vessel-link" data-jump-vessel="${escapeHtml(vOnly)}" title="点击查看 ${escapeHtml(vOnly)} 船舶动态">${escapeHtml(vRaw)}</button>`
        : "—";
      const nextV = n.role === "transfer" && n.nextVesselLabel
        ? ` → <button type="button" class="sx-vessel-link" data-jump-vessel="${escapeHtml(n.nextVesselLabel.split(/\s+/).slice(0, -1).join(" ") || n.nextVesselLabel)}">${escapeHtml(n.nextVesselLabel)}</button>`
        : "";
      const etaTxt = n.role === "origin" ? "—" : (n.eta ? String(n.eta).replace("T", " ").slice(5, 16) : "—");
      const etdIso = n.role === "transfer" ? n.nextEtd : n.etd;
      const etdTxt = n.role === "destination" ? "—" : (etdIso ? String(etdIso).replace("T", " ").slice(5, 16) : "—");
      return `
        <tr class="sx-tl-tbl-row is-${escapeHtml(n.role)}" data-tl-port="${escapeHtml(n.portCode)}">
          <td>${idx + 1}</td>
          <td><strong>${escapeHtml(n.portNameCn)}</strong> <small>${escapeHtml(n.portCode)}</small></td>
          <td><span class="sx-tl-role-tag is-${escapeHtml(n.role)}">${roleLabel(n.role)}</span></td>
          <td class="sx-time">${escapeHtml(etaTxt)}</td>
          <td class="sx-time">${escapeHtml(etdTxt)}</td>
          <td>${escapeHtml(n.dwellText || "—")}</td>
          <td>${vesselBtn}${nextV}</td>
        </tr>`;
    }).join("");
    trackEl.innerHTML = `
      <table class="sx-tl-table">
        <thead><tr><th>#</th><th>港口</th><th>节点</th><th>ETA</th><th>ETD</th><th>停靠/等待</th><th>船名航次（点船名查动态）</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>`;
    trackEl.querySelectorAll("tr[data-tl-port]").forEach((el) => {
      el.addEventListener("click", (e) => {
        if (e.target.closest("[data-jump-vessel]")) return;
        b?.flyToPort(el.dataset.tlPort);
      });
    });
    return;
  }

  // Adaptive Horizontal Timeline Mode (fits all <=9 stops cleanly inside right pane without clipping destination!)
  trackEl.classList.remove("is-table-mode");
  trackEl.classList.toggle("is-compact", nodes.length >= 6);
  trackEl.dataset.nodeCount = String(nodes.length);

  const parts = [];
  const compact = nodes.length >= 6;
  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i];
    const isMajor = n.role === "origin" || n.role === "destination";
    const isTransferNode = n.role === "transfer";
    const nodeCls = isTransferNode ? "is-transfer" : (isMajor ? "is-major" : "is-minor");

    let timeHtml = "";
    if (n.role === "origin") {
      const f = formatTlDateDay(n.etd || schedule.etd);
      timeHtml = `<strong>${escapeHtml(compact ? f.dateDay.slice(0, 5) : f.dateDay)}</strong><small>${escapeHtml(f.hm)}</small>`;
    } else if (n.role === "destination") {
      const f = formatTlDateDay(n.eta || schedule.eta);
      timeHtml = `<strong>${escapeHtml(compact ? f.dateDay.slice(0, 5) : f.dateDay)}</strong><small>${escapeHtml(f.hm)}</small>`;
    } else if (isTransferNode) {
      const fa = formatTlDateDay(n.eta);
      const fd = formatTlDateDay(n.nextEtd);
      timeHtml = `<small>到 ${escapeHtml(fa.dateDay.slice(0, 5))}</small><small>开 ${escapeHtml(fd.dateDay.slice(0, 5))}</small>`;
    } else {
      const fa = formatTlDateDay(n.eta);
      const fd = formatTlDateDay(n.etd);
      timeHtml = `<small>${escapeHtml(fa.dateDay.slice(0, 5))}${compact ? "" : ` ${escapeHtml(fa.hm)}`}</small>${n.etd ? `<small>开 ${escapeHtml(fd.dateDay.slice(0, 5))}</small>` : ""}`;
    }

    const shipAtNode = estPos && estPos.state === "in_port" && estPos.currentPortCode === n.portCode;
    const extraPill = isTransferNode
      ? `<span class="sx-tl-transfer-pill" title="${escapeHtml(`${n.vesselLabel} → ${n.nextVesselLabel || ""}`)}">换船${n.dwellText ? `·${escapeHtml(n.dwellText)}` : ""}</span>`
      : (n.dwellText && !compact ? `<span class="sx-tl-dwell-pill">停 ${escapeHtml(n.dwellText)}</span>` : "");

    parts.push(`
      <div class="sx-tl-node ${nodeCls}" data-tl-port="${escapeHtml(n.portCode)}" title="${escapeHtml(`${n.portNameCn} (${n.portNameEn} · ${n.portCode})`)}">
        <div class="sx-tl-time-box">${timeHtml}</div>
        <div class="sx-tl-dot-row">
          ${shipAtNode ? `<span class="sx-tl-ship-est" style="top:-20px">🚢</span>` : ""}
          <span class="sx-tl-dot"></span>
        </div>
        <div class="sx-tl-port-box">
          <span class="sx-tl-port-cn">${escapeHtml(n.portNameCn)}</span>
          <span class="sx-tl-port-code">${escapeHtml(n.portCode)}</span>
          ${extraPill}
        </div>
      </div>`);

    // Segment connector to next node
    if (i < nodes.length - 1) {
      const nextNode = nodes[i + 1];
      const depIso = n.nextEtd || n.etd || n.eta;
      const arrIso = nextNode.eta || nextNode.etd;
      const segDays = daysBetweenCalendar(depIso, arrIso);
      const segLegIdx = isTransferNode ? (n.nextLegIndex ?? (n.legIndex + 1)) : n.legIndex;
      const shipOnSeg = estPos && estPos.state === "underway" && estPos.fromPortCode === n.portCode && estPos.toPortCode === nextNode.portCode;
      parts.push(`
        <div class="sx-tl-seg" data-leg="${segLegIdx}">
          ${segDays ? `<span class="sx-tl-seg-days">${escapeHtml(segDays)}</span>` : ""}
          ${shipOnSeg ? `<span class="sx-tl-ship-est">🚢</span>` : ""}
        </div>`);
    }
  }

  trackEl.innerHTML = parts.join("");

  trackEl.querySelectorAll(".sx-tl-node[data-tl-port]").forEach((el) => {
    el.addEventListener("click", () => {
      b?.flyToPort(el.dataset.tlPort);
    });
  });

  // Update scroll arrows ONLY if genuinely wider than container
  requestAnimationFrame(() => {
    if (!scrollWrap || !prevBtn || !nextBtn) return;
    const hasOverflow = scrollWrap.scrollWidth > scrollWrap.clientWidth + 8;
    prevBtn.classList.toggle("hidden", !hasOverflow);
    nextBtn.classList.toggle("hidden", !hasOverflow);
  });
}

function renderMobileVerticalTimeline(schedule, portsMap = {}) {
  const host = $("floatTimeline");
  if (!host || !schedule) return;
  const nodes = extractRotationNodes(schedule, portsMap);
  if (!nodes.length) return;

  // Group intermediate stops between major/transfer nodes for default collapse ("途经 N 港 ▾")
  const blocks = [];
  let pendingInter = [];
  const flushInter = () => {
    if (pendingInter.length) {
      blocks.push({ kind: "inter_group", items: pendingInter });
      pendingInter = [];
    }
  };
  for (const n of nodes) {
    if (n.role === "intermediate") {
      pendingInter.push(n);
    } else {
      flushInter();
      blocks.push({ kind: "node", item: n });
    }
  }
  flushInter();

  let html = `<div class="sx-vtl-list">`;
  blocks.forEach((blk, idx) => {
    if (blk.kind === "node") {
      const n = blk.item;
      const cls = n.role === "transfer" ? "is-transfer" : "is-major";
      const timeStr = n.role === "origin"
        ? `ETD ${formatTlDateDay(n.etd || schedule.etd).dateDay} ${formatTlDateDay(n.etd || schedule.etd).hm}`
        : n.role === "destination"
          ? `ETA ${formatTlDateDay(n.eta || schedule.eta).dateDay} ${formatTlDateDay(n.eta || schedule.eta).hm}`
          : `到 ${formatTlDateDay(n.eta).dateDay} · 开 ${formatTlDateDay(n.nextEtd).dateDay}`;
      const transferCard = n.role === "transfer"
        ? `<div class="sx-vtl-transfer-card">换船 → ${escapeHtml(n.nextVesselLabel || "")}${n.dwellText ? ` · 等待 ${escapeHtml(n.dwellText)}` : ""}</div>`
        : "";
      html += `
        <div class="sx-vtl-item ${cls}" data-leg="${n.legIndex}">
          <div class="sx-vtl-axis"><span class="sx-vtl-dot"></span><span class="sx-vtl-line"></span></div>
          <div>
            <div class="sx-vtl-port">${escapeHtml(n.portNameCn)} <small style="font-size:12px;color:var(--sx-muted);font-weight:500">${escapeHtml(n.portCode)}</small></div>
            <div class="sx-time" style="font-size:13px;color:var(--sx-ink-2);margin-top:2px">${escapeHtml(timeStr)}</div>
            ${transferCard}
          </div>
        </div>`;
    } else {
      const groupId = `sxVtlInter_${idx}`;
      html += `
        <div class="sx-vtl-item is-minor" data-leg="${blk.items[0].legIndex}">
          <div class="sx-vtl-axis"><span class="sx-vtl-dot"></span><span class="sx-vtl-line"></span></div>
          <div>
            <button type="button" class="sx-vtl-collapse-btn" data-vtl-toggle="${groupId}" aria-expanded="false">途经 ${blk.items.length} 港 ▾</button>
            <div id="${groupId}" class="hidden" style="margin-top:8px;display:flex;flex-direction:column;gap:8px">
              ${blk.items.map((m) => `
                <div style="padding:6px 10px;border-radius:8px;background:var(--sx-surface-subtle);border:1px solid var(--sx-line)">
                  <div style="font-size:14px;font-weight:600;color:var(--sx-ink)">${escapeHtml(m.portNameCn)} <small style="font-size:12px;color:var(--sx-muted)">${escapeHtml(m.portCode)}</small></div>
                  <div class="sx-time" style="font-size:12px;color:var(--sx-muted)">ETA ${escapeHtml(formatTlDateDay(m.eta).dateDay)} ${escapeHtml(formatTlDateDay(m.eta).hm)}${m.dwellText ? ` · 停 ${escapeHtml(m.dwellText)}` : ""}</div>
                </div>`).join("")}
            </div>
          </div>
        </div>`;
    }
  });
  html += `</div>`;
  host.innerHTML = html;

  host.querySelectorAll("[data-vtl-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const panel = $(btn.dataset.vtlToggle);
      if (!panel) return;
      const open = panel.classList.toggle("hidden") === false;
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      btn.textContent = btn.textContent.replace(/[▾▴]/, open ? "▴" : "▾");
    });
  });
}

// ============================================================================
// 4. WORK PACKAGE D: ESTIMATED POSITION ENGINE & SIMULATION (DESKTOP ONLY)
// ============================================================================
function clearEstimatedMarker() {
  const map = getBridge()?.getMap?.();
  if (uiState.simMarker && map) {
    try { map.removeLayer(uiState.simMarker); } catch {}
  }
  uiState.simMarker = null;
}

function stopEstSimulation() {
  uiState.simPlaying = false;
  if (uiState.simRafId) {
    cancelAnimationFrame(uiState.simRafId);
    uiState.simRafId = null;
  }
  const btn = $("simPlayPauseBtn");
  if (btn) btn.textContent = "模拟播放";
}

function renderEstimatedPositionAt(timeMs) {
  const b = getBridge();
  const map = b?.getMap?.();
  const schedule = uiState.currentSchedule;
  const track = uiState.currentTrack;
  const badge = $("sxMapStatusBadge");
  const badgeText = $("sxMapStatusText");
  const simDock = $("simDock");

  if (!schedule || !track || !b?.isDesktopMap?.()) {
    badge?.classList.add("hidden");
    simDock?.classList.remove("show");
    clearEstimatedMarker();
    return null;
  }

  const portsMap = b.getState().portsMap || {};
  const pos = positionAt(track, timeMs, portsMap);

  if (badge && badgeText) {
    badge.classList.remove("hidden");
    badge.dataset.state = pos.state;
    const locDetail = pos.state === "underway"
      ? `${pos.stateLabel} · ${b.portName(pos.fromPortCode)} → ${b.portName(pos.toPortCode)}`
      : `${pos.stateLabel}${pos.currentPortCode ? ` · ${b.portName(pos.currentPortCode)}` : ""}`;
    badgeText.textContent = locDetail;
  }

  // Update sim dock controls
  if (simDock) {
    simDock.classList.add("show");
    if ($("simPhaseBadge")) $("simPhaseBadge").textContent = pos.stateLabel;
    if ($("simStatusText")) {
      $("simStatusText").textContent = pos.state === "underway"
        ? `${b.portName(pos.fromPortCode)} → ${b.portName(pos.toPortCode)}`
        : (pos.currentPortCode ? b.portName(pos.currentPortCode) : pos.stateLabel);
    }
    if ($("simClockText")) $("simClockText").textContent = formatCalendarClock(timeMs);
    if ($("simScrubber") && Number.isFinite(track.startMs) && Number.isFinite(track.endMs) && track.endMs > track.startMs) {
      const ratio = Math.max(0, Math.min(1, (timeMs - track.startMs) / (track.endMs - track.startMs)));
      $("simScrubber").value = String(Math.round(ratio * 1000));
    }
  }

  // Update single vessel marker on Leaflet map WITHOUT redrawing polylines (>=30fps!)
  if (map && typeof window.L !== "undefined" && Number.isFinite(pos.lat) && Number.isFinite(pos.lng)) {
    const iconHtml = `<div style="width:28px;height:28px;border-radius:50%;background:#0071e3;color:#fff;border:2px solid #fff;box-shadow:0 3px 10px rgba(0,113,227,.45);display:flex;align-items:center;justify-content:center;font-size:14px;transform:rotate(${pos.bearingDeg ? 0 : 0}deg)" title="${escapeHtml(`${pos.stateLabel} · ${VOYAGE_POSITION_DISCLAIMER}`)}">🚢</div>`;
    if (!uiState.simMarker) {
      uiState.simMarker = window.L.marker([pos.lat, pos.lng], {
        icon: window.L.divIcon({ className: "sx-est-ship-icon", html: iconHtml, iconSize: [28, 28], iconAnchor: [14, 14] }),
        zIndexOffset: 900
      }).addTo(map);
    } else {
      uiState.simMarker.setLatLng([pos.lat, pos.lng]);
    }
  }

  return pos;
}

function startEstSimulation() {
  const track = uiState.currentTrack;
  if (!track || !Number.isFinite(track.startMs) || !Number.isFinite(track.endMs)) return;
  uiState.simMode = "play";
  uiState.simPlaying = true;
  if (!Number.isFinite(uiState.simCursorMs) || uiState.simCursorMs < track.startMs || uiState.simCursorMs >= track.endMs) {
    uiState.simCursorMs = track.startMs;
  }
  const btn = $("simPlayPauseBtn");
  if (btn) btn.textContent = "暂停";
  uiState.simLastFrameTs = performance.now();

  const step = (nowTs) => {
    if (!uiState.simPlaying) return;
    const dtSec = Math.min(0.1, Math.max(0.008, (nowTs - uiState.simLastFrameTs) / 1000));
    uiState.simLastFrameTs = nowTs;
    const speedVal = Number($("simSpeedSelect")?.value || 10);
    // Base rate: 1x = 6 hours per second, 10x = 2.5 days/sec, 50x = 12.5 days/sec
    const simMsPerSec = speedVal * 6 * 3600 * 1000;
    uiState.simCursorMs = Math.min(track.endMs, uiState.simCursorMs + dtSec * simMsPerSec);
    renderEstimatedPositionAt(uiState.simCursorMs);
    if (uiState.simCursorMs >= track.endMs) {
      stopEstSimulation();
      return;
    }
    uiState.simRafId = requestAnimationFrame(step);
  };
  uiState.simRafId = requestAnimationFrame(step);
}

function onScheduleSelected({ schedule, portsMap = {} }) {
  stopEstSimulation();
  uiState.currentSchedule = schedule || null;
  if (!schedule) {
    uiState.currentTrack = null;
    clearEstimatedMarker();
    renderDesktopHorizontalTimeline(null, portsMap, null);
    $("sxMapStatusBadge")?.classList.add("hidden");
    $("simDock")?.classList.remove("show");
    return;
  }

  uiState.currentTrack = buildVoyageTrack(schedule, portsMap);
  const nowCalMs = currentWallClockAsCalendarMs();
  uiState.simMode = "now";
  uiState.simCursorMs = nowCalMs;
  const estPos = renderEstimatedPositionAt(nowCalMs);
  renderDesktopHorizontalTimeline(schedule, portsMap, estPos);
  renderMobileVerticalTimeline(schedule, portsMap);
}

// ============================================================================
// 5. WORK PACKAGE E: CONTACT PORT MODULE (DESKTOP SLIDE-OVER + MOBILE SHEET + INLINE)
// ============================================================================
function resolveContactGroups(originCode = "") {
  const groups = uiState.portContacts?.groups || [];
  if (!groups.length) return [];
  const pol = String(originCode || "").trim().toUpperCase();
  if (!pol) {
    // When no origin selected yet, show primary regions (East Malaysia & Shanghai)
    return groups.filter((g) => g.id === "east-malaysia" || g.id === "shanghai");
  }
  const matched = groups.find((g) => Array.isArray(g.ports) && g.ports.includes(pol));
  if (matched) return [matched];
  const fallback = groups.find((g) => g.id === "default") || groups[0];
  return fallback ? [fallback] : [];
}

function buildInquiryPrefillText() {
  const b = getBridge();
  const st = b?.getState?.() || {};
  const sched = st.selectedSchedule;
  const pol = sched?.origin || st.origin || "";
  const pod = sched?.destination || st.destination || "";
  const polCn = pol ? (b?.portName(pol) || pol) : "待定";
  const podCn = pod ? (b?.portName(pod) || pod) : "待定";
  const leg0 = sched?.legs?.[0];
  const vvl = leg0 ? `${leg0.vessel || ""} ${leg0.voyage || ""}`.trim() : "";
  const etd = sched?.etd ? String(sched.etd).slice(0, 16).replace("T", " ") : "";
  const cntr = st.draft?.flat_fields?.container_summary ? st.draft.flat_fields.container_summary.replace(/\*/g, "×") : "";

  // Strictly excludes Shipper / Consignee per Section 8.3
  const lineCn = `您好，咨询 SITC 船期报价：${polCn}(${pol || "-"}) → ${podCn}(${pod || "-"})${vvl ? `，船名航次 ${vvl}` : ""}${etd ? `，ETD ${etd}` : ""}${cntr ? `，箱型箱量 ${cntr}` : ""}。`;
  const lineEn = `Hello, inquiry for SITC schedule/rate: ${pol || "TBD"} to ${pod || "TBD"}${vvl ? `, Vessel/Voy ${vvl}` : ""}${etd ? `, ETD ${etd}` : ""}${cntr ? `, Equipment ${cntr}` : ""}.`;
  return `${lineCn}\n${lineEn}`;
}

function renderContactGroupCardHtml(group, { compact = false } = {}) {
  const prefill = buildInquiryPrefillText();
  const encodedText = encodeURIComponent(prefill);
  const subject = encodeURIComponent(`SITC 航线询价 / Schedule Inquiry`);
  const isMobile = window.innerWidth < 1100;
  const contacts = Array.isArray(group.contacts) ? group.contacts : [];
  const visibleContacts = contacts.slice(0, 3);

  return `
    <div class="sx-contact-card" data-contact-group="${escapeHtml(group.id)}">
      <div class="sx-contact-card-head">
        <div>
          <strong>需要报价或确认中转？联系 ${escapeHtml(group.name)}</strong>
          <span>${escapeHtml(group.note || group.name_en || "")}</span>
        </div>
        ${group.verified
          ? `<span class="sx-verified-badge">官方口岸</span>`
          : `<span class="sx-demo-badge">演示数据</span>`}
      </div>

      ${visibleContacts.map((c) => {
        const hasWa = Boolean(c.whatsapp_digits && group.verified);
        const hasEmail = Boolean(c.email && !c.email.endsWith(".invalid"));
        const hasPhone = Boolean(c.phone && c.phone !== "+00 000 0000");
        const waHref = hasWa ? `https://wa.me/${c.whatsapp_digits}?text=${encodedText}` : "";
        const mailHref = hasEmail ? `mailto:${c.email}?subject=${subject}&body=${encodedText}` : "";
        const telHref = hasPhone ? `tel:${c.phone.replace(/\s+/g, "")}` : "";

        return `
          <div style="display:flex;flex-direction:column;gap:8px;padding-top:4px;border-top:1px solid var(--sx-line)">
            <div>
              <strong style="font-size:15px;color:var(--sx-ink)">${escapeHtml(c.name)}</strong>
              <span style="font-size:12px;color:var(--sx-muted);margin-left:6px">${escapeHtml(c.role || "")}</span>
              ${c.company ? `<div style="font-size:12px;color:var(--sx-muted);margin-top:2px">${escapeHtml(c.company)}</div>` : ""}
              ${c.hours ? `<div style="font-size:12px;color:var(--sx-muted);margin-top:2px">服务时间：${escapeHtml(c.hours)}</div>` : ""}
            </div>

            ${c.card_image && !compact ? `
              <div class="sx-contact-card-img-wrap">
                <img src="${escapeHtml(c.card_image)}" alt="${escapeHtml(c.name)} 英文名片" loading="lazy" />
              </div>
              ${isMobile ? `<div style="font-size:12px;color:var(--sx-muted)">提示：长按上方名片保存图片，在微信中扫一扫 → 从相册选择</div>` : ""}
            ` : ""}

            <div class="sx-contact-meta-list">
              ${c.whatsapp ? `
                <div class="sx-contact-row">
                  <span class="sx-contact-row-val">WhatsApp：${escapeHtml(c.whatsapp)}</span>
                  <button type="button" class="sx-mini-copy-btn" data-copy-val="${escapeHtml(c.whatsapp)}">复制号码</button>
                </div>` : ""}
              ${c.wechat_id ? `
                <div class="sx-contact-row">
                  <span class="sx-contact-row-val">微信 WeChat：${escapeHtml(c.wechat_id)}</span>
                  <button type="button" class="sx-mini-copy-btn" data-copy-val="${escapeHtml(c.wechat_id)}">复制微信号</button>
                </div>` : ""}
              ${c.phone ? `
                <div class="sx-contact-row">
                  <span class="sx-contact-row-val">电话 Tel：${escapeHtml(c.phone)}</span>
                  <button type="button" class="sx-mini-copy-btn" data-copy-val="${escapeHtml(c.phone)}">复制电话</button>
                </div>` : ""}
              ${c.email ? `
                <div class="sx-contact-row">
                  <span class="sx-contact-row-val">邮箱 Email：${escapeHtml(c.email)}</span>
                  <button type="button" class="sx-mini-copy-btn" data-copy-val="${escapeHtml(c.email)}">复制邮箱</button>
                </div>` : ""}
            </div>

            <div class="sx-contact-actions-grid">
              ${hasWa
                ? `<a class="sx-act-btn whatsapp" href="${escapeHtml(waHref)}" rel="noopener">WhatsApp 询价</a>`
                : `<button type="button" class="sx-act-btn" data-copy-val="${escapeHtml(c.whatsapp || "")}">复制 WhatsApp</button>`}
              ${hasEmail
                ? `<a class="sx-act-btn primary" href="${escapeHtml(mailHref)}">发邮件询价</a>`
                : `<button type="button" class="sx-act-btn" data-copy-val="${escapeHtml(c.email || "")}">复制邮箱</button>`}
              ${hasPhone
                ? `<a class="sx-act-btn" href="${escapeHtml(telHref)}">拨打电话</a>`
                : `<button type="button" class="sx-act-btn" data-copy-val="${escapeHtml(c.phone || "")}">复制电话</button>`}
              <button type="button" class="sx-act-btn" data-copy-inquiry="1">复制船期信息</button>
            </div>
          </div>`;
      }).join("")}
    </div>`;
}

function bindContactCardActions(rootEl) {
  if (!rootEl) return;
  rootEl.querySelectorAll("[data-copy-val]").forEach((btn) => {
    btn.addEventListener("click", () => safeCopyText(btn.dataset.copyVal, "已复制联系方式"));
  });
  rootEl.querySelectorAll("[data-copy-inquiry]").forEach((btn) => {
    btn.addEventListener("click", () => safeCopyText(buildInquiryPrefillText(), "已复制询价船期摘要"));
  });
}

function openContactPortDrawer(originOverride = "") {
  const b = getBridge();
  const origin = originOverride || b?.getState?.()?.origin || "";
  const groups = resolveContactGroups(origin);
  const body = $("contactPortBody");
  if (!body) return;

  const groupNames = groups.map((g) => g.name).join(" / ");
  if ($("contactPortTitle")) $("contactPortTitle").textContent = origin ? `联系${groupNames}` : "联系口岸负责人";
  if ($("contactPortSubtitle")) {
    $("contactPortSubtitle").textContent = origin
      ? `需要报价或确认中转？联系 ${groupNames}`
      : "选择起运港后自动匹配对应口岸，以下为重点口岸联系方式";
  }

  body.innerHTML = groups.map((g) => renderContactGroupCardHtml(g)).join("") || `<div class="sx-tl-empty">正在加载口岸联系方式…</div>`;
  bindContactCardActions(body);

  $("contactPortBackdrop")?.classList.add("show");
  $("contactPortPanel")?.classList.add("show");
}

function closeContactPortDrawer() {
  $("contactPortBackdrop")?.classList.remove("show");
  $("contactPortPanel")?.classList.remove("show");
}

// ============================================================================
// 6. COLLAPSIBLE DRAFT SUMMARY STRIP (<= 44px on Desktop) (C1)
// ============================================================================
function syncDesktopDraftStrip({ draft = null, phase = "" } = {}) {
  const strip = $("sxDraftStrip");
  const textEl = $("sxDraftStripText");
  const card = $("shipmentDraftCard");
  if (!strip || !textEl) return;

  if (!draft || phase === "IDLE") {
    strip.classList.add("hidden");
    document.body.classList.remove("sx-has-draft");
    card?.classList.remove("sx-draft-collapsed");
    return;
  }

  const pol = draft.routing?.pol?.port_code || draft.routing?.pol?.raw || "待确认";
  const pod = draft.routing?.pod?.port_code || draft.routing?.pod?.raw || "待确认";
  const cntr = draft.flat_fields?.container_summary ? draft.flat_fields.container_summary.replace(/\*/g, "×") : "";
  const shipper = draft.cargo?.shipper?.value || "";
  const pendingCount = (draft.validation?.confirmation_prompts || draft.validation?.confirmations || []).length;
  const coreReady = Boolean(draft.validation?.quote_readiness?.core_fields_ready);

  textEl.innerHTML = `
    <strong>已识别资料：</strong>
    <span>${escapeHtml(pol)} → ${escapeHtml(pod)}</span>
    ${cntr ? ` · <span>📦 ${escapeHtml(cntr)}</span>` : ""}
    ${shipper ? ` · <span style="color:var(--sx-muted)">${escapeHtml(shipper.slice(0, 22))}</span>` : ""}
    · <span style="color:${pendingCount > 0 ? "var(--sx-warn)" : "var(--sx-ok)"};font-weight:600">${pendingCount > 0 ? `${pendingCount} 项待确认` : (coreReady ? "关键资料已齐全" : "已载入草稿")}</span>`;

  strip.classList.remove("hidden");
  document.body.classList.add("sx-has-draft");

  // Keep detail card open if user needs to confirm ambiguous port/date; collapse once ready so >=7 schedule cards remain visible
  if (card) {
    if (pendingCount > 0) card.classList.remove("sx-draft-collapsed");
    else card.classList.add("sx-draft-collapsed");
  }
}

// ============================================================================
// 7. WORK PACKAGE H: OFFICIAL B/L TRACKING 2.0 (SINGLE + BATCH + STREAM + XLSX)
// ============================================================================
function updateTrackingInputStats() {
  const raw = $("blBatchUnifiedInput")?.value || "";
  const parsed = parseBatchBlInput(raw);
  const el = $("trackingParseStats");
  if (!el) return;
  if (!parsed.totalTokens) {
    el.textContent = "单次最多 100 票";
    return;
  }
  const dupPart = parsed.duplicateCount > 0 ? `，合并重复 ${parsed.duplicateCount} 个` : "";
  const invPart = parsed.invalid.length > 0 ? `，忽略无效 ${parsed.invalid.length} 项` : "";
  el.textContent = `识别到 ${parsed.valid.length} 个提单号${dupPart}${invPart}`;
}

function renderTrackingStepFilters() {
  const bar = $("trackingStepFilterBar");
  if (!bar) return;
  const items = uiState.tracking.items;
  if (items.length <= 1) {
    bar.classList.add("hidden");
    return;
  }
  bar.classList.remove("hidden");

  const counts = { all: items.length, issues: 0 };
  for (const s of TRACKING_STEPS) counts[s.key] = 0;
  for (const it of items) {
    if (it.status !== "found") counts.issues += 1;
    else if (it.currentStepKey && it.currentStepKey in counts) counts[it.currentStepKey] += 1;
  }

  const pills = [
    { key: "all", label: `全部 ${counts.all}` },
    ...TRACKING_STEPS.filter((s) => counts[s.key] > 0).map((s) => ({ key: s.key, label: `${s.label} ${counts[s.key]}` })),
    ...(counts.issues > 0 ? [{ key: "issues", label: `未找到/失败 ${counts.issues}` }] : [])
  ];

  bar.innerHTML = pills.map((p) => `
    <button type="button" class="sx-trk-filter-pill ${uiState.tracking.stepFilter === p.key ? "active" : ""}" data-trk-filter="${escapeHtml(p.key)}">${escapeHtml(p.label)}</button>
  `).join("");

  bar.querySelectorAll("[data-trk-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      uiState.tracking.stepFilter = btn.dataset.trkFilter || "all";
      renderTrackingStepFilters();
      renderTrackingList();
    });
  });
}

function renderTrackingList() {
  const listEl = $("trackingResultList");
  if (!listEl) return;
  const all = uiState.tracking.items;
  const filter = uiState.tracking.stepFilter;

  const visible = all.filter((it) => {
    if (filter === "all") return true;
    if (filter === "issues") return it.status !== "found";
    return it.status === "found" && it.currentStepKey === filter;
  });

  if (!visible.length) {
    listEl.innerHTML = `<div class="sx-tl-empty">当前筛选条件下暂无提单记录</div>`;
    return;
  }

  listEl.innerHTML = visible.map((it) => {
    const active = uiState.tracking.selectedBlNo === it.blNo;
    const statusPill = it.status === "found"
      ? `<span class="sx-pill direct">${escapeHtml(it.currentStepLabel || "已查到")}</span>`
      : it.status === "not_found"
        ? `<span class="sx-pill" style="background:#f1f5f9;color:var(--sx-muted)">未找到</span>`
        : `<span class="sx-pill" style="background:var(--sx-err-bg);color:var(--sx-err)">查询失败</span>`;

    return `
      <div class="sx-trk-row-card ${active ? "active" : ""}" data-trk-bl="${escapeHtml(it.blNo)}" tabindex="0" role="button">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <strong class="sx-time" style="font-size:14px">${escapeHtml(it.blNo)}</strong>
          ${statusPill}
        </div>
        ${it.status === "found" ? `
          <div style="font-size:13px;color:var(--sx-ink-2)">${escapeHtml(it.routeLabel)} · ${escapeHtml(it.vesselVoyage)}</div>
          <div class="sx-time" style="font-size:12px;color:var(--sx-muted);display:flex;justify-content:space-between;gap:6px">
            <span>${escapeHtml(it.etdAtd)} → ${escapeHtml(it.etaAta)}</span>
            <span>${it.containerCount} 箱</span>
          </div>
        ` : `
          <div style="font-size:12px;color:var(--sx-muted)">${escapeHtml(it.error || "暂无记录")}</div>
        `}
      </div>`;
  }).join("");

  listEl.querySelectorAll("[data-trk-bl]").forEach((row) => {
    const pick = () => selectTrackingItem(row.dataset.trkBl);
    row.addEventListener("click", pick);
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        pick();
      }
    });
  });

  // Toggle Retry Failed & Export Excel buttons
  const hasFailed = all.some((x) => x.status === "error");
  $("trackingRetryFailedBtn")?.classList.toggle("hidden", !hasFailed || uiState.tracking.running);
  $("trackingExportXlsxBtn")?.classList.toggle("hidden", all.length === 0);
}

async function selectTrackingItem(blNo) {
  uiState.tracking.selectedBlNo = blNo;
  uiState.tracking.showAllContainers = false;
  uiState.tracking.cntrStatusFilter = "all";
  renderTrackingList();
  const item = uiState.tracking.items.find((x) => x.blNo === blNo);
  renderTrackingDetail(item);

  // Lazy-load primary container movementDetail if not yet loaded (prevents batch 429)
  if (item && item.status === "found" && !item.eventsLoaded && item.containers?.[0]?.containerNo) {
    const key = `${item.blNo}:${item.containers[0].containerNo}`;
    if (uiState.tracking.detailLoadingKey === key) return;
    uiState.tracking.detailLoadingKey = key;
    try {
      const resp = await fetch(apiUrl("api/tracking/detail"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blNo: item.blNo, containerNo: item.containers[0].containerNo })
      });
      const data = await resp.json().catch(() => null);
      if (resp.ok && data?.ok) {
        item.events = data.events || [];
        item.eventsLoaded = true;
        if (Array.isArray(data.timeline)) item.timeline = data.timeline;
        if (data.currentStepKey !== undefined) item.currentStepKey = data.currentStepKey;
        if (data.currentStepLabel) item.currentStepLabel = data.currentStepLabel;
        if (Array.isArray(data.unknownStatuses)) item.unknownStatuses = data.unknownStatuses;
        if (uiState.tracking.selectedBlNo === item.blNo) {
          renderTrackingList();
          renderTrackingStepFilters();
          renderTrackingDetail(item);
        }
      }
    } catch {} finally {
      if (uiState.tracking.detailLoadingKey === key) uiState.tracking.detailLoadingKey = null;
    }
  }
}

function renderTrackingDetail(item) {
  const pane = $("trackingDetailPane");
  if (!pane) return;

  if (!item) {
    pane.innerHTML = `<div class="sx-trk-detail-card"><div class="sx-tl-empty">请点击左侧任意提单查看详情</div></div>`;
    return;
  }

  if (item.status !== "found") {
    pane.innerHTML = `
      <div class="sx-trk-detail-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <strong class="sx-time" style="font-size:18px">${escapeHtml(item.blNo)}</strong>
          <span class="sx-pill" style="background:${item.status === "error" ? "var(--sx-err-bg)" : "#f1f5f9"};color:${item.status === "error" ? "var(--sx-err)" : "var(--sx-muted)"}">${item.status === "error" ? "查询失败" : "未找到"}</span>
        </div>
        <p style="margin:0;font-size:14px;color:var(--sx-ink-2)">${escapeHtml(item.error || "官方未查到该提单信息")}</p>
        <div style="font-size:12px;color:var(--sx-muted)">数据来源：SITC 官方 · 查询时间 ${escapeHtml(item.queriedAt || "-")}</div>
        ${item.status === "error" ? `<div><button type="button" class="sx-act-btn primary" id="sxSingleRetryBtn" style="min-height:40px">重试该提单</button></div>` : ""}
      </div>`;
    pane.querySelector("#sxSingleRetryBtn")?.addEventListener("click", () => runTrackingQuery([item.blNo], { mergeIntoExisting: true }));
    return;
  }

  const steps = Array.isArray(item.timeline) && item.timeline.length ? item.timeline : TRACKING_STEPS.map((s) => ({ ...s, completed: false, current: false }));
  const containers = Array.isArray(item.containers) ? item.containers : [];
  const uniqueStatuses = [...new Set(containers.map((c) => c.status).filter((s) => s && s !== "-"))];
  const filteredCntrs = uiState.tracking.cntrStatusFilter === "all"
    ? containers
    : containers.filter((c) => c.status === uiState.tracking.cntrStatusFilter);
  const shownCntrs = uiState.tracking.showAllContainers ? filteredCntrs : filteredCntrs.slice(0, 10);

  const extraStatusNotice = (item.unknownStatuses?.length || item.extraStatuses?.length)
    ? `<div style="font-size:12px;color:var(--sx-muted);padding-top:4px">
        ${item.extraStatuses?.length ? `中转记录：${item.extraStatuses.map((e) => escapeHtml(e.text)).join(" / ")}` : ""}
        ${item.unknownStatuses?.length ? `${item.extraStatuses?.length ? " · " : ""}其他官方状态：${item.unknownStatuses.map(escapeHtml).join(" / ")}` : ""}
      </div>`
    : "";

  pane.innerHTML = `
    <div class="sx-trk-detail-card">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <strong class="sx-time" style="font-size:18px">${escapeHtml(item.blNo)}</strong>
            <span class="sx-pill direct">${escapeHtml(item.currentStepLabel || "-")}</span>
            ${item.isTransshipment ? `<span class="sx-pill transfer">中转 · 经 ${escapeHtml((item.transshipmentPorts || []).join(" / "))}</span>` : `<span class="sx-pill" style="background:#f1f5f9;color:var(--sx-ink-2)">直达</span>`}
          </div>
          <div style="margin-top:4px;font-size:14px;color:var(--sx-ink-2)">${escapeHtml(item.routeLabel)} · 共 ${containers.length} 箱</div>
        </div>
        <div class="sx-time" style="font-size:12px;color:var(--sx-muted);text-align:right">
          <div>数据来源：SITC 官方 · 查询时间 ${escapeHtml(item.queriedAt || "-")}</div>
          ${item.cached ? `<div>（5 分钟内缓存命中）</div>` : ""}
        </div>
      </div>

      <div>
        <div style="font-size:13px;font-weight:600;color:var(--sx-ink);margin-bottom:8px">货物进度（官方 8 步节点）</div>
        <div class="sx-trk-8step">
          ${steps.map((s) => `
            <div class="sx-trk-step ${s.current ? "current" : (s.completed ? "done" : "")}">
              <span class="sx-trk-step-dot"></span>
              <strong>${escapeHtml(s.label)}</strong>
              <small>${s.time ? escapeHtml(String(s.time).slice(5, 16)) : (s.completed ? "已发生" : "-")}</small>
            </div>`).join("")}
        </div>
        ${extraStatusNotice}
      </div>
    </div>

    <div class="sx-trk-detail-card">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <strong style="font-size:14px">航段信息（绿色为实际 ATD/ATA，灰色为预计 ETD/ETA/ETB）</strong>
        ${getBridge()?.isDesktopMap?.() ? `<span style="font-size:12px;color:var(--sx-muted)">点击航段可在地图查看海路</span>` : ""}
      </div>
      <div class="table-wrap">
        <table class="sx-trk-table">
          <thead>
            <tr>
              <th>航段</th><th>船名</th><th>航次</th><th>起运港</th><th>ETD</th><th>ATD (实际)</th><th>目的港</th><th>ETA</th><th>ATA / ETB</th>
            </tr>
          </thead>
          <tbody>
            ${(item.sailing || []).map((leg) => {
              const ataEtbHtml = leg.ata
                ? `<span class="sx-time-actual">ATA ${escapeHtml(leg.ata)}</span>`
                : leg.atb
                  ? `<span class="sx-time-actual">ATB ${escapeHtml(leg.atb)}</span>`
                  : leg.etb
                    ? `<span class="sx-time-planned">ETB ${escapeHtml(leg.etb)}</span>`
                    : `<span class="sx-time-planned">-</span>`;
              return `
                <tr class="sx-trk-leg-row" data-trk-leg-pol="${escapeHtml(leg.pol)}" data-trk-leg-pod="${escapeHtml(leg.pod)}">
                  <td>${leg.legIndex}${leg.isTransshipmentLeg ? " (中转段)" : ""}</td>
                  <td>${escapeHtml(leg.vessel || "-")}</td>
                  <td>${escapeHtml(leg.voyage || "-")}</td>
                  <td>${escapeHtml(leg.polName || leg.pol || "-")}</td>
                  <td><span class="sx-time-planned">${escapeHtml(leg.etd || "-")}</span></td>
                  <td><span class="${leg.atd ? "sx-time-actual" : "sx-time-planned"}">${escapeHtml(leg.atd || "-")}</span></td>
                  <td>${escapeHtml(leg.podName || leg.pod || "-")}</td>
                  <td><span class="sx-time-planned">${escapeHtml(leg.eta || "-")}</span></td>
                  <td>${ataEtbHtml}</td>
                </tr>`;
            }).join("") || `<tr><td colspan="9" style="text-align:center;color:var(--sx-muted)">暂无航段数据</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>

    <div class="sx-trk-detail-card">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <strong style="font-size:14px">集装箱明细（共 ${containers.length} 箱）</strong>
        ${uniqueStatuses.length > 1 ? `
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="sx-trk-filter-pill ${uiState.tracking.cntrStatusFilter === "all" ? "active" : ""}" data-cntr-filter="all">全部 (${containers.length})</button>
            ${uniqueStatuses.map((st) => `<button type="button" class="sx-trk-filter-pill ${uiState.tracking.cntrStatusFilter === st ? "active" : ""}" data-cntr-filter="${escapeHtml(st)}">${escapeHtml(st)}</button>`).join("")}
          </div>` : ""}
      </div>
      <div class="table-wrap">
        <table class="sx-trk-table">
          <thead>
            <tr>
              <th>#</th><th>箱号</th><th>封号</th><th>航次</th><th>箱型</th><th>箱量</th><th>体积</th><th>毛重</th><th>当前状态</th>
            </tr>
          </thead>
          <tbody>
            ${shownCntrs.map((c) => `
              <tr>
                <td>${escapeHtml(c.seq)}</td>
                <td><strong>${escapeHtml(c.containerNo)}</strong></td>
                <td>${escapeHtml(c.sealNo)}</td>
                <td>${escapeHtml(c.voyage)}</td>
                <td>${escapeHtml(c.type)}</td>
                <td>${escapeHtml(c.qty)}</td>
                <td>${escapeHtml(c.measurement)}</td>
                <td>${escapeHtml(c.grossWeight)}</td>
                <td>${escapeHtml(c.statusWithLocation)}</td>
              </tr>`).join("") || `<tr><td colspan="9" style="text-align:center;color:var(--sx-muted)">暂无集装箱记录</td></tr>`}
          </tbody>
        </table>
      </div>
      ${filteredCntrs.length > 10 ? `
        <div>
          <button type="button" class="sx-act-btn" id="sxToggleAllCntrsBtn" style="min-height:38px">
            ${uiState.tracking.showAllContainers ? "收起至前 10 个箱子" : `展开全部 ${filteredCntrs.length} 个箱子`}
          </button>
        </div>` : ""}
    </div>`;

  pane.querySelectorAll("[data-cntr-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      uiState.tracking.cntrStatusFilter = btn.dataset.cntrFilter || "all";
      renderTrackingDetail(item);
    });
  });

  pane.querySelector("#sxToggleAllCntrsBtn")?.addEventListener("click", () => {
    uiState.tracking.showAllContainers = !uiState.tracking.showAllContainers;
    renderTrackingDetail(item);
  });

  pane.querySelectorAll(".sx-trk-leg-row").forEach((row) => {
    row.addEventListener("click", () => {
      const b = getBridge();
      if (b?.isDesktopMap?.()) {
        b.drawMaritimeLegOnMap(row.dataset.trkLegPol, row.dataset.trkLegPod);
      }
    });
  });
}

async function runTrackingQuery(explicitBlList = null, { mergeIntoExisting = false } = {}) {
  const rawText = explicitBlList ? explicitBlList.join("\n") : ($("blBatchUnifiedInput")?.value || "");
  const parsed = parseBatchBlInput(rawText);
  if (!parsed.valid.length) {
    showToast("请输入至少一个有效提单号（8–30 位字母或数字）");
    return;
  }
  if (parsed.valid.length > 100) {
    showToast(`单次最多查询 100 票（当前识别到 ${parsed.valid.length} 票），请分批提交`);
    return;
  }

  if (uiState.tracking.abortCtrl) {
    try { uiState.tracking.abortCtrl.abort(); } catch {}
  }
  const abortCtrl = new AbortController();
  uiState.tracking.abortCtrl = abortCtrl;
  uiState.tracking.running = true;

  if (!mergeIntoExisting) {
    uiState.tracking.items = [];
    uiState.tracking.selectedBlNo = null;
    uiState.tracking.stepFilter = "all";
    renderTrackingList();
    renderTrackingStepFilters();
  }

  $("trackingCancelBtn")?.classList.remove("hidden");
  $("trackingProgressWrap")?.classList.remove("hidden");
  if ($("trackingProgressText")) $("trackingProgressText").textContent = `正在实时查询 SITC 官方接口：已完成 0 / ${parsed.valid.length}`;
  if ($("trackingProgressCounts")) $("trackingProgressCounts").textContent = "";
  if ($("trackingProgressFill")) $("trackingProgressFill").style.width = "4%";

  try {
    const resp = await fetch(apiUrl("api/tracking/query"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/x-ndjson" },
      body: JSON.stringify({ blNumbers: parsed.valid, stream: true }),
      signal: abortCtrl.signal
    });

    if (!resp.ok) {
      const errJson = await resp.json().catch(() => null);
      showToast(errJson?.message || "提单查询请求失败，请稍后重试");
      return;
    }

    const reader = resp.body?.getReader?.();
    const decoder = new TextDecoder();
    let buffer = "";

    const handleLine = (line) => {
      if (!line.trim()) return;
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.type === "item" && msg.item) {
        const idx = uiState.tracking.items.findIndex((x) => x.blNo === msg.item.blNo);
        if (idx >= 0) uiState.tracking.items[idx] = msg.item;
        else uiState.tracking.items.push(msg.item);

        const pct = Math.round((msg.completed / Math.max(1, msg.total)) * 100);
        if ($("trackingProgressText")) $("trackingProgressText").textContent = `已完成 ${msg.completed} / ${msg.total}`;
        if ($("trackingProgressFill")) $("trackingProgressFill").style.width = `${pct}%`;
        const foundN = uiState.tracking.items.filter((x) => x.status === "found").length;
        const nfN = uiState.tracking.items.filter((x) => x.status === "not_found").length;
        const errN = uiState.tracking.items.filter((x) => x.status === "error").length;
        if ($("trackingProgressCounts")) $("trackingProgressCounts").textContent = `成功 ${foundN} · 未找到 ${nfN} · 失败 ${errN}`;

        if (!uiState.tracking.selectedBlNo) {
          uiState.tracking.selectedBlNo = msg.item.blNo;
          renderTrackingDetail(msg.item);
        } else if (uiState.tracking.selectedBlNo === msg.item.blNo) {
          renderTrackingDetail(msg.item);
        }
        renderTrackingStepFilters();
        renderTrackingList();
      }
    };

    if (reader) {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) handleLine(line);
      }
      if (buffer.trim()) handleLine(buffer);
    } else {
      const fullText = await resp.text();
      for (const line of fullText.split("\n")) handleLine(line);
    }
  } catch (err) {
    if (err?.name === "AbortError") {
      showToast("已取消剩余提单查询");
    } else {
      showToast("提单查询连接异常，请稍后重试");
    }
  } finally {
    uiState.tracking.running = false;
    uiState.tracking.abortCtrl = null;
    $("trackingCancelBtn")?.classList.add("hidden");
    renderTrackingList();
    renderTrackingStepFilters();
  }
}

async function handleTrackingFileUpload(file) {
  if (!file) return;
  try {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    const base64 = btoa(binary);

    const resp = await fetch(apiUrl("api/tracking/parse-file"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: file.name, mimeType: file.type, base64 })
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      showToast(data?.message || "无法读取文件中的提单号");
      return;
    }
    if (!data.valid?.length) {
      showToast("未在文件中识别到有效提单号");
      return;
    }
    const ta = $("blBatchUnifiedInput");
    if (ta) {
      const existing = ta.value.trim();
      ta.value = existing ? `${existing}\n${data.valid.join("\n")}` : data.valid.join("\n");
      updateTrackingInputStats();
    }
    showToast(`已导入 ${data.valid.length} 个提单号${data.duplicate_count ? `（已合并重复 ${data.duplicate_count} 个）` : ""}`);
  } catch {
    showToast("导入文件失败，请重试");
  }
}

async function exportTrackingXlsx() {
  const items = uiState.tracking.items;
  if (!items.length) {
    showToast("暂无可导出的提单结果");
    return;
  }
  try {
    const resp = await fetch(apiUrl("api/export/tracking-xlsx"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items })
    });
    if (!resp.ok) {
      showToast("导出 Excel 失败，请重试");
      return;
    }
    const blob = await resp.blob();
    const now = new Date();
    const p = (n) => String(n).padStart(2, "0");
    const filename = `SITC提单跟踪_${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}.xlsx`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`已导出 ${filename}`);
  } catch {
    showToast("导出 Excel 失败，请重试");
  }
}

// ============================================================================
// 8. EVENT WIRING & INITIALIZATION
// ============================================================================
function wireEvents() {
  // Inject clean 44px Contact Port button into mobile-v2 header if present
  const injectMobileContactBtn = () => {
    const actions = document.querySelector("#mobileAppHeader .mobile-header-actions");
    if (!actions || $("mobileContactPortBtn")) return;
    const btn = document.createElement("button");
    btn.id = "mobileContactPortBtn";
    btn.type = "button";
    btn.className = "sx-mobile-contact-btn";
    btn.textContent = "联系口岸";
    btn.addEventListener("click", () => openContactPortDrawer());
    actions.insertBefore(btn, actions.firstChild);
    const sub = $("mobileSubtitle");
    if (sub) sub.textContent = "东南亚航线船期与提单跟踪";
  };
  injectMobileContactBtn();
  setTimeout(injectMobileContactBtn, 300);

  // Topbar & Sheet Contact Port buttons
  $("contactPortTopBtn")?.addEventListener("click", () => openContactPortDrawer());
  $("sxTlContactBtn")?.addEventListener("click", () => openContactPortDrawer());
  $("floatContactPortBtn")?.addEventListener("click", () => openContactPortDrawer());
  $("sxDraftContactBtn")?.addEventListener("click", () => openContactPortDrawer());
  $("closeContactPortBtn")?.addEventListener("click", closeContactPortDrawer);
  $("contactPortBackdrop")?.addEventListener("click", closeContactPortDrawer);

  // WeChat copy fallback modal
  $("sxCopyFallbackCloseBtn")?.addEventListener("click", () => $("sxCopyFallbackModal")?.classList.add("hidden"));
  $("sxCopyFallbackModal")?.addEventListener("click", (e) => {
    if (e.target === $("sxCopyFallbackModal")) $("sxCopyFallbackModal")?.classList.add("hidden");
  });

  // Desktop ribbon secondary tools
  $("sxRibbonUploadBtn")?.addEventListener("click", () => $("intakeFileInput")?.click());
  $("sxRibbonPasteBtn")?.addEventListener("click", () => {
    const panel = $("intakePastePanel");
    if (!panel) return;
    const isOpening = panel.classList.toggle("hidden") === false;
    if (isOpening) $("intakePasteTextarea")?.focus();
  });
  $("sxCopyShareLinkBtn")?.addEventListener("click", () => {
    const st = getBridge()?.getState?.() || {};
    const url = new URL(window.location.href);
    if (st.origin) url.searchParams.set("pol", st.origin);
    if (st.destination) url.searchParams.set("pod", st.destination);
    if (st.dateFrom) url.searchParams.set("from", st.dateFrom);
    if (st.dateTo) url.searchParams.set("to", st.dateTo);
    safeCopyText(url.toString(), "已复制当前航线分享链接");
  });

  // Desktop draft strip toggles
  $("sxDraftToggleDetailBtn")?.addEventListener("click", () => {
    $("shipmentDraftCard")?.classList.toggle("sx-draft-collapsed");
  });
  $("sxDraftClearBtn")?.addEventListener("click", () => {
    getBridge()?.clearDraft?.();
  });

  // Timeline dock actions & Timeline/Table mode switch
  const switchTlMode = (mode) => {
    uiState.tlViewMode = mode;
    $("sxTlModeTimelineBtn")?.classList.toggle("active", mode === "timeline");
    $("sxTlModeTableBtn")?.classList.toggle("active", mode === "table");
    if (uiState.currentSchedule) {
      renderDesktopHorizontalTimeline(uiState.currentSchedule, getBridge()?.getState?.()?.portsMap || {}, uiState.lastEstPos);
    }
  };
  $("sxTlModeTimelineBtn")?.addEventListener("click", () => switchTlMode("timeline"));
  $("sxTlModeTableBtn")?.addEventListener("click", () => switchTlMode("table"));
  $("sxTlPrevBtn")?.addEventListener("click", () => {
    $("sxTlScrollWrap")?.scrollBy({ left: -240, behavior: "smooth" });
  });
  $("sxTlNextBtn")?.addEventListener("click", () => {
    $("sxTlScrollWrap")?.scrollBy({ left: 240, behavior: "smooth" });
  });
  $("sxTlCopyBtn")?.addEventListener("click", () => {
    const txt = getBridge()?.getQuoteText?.();
    if (txt) safeCopyText(txt, "已复制船期信息");
  });
  $("sxTlCollapseBtn")?.addEventListener("click", () => {
    const stage = $("sxRightStage");
    const btn = $("sxTlCollapseBtn");
    if (!stage || !btn) return;
    const collapsed = stage.classList.toggle("timeline-collapsed");
    btn.textContent = collapsed ? "展开 ▴" : "收起 ▾";
    btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
    setTimeout(() => getBridge()?.getMap?.()?.invalidateSize?.(), 180);
  });

  // Simulation controls (D: 当前预估 / 模拟播放 1x/10x/50x)
  $("simNowModeBtn")?.addEventListener("click", () => {
    stopEstSimulation();
    uiState.simMode = "now";
    uiState.simCursorMs = currentWallClockAsCalendarMs();
    const pos = renderEstimatedPositionAt(uiState.simCursorMs);
    renderDesktopHorizontalTimeline(uiState.currentSchedule, getBridge()?.getState?.()?.portsMap || {}, pos);
  });
  $("simPlayPauseBtn")?.addEventListener("click", (e) => {
    e.stopImmediatePropagation();
    if (uiState.simPlaying) stopEstSimulation();
    else startEstSimulation();
  }, true);
  $("simScrubber")?.addEventListener("input", (e) => {
    e.stopImmediatePropagation();
    stopEstSimulation();
    const track = uiState.currentTrack;
    if (!track || !Number.isFinite(track.startMs) || !Number.isFinite(track.endMs)) return;
    const frac = Number(e.target.value || 0) / 1000;
    uiState.simCursorMs = track.startMs + (track.endMs - track.startMs) * frac;
    const pos = renderEstimatedPositionAt(uiState.simCursorMs);
    renderDesktopHorizontalTimeline(uiState.currentSchedule, getBridge()?.getState?.()?.portsMap || {}, pos);
  }, true);

  // Tracking 2.0 controls
  $("blBatchUnifiedInput")?.addEventListener("input", updateTrackingInputStats);
  $("trackingQueryBtn")?.addEventListener("click", () => runTrackingQuery());
  $("trackingCancelBtn")?.addEventListener("click", () => {
    if (uiState.tracking.abortCtrl) uiState.tracking.abortCtrl.abort();
  });
  $("trackingRetryFailedBtn")?.addEventListener("click", () => {
    const failedBls = uiState.tracking.items.filter((x) => x.status === "error").map((x) => x.blNo);
    if (failedBls.length) runTrackingQuery(failedBls, { mergeIntoExisting: true });
  });
  $("trackingUploadFileBtn")?.addEventListener("click", () => $("trackingFileInput")?.click());
  $("trackingFileInput")?.addEventListener("change", (e) => {
    const f = e.target.files?.[0];
    if (f) handleTrackingFileUpload(f);
    e.target.value = "";
  });
  $("trackingExportXlsxBtn")?.addEventListener("click", exportTrackingXlsx);

  // Bridge events from sitc-live-app.js
  window.addEventListener("sitc:render-home-empty", (e) => renderHomeEmptyState(e.detail || {}));
  window.addEventListener("sitc:schedule-selected", (e) => onScheduleSelected(e.detail || {}));
  window.addEventListener("sitc:draft-updated", (e) => syncDesktopDraftStrip(e.detail || {}));
  window.addEventListener("sitc:open-contact-port", (e) => openContactPortDrawer(e.detail?.origin || ""));
  window.addEventListener("sitc:render-empty-contact", (e) => {
    const { host, origin } = e.detail || {};
    if (!host) return;
    const groups = resolveContactGroups(origin);
    host.innerHTML = groups.map((g) => renderContactGroupCardHtml(g, { compact: true })).join("");
    bindContactCardActions(host);
  });
  window.addEventListener("sitc:map-port-hover", (e) => {
    const code = e.detail?.portCode || null;
    document.querySelectorAll(".sx-tl-node[data-tl-port]").forEach((el) => {
      el.classList.toggle("is-highlighted", Boolean(code && el.dataset.tlPort === code));
    });
  });

  // Escape closes contact drawer & copy fallback modal
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeContactPortDrawer();
      $("sxCopyFallbackModal")?.classList.add("hidden");
    }
  });
}

async function boot() {
  wireEvents();
  await loadShowcaseConfigs();

  // Re-render home empty state once configs finish loading if currently on empty home
  const b = getBridge();
  const st = b?.getState?.();
  if (st && st.view === "schedule" && (!st.origin || !st.destination)) {
    renderHomeEmptyState({
      container: $("scheduleList"),
      origin: st.origin,
      destination: st.destination,
      recentQueries: st.recentQueries,
      portsMap: st.portsMap
    });
  }
}

boot();
