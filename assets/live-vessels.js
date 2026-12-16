import { addCalendarDays } from "./intent-search.js";
import { $, t, copy, escape, time, request, message, fieldError, notice, combo, bindSuggestions, debounceQuery } from "./live-controls.js";

const phases = {
  planned: ["计划挂靠", "Planned"], expected: ["待确认", "Awaiting update"],
  arrived: ["已抵港", "Arrived"], berthed: ["已靠泊", "Berthed"], departed: ["已离港", "Departed"]
};
const status = {
  planned_only: ["仅有计划", "Planned calls only"], berthed_in_port: ["在泊", "Berthed"],
  arrived_in_port: ["在港", "In port"], underway_between_ports: ["航行中", "Underway"],
  completed_window: ["本期已离港", "Departed in this period"]
};

function renderCall(call, current) {
  const cells = ["a", "b", "d"].map((suffix, i) => {
    const actual = call["at" + suffix], planned = call["et" + suffix];
    const forecast = call[["arrivalResolved", "berthResolved", "departureResolved"][i]]?.time;
    return `<div><dt>${["ETA","ETB","ETD"][i]}</dt><dd>${time(planned)}</dd>
      <dt>${["ATA","ATB","ATD"][i]}</dt><dd class="live-actual">${time(actual)}</dd>
      ${!actual && forecast && forecast !== planned ? `<dt>${t("最新预报", "Forecast")}</dt><dd>${time(forecast)}</dd>` : ""}</div>`;
  });
  return `<article class="live-card live-call" ${current ? 'aria-current="step"' : ""}>
    <div class="live-row"><strong>${escape(t(call.portNameCn, call.portName) || call.portCode)}</strong>
      <span class="live-badge">${t(...(phases[call.callPhase] || phases.planned))}</span></div>
    <small>${escape([call.portCode, call.terminalCode, call.voyageNo].filter(Boolean).join(" · "))}</small>
    <dl class="live-grid live-call-times">${cells.join("")}</dl>
    ${call.remark ? `<small>${escape(call.remark)}</small>` : ""}
  </article>`;
}

// Retain the carrier's call order, including return calls. Do not invent
// a return voyage or bridge a port that has no verified coordinates.
export function rotationStops(calls) {
  const ports = [];
  for (const call of calls) {
    if (!call.coordinate_verified || !call.portCode) return [];
    if (call.portCode !== ports.at(-1)) ports.push(call.portCode);
  }
  return ports.length > 1 && ports.length <= 30 ? ports : [];
}

export function mountVessels({ today, showPorts, state, desktopMapEnabled, auditedPath, animateShip, updateRouteShip }) {
  $("vesselView").innerHTML = `
    <form class="query-card live-form" id="vesselForm" novalidate>
      ${combo("vesselName", copy("船名或船舶代码", "Vessel name or code"))}
      <div class="live-row">
        <button type="button" class="live-secondary" id="vesselPrev">${copy("前 28 天", "Previous 28d")}</button>
        <button type="button" class="live-link" id="vesselToday">${copy("回到今天", "Today")}</button>
        <button type="button" class="live-secondary" id="vesselNext">${copy("后 28 天", "Next 28d")}</button>
      </div>
      <div class="live-period" id="vesselPeriod"></div>
      <button id="vesselSubmit" class="live-primary">${copy("查询船舶动态", "Find vessel calls")}</button>
      <small>${copy("SITC 官网时间原样显示。ETA、ETB、ETD 为计划，ATA、ATB、ATD 为实绩。", "Times as reported by SITC. ETA, ETB and ETD are scheduled. ATA, ATB and ATD are actual.")}</small>
      <p role="status" id="vesselStatus" hidden></p>
    </form>
    <div class="live-card" id="vesselRoute" hidden>
      <div class="live-row"><strong>${copy("挂靠路线", "Port rotation")}</strong>
        <button type="button" class="live-link" id="vesselReplay" hidden></button></div>
      <small id="vesselRouteStatus" role="status"></small>
    </div>
    <div id="vesselResult" class="live-list"></div>`;
  const input = $("vesselName"), result = $("vesselResult"), info = $("vesselStatus");
  let from, vessel, data, pending, routeRequest, path, playing;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const replay = $("vesselReplay");
  const to = () => addCalendarDays(from, 27);
  function period(day, delta = 0) {
    from = delta ? addCalendarDays(from, delta) : addCalendarDays(day || today(), -7);
    $("vesselPeriod").textContent = from + " – " + to();
  }
  period(today());

  async function prepareRoute() {
    const ports = rotationStops(data.calls);
    if (!ports.length) { path = []; return; }
    const controller = routeRequest = new AbortController();
    try {
      const route = await request("sitc/live/maritime-route", { body: { ports }, signal: controller.signal });
      if (routeRequest === controller) path = auditedPath(route);
    } catch {
      if (routeRequest === controller) path = [];
    } finally {
      if (routeRequest === controller) { routeRequest = null; redraw(); }
    }
  }
  function redraw() {
    if (state.view !== "vessel") return;
    const eligible = desktopMapEnabled() && data?.calls.length > 1;
    $("vesselRoute").hidden = !eligible;
    if (eligible && !path && !routeRequest) prepareRoute();
    showPorts("vessel", (data?.calls || []).map((call, i) => ({
      lat: call.latitude, lng: call.longitude, label: t(call.portNameCn, call.portName) || call.portCode,
      active: i === data.current_call_index
    })), path || []);
    if (!eligible) return;
    const available = Boolean(path?.length);
    $("vesselRouteStatus").textContent = routeRequest ? t("正在核验航段…", "Checking sea routes…") : available ?
      t("按本期挂靠顺序演示，非 AIS 实时位置或实航轨迹。", "Illustration of the listed calls. No AIS or recorded track.") :
      t("无法核验所有航段，仅显示已定位港口。", "Incomplete route. Verified ports only.");
    replay.hidden = !available || reducedMotion.matches;
    replay.textContent = playing ? t("停止回放", "Stop replay") : t("播放路线", "Play route");
    if (available && playing && !reducedMotion.matches) {
      updateRouteShip(path);
      animateShip(path);
    }
  }
  replay.onclick = () => { playing = !playing; redraw(); };
  reducedMotion.onchange = redraw;
  function render() {
    input.placeholder = t("输入船名或代码后选择", "Type a vessel name or code");
    if (!data) { result.replaceChildren(); return; }
    const name = [data.vessel?.vesselName, data.vessel?.vesselCode].filter(Boolean).join(" · ");
    const state = status[data.operational_status];
    const cached = data.stale_on_error ? t("官网暂不可用，显示上次查询", "SITC unavailable, showing previous results")
      : data.cached ? t("缓存", "Cached") : t("SITC 官网", "SITC");
    notice(info, [cached, data.updated_at_official && t("官网更新 ", "Updated ") + data.updated_at_official].filter(Boolean).join(" · "), data.stale_on_error);
    result.innerHTML = `<div class="live-row"><strong>${escape(name)}</strong><small>${state ? t(...state) : ""}</small></div>` +
      (data.calls.length ? data.calls.map((call, i) => renderCall(call, i === data.current_call_index)).join("") :
        `<p>${t("本期暂无挂靠记录，可切换前后 28 天。", "No calls in this period. Try the previous or next 28 days.")}</p>`);
  }
  function clear() {
    pending?.abort();
    routeRequest?.abort();
    routeRequest = path = null;
    playing = !reducedMotion.matches;
    pending = data = null;
    $("vesselSubmit").disabled = false;
    notice(info);
    render();
    redraw();
  }
  const closeList = bindSuggestions(input, async (q, signal) => {
    if (!q) return [];
    await debounceQuery(signal);
    const response = await request("sitc/vessels/search", { query: { q }, signal });
    return response.items.map(item => ({
      ...item, label: item.vesselName || item.vesselCode,
      detail: [item.vesselCode, item.vesselNameCn].filter(Boolean).join(" · ")
    }));
  }, item => { clear(); vessel = item; });
  function validate() {
    return fieldError(input, input.value.trim() ? "" : t("请输入船名或代码。", "Enter a vessel name or code."));
  }
  async function search() {
    closeList();
    if (!validate()) { input.focus(); return; }
    clear();
    const controller = pending = new AbortController();
    const query = { vesselName: input.value.trim(), dateFrom: from, dateTo: to() };
    if (vessel?.vesselCode) query.vesselCode = vessel.vesselCode;
    $("vesselSubmit").disabled = true;
    notice(info, t("正在查询 SITC 船舶动态…", "Loading vessel calls…"));
    try {
      const response = await request("sitc/vessel-movement", { query, signal: controller.signal });
      if (controller !== pending) return;
      data = response;
      vessel = data.vessel;
      render();
      redraw();
    } catch (error) {
      if (controller === pending) notice(info, error.code === "AMBIGUOUS_VESSEL" ?
        t("匹配到多艘船，请从建议中选择。", "Multiple matches. Choose a vessel from the list.") : message(error), true);
    } finally {
      if (controller === pending) { pending = null; $("vesselSubmit").disabled = false; }
    }
  }
  input.oninput = () => { vessel = null; clear(); };
  input.onblur = validate;
  $("vesselForm").onsubmit = event => { event.preventDefault(); search(); };
  for (const [id, delta] of [["Prev", -28], ["Next", 28], ["Today", 0]]) {
    $("vessel" + id).onclick = () => { period(today(), delta); if (input.value.trim()) search(); };
  }
  function open(name, date) {
    vessel = null;
    input.value = name.trim().replace(/\s+(?:V\.?)?\d{3,4}[A-Z](?::\d{3,4}[A-Z])?$/i, "");
    const day = String(date || "").slice(0, 10);
    period(/^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) ? day : today());
    search();
  }
  return { open, redraw, translate: render };
}
