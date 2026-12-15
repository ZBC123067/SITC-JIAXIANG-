/* SITC JIAXIANG · Unified Live API Bridge (V19.1)
 * Non-destructively connects ALL SITC Live API engines into main's original UI:
 *   1. ALL 135 verified ports in BOTH #originSelect & #destinationSelect/#destinationSearch (country-grouped, lowercase instant search)
 *   2. ALL 135 verified ports rendered on #map with zoom-adaptive labels + unobstructed route mode + 1-click POL/POD popup
 *   3. Click ANY vessel name (Shanghai OR Live schedules) -> jump to 船舶动态 (#vesselView) -> official ATA/ATB/ATD
 *      + deduced circular service rotation loop animated continuously on #map (P8 land-free sea paths!)
 *   4. Official B/L Tracking 2.0 inside #trackingView (supports NDJSON stream & JSON fallback, 100 B/L batch, TGL 13-col .xlsx)
 *   5. Seamless sync of 218 East Malaysia Market Rates + 5 Customer Agreements (84 lanes, selling-only) + Rate/Agreement Admin modal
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

const COUNTRY_NAMES_CN = {
  MY: "马来西亚 Malaysia",
  CN: "中国 China",
  JP: "日本 Japan",
  KR: "韩国 Korea",
  VN: "越南 Vietnam",
  TH: "泰国 Thailand",
  PH: "菲律宾 Philippines",
  ID: "印度尼西亚 Indonesia",
  SG: "新加坡 Singapore",
  BN: "文莱 Brunei",
  KH: "柬埔寨 Cambodia",
  MM: "缅甸 Myanmar",
  BD: "孟加拉国 Bangladesh",
  IN: "印度 India",
  HK: "中国香港 Hong Kong",
  TW: "中国台湾 Taiwan"
};

const FEATURED_ORIGINS = [
  { code: "Shanghai", realCode: "CNSHA", label: "上海 · CNSHA" },
  { code: "MYKCH", realCode: "MYKCH", label: "古晋 · MYKCH" },
  { code: "MYBTU", realCode: "MYBTU", label: "民都鲁 · MYBTU" },
  { code: "MYBKI", realCode: "MYBKI", label: "亚庇 · MYBKI" },
  { code: "BNMUA", realCode: "BNMUA", label: "文莱摩拉港 · BNMUA" },
  { code: "MYPKG", realCode: "MYPKG", label: "巴生港 · MYPKG" }
];

const COUNTRY_ANCHOR_PORTS = new Set([
  "MYKCH", "CNSHA", "SGSIN", "JPTYO", "KRPUS", "VNSGN", "THLCH", "PHMNS", "IDJKT"
]);
const REGIONAL_HUB_PORTS = new Set([
  "MYBTU", "MYBKI", "MYPKG", "MYWSP", "BNMUA", "CNSHK", "CNNSA", "CNXMN", "CNNGB", "CNTAO",
  "CNTXG", "CNDLC", "HKHKG", "TWKHH", "VNHPH", "JPOSA", "JPNGO", "KRINC", "IDSUB",
  "THBKK", "PHCEB", "KHSHV"
]);

const state = {
  networkPorts: {},
  shanghaiDestHtmlBackup: "",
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
    timer: null
  },
  loop: {
    active: false,
    playing: false,
    vesselName: "",
    layers: [],
    shipMarker: null,
    points: [],
    legRanges: [],
    progress: 0,
    lastTs: 0,
    rafId: null
  },
  mapOverlay: {
    portMarkers: [],
    routeLayers: []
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

function countryLabel(cc) {
  const k = String(cc || "").toUpperCase();
  return COUNTRY_NAMES_CN[k] || k || "其他区域 Other";
}

function extractVesselNameOnly(raw) {
  // Strip trailing voyage token like "2625N", "2633S", "2630S:2631N", "V.2610N"
  const s = String(raw || "").trim().replace(/\s*\/\s*.*$/, "");
  return s.replace(/\s+(?:V\.?)?\d{3,4}[A-Z](?::\d{3,4}[A-Z])?\b.*$/i, "").trim();
}

function getMainMap() {
  return window.__SITC_MAIN_MAP__ || null;
}

// ============================================================================
// 1. ALL 135 VERIFIED PORTS ON MAP (ZOOM-ADAPTIVE + UNOBSTRUCTED ROUTE MODE)
// ============================================================================
function updateAllPortMarkerDensity() {
  const map = getMainMap();
  if (!map || !state.mapOverlay.portMarkers.length) return;
  const container = map.getContainer?.();
  const zoom = typeof map.getZoom === "function" ? map.getZoom() : 4.25;
  const routeActive = Boolean(container?.classList.contains("lv-route-active") || state.loop.active || state.mapOverlay.routeLayers.length);
  const bounds = typeof map.getBounds === "function" && map.getBounds().isValid() ? map.getBounds().pad(0.08) : null;

  for (const m of state.mapOverlay.portMarkers) {
    const code = m._lvCode;
    const tier = m._lvTier;
    const isSelected = code === state.live.origin || code === state.live.destination;

    if (routeActive) {
      m.setStyle({ radius: 3.5, weight: 1, fillOpacity: 0.35, opacity: 0.45 });
      m.closeTooltip();
      continue;
    }

    m.setStyle({
      radius: isSelected ? 7.5 : (tier === "anchor" ? 6 : 4.5),
      weight: isSelected ? 2.5 : 1.5,
      fillOpacity: 0.92,
      opacity: 1
    });

    const inView = !bounds || bounds.contains(m.getLatLng());
    const show = inView && (
      isSelected ||
      tier === "anchor" ||
      (zoom >= 5.75 && tier === "regional") ||
      zoom >= 7.25
    );
    if (show) m.openTooltip();
    else m.closeTooltip();
  }
}

function renderAll135PortsOnMap() {
  const map = getMainMap();
  if (!map || !window.L) return;
  for (const m of state.mapOverlay.portMarkers) {
    try { map.removeLayer(m); } catch {}
  }
  state.mapOverlay.portMarkers = [];

  const ports = Object.values(state.networkPorts || {}).filter((p) => p?.coordinate_verified && Number.isFinite(p.latitude) && Number.isFinite(p.longitude));
  for (const p of ports) {
    const code = String(p.port_code).toUpperCase();
    const tier = COUNTRY_ANCHOR_PORTS.has(code) ? "anchor" : (REGIONAL_HUB_PORTS.has(code) ? "regional" : "local");
    const color = p.country_code === "MY" || p.country_code === "BN"
      ? "#0f766e"
      : p.country_code === "CN" || p.country_code === "HK" || p.country_code === "TW"
        ? "#007aff"
        : p.country_code === "JP" || p.country_code === "KR"
          ? "#5856d6"
          : "#16a34a";

    const marker = window.L.circleMarker([p.latitude, p.longitude], {
      radius: tier === "anchor" ? 6 : 4.5,
      color: "#ffffff",
      weight: 1.5,
      fillColor: color,
      fillOpacity: 0.92,
      opacity: 1
    }).addTo(map);
    marker._lvCode = code;
    marker._lvTier = tier;

    marker.bindTooltip(`${p.port_name_cn || p.port_name} · ${code}`, {
      permanent: true,
      interactive: false,
      direction: "bottom",
      offset: [0, 6],
      className: `lv-port-tip tier-${tier}`
    });

    marker.on("mouseover", () => {
      if (!marker.isTooltipOpen()) marker.openTooltip();
    });
    marker.on("mouseout", () => updateAllPortMarkerDensity());
    marker.on("click", () => {
      const popupHtml = `
        <div class="lv-port-popup">
          <strong>${esc(p.port_name_cn || p.port_name)} · ${esc(code)}</strong>
          <span class="lv-caption">${esc(p.port_name || "")} (${esc(countryLabel(p.country_code))})</span>
          <div class="lv-port-popup-actions">
            <button type="button" class="lv-btn" data-lv-set-pol="${esc(code)}">设为起运港</button>
            <button type="button" class="lv-btn primary" data-lv-set-pod="${esc(code)}">设为目的港</button>
          </div>
        </div>`;
      marker.bindPopup(popupHtml, { maxWidth: 250 }).openPopup();
      setTimeout(() => {
        document.querySelector(`[data-lv-set-pol="${code}"]`)?.addEventListener("click", () => {
          selectOriginProgrammatically(code === "CNSHA" ? "Shanghai" : code);
          marker.closePopup();
        });
        document.querySelector(`[data-lv-set-pod="${code}"]`)?.addEventListener("click", () => {
          selectDestProgrammatically(code);
          marker.closePopup();
        });
      }, 30);
    });

    state.mapOverlay.portMarkers.push(marker);
  }

  map.off("zoomend moveend", updateAllPortMarkerDensity);
  map.on("zoomend moveend", updateAllPortMarkerDensity);
  updateAllPortMarkerDensity();
}

function clearLiveRouteOverlay() {
  const map = getMainMap();
  if (map) {
    for (const l of state.mapOverlay.routeLayers) {
      try { map.removeLayer(l); } catch {}
    }
    if (!state.loop.active) map.getContainer?.()?.classList.remove("lv-route-active");
  }
  state.mapOverlay.routeLayers = [];
  updateAllPortMarkerDensity();
}

function drawLiveScheduleOnMap(sched) {
  const map = getMainMap();
  if (!map || !window.L || !sched) return;
  stopVesselLoopAnimation({ clearLayers: true });
  clearLiveRouteOverlay();

  const legColors = ["#007aff", "#0f766e", "#d97706"];
  const allPts = [];
  const legs = Array.isArray(sched.legs) ? sched.legs : [];

  legs.forEach((leg, idx) => {
    const pts = Array.isArray(leg.sea_points) ? leg.sea_points : [];
    if (pts.length >= 2) {
      allPts.push(...pts);
      const line = window.L.polyline(pts, {
        color: legColors[idx % legColors.length],
        weight: 4.5,
        opacity: 0.95,
        dashArray: idx === 0 ? null : "8 7"
      }).addTo(map);
      state.mapOverlay.routeLayers.push(line);
    }
  });

  const stopCodes = [sched.origin, ...(sched.transshipment_ports || []), sched.destination];
  const seen = new Set();
  for (const code of stopCodes) {
    if (!code || seen.has(code)) continue;
    seen.add(code);
    const p = state.networkPorts[code];
    if (!p?.coordinate_verified) continue;
    allPts.push([p.latitude, p.longitude]);
    const roleBg = code === sched.origin ? "#007aff" : (code === sched.destination ? "#ea580c" : "#0f766e");
    const m = window.L.marker([p.latitude, p.longitude], {
      icon: window.L.divIcon({
        className: "",
        iconSize: [0, 0],
        html: `<div class="lv-loop-stop-badge" style="background:${roleBg};transform:translate(-50%,-50%)">${esc(portLabel(code))}</div>`
      }),
      zIndexOffset: 700
    }).addTo(map);
    state.mapOverlay.routeLayers.push(m);
  }

  if (allPts.length >= 2) {
    map.getContainer?.()?.classList.add("lv-route-active");
    updateAllPortMarkerDensity();
    try {
      map.fitBounds(window.L.latLngBounds(allPts), { paddingTopLeft: [450, 86], paddingBottomRight: [48, 60], maxZoom: 6 });
    } catch {}
  }
}

// ============================================================================
// 2. VESSEL ROTATION LOOP DEDUCTION & CONTINUOUS MAP ANIMATION (ISSUE #5)
// ============================================================================
function stopVesselLoopAnimation({ clearLayers = false } = {}) {
  state.loop.playing = false;
  if (state.loop.rafId) {
    cancelAnimationFrame(state.loop.rafId);
    state.loop.rafId = null;
  }
  if (clearLayers) {
    const map = getMainMap();
    if (map) {
      for (const l of state.loop.layers) {
        try { map.removeLayer(l); } catch {}
      }
      if (state.loop.shipMarker) {
        try { map.removeLayer(state.loop.shipMarker); } catch {}
      }
      map.getContainer?.()?.classList.remove("lv-route-active");
    }
    state.loop.layers = [];
    state.loop.shipMarker = null;
    state.loop.points = [];
    state.loop.legRanges = [];
    state.loop.active = false;
    if ($("lvLoopControlBar")) $("lvLoopControlBar").hidden = true;
    updateAllPortMarkerDensity();
  }
}

function deduceServiceLoopPorts(calls = []) {
  // Extract ordered verified port sequence representing one full service rotation loop
  const seq = [];
  for (const c of calls) {
    const code = String(c.portCode || c.port_code || "").toUpperCase();
    const rec = state.networkPorts[code];
    const lat = Number(c.latitude ?? rec?.latitude);
    const lng = Number(c.longitude ?? rec?.longitude);
    if (!code || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (seq.length && seq[seq.length - 1].code === code) continue;
    seq.push({
      code,
      name: c.portNameCn || rec?.port_name_cn || c.portName || code,
      lat,
      lng
    });
  }
  if (seq.length < 2) return seq;

  // Detect natural repeat of first port to isolate one clean cycle; otherwise close the loop cleanly
  const firstIdxMap = new Map();
  let bestLoop = null;
  for (let i = 0; i < seq.length; i++) {
    const prev = firstIdxMap.get(seq[i].code);
    if (prev !== undefined && i - prev >= 2) {
      bestLoop = seq.slice(prev, i);
      break;
    }
    firstIdxMap.set(seq[i].code, i);
  }
  if (bestLoop && bestLoop.length >= 2) return bestLoop;

  // Deduplicate keeping order (max 10 stops for clean loop visualization)
  const unique = [];
  const seen = new Set();
  for (const p of seq) {
    if (!seen.has(p.code)) {
      seen.add(p.code);
      unique.push(p);
    }
  }
  return unique.slice(0, 12);
}

function interpolatePolyline(points, frac) {
  if (!points.length) return [0, 0];
  if (points.length === 1) return points[0];
  const f = ((frac % 1) + 1) % 1;
  const totalSegs = points.length - 1;
  const exact = f * totalSegs;
  const idx = Math.min(totalSegs - 1, Math.floor(exact));
  const local = exact - idx;
  const a = points[idx];
  const b = points[idx + 1];
  return [a[0] + (b[0] - a[0]) * local, a[1] + (b[1] - a[1]) * local];
}

async function startVesselLoopOnMap(vesselName, calls = []) {
  const map = getMainMap();
  if (!map || !window.L) return;
  stopVesselLoopAnimation({ clearLayers: true });
  clearLiveRouteOverlay();

  const loopPorts = deduceServiceLoopPorts(calls);
  if (loopPorts.length < 2) return;

  // Fetch verified P8 maritime sea paths for every leg in the loop (closing last -> first)
  const legPairs = [];
  for (let i = 0; i < loopPorts.length; i++) {
    const from = loopPorts[i];
    const to = loopPorts[(i + 1) % loopPorts.length];
    legPairs.push({ from, to });
  }

  const routeResults = await Promise.all(legPairs.map(async ({ from, to }) => {
    try {
      const resp = await fetch(apiUrl(`api/sitc/maritime-route?origin=${encodeURIComponent(from.code)}&destination=${encodeURIComponent(to.code)}`));
      const data = await resp.json();
      if (data?.ok && Array.isArray(data.sea_points) && data.sea_points.length >= 2) {
        return { from, to, points: data.sea_points };
      }
    } catch {}
    return { from, to, points: null };
  }));

  const validLegs = routeResults.filter((r) => Array.isArray(r.points) && r.points.length >= 2);
  if (!validLegs.length) return;

  const combinedPoints = [];
  const legRanges = [];

  for (const leg of validLegs) {
    const startIdx = combinedPoints.length;
    for (let i = 0; i < leg.points.length; i++) {
      if (i === 0 && combinedPoints.length > 0) continue;
      combinedPoints.push(leg.points[i]);
    }
    const endIdx = combinedPoints.length - 1;
    legRanges.push({
      startIdx,
      endIdx,
      label: `${leg.from.name} → ${leg.to.name}`
    });
  }

  const glow = window.L.polyline(combinedPoints, {
    color: "#0f766e",
    weight: 10,
    opacity: 0.16,
    interactive: false
  }).addTo(map);
  const line = window.L.polyline(combinedPoints, {
    color: "#0f766e",
    weight: 4,
    opacity: 0.94,
    dashArray: "9 7",
    interactive: false
  }).addTo(map);
  state.loop.layers.push(glow, line);

  loopPorts.forEach((p, idx) => {
    const m = window.L.marker([p.lat, p.lng], {
      icon: window.L.divIcon({
        className: "",
        iconSize: [0, 0],
        html: `<div class="lv-loop-stop-badge" style="transform:translate(-50%,-50%)">#${idx + 1} ${esc(p.name)}</div>`
      }),
      zIndexOffset: 650
    }).addTo(map);
    state.loop.layers.push(m);
  });

  const shipIcon = window.L.divIcon({
    className: "",
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    html: `<div class="lv-loop-ship-marker" title="${esc(vesselName)} 循环航线模拟"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M3 17h18l-2 4H5l-2-4ZM6 8h12v7H6zM10 4h4v4h-4z"/></svg></div>`
  });
  state.loop.shipMarker = window.L.marker(combinedPoints[0], { icon: shipIcon, zIndexOffset: 900 }).addTo(map);
  state.loop.points = combinedPoints;
  state.loop.legRanges = legRanges;
  state.loop.vesselName = vesselName;
  state.loop.active = true;
  state.loop.playing = true;
  state.loop.progress = 0;
  state.loop.lastTs = performance.now();

  map.getContainer?.()?.classList.add("lv-route-active");
  updateAllPortMarkerDensity();
  try {
    map.fitBounds(window.L.latLngBounds(combinedPoints), { paddingTopLeft: [450, 86], paddingBottomRight: [48, 86], maxZoom: 5.75 });
  } catch {}

  const bar = $("lvLoopControlBar");
  if (bar) {
    bar.hidden = false;
    if ($("lvLoopVesselBadge")) $("lvLoopVesselBadge").textContent = `${vesselName} 循环航线（${loopPorts.length} 港）`;
    if ($("lvLoopPlayBtn")) $("lvLoopPlayBtn").textContent = "暂停";
  }

  const tick = (now) => {
    if (!state.loop.active || !state.loop.playing) return;
    const dt = Math.min(0.1, Math.max(0.008, (now - state.loop.lastTs) / 1000));
    state.loop.lastTs = now;
    const speed = Number($("lvLoopSpeedSel")?.value || 3);
    state.loop.progress = (state.loop.progress + dt * 0.018 * speed) % 1;
    const pos = interpolatePolyline(state.loop.points, state.loop.progress);
    state.loop.shipMarker?.setLatLng(pos);

    const ptIdx = Math.floor(state.loop.progress * (state.loop.points.length - 1));
    const curLeg = state.loop.legRanges.find((r) => ptIdx >= r.startIdx && ptIdx <= r.endIdx) || state.loop.legRanges[0];
    if (curLeg && $("lvLoopLegText")) {
      $("lvLoopLegText").textContent = `推算循环：${curLeg.label} · 非实时定位`;
    }
    state.loop.rafId = requestAnimationFrame(tick);
  };
  state.loop.rafId = requestAnimationFrame(tick);
}

// ============================================================================
// 3. TAB SWITCHING & CLICKABLE VESSEL NAMES (SHANGHAI + LIVE SCHEDULES)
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
        if ($("workspaceTitle")) $("workspaceTitle").textContent = "船舶动态与循环航线";
        $("lvVesselInput")?.focus();
      } else {
        vesselView.classList.remove("active");
        if (view === "schedule" && $("workspaceTitle")) $("workspaceTitle").textContent = "智能航运查询";
        if (view === "tracking" && $("workspaceTitle")) $("workspaceTitle").textContent = "提单跟踪";
      }
    });
  });

  // Make ALL vessel names in main's Shanghai schedule cards & floating card clickable!
  const enhanceMainVesselNodes = () => {
    document.querySelectorAll("#scheduleList .schedule-vessel, #floatVessel").forEach((el) => {
      if (el.dataset.lvVesselWired) return;
      const vName = extractVesselNameOnly(el.textContent);
      if (!vName || vName.length < 3 || /^—/.test(vName)) return;
      el.dataset.lvVesselWired = "1";
      el.classList.add("lv-clickable-vessel");
      el.title = `点击直查 ${vName} 官网船舶动态与循环航线`;
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        jumpToVessel(vName);
      });
    });
  };
  const obs = new MutationObserver(enhanceMainVesselNodes);
  if ($("scheduleList")) obs.observe($("scheduleList"), { childList: true, subtree: true });
  if ($("floatVessel")) obs.observe($("floatVessel"), { childList: true, characterData: true, subtree: true });
  enhanceMainVesselNodes();
}

function jumpToVessel(vesselNameRaw) {
  const clean = extractVesselNameOnly(vesselNameRaw);
  if (!clean) return;
  document.querySelector('.nav-tab[data-view="vessel"]')?.click();
  if ($("lvVesselInput")) $("lvVesselInput").value = clean;
  state.vessel.cycleOffset = 0;
  queryVesselMovement(clean, 0);
}

// ============================================================================
// 4. VESSEL MOVEMENT QUERY (OFFICIAL ATA/ATB/ATD + AUTO LOOP ON MAP)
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
  if ($("lvVesselSuggest")) $("lvVesselSuggest").hidden = true;
  host.hidden = false;
  host.innerHTML = `<div class="lv-panel"><span class="lv-muted">正在直连 SITC 官网查询 ${esc(name)} 船舶动态并推算循环航线…</span></div>`;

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
    const loopPorts = deduceServiceLoopPorts(calls);
    const loopLine = loopPorts.length >= 2
      ? `${loopPorts.map((p) => p.name).join(" → ")} → ${loopPorts[0].name}`
      : "";

    host.innerHTML = `
      <div class="lv-panel">
        <div class="lv-head">
          <div>
            <strong>${esc(vesselDisplay)}</strong>
            <span class="lv-tag ${st.cls}" style="margin-left:6px">${st.label}</span>
          </div>
          ${loopPorts.length >= 2 ? `<button type="button" class="lv-btn primary" id="lvReplayLoopBtn">在地图循环播放航线</button>` : ""}
        </div>
        ${loopLine ? `<div class="lv-caption"><strong>推算循环港序：</strong>${esc(loopLine)}</div>` : ""}
        <span class="lv-caption">数据来源：SITC 官网 Vessel Movement · 绿色为实际 ATA/ATB/ATD</span>
        <div class="table-wrap">
          <table class="lv-table">
            <thead>
              <tr>
                <th>航次</th><th>港口</th><th>挂靠码头</th><th>到港 ETA/ATA</th><th>靠泊 ETB/ATB</th><th>离港 ETD/ATD</th><th>更新</th>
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
                    <td title="${esc(term)}">${esc(term)}</td>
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

    $("lvReplayLoopBtn")?.addEventListener("click", () => startVesselLoopOnMap(vesselDisplay, calls));
    // Auto-launch the continuous rotation loop on the map!
    if (loopPorts.length >= 2) {
      startVesselLoopOnMap(vesselDisplay, calls);
    }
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
    if (state.vessel.query || input.value.trim()) queryVesselMovement(state.vessel.query || input.value, state.vessel.cycleOffset - 1);
  });
  $("lvVmNowBtn")?.addEventListener("click", () => {
    if (state.vessel.query || input.value.trim()) queryVesselMovement(state.vessel.query || input.value, 0);
  });
  $("lvVmNextBtn")?.addEventListener("click", () => {
    if (state.vessel.query || input.value.trim()) queryVesselMovement(state.vessel.query || input.value, state.vessel.cycleOffset + 1);
  });
  $("lvLoopPlayBtn")?.addEventListener("click", () => {
    if (!state.loop.active) return;
    state.loop.playing = !state.loop.playing;
    $("lvLoopPlayBtn").textContent = state.loop.playing ? "暂停" : "播放";
    if (state.loop.playing) {
      state.loop.lastTs = performance.now();
      const resume = (now) => {
        if (!state.loop.active || !state.loop.playing) return;
        const dt = Math.min(0.1, Math.max(0.008, (now - state.loop.lastTs) / 1000));
        state.loop.lastTs = now;
        const speed = Number($("lvLoopSpeedSel")?.value || 3);
        state.loop.progress = (state.loop.progress + dt * 0.018 * speed) % 1;
        state.loop.shipMarker?.setLatLng(interpolatePolyline(state.loop.points, state.loop.progress));
        const ptIdx = Math.floor(state.loop.progress * (state.loop.points.length - 1));
        const curLeg = state.loop.legRanges.find((r) => ptIdx >= r.startIdx && ptIdx <= r.endIdx) || state.loop.legRanges[0];
        if (curLeg && $("lvLoopLegText")) $("lvLoopLegText").textContent = `推算循环：${curLeg.label} · 非实时定位`;
        state.loop.rafId = requestAnimationFrame(resume);
      };
      state.loop.rafId = requestAnimationFrame(resume);
    }
  });
  $("lvLoopCloseBtn")?.addEventListener("click", () => stopVesselLoopAnimation({ clearLayers: true }));
}

// ============================================================================
// 5. OFFICIAL B/L TRACKING 2.0 (FIX ISSUE #4: NDJSON + JSON + REAL FIELDS)
// ============================================================================
function renderSingleTrackingIntoMainDom(item) {
  const resEl = $("trackingResult");
  if (!resEl) return;
  resEl.classList.remove("hidden");

  if (!item || item.status !== "found") {
    if ($("trackUpdated")) {
      $("trackUpdated").textContent = item?.status === "not_found"
        ? (item.error || "SITC 官方未查到此提单号，请核对")
        : (item?.error || item?.message || "官方接口暂时繁忙，请稍后重试");
    }
    if ($("progressRail")) $("progressRail").innerHTML = "";
    if ($("trackSummary")) {
      $("trackSummary").innerHTML = `<div><small>提单号 B/L</small><strong class="lv-mono">${esc(item?.blNo || "—")}</strong></div><div><small>查询结果</small><strong>${esc(item?.currentStepLabel || (item?.status === "not_found" ? "未找到" : "查询失败"))}</strong></div>`;
    }
    if ($("trackRouteList")) $("trackRouteList").innerHTML = `<span class="lv-caption">${esc(item?.error || "—")}</span>`;
    if ($("sailingBody")) $("sailingBody").innerHTML = "";
    if ($("containerBody")) $("containerBody").innerHTML = "";
    return;
  }

  const queriedAt = item.queriedAt || fmtShortDt(item.queriedAtIso || new Date().toISOString());
  if ($("trackUpdated")) $("trackUpdated").textContent = `数据来源：${item.sourceLabel || "SITC 官方"} · 查询时间 ${queriedAt}`;

  const steps = Array.isArray(item.timeline) && item.timeline.length
    ? item.timeline
    : (Array.isArray(item.steps) && item.steps.length ? item.steps : TRACKING_STEPS.map((s) => ({ ...s, done: false, current: false, time: "" })));

  if ($("progressRail")) {
    $("progressRail").innerHTML = steps.map((st) => `
      <div class="progress-step ${st.done || st.completed ? "done" : ""} ${st.current || st.active ? "current" : ""}">
        <strong>${esc(st.label || st.name || st.key)}</strong>
        <span>${esc(st.time ? fmtShortDt(st.time).slice(5) : "—")}</span>
      </div>`).join("");
  }

  const legs = Array.isArray(item.sailing) && item.sailing.length ? item.sailing : (Array.isArray(item.legs) ? item.legs : []);
  const cntrs = Array.isArray(item.containers) ? item.containers : [];
  if ($("trackSummary")) {
    $("trackSummary").innerHTML = `
      <div><small>提单号 B/L</small><strong class="lv-mono">${esc(item.blNo)}</strong></div>
      <div><small>当前状态</small><strong>${esc(item.currentStepLabel || "—")}</strong></div>
      <div><small>航线 Route</small><strong>${esc(item.routeLabel || `${legs[0]?.pol || "—"} → ${legs[legs.length - 1]?.pod || "—"}`)}</strong></div>
      <div><small>箱量</small><strong>${esc(String(item.containerCount ?? cntrs.length ?? 0))} 箱</strong></div>`;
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
        <td>${lg.ata ? `<span class="lv-actual-time">${esc(fmtShortDt(lg.ata))}</span>` : esc(fmtShortDt(lg.etb || lg.ataOrEtb || ""))}</td>
      </tr>`).join("") || `<tr><td colspan="8">暂无船期记录</td></tr>`;
  }

  if ($("containerBody")) {
    $("containerBody").innerHTML = cntrs.map((c, idx) => `
      <tr>
        <td>${c.seq ?? idx + 1}</td>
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
    const sub = it.status === "found"
      ? `${it.routeLabel || "—"} · ${it.containerCount ?? it.containers?.length ?? 0} 箱`
      : (it.error || it.message || "请核对提单号或点击重试");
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
  if (!merge) {
    state.tracking.items = [];
    state.tracking.selectedBlNo = null;
  }

  const progWrap = $("lvBatchProgressWrap");
  const progFill = $("lvBatchProgressFill");
  const cancelBtn = $("lvBatchCancelBtn");
  if (progWrap) progWrap.hidden = false;
  if (cancelBtn) cancelBtn.hidden = false;
  if (progFill) progFill.style.width = "6%";
  if ($("lvBatchStatsText")) $("lvBatchStatsText").textContent = `正在直连 SITC 官方接口查询 0 / ${list.length}…`;

  const ingestItem = (item, doneCount) => {
    if (!item?.blNo) return;
    const idx = state.tracking.items.findIndex((x) => x.blNo === item.blNo);
    if (idx >= 0) state.tracking.items[idx] = item;
    else state.tracking.items.push(item);
    if (progFill) progFill.style.width = `${Math.min(100, Math.round((doneCount / list.length) * 100))}%`;
    if (list.length === 1 || !state.tracking.selectedBlNo) {
      state.tracking.selectedBlNo = item.blNo;
      renderSingleTrackingIntoMainDom(item);
    }
    renderBatchTrackingPanel();
  };

  try {
    const resp = await fetch(apiUrl("api/tracking/query"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/x-ndjson, application/json"
      },
      body: JSON.stringify({ blNumbers: list, stream: true }),
      signal: ctrl.signal
    });
    if (!resp.ok) {
      const errJson = await resp.json().catch(() => ({}));
      throw new Error(errJson.message || `HTTP ${resp.status}`);
    }

    const ctype = String(resp.headers.get("content-type") || "").toLowerCase();
    if (ctype.includes("ndjson") && resp.body) {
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
            ingestItem(evt.item, doneCount);
          } else if (Array.isArray(evt.items)) {
            evt.items.forEach((it, idx) => ingestItem(it, idx + 1));
          }
        }
      }
    } else {
      // Standard application/json response fallback
      const data = await resp.json();
      const items = Array.isArray(data?.items) ? data.items : [];
      items.forEach((it, idx) => ingestItem(it, idx + 1));
    }

    if (progFill) progFill.style.width = "100%";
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
  const blInput = $("blInput");
  if (blInput && /^SITBBNGG261003$/i.test(blInput.value.trim())) {
    blInput.value = "";
    blInput.placeholder = "输入 SITC 提单号查询官方实时动态";
  }
  const helper = document.querySelector("#trackingForm .helper");
  if (helper) {
    helper.textContent = "直连 SITC 官方提单接口，无演示数据；下方支持一次粘贴最多 100 个提单号批量查询并导出 TGL 13 列 Excel。";
  }

  $("trackingForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    const parsed = parseBatchBlInput($("blInput")?.value || "");
    if (!parsed.valid.length) {
      toast("请输入有效提单号（8–30 位字母数字）");
      return;
    }
    runOfficialTrackingQuery(parsed.valid);
  }, true);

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
      const base64 = await readFileAsDataUrl(f);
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

  $("exportBatchTrackingExcelButton")?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    exportOfficialTrackingTglXlsx();
  }, true);
}

// ============================================================================
// 6. UNIFIED ALL-135-PORT ORIGIN & DESTINATION + LIVE SCHEDULES + RATES + AGREEMENTS
// ============================================================================
function groupPortsByCountry(excludeCode = "") {
  const ports = Object.values(state.networkPorts || {})
    .filter((p) => p?.port_code && p.port_code !== excludeCode)
    .sort((a, b) =>
      String(a.country_code || "ZZ").localeCompare(String(b.country_code || "ZZ")) ||
      String(a.port_name_cn || a.port_code).localeCompare(String(b.port_name_cn || b.port_code), "zh")
    );
  const groups = new Map();
  for (const p of ports) {
    const g = countryLabel(p.country_code);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(p);
  }
  return groups;
}

let isUpdatingOriginSelect = false;

function populateAllOriginSelect() {
  const sel = $("originSelect");
  if (!sel || !Object.keys(state.networkPorts || {}).length) return;
  const cur = sel.value || "Shanghai";
  const featuredCodes = new Set(FEATURED_ORIGINS.map((o) => o.realCode));
  let html = `<optgroup label="常用起运港">${FEATURED_ORIGINS.map((o) =>
    `<option value="${esc(o.code)}" ${cur === o.code ? "selected" : ""}>${esc(o.label)}</option>`
  ).join("")}</optgroup>`;

  const grouped = groupPortsByCountry();
  for (const [grp, list] of grouped.entries()) {
    const rest = list.filter((p) => !featuredCodes.has(p.port_code));
    if (!rest.length) continue;
    html += `<optgroup label="${esc(grp)}">${rest.map((p) =>
      `<option value="${esc(p.port_code)}" ${cur === p.port_code ? "selected" : ""}>${esc(p.port_name_cn || p.port_name)} · ${esc(p.port_code)}</option>`
    ).join("")}</optgroup>`;
  }
  isUpdatingOriginSelect = true;
  sel.innerHTML = html;
  sel.value = [...sel.options].some((o) => o.value === cur) ? cur : "Shanghai";
  isUpdatingOriginSelect = false;
  appendMissingPortsToShanghaiDest();
}

function appendMissingPortsToShanghaiDest() {
  const destSel = $("destinationSelect");
  if (!destSel || state.live.origin) return;
  if (!Object.keys(state.networkPorts || {}).length) return;
  if (destSel.querySelector("[data-lv-extra-pod]")) return;

  // Backup IT's pristine Shanghai options before appending extra verified SITC ports
  if (!state.shanghaiDestHtmlBackup && destSel.innerHTML.includes("<option")) {
    state.shanghaiDestHtmlBackup = destSel.innerHTML;
  }

  const existingCodes = new Set();
  for (const opt of destSel.options) {
    const m = opt.textContent.match(/\b([A-Z]{5})\b/);
    if (m) existingCodes.add(m[1]);
    if (/^[A-Z]{5}$/.test(opt.value)) existingCodes.add(opt.value);
  }
  existingCodes.add("CNSHA");

  const grouped = groupPortsByCountry("CNSHA");
  const frag = document.createDocumentFragment();
  for (const [grp, list] of grouped.entries()) {
    const extras = list.filter((p) => !existingCodes.has(p.port_code));
    if (!extras.length) continue;
    const og = document.createElement("optgroup");
    og.label = `${grp}（SITC 实时船期）`;
    og.dataset.lvExtraGroup = "1";
    for (const p of extras) {
      const opt = document.createElement("option");
      opt.value = p.port_code;
      opt.dataset.lvExtraPod = "1";
      opt.dataset.search = [p.port_name_cn, p.port_name, p.port_code, grp].filter(Boolean).join(" ");
      opt.textContent = `${p.port_name_cn || p.port_name} · ${p.port_code}`;
      og.appendChild(opt);
    }
    frag.appendChild(og);
  }
  destSel.appendChild(frag);
}

function populatePrimaryDestForLiveOrigin(originCode, selectedPod = "") {
  const destSel = $("destinationSelect");
  const destSearch = $("destinationSearch");
  if (!destSel) return;
  if (!state.shanghaiDestHtmlBackup && destSel.innerHTML.includes("<option")) {
    state.shanghaiDestHtmlBackup = destSel.innerHTML;
  }

  const grouped = groupPortsByCountry(originCode);
  let html = `<option value="">选择目的港（共 ${Object.keys(state.networkPorts).length} 港，按国家分组）…</option>`;
  for (const [grp, list] of grouped.entries()) {
    html += `<optgroup label="${esc(grp)}">${list.map((p) =>
      `<option value="${esc(p.port_code)}" data-search="${esc([p.port_name_cn, p.port_name, p.port_code, grp].filter(Boolean).join(" "))}" ${p.port_code === selectedPod ? "selected" : ""}>${esc(p.port_name_cn || p.port_name)} · ${esc(p.port_code)}</option>`
    ).join("")}</optgroup>`;
  }
  destSel.innerHTML = html;
  // Keep IT's single combobox pattern: hide native <select> when #destinationSearch is active
  if (destSearch) {
    destSel.hidden = true;
    destSearch.hidden = false;
    destSearch.placeholder = "输入目的港（支持小写 / 中文 / 代码）";
    destSearch.value = selectedPod ? `${portLabel(selectedPod)} · ${selectedPod}` : "";
  } else {
    destSel.hidden = false;
  }
}

function restoreShanghaiPrimaryDest() {
  const destSel = $("destinationSelect");
  if (destSel && state.shanghaiDestHtmlBackup) {
    destSel.innerHTML = state.shanghaiDestHtmlBackup;
    appendMissingPortsToShanghaiDest();
    destSel.dispatchEvent(new Event("sitc:destination-sync"));
  }
}

function selectOriginProgrammatically(code) {
  const sel = $("originSelect");
  if (!sel) return;
  sel.value = code === "CNSHA" ? "Shanghai" : code;
  sel.dispatchEvent(new Event("change", { bubbles: true }));
}

function selectDestProgrammatically(code) {
  const destSel = $("destinationSelect");
  if (!destSel) return;
  if (!state.live.origin) {
    // If currently on Shanghai, switch to CNSHA live if port not in Shanghai static options
    const existsInShanghai = [...destSel.options].some((o) => o.value === code || o.textContent.includes(code));
    if (!existsInShanghai) {
      selectOriginProgrammatically("MYKCH");
    }
  }
  if (state.live.origin) {
    state.live.destination = code;
    destSel.value = code;
    if ($("destinationSearch")) $("destinationSearch").value = `${portLabel(code)} · ${code}`;
    fetchLiveSchedules();
  } else {
    const matchOpt = [...destSel.options].find((o) => o.value === code || o.textContent.includes(code));
    if (matchOpt) {
      destSel.value = matchOpt.value;
      destSel.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
}

function renderLiveDestinationSuggestions(query) {
  const box = $("destinationSuggestions");
  const ul = $("destinationOptions");
  const noMatch = $("destinationNoMatch");
  if (!box || !ul || !state.live.origin) return;

  const q = String(query || "").trim().toLowerCase();
  const matches = Object.values(state.networkPorts || {})
    .filter((p) => p?.port_code && p.port_code !== state.live.origin)
    .filter((p) => {
      if (!q) return true;
      return `${p.port_code} ${p.port_name || ""} ${p.port_name_cn || ""} ${countryLabel(p.country_code)}`.toLowerCase().includes(q);
    })
    .slice(0, 24);

  if (!matches.length) {
    ul.innerHTML = "";
    if (noMatch) {
      noMatch.textContent = "未找到匹配港口，请尝试拼音、英文或 5 位港口代码";
      noMatch.hidden = false;
    }
    box.hidden = false;
    return;
  }

  if (noMatch) noMatch.hidden = true;
  ul.innerHTML = matches.map((p) => `
    <li role="option" data-lv-pod-opt="${esc(p.port_code)}" style="padding:8px 12px;cursor:pointer;display:flex;justify-content:space-between;align-items:center">
      <span><strong>${esc(p.port_name_cn || p.port_name)}</strong> · ${esc(p.port_code)}</span>
      <small class="lv-caption">${esc(countryLabel(p.country_code))}</small>
    </li>`).join("");
  box.hidden = false;

  ul.querySelectorAll("[data-lv-pod-opt]").forEach((li) => {
    li.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      const code = li.dataset.lvPodOpt;
      state.live.destination = code;
      if ($("destinationSelect")) $("destinationSelect").value = code;
      if ($("destinationSearch")) $("destinationSearch").value = `${portLabel(code)} · ${code}`;
      box.hidden = true;
      fetchLiveSchedules();
    });
  });
}

async function loadLiveRatesAndNetwork() {
  const [netRes, ratesRes] = await Promise.allSettled([
    fetch(apiUrl("api/sitc/live/network"), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    fetch(apiUrl("api/rates"), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null))
  ]);
  if (netRes.status === "fulfilled" && netRes.value?.ports) {
    state.networkPorts = netRes.value.ports;
    populateAllOriginSelect();
    renderAll135PortsOnMap();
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

async function resolveLiveAgreementForCurrentLane() {
  const code = String($("agreementInput")?.value || "").trim().toUpperCase();
  const pol = state.live.origin || "CNSHA";
  const pod = state.live.destination || "";
  if (!code) {
    state.activeAgreement = null;
    if (state.live.origin) renderLiveQuoteAndDetail();
    return;
  }
  try {
    const qs = new URLSearchParams({ code, origin: pol, destination: pod });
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
  if (state.live.origin) renderLiveQuoteAndDetail();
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
    const selSched = state.live.schedules.find((s) => s.id === state.live.selectedId);
    if (selSched) drawLiveScheduleOnMap(selSched);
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
    listEl.innerHTML = `<div class="lv-muted">当前查询范围内暂无班期，可尝试延长查询周数（如四周内/五周内）。</div>`;
    renderLiveQuoteAndDetail();
    return;
  }

  const rate = getEffectiveLiveRate();
  const rateBadge = rate.hasRate
    ? `<span class="lv-tag ${rate.isAgreement ? "ok" : "direct"}">${rate.isAgreement ? `协议 ${esc(rate.agreementCode)} · ` : ""}20GP ${rate.rate20 !== null ? `$${rate.rate20}` : "—"} / 40HC ${rate.rate40 !== null ? `$${rate.rate40}` : "—"}</span>`
    : "";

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
            <button type="button" class="lv-vessel-btn" data-lv-jump-vessel="${esc(leg0.vessel || "")}" title="点击直查该船实时动态与循环航线">${esc(leg0.vessel || "SITC")} ${esc(leg0.voyage || "")}</button>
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
          <div class="lv-chip-row">${rateBadge}${crossWarn}</div>
        </div>
      </article>`;
  }).join("");

  listEl.querySelectorAll("[data-lv-sched-id]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (e.target.closest("[data-lv-jump-vessel]")) return;
      state.live.selectedId = card.dataset.lvSchedId;
      const sel = state.live.schedules.find((s) => s.id === state.live.selectedId);
      renderLiveScheduleList();
      renderLiveQuoteAndDetail();
      if (sel) drawLiveScheduleOnMap(sel);
    });
  });
  listEl.querySelectorAll("[data-lv-jump-vessel]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      jumpToVessel(btn.dataset.lvJumpVessel);
    });
  });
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
    if (ag.valid && !ag.matched) agNotice = `<span class="lv-tag transfer">协议 ${esc(enteredCode)} 未含此航线，参考公开价</span>`;
    else if (!ag.valid) agNotice = `<span class="lv-tag warn">未找到协议号 ${esc(enteredCode)}</span>`;
  }

  let quoteHtml = "";
  if (rate.hasRate) {
    const has20 = rate.rate20 !== null && rate.rate20 !== undefined && Number.isFinite(Number(rate.rate20));
    const has40 = rate.rate40 !== null && rate.rate40 !== undefined && Number.isFinite(Number(rate.rate40));
    const q20 = has20 ? Math.max(0, state.live.qty20) : 0;
    const q40 = has40 ? Math.max(0, state.live.qty40) : 0;
    const total = (has20 ? q20 * Number(rate.rate20) : 0) + (has40 ? q40 * Number(rate.rate40) : 0);
    const ddText = [rate.originDd ? `起 ${rate.originDd}` : "", rate.destDd ? `目 ${rate.destDd}` : ""].filter(Boolean).join(" · ");

    quoteHtml = `
      <div class="lv-quote-box ${rate.isAgreement ? "is-agreement" : ""}">
        <div class="lv-head">
          <div class="lv-chip-row">
            <span class="lv-tag ${rate.isAgreement ? "ok" : "direct"}">${rate.isAgreement ? `协议价 · ${esc(rate.agreementCode)}` : "公开市场价"}</span>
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
            <span class="lv-price-col"><small>合计</small><strong>USD ${total.toLocaleString()}</strong></span>
          </div>
        </div>
        ${rate.formulaBreakdown ? `<span class="lv-caption">公式构成：${esc(rate.formulaBreakdown)}</span>` : ""}
      </div>`;
  } else {
    quoteHtml = `
      <div class="lv-quote-box">
        <div class="lv-head">
          <span class="lv-muted">该航线暂未维护公开运价${agNotice ? ` · ${agNotice}` : "，可在上方输入协议号或点击维护录入。"}</span>
          <button type="button" class="lv-btn" id="lvOpenAdminFromEmptyBtn">维护运价</button>
        </div>
      </div>`;
  }

  const legRows = [];
  (sched.legs || []).forEach((leg, legIdx) => {
    const calls = Array.isArray(leg.portCalls) ? [...leg.portCalls].sort((a, b) => Number(a.itemNo) - Number(b.itemNo)) : [];
    calls.forEach((c, idx) => {
      const role = legIdx === 0 && idx === 0
        ? "起运港"
        : legIdx === sched.legs.length - 1 && idx === calls.length - 1
          ? "目的港"
          : (idx === calls.length - 1 && legIdx < sched.legs.length - 1) ? "换船" : "途经";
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
        <span class="lv-caption">点船名跳船舶动态并循环播放航线</span>
      </div>
      <div class="table-wrap">
        <table class="lv-table">
          <thead><tr><th>#</th><th>港口</th><th>码头</th><th>节点</th><th>ETA</th><th>ETD</th><th>航线 / 船名航次</th></tr></thead>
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
    toast("请先查询船期后再导出");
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

function toggleLiveOriginMode(originValue) {
  const isLive = Boolean(originValue && originValue !== "Shanghai");
  const panel = $("lvEastMyPanel");
  const scheduleView = $("scheduleView");
  if (!panel) return;

  if (!isLive) {
    state.live.origin = "";
    panel.hidden = true;
    scheduleView?.classList.remove("lv-east-my-mode");
    document.body.classList.remove("lv-live-origin-active");
    clearLiveRouteOverlay();
    restoreShanghaiPrimaryDest();
    return;
  }

  state.live.origin = originValue;
  panel.hidden = false;
  scheduleView?.classList.add("lv-east-my-mode");
  document.body.classList.add("lv-live-origin-active");
  $("floatingCard")?.classList.remove("show");
  populatePrimaryDestForLiveOrigin(originValue, state.live.destination);
  if (state.live.destination && state.live.destination !== originValue) {
    fetchLiveSchedules();
  }
}

// ============================================================================
// 7. RATE & AGREEMENT MAINTENANCE MODAL (HOMEPAGE DIRECT ACCESS)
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
        const origRec = items.find((x) => x.originCode === tr.dataset.rPol && x.podCode === tr.dataset.rPod) || {};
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
          toast(`已保存 ${tr.dataset.rPol} → ${tr.dataset.rPod}`);
        } else toast(data?.message || "保存失败");
      });
    });
    return;
  }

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
      const origRec = items.find((x) => x.agreementCode === tr.dataset.agCode && x.originCode === tr.dataset.agPol && x.podCode === tr.dataset.agPod) || {};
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
        toast(`已保存协议 ${tr.dataset.agCode} (${tr.dataset.agPol} → ${tr.dataset.agPod})`);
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

function wireUnifiedScheduleBridge() {
  const originSel = $("originSelect");
  originSel?.addEventListener("change", (e) => toggleLiveOriginMode(e.target.value));
  if (originSel) {
    new MutationObserver(() => {
      if (isUpdatingOriginSelect) return;
      if (originSel.options.length <= 1 && Object.keys(state.networkPorts || {}).length > 1) {
        populateAllOriginSelect();
      }
    }).observe(originSel, { childList: true });
  }

  // Primary #destinationSelect and #destinationSearch work for BOTH Shanghai AND all 135 live ports!
  $("destinationSelect")?.addEventListener("change", (e) => {
    const sel = e.target;
    const selectedOpt = sel.selectedOptions?.[0];
    const isExtraShanghaiPod = $("originSelect")?.value === "Shanghai" && selectedOpt?.dataset?.lvExtraPod === "1";

    if (isExtraShanghaiPod) {
      e.stopImmediatePropagation();
      state.live.origin = "CNSHA";
      state.live.destination = sel.value;
      state.live.selectedId = null;
      const panel = $("lvEastMyPanel");
      if (panel) panel.hidden = false;
      $("scheduleView")?.classList.add("lv-east-my-mode");
      document.body.classList.add("lv-live-origin-active");
      $("floatingCard")?.classList.remove("show");
      if ($("destinationSearch")) {
        $("destinationSearch").value = `${portLabel(sel.value)} · ${sel.value}`;
      }
      fetchLiveSchedules();
      return;
    }

    // If user was on Shanghai -> extra live port and switched back to a native IT Shanghai port
    if ($("originSelect")?.value === "Shanghai" && state.live.origin === "CNSHA") {
      state.live.origin = "";
      const panel = $("lvEastMyPanel");
      if (panel) panel.hidden = true;
      $("scheduleView")?.classList.remove("lv-east-my-mode");
      document.body.classList.remove("lv-live-origin-active");
      clearLiveRouteOverlay();
      return; // allow IT's native Shanghai change handler to run!
    }

    if (!state.live.origin) return;
    e.stopImmediatePropagation();
    state.live.destination = sel.value;
    state.live.selectedId = null;
    if ($("destinationSearch") && state.live.destination) {
      $("destinationSearch").value = `${portLabel(state.live.destination)} · ${state.live.destination}`;
    }
    if (state.live.destination) fetchLiveSchedules();
  }, true);

  $("destinationSearch")?.addEventListener("input", (e) => {
    if (!state.live.origin || $("originSelect")?.value === "Shanghai") return;
    e.stopImmediatePropagation();
    renderLiveDestinationSuggestions(e.target.value);
  }, true);

  $("destinationSearch")?.addEventListener("focus", (e) => {
    if (!state.live.origin || $("originSelect")?.value === "Shanghai") return;
    e.stopImmediatePropagation();
    renderLiveDestinationSuggestions(e.target.value);
  }, true);

  $("destinationSearch")?.addEventListener("click", (e) => {
    if (!state.live.origin || $("originSelect")?.value === "Shanghai") return;
    e.stopImmediatePropagation();
    renderLiveDestinationSuggestions("");
  }, true);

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

  let agTimer = null;
  $("agreementInput")?.addEventListener("input", () => {
    clearTimeout(agTimer);
    agTimer = setTimeout(() => resolveLiveAgreementForCurrentLane(), 300);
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
  wireUnifiedScheduleBridge();
  loadLiveRatesAndNetwork();
  window.__SITC_LIVE_BRIDGE__ = {
    jumpToVessel,
    openRateAdminModal,
    fetchLiveSchedules,
    runOfficialTrackingQuery,
    startVesselLoopOnMap,
    stopVesselLoopAnimation
  };
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
