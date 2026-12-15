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
  quoteQty20: 1,
  quoteQty40: 0,
  agreementCode: (() => {
    try { return sessionStorage.getItem("sitc_agreement_code") || ""; } catch { return ""; }
  })(),
  agreementLookup: null,
  rateAdmin: {
    mode: "public", // "public" | "agreement"
    originFilter: "ALL",
    search: "",
    savingKey: ""
  },
  agreementAdmin: {
    codeFilter: "ALL",
    search: "",
    store: { items: [], agreements: [], warnings: [], updated_at: "" }
  },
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
  const transferChecks = Array.isArray(schedule?.terminal_transfer_checks) ? schedule.terminal_transfer_checks : [];
  const nodes = [];

  legs.forEach((leg, legIdx) => {
    const vesselLabel = `${leg.vessel || leg.vessel_name || ""} ${leg.voyage || leg.voyage_number || ""}`.trim();
    const serviceLineCode = String(leg.service_line_code || "").trim();
    const calls = Array.isArray(leg.fullRotation) && leg.fullRotation.length >= 2
      ? leg.fullRotation
      : (Array.isArray(leg.portCalls) && leg.portCalls.length >= 2
        ? leg.portCalls
        : (Array.isArray(leg.port_calls) && leg.port_calls.length >= 2
          ? leg.port_calls
          : [
              { portCode: leg.from || leg.origin, etd: leg.depart || leg.etd, eta: null, terminal_name: leg.from_terminal_name || "", terminal_code: leg.from_terminal_code || "" },
              { portCode: leg.to || leg.destination, eta: leg.arrive || leg.eta, etd: null, terminal_name: leg.to_terminal_name || "", terminal_code: leg.to_terminal_code || "" }
            ]));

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

      const resolvedTermName = String(
        c.terminal_name || c.terminalName || c.terminalCode ||
        (idx === 0 ? leg.from_terminal_name : "") ||
        (idx === sliced.length - 1 ? leg.to_terminal_name : "") ||
        ""
      ).trim();
      const resolvedTermCode = String(
        c.terminal_code ||
        (idx === 0 ? leg.from_terminal_code : "") ||
        (idx === sliced.length - 1 ? leg.to_terminal_code : "") ||
        ""
      ).trim();

      if (isTransferDeparture && nodes.length > 0) {
        // Merge with previous leg's arrival transfer node
        const prev = nodes[nodes.length - 1];
        prev.role = "transfer";
        prev.nextEtd = c.etd || leg.depart || leg.etd || null;
        prev.nextVesselLabel = vesselLabel;
        prev.nextServiceLineCode = serviceLineCode;
        prev.nextTerminalName = resolvedTermName || leg.from_terminal_name || "";
        prev.nextTerminalCode = resolvedTermCode || leg.from_terminal_code || "";
        prev.nextLegIndex = legIdx;
        prev.dwellText = daysBetweenCalendar(prev.eta, prev.nextEtd);
        const chk = transferChecks.find((tc) => tc.hub_port === code);
        prev.terminalTransferStatus = chk?.status || "unknown";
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
        serviceLineCode,
        terminalName: resolvedTermName,
        terminalCode: resolvedTermCode,
        nextTerminalName: "",
        nextTerminalCode: "",
        nextServiceLineCode: "",
        terminalTransferStatus: "unknown",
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
    summaryEl.innerHTML = `<span>选择左侧船期，即可查看逐港挂靠表、码头与航线代码</span>`;
    trackEl.innerHTML = `<div class="sx-tl-empty">请在顶部选择起运港与目的港查看官方船期挂靠表</div>`;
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
    const lineTag = l.service_line_code
      ? `<span class="sx-line-badge" title="官方航线代码">${escapeHtml(l.service_line_code)}</span>`
      : "";
    if (!vName) return `${lineTag}${escapeHtml(full)}`;
    return `${lineTag}<button type="button" class="sx-vessel-link" data-jump-vessel="${escapeHtml(vName)}" title="点击查看 ${escapeHtml(vName)} 船舶动态">${escapeHtml(full)}</button>`;
  }).join(` <span class="sx-vessel-sep">→</span> `);
  const daysText = schedule.days !== null && schedule.days !== undefined ? `总航程 ${schedule.days} 天` : "";

  summaryEl.innerHTML = `
    <span class="sx-tl-route-title">${escapeHtml(schedule.origin)} ${escapeHtml(originCn)} → ${escapeHtml(schedule.destination)} ${escapeHtml(destCn)}</span>
    <span class="sx-tl-badge ${isTransfer ? "transfer" : "direct"}">${isTransfer ? `中转 ${schedule.transfers} 次` : "直达"}</span>
    ${daysText ? `<span style="color:var(--sx-muted);font-weight:500">${escapeHtml(daysText)}</span>` : ""}
    <span class="sx-tl-vessels-wrap">· ${vesselsHtml}</span>`;

  const nodes = extractRotationNodes(schedule, portsMap);
  if (!nodes.length) {
    trackEl.classList.add("is-table-mode");
    trackEl.innerHTML = `<div class="sx-tl-empty">暂无挂靠港序明细</div>`;
    return;
  }

  // Always render the crisp Port Call Rotation Table (timeline removed per Owner requirement)
  trackEl.classList.remove("is-compact");
  trackEl.classList.add("is-table-mode");

  const crossWarnHtml = (schedule.cross_terminal_warnings || []).length
    ? `<div class="sx-cross-term-banner" role="alert">⚠️ ${escapeHtml(schedule.cross_terminal_warnings.join("；"))}</div>`
    : "";

  const roleLabel = (role) => (role === "origin" ? "起运港" : role === "destination" ? "目的港" : role === "transfer" ? "中转换船" : "途经港");
  const rowsHtml = nodes.map((n, idx) => {
    const vRaw = String(n.vesselLabel || "").trim();
    const vOnly = vRaw.split(/\s+/).slice(0, -1).join(" ") || vRaw;
    const lineTag1 = n.serviceLineCode
      ? `<span class="sx-line-badge">${escapeHtml(n.serviceLineCode)}</span>`
      : "";
    const vesselBtn = vRaw
      ? `${lineTag1}<button type="button" class="sx-vessel-link" data-jump-vessel="${escapeHtml(vOnly)}" title="点击查看 ${escapeHtml(vOnly)} 船舶动态">${escapeHtml(vRaw)}</button>`
      : "—";
    const lineTag2 = n.nextServiceLineCode
      ? `<span class="sx-line-badge">${escapeHtml(n.nextServiceLineCode)}</span>`
      : "";
    const nextV = n.role === "transfer" && n.nextVesselLabel
      ? ` <span class="sx-vessel-sep">→</span> ${lineTag2}<button type="button" class="sx-vessel-link" data-jump-vessel="${escapeHtml(n.nextVesselLabel.split(/\s+/).slice(0, -1).join(" ") || n.nextVesselLabel)}">${escapeHtml(n.nextVesselLabel)}</button>`
      : "";

    const etaTxt = n.role === "origin" ? "—" : (n.eta ? String(n.eta).replace("T", " ").slice(5, 16) : "—");
    const etdIso = n.role === "transfer" ? n.nextEtd : n.etd;
    const etdTxt = n.role === "destination" ? "—" : (etdIso ? String(etdIso).replace("T", " ").slice(5, 16) : "—");

    // Terminal column: show exact terminal(s) + cross-terminal warning / same-terminal badge at transfer hubs
    let termHtml = "—";
    if (n.role === "transfer") {
      const tArr = n.terminalName || n.terminalCode || "";
      const tDep = n.nextTerminalName || n.nextTerminalCode || "";
      if (tArr || tDep) {
        if (n.terminalTransferStatus === "cross_terminal") {
          termHtml = `<span class="sx-term-warn-wrap"><span class="sx-term-warn-badge">⚠️ 跨码头换船</span><small>卸:${escapeHtml(tArr || "待定")} → 装:${escapeHtml(tDep || "待定")}</small></span>`;
        } else if (n.terminalTransferStatus === "same_terminal") {
          termHtml = `<span class="sx-term-ok-wrap"><span class="sx-term-ok-badge">✓ 同码头</span><span>${escapeHtml(tArr || tDep)}</span></span>`;
        } else {
          termHtml = `<span class="sx-term-text">${escapeHtml(tArr || tDep)}</span>`;
        }
      }
    } else if (n.terminalName || n.terminalCode) {
      termHtml = `<span class="sx-term-text" title="${escapeHtml(n.terminalName || n.terminalCode)}">${escapeHtml(n.terminalName || n.terminalCode)}</span>`;
    }

    return `
      <tr class="sx-tl-tbl-row is-${escapeHtml(n.role)}" data-tl-port="${escapeHtml(n.portCode)}">
        <td>${idx + 1}</td>
        <td><strong>${escapeHtml(n.portNameCn)}</strong> <small>${escapeHtml(n.portCode)}</small></td>
        <td class="sx-term-cell">${termHtml}</td>
        <td><span class="sx-tl-role-tag is-${escapeHtml(n.role)}">${roleLabel(n.role)}</span></td>
        <td class="sx-time">${escapeHtml(etaTxt)}</td>
        <td class="sx-time">${escapeHtml(etdTxt)}</td>
        <td>${escapeHtml(n.dwellText || "—")}</td>
        <td>${vesselBtn}${nextV}</td>
      </tr>`;
  }).join("");

  trackEl.innerHTML = `
    ${crossWarnHtml}
    <table class="sx-tl-table">
      <thead>
        <tr>
          <th>#</th>
          <th>港口</th>
          <th>挂靠码头 (Terminal)</th>
          <th>节点</th>
          <th>ETA</th>
          <th>ETD</th>
          <th>停靠/等待</th>
          <th>航线 / 船名航次（点船名查动态）</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>`;

  trackEl.querySelectorAll("tr[data-tl-port]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-jump-vessel]")) return;
      b?.flyToPort(el.dataset.tlPort);
    });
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

async function onScheduleSelected({ schedule, portsMap = {} }) {
  stopEstSimulation();
  uiState.currentSchedule = schedule || null;
  if (!schedule) {
    uiState.currentTrack = null;
    clearEstimatedMarker();
    renderDesktopHorizontalTimeline(null, portsMap, null);
    renderQuoteModule(null, portsMap);
    $("sxMapStatusBadge")?.classList.add("hidden");
    $("simDock")?.classList.remove("show");
    return;
  }

  uiState.currentTrack = buildVoyageTrack(schedule, portsMap);
  const nowCalMs = currentWallClockAsCalendarMs();
  uiState.simMode = "now";
  uiState.simCursorMs = nowCalMs;
  const estPos = renderEstimatedPositionAt(nowCalMs);
  renderQuoteModule(schedule, portsMap);
  renderDesktopHorizontalTimeline(schedule, portsMap, estPos);
  renderMobileVerticalTimeline(schedule, portsMap);

  // If customer already entered an agreement code, re-evaluate for this POL -> POD automatically
  if (uiState.agreementCode) {
    await applyAgreementCodeForSchedule(uiState.agreementCode, schedule, portsMap, { silent: true });
  }
}

async function applyAgreementCodeForSchedule(codeRaw, schedule, portsMap = {}, { silent = false } = {}) {
  const code = String(codeRaw || "").trim().toUpperCase();
  uiState.agreementCode = code;
  try {
    if (code) sessionStorage.setItem("sitc_agreement_code", code);
    else sessionStorage.removeItem("sitc_agreement_code");
  } catch {}
  const b = getBridge();
  if (!code) {
    uiState.agreementLookup = null;
    b?.clearActiveAgreement?.();
    if (schedule) renderQuoteModule(schedule, portsMap);
    return null;
  }
  const pol = schedule?.origin || b?.getState?.()?.origin || "";
  const pod = schedule?.destination || b?.getState?.()?.destination || "";
  const res = await b?.lookupAgreementCode?.(code, pol, pod);
  uiState.agreementLookup = res || null;
  if (res?.valid && res?.matched) {
    // Auto-select available container size if contract is single-size (e.g. 40HC-only or 20GP-only)
    if (res.rate20 === null && res.rate40 !== null) {
      uiState.quoteQty20 = 0;
      if (uiState.quoteQty40 === 0) uiState.quoteQty40 = 1;
    } else if (res.rate40 === null && res.rate20 !== null) {
      uiState.quoteQty40 = 0;
      if (uiState.quoteQty20 === 0) uiState.quoteQty20 = 1;
    }
    if (!silent) showToast(`已匹配协议价 ${res.agreementCode}`);
  } else if (!silent) {
    if (res?.valid && !res?.matched) {
      showToast(`协议 ${code} 未包含当前航线，已显示公开市场价参考`);
    } else {
      showToast(`未找到协议号 ${code}，请核对后重试`);
    }
  }
  if (schedule) renderQuoteModule(schedule, portsMap);
  return res;
}

// ============================================================================
// 4B. AUTO-OPENING QUOTATION MODULE & RATE MAINTENANCE ADMIN CONSOLE
// ============================================================================
function syncQuoteQuantitiesFromDraft(draft) {
  const cntrs = Array.isArray(draft?.containers) ? draft.containers : [];
  if (!cntrs.length) return;
  let q20 = 0;
  let q40 = 0;
  for (const c of cntrs) {
    const qty = Math.max(0, Number(c.container_quantity) || 0);
    const tp = String(c.container_type || "").toUpperCase();
    if (tp.startsWith("20")) q20 += qty;
    else if (tp.startsWith("40") || tp.startsWith("45")) q40 += qty;
  }
  if (q20 > 0 || q40 > 0) {
    uiState.quoteQty20 = q20;
    uiState.quoteQty40 = q40;
  }
}

function buildFormalQuoteCopyText(schedule, rate, portsMap = {}) {
  const b = getBridge();
  const pol = schedule.origin;
  const pod = schedule.destination;
  const polCn = b?.portName?.(pol) || portsMap[pol]?.port_name_cn || pol;
  const podCn = b?.portName?.(pod) || portsMap[pod]?.port_name_cn || pod;
  const legs = Array.isArray(schedule.legs) ? schedule.legs : [];
  const vesselLine = legs.map((l) => {
    const svc = l.serviceLineCode ? `[${l.serviceLineCode}] ` : "";
    return `${svc}${l.vessel || ""} ${l.voyage || ""}`.trim();
  }).join(" → ");
  const etd = String(schedule.etd || "").slice(0, 16).replace("T", " ");
  const eta = String(schedule.eta || "").slice(0, 16).replace("T", " ");
  const q20 = Math.max(0, Number(uiState.quoteQty20) || 0);
  const q40 = Math.max(0, Number(uiState.quoteQty40) || 0);
  const lines = [
    `【SITC JIAXIANG 船期与海运报价 / Schedule & Ocean Freight Quote】`,
    `航线 Route: ${polCn} (${pol}) → ${podCn} (${pod})`,
    `船名航次 Vessel/Voy: ${vesselLine || "—"}`,
    `开船 / 预计到达: ETD ${etd || "—"} → ETA ${eta || "—"} (${schedule.days ?? "—"} 天 · ${schedule.transfers > 0 ? `中转 ${schedule.transfers} 次` : "直达"})`
  ];
  if (rate?.hasRate) {
    const r20Txt = rate.rate20 !== null && rate.rate20 !== undefined ? `USD ${rate.rate20}` : "未约定";
    const r40Txt = rate.rate40 !== null && rate.rate40 !== undefined ? `USD ${rate.rate40}` : "未约定";
    if (rate.isAgreement) {
      lines.push(`协议号 Agreement: ${rate.agreementCode} (${rate.label || "协议价"})`);
    }
    lines.push(`海运费 Ocean Freight: 20'GP ${r20Txt} | 40'GP/HC ${r40Txt}${rate.includes ? ` (${rate.includes})` : ""}`);
    if (rate.via) lines.push(`协议中转港 VIA: ${rate.via}`);
    if (rate.originDd || rate.destDd) {
      lines.push(`免用箱/免堆期 D&D: ${[rate.originDd ? `起运港 ${rate.originDd}` : "", rate.destDd ? `目的港 ${rate.destDd}` : ""].filter(Boolean).join(" · ")}`);
    }
    if (rate.formulaBreakdown) lines.push(`运价构成 Formula: ${rate.formulaBreakdown}`);
    const qtyParts = [];
    let total = 0;
    if (q20 > 0 && rate.rate20 !== null && rate.rate20 !== undefined) {
      qtyParts.push(`${q20}×20'GP`);
      total += q20 * Number(rate.rate20);
    }
    if (q40 > 0 && rate.rate40 !== null && rate.rate40 !== undefined) {
      qtyParts.push(`${q40}×40'HC`);
      total += q40 * Number(rate.rate40);
    }
    if (qtyParts.length) {
      lines.push(`箱量与海运费小计: ${qtyParts.join(" + ")} = USD ${total.toLocaleString()}`);
    }
    lines.push(`备注: 以上为${rate.isAgreement ? `协议 ${rate.agreementCode} 专属` : "公开市场"}海运费参考（不含起运港/目的港 Local 费用），最终以订舱确认及船司实际生效运价为准。`);
  } else {
    lines.push(`海运费: 该航线暂未维护公开标价，请联系口岸负责人确认报价。`);
  }
  return lines.join("\n");
}

function buildQuoteContainerListForBooking(rate) {
  const list = [];
  if (uiState.quoteQty20 > 0 && (!rate?.hasRate || rate.rate20 !== null)) list.push({ type: "20GP", quantity: uiState.quoteQty20 });
  if (uiState.quoteQty40 > 0 && (!rate?.hasRate || rate.rate40 !== null)) list.push({ type: "40HC", quantity: uiState.quoteQty40 });
  if (!list.length) {
    if (rate?.hasRate && rate.rate20 === null && rate.rate40 !== null) list.push({ type: "40HC", quantity: 1 });
    else list.push({ type: "20GP", quantity: 1 });
  }
  return list;
}

function renderAgreementInputWidgetHtml() {
  const code = uiState.agreementCode || "";
  const ag = uiState.agreementLookup;
  let statusHint = "";
  if (code && ag) {
    if (ag.valid && ag.matched) {
      statusHint = `<span class="sx-ag-status ok">✓ 协议生效</span>`;
    } else if (ag.valid && !ag.matched) {
      statusHint = `<span class="sx-ag-status warn" title="协议 ${escapeHtml(code)} 有效，但当前航线未在该协议范围内，以下参考公开市场价">未含本航线</span>`;
    } else {
      statusHint = `<span class="sx-ag-status err">无效协议号</span>`;
    }
  }
  return `
    <form class="sx-quote-ag-form" data-quote-ag-form="1">
      <input type="text" class="sx-quote-ag-input" data-quote-ag-input="1" value="${escapeHtml(code)}" placeholder="输入协议号 (如 DEMO-SH-001)" maxlength="32" autocomplete="off" spellcheck="false" />
      <button type="submit" class="sx-tl-action-btn">查协议价</button>
      ${code ? `<button type="button" class="sx-tl-action-btn" data-quote-ag-clear="1" title="清除协议号">清除</button>` : ""}
      ${statusHint}
    </form>`;
}

function renderQuoteCardInnerHtml(schedule, rate, portsMap = {}, { mobile = false } = {}) {
  const b = getBridge();
  const pol = schedule.origin;
  const pod = schedule.destination;
  const polCn = b?.portName?.(pol) || portsMap[pol]?.port_name_cn || pol;
  const podCn = b?.portName?.(pod) || portsMap[pod]?.port_name_cn || pod;
  const agWidget = renderAgreementInputWidgetHtml();

  if (!rate?.hasRate) {
    return `
      <div class="sx-quote-empty ${mobile ? "is-mobile" : ""}">
        <div class="sx-quote-empty-info">
          <span class="sx-quote-pill-muted">海运报价</span>
          <strong>${escapeHtml(polCn)} → ${escapeHtml(podCn)}</strong>
          <span>该航线暂未维护公开市场运价，可输入客户协议号查询或联系口岸报价。</span>
        </div>
        ${agWidget}
        <div class="sx-quote-actions">
          <button type="button" class="sx-tl-action-btn" data-quote-open-admin="1" data-prefill-pol="${escapeHtml(pol)}" data-prefill-pod="${escapeHtml(pod)}">维护此港运价</button>
          <button type="button" class="sx-act-btn primary sx-quote-btn" data-quote-contact="1">联系口岸报价</button>
        </div>
      </div>`;
  }

  const has20 = rate.rate20 !== null && rate.rate20 !== undefined && Number.isFinite(Number(rate.rate20));
  const has40 = rate.rate40 !== null && rate.rate40 !== undefined && Number.isFinite(Number(rate.rate40));
  const q20 = has20 ? Math.max(0, Number(uiState.quoteQty20) || 0) : 0;
  const q40 = has40 ? Math.max(0, Number(uiState.quoteQty40) || 0) : 0;
  const totalUsd = (has20 ? q20 * Number(rate.rate20) : 0) + (has40 ? q40 * Number(rate.rate40) : 0);
  const hasWarn = Array.isArray(rate.warnings) && rate.warnings.length > 0;
  const formulaTag = rate.formulaBreakdown
    ? `<span class="sx-quote-tag formula" title="${escapeHtml(rate.formulaBreakdown)}">${escapeHtml(rate.rateExpr)}</span>`
    : "";
  const viaTag = rate.via
    ? `<span class="sx-quote-tag via" title="协议约定中转港">VIA ${escapeHtml(rate.via)}</span>`
    : "";
  const ddParts = [rate.originDd ? `起 ${rate.originDd}` : "", rate.destDd ? `目 ${rate.destDd}` : ""].filter(Boolean);
  const ddTag = ddParts.length
    ? `<span class="sx-quote-tag dd" title="免用箱/免堆期 D&D">D&D: ${escapeHtml(ddParts.join(" · "))}</span>`
    : "";
  const warnTag = hasWarn
    ? `<span class="sx-quote-tag warn" title="${escapeHtml(rate.warnings.join("；"))}">⚠️ 请复核价表</span>`
    : "";

  return `
    <div class="sx-quote-bar ${rate.isAgreement ? "is-agreement" : ""} ${mobile ? "is-mobile" : ""}">
      <div class="sx-quote-prices">
        ${rate.isAgreement
          ? `<span class="sx-quote-badge agreement">协议价 · ${escapeHtml(rate.agreementCode)}</span>`
          : `<span class="sx-quote-badge">公开表价</span>`}
        <div class="sx-quote-unit ${has20 ? "" : "is-na"}">
          <small>20'GP</small>
          <strong class="tabular">${has20 ? `USD ${escapeHtml(String(rate.rate20))}` : "未约定"}</strong>
        </div>
        <div class="sx-quote-divider" aria-hidden="true"></div>
        <div class="sx-quote-unit ${has40 ? "" : "is-na"}">
          <small>40'GP / 40'HC</small>
          <strong class="tabular">${has40 ? `USD ${escapeHtml(String(rate.rate40))}` : "未约定"}</strong>
        </div>
        <div class="sx-quote-tags">
          ${rate.includes ? `<span class="sx-quote-tag incl">${escapeHtml(rate.includes)}</span>` : ""}
          ${viaTag}
          ${ddTag}
          ${formulaTag}
          ${warnTag}
        </div>
      </div>

      ${agWidget}

      <div class="sx-quote-calc">
        <div class="sx-qty-box ${has20 ? "" : "is-disabled"}">
          <span>20'GP</span>
          <button type="button" class="sx-qty-btn" data-q-delta="20:-1" ${has20 ? "" : "disabled"} aria-label="减少20尺">−</button>
          <b class="tabular">${q20}</b>
          <button type="button" class="sx-qty-btn" data-q-delta="20:1" ${has20 ? "" : "disabled"} aria-label="增加20尺">+</button>
        </div>
        <div class="sx-qty-box ${has40 ? "" : "is-disabled"}">
          <span>40'HC</span>
          <button type="button" class="sx-qty-btn" data-q-delta="40:-1" ${has40 ? "" : "disabled"} aria-label="减少40尺">−</button>
          <b class="tabular">${q40}</b>
          <button type="button" class="sx-qty-btn" data-q-delta="40:1" ${has40 ? "" : "disabled"} aria-label="增加40尺">+</button>
        </div>
        <div class="sx-quote-total">
          <small>海运费合计</small>
          <strong class="tabular">USD ${totalUsd.toLocaleString()}</strong>
        </div>
      </div>

      <div class="sx-quote-actions">
        <button type="button" class="sx-tl-action-btn" data-quote-copy="1">复制报价</button>
        <button type="button" class="sx-act-btn primary sx-quote-btn" data-quote-book="1">一键订舱</button>
        <button type="button" class="sx-tl-action-btn" data-quote-open-admin="1" data-prefill-pol="${escapeHtml(pol)}" data-prefill-pod="${escapeHtml(pod)}" data-is-ag="${rate.isAgreement ? "1" : "0"}" title="去后台修改该港运价或协议价">调价</button>
      </div>
    </div>`;
}

function bindQuoteCardEvents(rootEl, schedule, rate, portsMap) {
  if (!rootEl) return;
  rootEl.querySelector("[data-quote-ag-form]")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const val = rootEl.querySelector("[data-quote-ag-input]")?.value || "";
    await applyAgreementCodeForSchedule(val, schedule, portsMap, { silent: false });
  });
  rootEl.querySelector("[data-quote-ag-clear]")?.addEventListener("click", async () => {
    await applyAgreementCodeForSchedule("", schedule, portsMap, { silent: true });
    showToast("已恢复公开市场运价");
  });
  rootEl.querySelectorAll("[data-q-delta]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [sz, deltaStr] = String(btn.dataset.qDelta || "").split(":");
      const delta = Number(deltaStr) || 0;
      if (sz === "20") uiState.quoteQty20 = Math.max(0, Math.min(999, (Number(uiState.quoteQty20) || 0) + delta));
      else uiState.quoteQty40 = Math.max(0, Math.min(999, (Number(uiState.quoteQty40) || 0) + delta));
      renderQuoteModule(schedule, portsMap);
    });
  });
  rootEl.querySelector("[data-quote-copy]")?.addEventListener("click", () => {
    safeCopyText(buildFormalQuoteCopyText(schedule, rate, portsMap), "已复制正式海运报价");
  });
  rootEl.querySelector("[data-quote-book]")?.addEventListener("click", () => {
    getBridge()?.openBookingDrawer?.(buildQuoteContainerListForBooking(rate));
  });
  rootEl.querySelector("[data-quote-contact]")?.addEventListener("click", () => {
    openContactPortDrawer(schedule.origin);
  });
  rootEl.querySelector("[data-quote-open-admin]")?.addEventListener("click", (e) => {
    const el = e.currentTarget;
    const isAg = el.dataset.isAg === "1";
    openRateAdminModal({
      mode: isAg ? "agreement" : "public",
      originFilter: el.dataset.prefillPol || "ALL",
      codeFilter: isAg ? (uiState.agreementCode || "ALL") : "ALL",
      search: el.dataset.prefillPod || "",
      openAddIfMissing: !rate?.hasRate,
      prefillPol: el.dataset.prefillPol || "",
      prefillPod: el.dataset.prefillPod || ""
    });
  });
}

function renderQuoteModule(schedule, portsMap = {}) {
  const dock = $("sxQuoteDock");
  const body = $("sxQuoteBody");
  const mobileCard = $("floatQuoteCard");
  if (!schedule) {
    dock?.classList.add("hidden");
    mobileCard?.classList.add("hidden");
    return;
  }
  const b = getBridge();
  const ag = uiState.agreementLookup;
  const agMatched = Boolean(
    uiState.agreementCode &&
    ag?.valid &&
    ag?.matched &&
    ag.originCode === schedule.origin &&
    (ag.podCode === schedule.destination || ag.queryPod === schedule.destination)
  );
  const rate = agMatched
    ? { ...ag, hasRate: ag.rate20 !== null || ag.rate40 !== null, isAgreement: true }
    : (b?.lookupRouteRate?.(schedule.origin, schedule.destination) || { hasRate: false });

  if (dock && body) {
    dock.classList.remove("hidden");
    body.innerHTML = renderQuoteCardInnerHtml(schedule, rate, portsMap, { mobile: false });
    bindQuoteCardEvents(body, schedule, rate, portsMap);
  }
  if (mobileCard) {
    mobileCard.classList.remove("hidden");
    mobileCard.innerHTML = renderQuoteCardInnerHtml(schedule, rate, portsMap, { mobile: true });
    bindQuoteCardEvents(mobileCard, schedule, rate, portsMap);
  }
  setTimeout(() => b?.getMap?.()?.invalidateSize?.(), 60);
}

// Rate & Agreement Maintenance Admin Console
function switchRateAdminMode(mode = "public") {
  uiState.rateAdmin.mode = mode === "agreement" ? "agreement" : "public";
  $("raModePublicBtn")?.classList.toggle("active", uiState.rateAdmin.mode === "public");
  $("raModeAgreementBtn")?.classList.toggle("active", uiState.rateAdmin.mode === "agreement");
  $("publicRatesAdminSection")?.classList.toggle("hidden", uiState.rateAdmin.mode !== "public");
  $("agreementAdminSection")?.classList.toggle("hidden", uiState.rateAdmin.mode !== "agreement");
  if (uiState.rateAdmin.mode === "agreement") renderAgreementAdminModal();
  else renderRateAdminModal();
}

async function reloadAdminAgreements() {
  try {
    const resp = await fetch(apiUrl("api/agreements"), { cache: "no-store" });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    if (data?.ok) {
      uiState.agreementAdmin.store = data;
      return data;
    }
  } catch (err) {
    console.warn("[showcase-ui] Failed to load agreements:", err.message);
  }
  return uiState.agreementAdmin.store;
}

async function openRateAdminModal({ mode = "public", originFilter = "ALL", codeFilter = "ALL", search = "", openAddIfMissing = false, prefillPol = "", prefillPod = "" } = {}) {
  const modal = $("adminModal");
  if (!modal) return;
  uiState.rateAdmin.originFilter = originFilter || "ALL";
  uiState.rateAdmin.search = search || "";
  uiState.agreementAdmin.codeFilter = codeFilter || "ALL";
  uiState.agreementAdmin.search = mode === "agreement" ? (search || "") : "";
  if ($("rateAdminSearchInput")) $("rateAdminSearchInput").value = uiState.rateAdmin.search;
  if ($("agAdminSearchInput")) $("agAdminSearchInput").value = uiState.agreementAdmin.search;
  modal.classList.remove("hidden");
  document.body.classList.add("sx-modal-open");

  const addForm = $("rateAdminAddForm");
  if (addForm) {
    if (openAddIfMissing && mode !== "agreement") {
      addForm.classList.remove("hidden");
      if ($("raAddOrigin") && prefillPol) $("raAddOrigin").value = prefillPol;
      if ($("raAddPod") && prefillPod) $("raAddPod").value = prefillPod;
    } else {
      addForm.classList.add("hidden");
    }
  }
  $("agAdminAddForm")?.classList.add("hidden");

  switchRateAdminMode(mode);
  await Promise.allSettled([getBridge()?.reloadServerRates?.(), reloadAdminAgreements()]);
  if (uiState.rateAdmin.mode === "agreement") renderAgreementAdminModal();
  else renderRateAdminModal();
}

function renderAgreementAdminModal() {
  const store = uiState.agreementAdmin.store || { items: [], agreements: [], warnings: [] };
  const items = Array.isArray(store.items) ? store.items : [];
  const agreements = Array.isArray(store.agreements) ? store.agreements : [];
  const warnings = Array.isArray(store.warnings) ? store.warnings : [];

  const sub = $("rateAdminSubtitle");
  if (sub && uiState.rateAdmin.mode === "agreement") {
    const ts = store.updated_at ? String(store.updated_at).slice(0, 16).replace("T", " ") : "—";
    sub.textContent = `当前已维护 ${agreements.length} 个客户协议、共 ${items.length} 条协议航线 · 最近更新：${ts} · 底价仅后台可见，客户前台只显示卖价。`;
  }

  const tabsEl = $("agAdminCodeTabs");
  if (tabsEl) {
    const tabs = [
      { code: "ALL", label: `全部协议 (${items.length})` },
      ...agreements.map((a) => ({ code: a.code, label: `${a.code} (${a.count})` }))
    ];
    tabsEl.innerHTML = tabs.map((tab) => `
      <button type="button" class="sx-ra-origin-tab ${uiState.agreementAdmin.codeFilter === tab.code ? "active" : ""}" data-ag-code="${escapeHtml(tab.code)}">
        ${escapeHtml(tab.label)}
      </button>`).join("");
    tabsEl.querySelectorAll("[data-ag-code]").forEach((btn) => {
      btn.addEventListener("click", () => {
        uiState.agreementAdmin.codeFilter = btn.dataset.agCode || "ALL";
        renderAgreementAdminModal();
      });
    });
  }

  const warnBox = $("agAdminWarningsBox");
  if (warnBox) {
    if (warnings.length) {
      warnBox.classList.remove("hidden");
      warnBox.innerHTML = `
        <strong>⚠️ 检测到 ${warnings.length} 项协议价复核提示（已按原表保留，可直接修改）：</strong>
        <div class="sx-ra-warn-list">${warnings.slice(0, 6).map((w) => `<span>• ${escapeHtml(w)}</span>`).join("")}</div>`;
    } else {
      warnBox.classList.add("hidden");
    }
  }

  const q = String(uiState.agreementAdmin.search || "").trim().toLowerCase();
  const filtered = items.filter((it) => {
    if (uiState.agreementAdmin.codeFilter !== "ALL" && it.agreementCode !== uiState.agreementAdmin.codeFilter) return false;
    if (!q) return true;
    const hay = `${it.agreementCode} ${it.originCode} ${it.podCode} ${it.podNameEn || ""} ${it.podNameCn || ""} ${it.via || ""} ${it.includes || ""} ${it.originDd || ""} ${it.destDd || ""}`.toLowerCase();
    return hay.includes(q);
  });

  const tbody = $("agreementAdminBody");
  if (!tbody) return;
  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:24px;color:var(--sx-muted)">当前筛选条件下暂无协议价记录，可点击右上角「上传协议表」或「+ 新增协议价」。</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map((it) => {
    const key = `${it.agreementCode}|${it.originCode}|${it.podCode}`;
    const hasWarn = Array.isArray(it.warnings) && it.warnings.length > 0;
    const ddText = [it.originDd ? `起:${it.originDd}` : "", it.destDd ? `目:${it.destDd}` : ""].filter(Boolean).join(" / ");
    return `
      <tr class="${hasWarn ? "is-warn-row" : ""}" data-ag-key="${escapeHtml(key)}" data-code="${escapeHtml(it.agreementCode)}" data-origin="${escapeHtml(it.originCode)}" data-pod="${escapeHtml(it.podCode)}">
        <td><strong style="color:#0f766e">${escapeHtml(it.agreementCode)}</strong></td>
        <td><strong>${escapeHtml(it.originCode)}</strong></td>
        <td>
          <strong>${escapeHtml(it.podNameCn || it.podNameEn || it.podCode)}</strong>
          <small class="sx-ra-sub">${escapeHtml(it.podNameEn || "")} · ${escapeHtml(it.podCode)}${it.terminalNote ? ` (${escapeHtml(it.terminalNote)})` : ""}</small>
        </td>
        <td><input class="sx-ra-input via" type="text" data-af="via" value="${escapeHtml(it.via || "")}" placeholder="—" /></td>
        <td><input class="sx-ra-input num" type="number" min="0" step="1" data-af="rate20" value="${it.rate20 ?? ""}" placeholder="—" /></td>
        <td><input class="sx-ra-input num" type="number" min="0" step="1" data-af="rate40" value="${it.rate40 ?? ""}" placeholder="—" /></td>
        <td>
          <div style="display:flex;gap:4px;align-items:center">
            <input class="sx-ra-input cost" type="number" min="0" step="1" data-af="cost20" value="${it.cost20 ?? ""}" placeholder="20底" title="20尺内部底价（不向客户展示）" />
            <input class="sx-ra-input cost" type="number" min="0" step="1" data-af="cost40" value="${it.cost40 ?? ""}" placeholder="40底" title="40尺内部底价（不向客户展示）" />
          </div>
        </td>
        <td>
          <input class="sx-ra-input incl" type="text" data-af="includes" value="${escapeHtml(it.includes || "")}" placeholder="附加费如 INCL LSS" />
          ${ddText ? `<small class="sx-ra-formula-hint" style="color:#0f766e">${escapeHtml(ddText)}</small>` : ""}
        </td>
        <td class="sx-ra-row-actions">
          <button type="button" class="sx-mini-copy-btn primary" data-ag-save="1">保存</button>
          <button type="button" class="sx-mini-copy-btn danger" data-ag-del="1">删除</button>
        </td>
      </tr>`;
  }).join("");

  tbody.querySelectorAll("tr[data-ag-key]").forEach((tr) => {
    const agreementCode = tr.dataset.code;
    const originCode = tr.dataset.origin;
    const podCode = tr.dataset.pod;
    const origRec = items.find((x) => x.agreementCode === agreementCode && x.originCode === originCode && x.podCode === podCode) || {};

    tr.querySelector("[data-ag-save]")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const getVal = (f) => tr.querySelector(`[data-af="${f}"]`)?.value?.trim() ?? "";
      btn.disabled = true;
      btn.textContent = "保存中";
      try {
        const resp = await fetch(apiUrl("api/agreements/item"), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            agreementCode,
            label: origRec.label || "演示协议",
            originCode,
            podCode,
            podNameEn: origRec.podNameEn,
            podNameCn: origRec.podNameCn,
            terminalNote: origRec.terminalNote,
            country: origRec.country,
            via: getVal("via"),
            rate20: getVal("rate20"),
            rate40: getVal("rate40"),
            cost20: getVal("cost20"),
            cost40: getVal("cost40"),
            includes: getVal("includes"),
            originDd: origRec.originDd || "",
            destDd: origRec.destDd || "",
            remarks: origRec.remarks || ""
          })
        });
        const data = await resp.json();
        if (!resp.ok || !data?.ok) throw new Error(data?.message || `HTTP ${resp.status}`);
        uiState.agreementAdmin.store = data;
        renderAgreementAdminModal();
        if (uiState.agreementCode === agreementCode && uiState.currentSchedule) {
          await applyAgreementCodeForSchedule(agreementCode, uiState.currentSchedule, getBridge()?.getState?.()?.portsMap || {}, { silent: true });
        }
        showToast(`已保存协议 ${agreementCode} (${originCode} → ${podCode})`);
      } catch (err) {
        showToast(err?.message || "保存协议价失败");
      } finally {
        btn.disabled = false;
        btn.textContent = "保存";
      }
    });

    tr.querySelector("[data-ag-del]")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const resp = await fetch(apiUrl("api/agreements/item"), {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ agreementCode, originCode, podCode })
        });
        const data = await resp.json();
        if (!resp.ok || !data?.ok) throw new Error(data?.message || `HTTP ${resp.status}`);
        uiState.agreementAdmin.store = data;
        renderAgreementAdminModal();
        if (uiState.agreementCode === agreementCode && uiState.currentSchedule) {
          await applyAgreementCodeForSchedule(agreementCode, uiState.currentSchedule, getBridge()?.getState?.()?.portsMap || {}, { silent: true });
        }
        showToast(`已删除协议 ${agreementCode} (${originCode} → ${podCode})`);
      } catch (err) {
        showToast(err?.message || "删除协议价失败");
        btn.disabled = false;
      }
    });
  });
}

async function handleAgreementAdminFileUpload(file) {
  if (!file) return;
  const btn = $("agAdminUploadBtn");
  const mode = $("agAdminImportMode")?.value || "replace_codes";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "正在导入…";
  }
  try {
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("读取文件失败"));
      reader.readAsDataURL(file);
    });
    const resp = await fetch(apiUrl("api/agreements/import"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: file.name, mimeType: file.type || "", base64, mode })
    });
    const data = await resp.json();
    if (!resp.ok || !data?.ok) throw new Error(data?.message || `HTTP ${resp.status}`);
    uiState.agreementAdmin.store = data;
    renderAgreementAdminModal();
    if (uiState.agreementCode && uiState.currentSchedule) {
      await applyAgreementCodeForSchedule(uiState.agreementCode, uiState.currentSchedule, getBridge()?.getState?.()?.portsMap || {}, { silent: true });
    }
    showToast(`成功导入 ${data.imported_count} 条协议价（涉及 ${(data.codes_affected || []).join(", ")}）`);
  } catch (err) {
    showToast(err?.message || "导入协议表失败");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "上传协议表";
    }
  }
}

function closeRateAdminModal() {
  $("adminModal")?.classList.add("hidden");
  document.body.classList.remove("sx-modal-open");
}

function renderRateAdminModal() {
  const store = getBridge()?.getRatesStore?.() || { items: [], origins: [], warnings: [] };
  const items = Array.isArray(store.items) ? store.items : [];
  const origins = Array.isArray(store.origins) ? store.origins : [];
  const warnings = Array.isArray(store.warnings) ? store.warnings : [];

  const sub = $("rateAdminSubtitle");
  if (sub) {
    const ts = store.updated_at ? String(store.updated_at).slice(0, 16).replace("T", " ") : "—";
    sub.textContent = `当前已维护 ${items.length} 条航线运价（覆盖 ${origins.length} 个起运港）· 最近更新：${ts} · 支持上传 .xlsx / .csv 价格表或直接行内改价。`;
  }

  // Origin filter tabs
  const tabsEl = $("rateAdminOriginTabs");
  if (tabsEl) {
    const tabItems = [
      { code: "ALL", label: `全部 (${items.length})` },
      ...origins.map((o) => ({ code: o.code, label: `${o.label} (${o.count})` }))
    ];
    tabsEl.innerHTML = tabItems.map((tab) => `
      <button type="button" class="sx-ra-origin-tab ${uiState.rateAdmin.originFilter === tab.code ? "active" : ""}" data-ra-origin="${escapeHtml(tab.code)}">
        ${escapeHtml(tab.label)}
      </button>`).join("");
    tabsEl.querySelectorAll("[data-ra-origin]").forEach((btn) => {
      btn.addEventListener("click", () => {
        uiState.rateAdmin.originFilter = btn.dataset.raOrigin || "ALL";
        renderRateAdminModal();
      });
    });
  }

  // Warnings banner (e.g., 40HQ < 20GP or suspicious remark)
  const warnBox = $("rateAdminWarningsBox");
  if (warnBox) {
    if (warnings.length) {
      warnBox.classList.remove("hidden");
      warnBox.innerHTML = `
        <strong>⚠️ 检测到 ${warnings.length} 项数据复核提示（已按原表保留，可直接点击修改）：</strong>
        <div class="sx-ra-warn-list">
          ${warnings.slice(0, 6).map((w) => `<span>• ${escapeHtml(w)}</span>`).join("")}
        </div>`;
    } else {
      warnBox.classList.add("hidden");
    }
  }

  // Filter table rows
  const q = String(uiState.rateAdmin.search || "").trim().toLowerCase();
  const filtered = items.filter((it) => {
    if (uiState.rateAdmin.originFilter !== "ALL" && it.originCode !== uiState.rateAdmin.originFilter) return false;
    if (!q) return true;
    const hay = `${it.originCode} ${it.podCode} ${it.podNameEn || ""} ${it.podNameCn || ""} ${it.area || ""} ${it.includes || ""} ${it.rateExpr || ""}`.toLowerCase();
    return hay.includes(q);
  });

  const tbody = $("baseRateBody");
  if (!tbody) return;
  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:24px;color:var(--sx-muted)">当前筛选条件下暂无运价记录，可点击右上角「上传价格表」或「+ 新增单港运价」。</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map((it) => {
    const key = `${it.originCode}|${it.podCode}`;
    const isFormula = Boolean(it.formulaBaseCode);
    const hasWarn = Array.isArray(it.warnings) && it.warnings.length > 0;
    return `
      <tr class="${hasWarn ? "is-warn-row" : ""}" data-ra-key="${escapeHtml(key)}" data-origin="${escapeHtml(it.originCode)}" data-pod="${escapeHtml(it.podCode)}">
        <td><strong>${escapeHtml(it.originCode)}</strong></td>
        <td>
          <strong>${escapeHtml(it.podNameCn || it.podNameEn || it.podCode)}</strong>
          <small class="sx-ra-sub">${escapeHtml(it.podNameEn || "")} · ${escapeHtml(it.podCode)}${it.tsNote ? ` · ${escapeHtml(it.tsNote)}` : ""}</small>
        </td>
        <td><span class="sx-ra-area">${escapeHtml(it.area || "—")}</span></td>
        <td><input class="sx-ra-input num" type="number" min="0" step="1" data-f="rate20" value="${it.rate20 ?? ""}" ${isFormula ? "title=\"此为公式计算值，修改右侧公式即可调整\"" : ""} /></td>
        <td><input class="sx-ra-input num" type="number" min="0" step="1" data-f="rate40" value="${it.rate40 ?? ""}" ${isFormula ? "title=\"此为公式计算值，修改右侧公式即可调整\"" : ""} /></td>
        <td>
          <input class="sx-ra-input expr" type="text" data-f="rateExpr" value="${escapeHtml(isFormula ? (it.rateExpr || "") : "")}" placeholder="直报留空 / 公式如 QINGDAO+USD100/200" />
          ${it.formulaBreakdown ? `<small class="sx-ra-formula-hint">${escapeHtml(it.formulaBreakdown)}</small>` : ""}
        </td>
        <td><input class="sx-ra-input incl" type="text" data-f="includes" value="${escapeHtml(it.includes || "INCL LSS")}" /></td>
        <td class="sx-ra-row-actions">
          <button type="button" class="sx-mini-copy-btn primary" data-ra-save="1">保存</button>
          <button type="button" class="sx-mini-copy-btn danger" data-ra-del="1">删除</button>
        </td>
      </tr>`;
  }).join("");

  tbody.querySelectorAll("tr[data-ra-key]").forEach((tr) => {
    const originCode = tr.dataset.origin;
    const podCode = tr.dataset.pod;
    const origRec = items.find((x) => x.originCode === originCode && x.podCode === podCode) || {};

    tr.querySelector("[data-ra-save]")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const rate20 = Number(tr.querySelector('[data-f="rate20"]')?.value);
      const rate40 = Number(tr.querySelector('[data-f="rate40"]')?.value);
      const rateExpr = tr.querySelector('[data-f="rateExpr"]')?.value?.trim() || "";
      const includes = tr.querySelector('[data-f="includes"]')?.value?.trim() || "INCL LSS";
      btn.disabled = true;
      btn.textContent = "保存中";
      try {
        const resp = await fetch(apiUrl("api/rates/item"), {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            originCode,
            podCode,
            podNameEn: origRec.podNameEn,
            podNameCn: origRec.podNameCn,
            area: origRec.area,
            tsNote: origRec.tsNote,
            rate20,
            rate40,
            rateExpr: rateExpr.includes("+") ? rateExpr : "",
            includes
          })
        });
        const data = await resp.json();
        if (!resp.ok || !data?.ok) throw new Error(data?.message || `HTTP ${resp.status}`);
        getBridge()?.applyServerRatesPayload?.(data);
        renderRateAdminModal();
        showToast(`已保存 ${originCode} → ${podCode} 最新运价`);
      } catch (err) {
        showToast(err?.message || "保存失败");
      } finally {
        btn.disabled = false;
        btn.textContent = "保存";
      }
    });

    tr.querySelector("[data-ra-del]")?.addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const resp = await fetch(apiUrl("api/rates/item"), {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ originCode, podCode })
        });
        const data = await resp.json();
        if (!resp.ok || !data?.ok) throw new Error(data?.message || `HTTP ${resp.status}`);
        getBridge()?.applyServerRatesPayload?.(data);
        renderRateAdminModal();
        showToast(`已删除 ${originCode} → ${podCode} 运价`);
      } catch (err) {
        showToast(err?.message || "删除失败");
        btn.disabled = false;
      }
    });
  });
}

async function handleRateAdminFileUpload(file) {
  if (!file) return;
  const btn = $("rateAdminUploadBtn");
  const mode = $("rateAdminImportMode")?.value || "replace_origins";
  if (btn) {
    btn.disabled = true;
    btn.textContent = "正在导入…";
  }
  try {
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("读取文件失败"));
      reader.readAsDataURL(file);
    });
    const resp = await fetch(apiUrl("api/rates/import"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: file.name,
        mimeType: file.type || "",
        base64,
        mode
      })
    });
    const data = await resp.json();
    if (!resp.ok || !data?.ok) throw new Error(data?.message || `HTTP ${resp.status}`);
    getBridge()?.applyServerRatesPayload?.(data);
    renderRateAdminModal();
    showToast(`成功导入 ${data.imported_count} 条运价（涉及 ${(data.origins_affected || []).join(", ")}）`);
  } catch (err) {
    showToast(err?.message || "导入运价表失败");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "上传价格表";
    }
  }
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

  // Rate & Agreement Maintenance Admin Console controls
  $("raModePublicBtn")?.addEventListener("click", () => switchRateAdminMode("public"));
  $("raModeAgreementBtn")?.addEventListener("click", () => switchRateAdminMode("agreement"));
  $("agAdminSearchInput")?.addEventListener("input", (e) => {
    uiState.agreementAdmin.search = e.target.value || "";
    renderAgreementAdminModal();
  });
  $("agAdminUploadBtn")?.addEventListener("click", () => $("agAdminFileInput")?.click());
  $("agAdminFileInput")?.addEventListener("change", (e) => {
    const f = e.target.files?.[0];
    if (f) handleAgreementAdminFileUpload(f);
    e.target.value = "";
  });
  $("agAdminExportCurrentBtn")?.addEventListener("click", () => {
    window.location.href = apiUrl("api/agreements/template-xlsx?mode=current");
  });
  $("agAdminDownloadTplBtn")?.addEventListener("click", () => {
    window.location.href = apiUrl("api/agreements/template-xlsx?mode=template");
  });
  $("agAdminToggleAddBtn")?.addEventListener("click", () => {
    const f = $("agAdminAddForm");
    if (!f) return;
    const opening = f.classList.toggle("hidden") === false;
    if (opening && uiState.agreementAdmin.codeFilter !== "ALL" && $("agAddCode") && !$("agAddCode").value) {
      $("agAddCode").value = uiState.agreementAdmin.codeFilter;
    }
  });
  $("agAddCancelBtn")?.addEventListener("click", () => $("agAdminAddForm")?.classList.add("hidden"));
  $("agAdminAddForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const resp = await fetch(apiUrl("api/agreements/item"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agreementCode: $("agAddCode")?.value?.trim(),
          originCode: $("agAddOrigin")?.value?.trim(),
          podNameEn: $("agAddPod")?.value?.trim(),
          via: $("agAddVia")?.value?.trim(),
          rate20: $("agAddRate20")?.value?.trim(),
          rate40: $("agAddRate40")?.value?.trim(),
          cost20: $("agAddCost20")?.value?.trim(),
          cost40: $("agAddCost40")?.value?.trim(),
          includes: $("agAddIncludes")?.value?.trim(),
          originDd: $("agAddOriginDd")?.value?.trim(),
          destDd: $("agAddDestDd")?.value?.trim(),
          label: $("agAddLabel")?.value?.trim() || "演示协议"
        })
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) throw new Error(data?.message || `HTTP ${resp.status}`);
      uiState.agreementAdmin.store = data;
      $("agAdminAddForm")?.reset();
      if ($("agAddLabel")) $("agAddLabel").value = "演示协议";
      $("agAdminAddForm")?.classList.add("hidden");
      renderAgreementAdminModal();
      showToast(`已新增协议 ${data.item?.agreementCode} (${data.item?.originCode} → ${data.item?.podCode})`);
    } catch (err) {
      showToast(err?.message || "新增协议价失败");
    }
  });

  $("sxRateAdminBtn")?.addEventListener("click", () => {
    const st = getBridge()?.getState?.() || {};
    openRateAdminModal({ originFilter: st.origin && ["MYBKI", "MYBTU", "MYKCH"].includes(st.origin) ? st.origin : "ALL" });
  });
  $("closeAdminButton")?.addEventListener("click", closeRateAdminModal);
  $("adminModal")?.addEventListener("click", (e) => {
    if (e.target === $("adminModal")) closeRateAdminModal();
  });
  $("rateAdminSearchInput")?.addEventListener("input", (e) => {
    uiState.rateAdmin.search = e.target.value || "";
    renderRateAdminModal();
  });
  $("rateAdminUploadBtn")?.addEventListener("click", () => $("rateAdminFileInput")?.click());
  $("rateAdminFileInput")?.addEventListener("change", (e) => {
    const f = e.target.files?.[0];
    if (f) handleRateAdminFileUpload(f);
    e.target.value = "";
  });
  $("rateAdminExportCurrentBtn")?.addEventListener("click", () => {
    window.location.href = apiUrl("api/rates/template-xlsx?mode=current");
  });
  $("rateAdminDownloadTplBtn")?.addEventListener("click", () => {
    window.location.href = apiUrl("api/rates/template-xlsx?mode=template");
  });
  $("rateAdminToggleAddBtn")?.addEventListener("click", () => {
    const f = $("rateAdminAddForm");
    if (!f) return;
    const opening = f.classList.toggle("hidden") === false;
    if (opening && uiState.rateAdmin.originFilter !== "ALL" && $("raAddOrigin") && !$("raAddOrigin").value) {
      $("raAddOrigin").value = uiState.rateAdmin.originFilter;
    }
  });
  $("raAddCancelBtn")?.addEventListener("click", () => $("rateAdminAddForm")?.classList.add("hidden"));
  $("rateAdminAddForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const originCode = $("raAddOrigin")?.value?.trim();
    const podRaw = $("raAddPod")?.value?.trim();
    const podNameCn = $("raAddPodCn")?.value?.trim();
    const area = $("raAddArea")?.value?.trim() || "OTHER";
    const rate20 = $("raAddRate20")?.value?.trim();
    const rate40 = $("raAddRate40")?.value?.trim();
    const rateExpr = $("raAddExpr")?.value?.trim();
    const includes = $("raAddIncludes")?.value?.trim() || "INCL LSS";
    try {
      const resp = await fetch(apiUrl("api/rates/item"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          originCode,
          podCode: /^[A-Za-z]{5}$/.test(podRaw || "") ? podRaw.toUpperCase() : "",
          podNameEn: podRaw,
          podNameCn,
          area,
          rate20: rate20 !== "" ? Number(rate20) : undefined,
          rate40: rate40 !== "" ? Number(rate40) : undefined,
          rateExpr,
          includes
        })
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) throw new Error(data?.message || `HTTP ${resp.status}`);
      getBridge()?.applyServerRatesPayload?.(data);
      $("rateAdminAddForm")?.reset();
      if ($("raAddArea")) $("raAddArea").value = "CHINA";
      if ($("raAddIncludes")) $("raAddIncludes").value = "INCL LSS";
      $("rateAdminAddForm")?.classList.add("hidden");
      renderRateAdminModal();
      showToast(`已新增 ${data.item?.originCode} → ${data.item?.podCode} 运价`);
    } catch (err) {
      showToast(err?.message || "新增运价失败");
    }
  });

  // Bridge events from sitc-live-app.js
  window.addEventListener("sitc:render-home-empty", (e) => renderHomeEmptyState(e.detail || {}));
  window.addEventListener("sitc:schedule-selected", (e) => onScheduleSelected(e.detail || {}));
  window.addEventListener("sitc:draft-updated", (e) => {
    syncDesktopDraftStrip(e.detail || {});
    if (e.detail?.draft) {
      syncQuoteQuantitiesFromDraft(e.detail.draft);
      if (uiState.currentSchedule) {
        renderQuoteModule(uiState.currentSchedule, getBridge()?.getState?.()?.portsMap || {});
      }
    }
  });
  window.addEventListener("sitc:rates-updated", () => {
    if (uiState.currentSchedule) {
      renderQuoteModule(uiState.currentSchedule, getBridge()?.getState?.()?.portsMap || {});
    }
  });
  window.addEventListener("sitc:open-rate-admin", () => openRateAdminModal());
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

  // Escape closes contact drawer, rate admin modal & copy fallback modal
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeContactPortDrawer();
      closeRateAdminModal();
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
