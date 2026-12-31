import { addCalendarDays, resolvePortExpression } from "./intent-search.js";
import { $, t, en, escape, time, copy, vesselButton, request, message, notice, fieldError, combo, bindSuggestions, debounceQuery } from "./live-controls.js";
import { mountLiveRates } from "./live-rates.js";

const keys = ["direct", "transshipment1", "transshipment2"];
const codePattern = /^[A-Z]{2}[A-Z0-9]{3}$/;
const officialPage = "https://ebusiness.sitcline.com/#/topMenu/voyagePlanSearch";
const stopCodes = row => row.legs.flatMap(leg => leg.portCalls?.length ?
  leg.portCalls.map(call => call.portCode) : [leg.from, leg.to]).filter(Boolean);

function searchForm() {
  return `<form class="query-card live-form" id="liveForm" novalidate>
    <div class="live-routes">
      ${combo("liveOrigin", copy("起运港", "Origin"))}
      <button class="live-secondary" id="liveSwap" type="button"><span aria-hidden="true">⇅</span><span class="live-sr">${copy("互换港口", "Swap ports")}</span></button>
      ${combo("liveDestination", copy("目的港", "Destination"))}
    </div>
    <div class="live-grid">
      <div class="live-field"><label for="liveDate">${copy("开船日期自", "Departing from")}</label>
        <input type="date" id="liveDate" required aria-describedby="liveDateError">
        <small id="liveDateError" role="alert" hidden></small></div>
      <div class="live-field"><label for="liveWeeks">${copy("查询周期", "Period")}</label><select id="liveWeeks"></select></div>
    </div>
    <div class="live-field"><label for="liveAgreement">${copy("协议号（选填）", "Agreement (optional)")}</label>
      <input id="liveAgreement" type="text" autocomplete="off" spellcheck="false" maxlength="64" aria-describedby="liveAgreementError">
      <small id="liveAgreementError" role="alert" hidden></small></div>
    <div class="live-row">
      <button id="liveSubmit" class="live-primary">${copy("查询船期与运价", "Search schedules")}</button>
      <button id="liveRateOnly" type="button" class="live-secondary">${copy("只查运价", "Rates only")}</button>
      <button id="liveCancel" type="button" class="live-secondary" hidden>${copy("取消", "Cancel")}</button>
    </div>
    <div class="live-row live-options">
      <label><input type="checkbox" id="liveDirect">${copy("仅直达", "Direct only")}</label>
      <label><input type="checkbox" id="livePast">${copy("含今日及已开航", "Include earlier sailings")}</label>
      <label id="liveFastOption" hidden><input type="checkbox" id="liveFast">${copy("快速快照", "Snapshot")}</label>
      <button class="live-link" id="liveSea" type="button">${copy("两港海路参考", "Port-to-port map")}</button>
    </div>
    <small id="liveSource"></small>
    <p id="liveInfo" role="status" hidden></p>
    <a class="live-link" id="liveOfficial" href="${officialPage}" target="_blank"
      rel="noopener noreferrer" hidden>${copy("在 SITC 官网核对船期", "Check on the SITC site")}</a>
  </form>
  <div class="live-card" id="liveQuote" aria-live="polite" hidden></div>
  <div class="live-card" id="liveTimeline" hidden>
    <label for="liveMoment">${copy("推算船位", "Estimated position")}</label>
    <output id="liveMomentText" for="liveMoment"></output>
    <input type="range" id="liveMoment" step="any">
    <small>${copy("根据官方船期和海路推算，非 AIS 实时定位。", "Estimated from the schedule and sea route. No live AIS data.")}</small>
  </div>
  <div class="live-row live-tools" id="liveTools" hidden>
    <small id="liveTotal"></small>
    <button type="button" class="live-link" id="liveExport">${copy("导出船期", "Export")} · XLSX</button>
  </div>
  <div class="live-list" id="liveResult"></div>`;
}

export function mountSchedules(ctx) {
  $("liveView").innerHTML = searchForm();
  const { today, showSchedule, showNetwork, auditedPath } = ctx;
  const rates = mountLiveRates(ctx);
  const from = $("liveOrigin"), to = $("liveDestination"), day = $("liveDate"), agreement = $("liveAgreement");
  const info = $("liveInfo"), list = $("liveResult");
  let ports = {}, network, loading, shortcuts = {}, reachable = new Map(), pending, query, response, selected;
  let rows = [], sea, lastError, regionNames, portCount = 0;
  const name = code => {
    const port = ports[code];
    return (en() ? port?.port_name : port?.port_name_cn) || port?.port_name || code;
  };
  const label = code => {
    const quick = shortcuts.quick_origins?.find(p => p.code === code) || shortcuts.quick_destinations?.find(p => p.code === code);
    const text = (en() ? quick?.label_en : quick?.label) || name(code);
    return text === code ? code : text + " · " + code;
  };
  const current = () => selected == null ? null : rows[selected];
  day.value = today();

  function redraw() {
    if (network && !query) return showNetwork(ports, from.dataset.code, to.dataset.code);
    const row = current();
    const stops = row ? stopCodes(row) : query ? [query.origin, query.destination] : [];
    showSchedule(sea || row, ports, stops);
  }
  function busy(value) {
    $("liveSubmit").disabled = value;
    $("liveRateOnly").hidden = value;
    $("liveCancel").hidden = !value;
    $("liveSea").disabled = value;
  }
  function clear() {
    pending?.abort();
    pending = response = query = selected = sea = lastError = null;
    rows = [];
    busy(false);
    notice(info);
    rates.clear();
    $("liveOfficial").hidden = true;
    $("liveTimeline").hidden = true;
    $("liveTools").hidden = true;
    list.replaceChildren();
    redraw();
  }
  async function reach(code) {
    reachable = new Map();
    if (!network?.snapshot_available || !code) return;
    try {
      const data = await request("sitc/live/ports/reachable", { query: { origin: code } });
      if (from.dataset.code === code) reachable = new Map(data.items.map(p => [p.port_code, p]));
    } catch { /* Port search also works without snapshot counts. */ }
  }
  function setPort(input, code) {
    input.value = code ? label(code) : "";
    input.dataset.code = code;
    fieldError(input);
    if (input === from) reach(code);
    if (!query) redraw();
  }
  function validate(input) {
    if (input === agreement) return fieldError(input, !input.value.trim() || /^[A-Za-z0-9_-]{1,64}$/.test(input.value.trim())
      ? "" : t("协议号仅支持字母、数字、连字符和下划线。", "Use letters, numbers, hyphens or underscores."));
    if (input === day) return fieldError(day, day.value && day.validity.valid ? "" : t("请选择开船日期。", "Choose a departure date."));
    if (!input.dataset.code && input.value.trim()) {
      const resolved = resolvePortExpression(input.value.trim(), ports);
      if (resolved.status === "resolved") setPort(input, resolved.portCode);
      else if (codePattern.test(input.value.trim().toUpperCase()) && ports[input.value.trim().toUpperCase()]) {
        setPort(input, input.value.trim().toUpperCase());
      }
    }
    return fieldError(input, !input.dataset.code ? t("请从列表中选择港口。", "Choose a port from the list.") :
      (input === to && input.dataset.code === from.dataset.code) ? t("请选择不同的目的港。", "Select a different destination.") : "");
  }
  function option(code, dest) {
    const stat = dest && reachable.get(code);
    const other = en() ? ports[code]?.port_name_cn : ports[code]?.port_name;
    const country = ports[code]?.country_code;
    const region = /^[A-Z]{2}$/.test(country) ? regionNames.of(country) : "";
    return { code, label: label(code), detail: stat ? t(`直达 ${stat.direct_count} · 中转 ${stat.transshipment_count}`,
      `${stat.direct_count} direct · ${stat.transshipment_count} transfers`) :
      [region, other !== name(code) && other].filter(Boolean).join(" · ") };
  }
  function bindPort(input) {
    const dest = input === to;
    const hide = bindSuggestions(input, async (q, signal) => {
      await start();
      const other = dest ? from.dataset.code : to.dataset.code;
      let codes = [];
      if (!q) {
        const quick = dest ? shortcuts.quick_destinations : shortcuts.quick_origins?.filter(p => p.featured);
        codes = [...(quick || []).map(p => p.code), ...(dest ? reachable.keys() : []), ...Object.keys(ports).sort()];
      } else {
        await debounceQuery(signal);
        const data = await request("sitc/live/ports/search", { query: { q, api: 0 }, signal });
        for (const port of data.items) {
          ports[port.port_code] ||= port;
          codes.push(port.port_code);
        }
        for (const [code, port] of Object.entries(ports)) {
          if ([code, port.port_name, port.port_name_cn].some(value => value?.toUpperCase().includes(q.toUpperCase()))) codes.push(code);
        }
        const resolved = resolvePortExpression(q, ports);
        if (resolved.status === "resolved") codes.unshift(resolved.portCode);
      }
      const matches = [...new Set(codes)].filter(code => code !== other && ports[code] && (dest || codePattern.test(code)));
      return (q ? matches.slice(0, 30) : matches).map(code => option(code, dest));
    }, item => { clear(); setPort(input, item.code); });
    input.addEventListener("input", () => { input.dataset.code = ""; if (!dest) reachable.clear(); clear(); });
    input.addEventListener("blur", () => validate(input));
    return hide;
  }
  const closeFrom = bindPort(from), closeTo = bindPort(to);
  for (const input of [day, $("liveWeeks"), agreement, $("liveFast"), $("liveDirect"), $("livePast")]) {
    input.addEventListener("input", clear);
    if ([day, agreement].includes(input)) input.addEventListener("blur", () => validate(input));
  }
  function selectPort(code, target) {
    if (!ports[code]) return;
    clear();
    setPort(target === "origin" || (!target && !from.dataset.code) ? from : to, code);
    if (from.dataset.code !== to.dataset.code && to.dataset.code) fieldError(to);
    if (from.dataset.code === to.dataset.code) validate(to);
  }
  // From the published Shanghai list: the same route, date and agreement, searched at once.
  async function open(route) {
    await start();
    if (!network) return;
    for (const port of [route.origin, route.destination]) {
      ports[port.code] ||= { port_code: port.code, port_name: port.en, port_name_cn: port.zh };
    }
    clear();
    setPort(from, route.origin.code);
    setPort(to, route.destination.code);
    day.value = route.date || today();
    agreement.value = route.agreement;
    await search("schedule");
  }
  $("liveSwap").onclick = () => {
    const origin = from.dataset.code, destination = to.dataset.code;
    if (!origin || !destination) { validate(from); validate(to); return; }
    clear();
    setPort(from, destination);
    setPort(to, origin);
  };

  function source() {
    const website = network && !network.live_available && !network.snapshot_available;
    const text = website ? t("SITC 官网公开船期", "SITC public schedules")
      : $("liveFast").checked || (network && !network.live_available) ? t("V21 最近快照", "V21 snapshot") : t("SITC V21 船期", "SITC V21 schedules");
    const count = portCount ? t(` · ${portCount} 个已定位港口`, ` · ${portCount} mapped ports`) : "";
    $("liveSource").textContent = network ? text + count + " · " + t("舱位请在订舱时核实。", "Check space when booking.") : "";
  }
  $("liveFast").onchange = source;

  function start() {
    if (loading) return loading;
    loading = (async () => {
      try {
        const [data, quick] = await Promise.all([
          request("sitc/live/network", { query: { compact: 1 } }),
          fetch("./assets/config/quick-ports.json").then(r => r.json()).catch(() => ({}))
        ]);
        network = data;
        shortcuts = quick;
        ports = data.ports || {};
        portCount = Object.values(ports).filter(p => p.coordinate_verified).length;
        for (const port of data.rate_ports || []) {
          ports[port.code] ||= { port_code: port.code, port_name: port.nameEn, port_name_cn: port.nameCn };
        }
        for (const port of Object.values(ctx.getDataset()?.rate_ports || {})) {
          ports[port.code] ||= { port_code: port.code, port_name: port.en, port_name_cn: port.zh };
        }
        $("liveFastOption").hidden = !(network.live_available && network.snapshot_available);
        $("liveFast").checked = !network.live_available && network.snapshot_available;
        if (!from.value && !to.value) {
          setPort(from, "MYKCH");
          setPort(to, "CNSHA");
        }
        source();
        redraw();
        await rates.init(data).catch(() => {});
      } catch (error) {
        loading = null;
        notice(info, message(error), true);
      }
    })();
    return loading;
  }

  function card(row, i) {
    const active = selected === i;
    const type = !row.transfers ? t("直达", "Direct") : t(`${row.transfers} 次中转`, `${row.transfers} T/S`);
    const first = row.legs[0];
    const title = [first.vessel || first.vessel_name, first.voyage || first.voyage_number].filter(Boolean).join(" ");
    const route = [query.origin, ...row.legs.map(leg => leg.to)].map(name).join(" → ");
    const single = row.legs.length === 1;
    const legs = active ? row.legs.map(leg => {
      const terminals = [leg.from_terminal_name || leg.from_terminal_code, leg.to_terminal_name || leg.to_terminal_code];
      const ship = leg.vessel || leg.vessel_name;
      return `<div class="live-leg">
        <div class="live-row"><strong>${escape(leg.service_line_code || "")}</strong>
          ${single && ship && ship !== "-" ?
            `<button type="button" class="live-link" data-live-vessel="${escape(ship)}" data-departure="${escape(leg.depart || row.etd)}">${t("船舶动态", "Vessel calls")}</button>` :
            vesselButton(ship, leg.voyage || leg.voyage_number, leg.depart || row.etd)}
        </div>
        ${single ? "" : `<p>${escape(name(leg.from))} → ${escape(name(leg.to))}</p>`}
        ${terminals.some(Boolean) ? `<small>${escape(terminals.map(x => x || "—").join(" → "))}</small>` : ""}
        ${single ? "" : `<p>ETD ${time(leg.depart)}　ETA ${time(leg.arrive)}</p>`}
        ${leg.portCalls?.length > 2 ? `<small>${t("挂靠", "Calls")}　${escape(leg.portCalls.map(p => name(p.portCode)).join(" → "))}</small>` : ""}
      </div>`;
    }).join("") : "";
    return `<article class="live-card" ${active ? 'aria-current="true"' : ""}>
      <button type="button" class="live-summary" data-plan="${i}" aria-expanded="${active}">
        <span class="live-row"><strong>${escape(title)}</strong><span class="live-badge">${type}</span></span>
        <small>${escape(route)}${row.days != null ? ` · ${escape(row.days)} ${t("天", "days")}` : ""}</small>
        <span>ETD ${time(row.etd)}　ETA ${time(row.eta)}</span>
        ${row.has_cross_terminal ? `<strong class="live-error">${t("跨码头换船，请确认转运安排", "Terminal change. Check the connection.")}</strong>` : ""}
      </button>
      ${legs}
      ${active && !auditedPath(row).length ? `<small>${t("缺少完整挂靠或可核验海路，仅标记港口。", "No verified full sea route. Ports only.")}</small>` : ""}
    </article>`;
  }
  function render() {
    rates.render();
    source();
    // The SITC page with this search filled in, when the server knows its address.
    $("liveOfficial").href = (lastError || response)?.official_url || officialPage;
    if (lastError) { notice(info, message(lastError), true); $("liveOfficial").hidden = false; }
    if (sea) {
      const ok = auditedPath(sea).length;
      notice(info, ok ? t(`两港海路约 ${sea.sea_distance_km} 公里，实际挂靠顺序以船期为准。`,
        `Port-to-port reference only · ${sea.sea_distance_km} km. Actual rotation may differ.`) :
        t("暂无可核验的两港海路。", "No verified sea route available."), !ok);
    }
    if (!response) return;
    const window = response.query_window || {};
    const warnings = [
      response.meta?.is_stale && t("快照可能过期。", "Snapshot may be out of date."),
      (window.partial_failure || window.budget_exhausted || window.all_failed) && t("仅查询到部分区间，请在官网复核。", "Partial results. Check the SITC site."),
      !rows.length && t("本期未找到匹配船期。", "No matching sailings for this period.")
    ].filter(Boolean);
    notice(info, warnings.join(" "), !!warnings.length);
    $("liveOfficial").hidden = !warnings.length;
    $("liveTools").hidden = !rows.length;
    const queried = response.queried_at && new Date(response.queried_at)
      .toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    $("liveTotal").textContent = t(`共 ${rows.length} 个方案`, `${rows.length} options`) +
      (queried ? t(` · 查询于 ${queried}`, ` · checked at ${queried}`) : "");
    list.innerHTML = rows.map(card).join("");
  }
  function choose(i) {
    selected = i;
    rates.show(query, current());
    render();
    redraw();
  }
  list.onclick = event => {
    const button = event.target.closest("[data-plan]");
    if (!button) return;
    const i = Number(button.dataset.plan);
    choose(selected === i ? null : i);
    list.querySelector(`[data-plan="${i}"]`)?.focus({ preventScroll: true });
  };

  async function search(mode) {
    closeFrom(); closeTo();
    await start();
    if (!network) return;
    const invalid = [from, to, day, agreement].filter(input => !validate(input));
    if (invalid.length) { invalid[0].focus(); return; }
    clear();
    const origin = from.dataset.code, destination = to.dataset.code;
    if (!codePattern.test(origin) || (!codePattern.test(destination) && mode !== "rate")) {
      notice(info, t("原表港名未核实港口代码，请使用「只查运价」。", "This tariff entry has no verified port code. Use Rates only."), true);
      return;
    }
    const dateFrom = day.value, dateTo = addCalendarDays(dateFrom, Number($("liveWeeks").value) * 7 - 1);
    query = { origin, destination, dateFrom, dateTo, code: agreement.value.trim().toUpperCase() };
    redraw();
    if (mode !== "map") rates.show(query);
    if (mode === "rate") return;
    const controller = pending = new AbortController();
    busy(true);
    notice(info, mode === "map" ? t("正在核验两港海路…", "Checking sea route…") : t("正在查询船期…", "Loading schedules…"));
    try {
      const website = !network.live_available && !network.snapshot_available;
      const result = mode === "map" ?
        await request("sitc/live/maritime-route", { query: { origin, destination }, signal: controller.signal }) :
        await request("sitc/live/schedules", { query: {
          origin, destination, dateFrom, dateTo, optimize: 1, limit: 50, maxTransfers: $("liveDirect").checked ? 0 : 2,
          fast: $("liveFast").checked ? 1 : 0, includeCutoff: $("livePast").checked ? 1 : 0,
          ...(website ? { source: "website" } : {})
        }, signal: controller.signal });
      if (controller !== pending) return;
      notice(info);
      if (mode === "map") { sea = result; render(); redraw(); return; }
      response = result;
      rows = keys.flatMap(key => result[key] || []);
      if (rows.length) choose(0);
      else render();
    } catch (error) { if (pending === controller) { lastError = error; render(); } }
    finally { if (pending === controller) { pending = null; busy(false); } }
  }
  $("liveForm").onsubmit = event => { event.preventDefault(); search("schedule"); };
  $("liveRateOnly").onclick = () => search("rate");
  $("liveSea").onclick = () => search("map");
  $("liveCancel").onclick = clear;
  $("liveExport").onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const { origin, destination, dateFrom, dateTo } = query;
      const schedules = rows.map(({ legs, sea_land_audit, ...row }) => ({
        ...row, legs: legs.map(({ sea_points, sea_segments, sea_land_audit, ...leg }) => leg)
      }));
      await request("export/schedules-xlsx", {
        body: { origin, destination, dateFrom, dateTo, schedules, fetchedAt: response.queried_at },
        download: `SITC_${origin}_${destination}_${dateFrom}.xlsx`
      });
    } catch (error) { notice(info, message(error), true); }
    finally { button.disabled = false; }
  };
  function translate() {
    regionNames = new Intl.DisplayNames([en() ? "en" : "zh-CN"], { type: "region" });
    const weeks = $("liveWeeks"), value = weeks.value || "2";
    weeks.replaceChildren(...[1,2,3,4,5].map(n => new Option(t(n + " 周", n === 1 ? "1 week" : n + " weeks"), n)));
    weeks.value = value;
    for (const input of [from, to]) {
      input.placeholder = t("港名或五位港口代码", "Port name or code");
      if (input.dataset.code) input.value = label(input.dataset.code);
    }
    agreement.placeholder = t("留空查询市场价", "Leave blank for market rates");
    render();
  }
  return { translate, redraw, start, selectPort, open };
}
