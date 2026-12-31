import { $, t, escape } from "./live-controls.js";
import { alignSeaPath, buildVoyageTrack, currentWallClockAsCalendarMs, portLongitude, positionAt } from "./voyage-position.js?v=2";
import { mountSchedules } from "./live-schedules.js";
import { mountVessels } from "./live-vessels.js";
import { mountTracking } from "./live-tracking.js";

const pointOK = point => Array.isArray(point) && Number.isFinite(point[0]) && Math.abs(point[0]) <= 90 &&
  Number.isFinite(point[1]) && Math.abs(point[1]) <= 540;
const reviewed = audit => audit?.status === "PASS" || audit?.status === "WARNING";

// Require audited geometry for every leg. Never connect the ends of different
// legs with an unaudited line, even if both legs passed their own audits.
export function auditedPath(row) {
  if (row?.sea_route_status !== "ok" || !reviewed(row.sea_land_audit) ||
      row.map_full_route_allowed === false || row.evidence_level === "QUERY_PAIR_EVIDENCE_ONLY") return [];
  if (!row.legs) return row.sea_points?.length > 1 && row.sea_points.every(pointOK) ? row.sea_points : [];
  const points = [];
  for (const leg of row.legs) {
    const raw = leg.sea_points;
    if (leg.sea_path_status !== "ok" || leg.map_full_route_allowed === false || leg.full_rotation_verified === false ||
        !reviewed(leg.sea_land_audit) ||
        !Array.isArray(raw) || raw.length < 2 || !raw.every(pointOK)) return [];
    const next = alignSeaPath(raw, points.at(-1)?.[1]);
    if (next !== raw && !next.every(pointOK)) return [];
    if (points.length && (Math.abs(points.at(-1)[0] - next[0][0]) > 1e-6 ||
        Math.abs(points.at(-1)[1] - next[0][1]) > 1e-6)) return [];
    for (const point of next) points.push(point);
  }
  return points;
}

// Align in call order before sorting active labels or deduplicating transfers.
// With no audited line, keep adjacent port markers near each other for fitBounds.
export function routeMarkers(ports, points) {
  let reference = points[0]?.[1];
  return ports.map(port => {
    if (!pointOK([port.lat, port.lng])) return port;
    const lng = portLongitude(port.lat, port.lng, points, reference);
    reference = lng;
    return { ...port, lng };
  });
}

export function mount(ctx) {
  const { map, state, clearMapRoute, updateRoutePath, fitRoute, updateRouteShip, desktopMapEnabled, setStatus } = ctx;
  const mapNode = $("map");
  let timedRow, selectedTime, networkKey;

  function arrangeLabels() {
    if (!mapNode.classList.contains("live-route-active") && !mapNode.classList.contains("live-network")) return;
    const overview = mapNode.classList.contains("live-network");
    const occupied = ctx.mapCovers();
    for (const marker of state.markers) {
      const label = marker.getTooltip?.()?.getElement();
      if (!label) continue;
      const rect = label.getBoundingClientRect();
      const overlaps = occupied.some(r => rect.left < r.right + 6 && rect.right + 6 > r.left &&
        rect.top < r.bottom + 4 && rect.bottom + 4 > r.top);
      const show = !overlaps && (marker.options.featured || map.getZoom() >= (overview ? 3.25 : 4.5));
      label.classList.toggle("live-dim", !show);
      if (show) occupied.push(rect);
    }
    ctx.queueMapLabels();
  }
  map.on("zoomend moveend", arrangeLabels);

  function portMenu(marker, item) {
    const menu = document.createElement("div");
    menu.className = "live-menu";
    menu.innerHTML = `<strong>${escape(item.label)} · ${escape(item.code)}</strong>`;
    for (const [target, label] of [["origin", t("设为起运港", "Set origin")], ["destination", t("设为目的港", "Set destination")]]) {
      const button = document.createElement("button");
      button.className = "live-secondary";
      button.type = "button";
      button.dataset.setPort = target;
      button.textContent = label;
      button.onclick = () => { map.closePopup(); views.live.selectPort(item.code, target); };
      menu.append(button);
    }
    marker.bindPopup(menu);
    const label = marker.getTooltip().getElement();
    label.dataset.livePort = item.code;
    label.tabIndex = 0;
    label.setAttribute("role", "button");
    label.setAttribute("aria-label", item.label + " " + item.code);
    label.onkeydown = event => {
      if (["Enter", " "].includes(event.key)) {
        event.preventDefault();
        marker.openPopup();
        menu.querySelector("button").focus();
      }
    };
  }

  function plot(view, ports, points = [], overview = false) {
    if (state.view !== view) return;
    clearMapRoute();
    if (!desktopMapEnabled()) return;
    if (overview) mapNode.classList.add("live-network");
    if (points.length) updateRoutePath(points);
    const seen = new Set();
    const markers = overview ? ports : routeMarkers(ports, points);
    for (const item of markers.sort((a, b) => Number(!!b.active) - Number(!!a.active))) {
      const point = [item.lat, item.lng];
      if (!pointOK(point) || (!overview && seen.has(point.join()))) continue;
      seen.add(point.join());
      const paint = item.active ? "origin" : "port";
      const marker = L.circleMarker(point, {
        ...ctx.mapPaint(paint), paint, radius: item.active ? 6 : 4, weight: 1.5, fillOpacity: 1, featured: !!item.active
      }).addTo(map);
      if (item.label) {
        marker.bindTooltip(escape(item.label), { permanent: true, direction: "top", offset: [0, -6],
          interactive: overview, className: item.active ? "live-port route-endpoint" : "live-port" });
        if (overview) portMenu(marker, item);
        marker.on("mouseover", () => marker.getTooltip()?.getElement()?.classList.remove("live-dim"));
        marker.on("mouseout", arrangeLabels);
      }
      state.markers.push(marker);
      if (!points.length && !overview) state.routePoints.push(point);
    }
    if (overview) {
      ctx.clearPermanentPortMarkers();
      requestAnimationFrame(arrangeLabels);
      setStatus(t("点击港口选择起运港或目的港", "Select a port on the map"));
      return;
    }
    if (state.routePoints.length) {
      // Leaflet draws the background points on canvas. Hiding their labels
      // alone leaves invisible click targets on top of the selected route.
      ctx.clearPermanentPortMarkers();
      mapNode.classList.add("live-route-active");
      fitRoute(true);
      requestAnimationFrame(arrangeLabels);
    } else if (!state.permanentMarkers.length) ctx.renderAllPortMarkers();
    setStatus(!points.length && state.markers.length ? t("仅标记已核实的港口", "Verified ports only") : "");
  }

  function showNetwork(ports, origin, destination) {
    if (state.view !== "live" || !desktopMapEnabled()) return;
    const key = [document.documentElement.lang, origin, destination].join("/");
    const open = mapNode.classList.contains("live-network");
    if (open && key === networkKey) return;
    const items = Object.entries(ports).filter(([, p]) => p.coordinate_verified).map(([code, p]) => ({
      code, lat: p.latitude, lng: p.longitude, label: t(p.port_name_cn, p.port_name) || code,
      active: code === origin || code === destination
    }));
    if (!items.length) return plot("live", []);
    networkKey = key;
    plot("live", items, [], true);
    if (!open) {
      // Start on the regional network. Trans-Pacific ports remain selectable.
      const regional = items.filter(p => p.lng > 80 && p.lng < 150);
      if (regional.length) {
        state.routePoints = regional.map(p => [p.lat, p.lng]);
        fitRoute(true);
        state.routePoints = [];
      }
    }
  }

  function showSchedule(row, ports, stops) {
    if (state.view !== "live") return;
    if (row !== timedRow) { timedRow = row; selectedTime = null; }
    const points = auditedPath(row);
    const markers = stops.map((code, index) => {
      const p = ports[code];
      if (!p?.coordinate_verified) return {};
      return { lat: p.latitude, lng: p.longitude, label: t(p.port_name_cn, p.port_name) || code,
        active: index === 0 || index === stops.length - 1 || row?.legs?.some(leg => leg.from === code) };
    });
    plot("live", markers, points);
    const timeline = $("liveTimeline");
    timeline.hidden = true;
    if (!points.length || !desktopMapEnabled() || !row?.legs?.length) return;
    const track = buildVoyageTrack(row, ports);
    if (!(track.endMs > track.startMs)) return;
    const slider = $("liveMoment");
    slider.min = track.startMs;
    slider.max = track.endMs;
    const when = selectedTime ?? currentWallClockAsCalendarMs();
    slider.value = Math.max(track.startMs, Math.min(track.endMs, when));
    function update(at) {
      const pos = positionAt(track, at, ports);
      if (state.view !== "live" || !pointOK([pos.lat, pos.lng])) return;
      const labels = { not_departed: "Not departed", in_port: "In port", underway: "Underway", arrived: "Arrived" };
      const stamp = new Date(at).toISOString().slice(0, 16).replace("T", " ");
      $("liveMomentText").textContent = stamp + " · " + t(pos.stateLabel, labels[pos.state]);
      updateRouteShip([[pos.lat, pos.lng]]);
      timeline.hidden = false;
    }
    slider.oninput = () => {
      selectedTime = Number(slider.value);
      update(selectedTime);
    };
    update(when);
  }

  const views = {
    live: mountSchedules({ ...ctx, showSchedule, showNetwork, auditedPath }),
    vessel: mountVessels({ ...ctx, showPorts: plot, auditedPath }),
    tracking: mountTracking({ showPorts: plot })
  };
  function openVessel(name, day) {
    document.querySelector('.nav-tab[data-view="vessel"]').click();
    views.vessel.open(name, day);
  }
  document.querySelector(".workspace-body").addEventListener("click", event => {
    const button = event.target.closest("[data-live-vessel]");
    if (button) openVessel(button.dataset.liveVessel, button.dataset.departure);
  });
  function redraw() { views[state.view]?.redraw(); }
  function translate() {
    Object.values(views).forEach(page => page.translate());
    redraw();
  }
  translate();
  return {
    openVessel, translate, redraw, selectPort: views.live.selectPort, search: views.live.open,
    activate(view) {
      if (view === "live") views.live.start();
      redraw();
    }
  };
}
