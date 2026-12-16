import { $, t, en, escape, request, message } from "./live-controls.js";

const podAliases = {
  CNTSN: "CNTXG", CNSHG: "CNSHA", IDBTH: "IDBAT", THBMT: "THBKK",
  KHSIH: "KHSHV", KHPNH: "KHPPH", PHCGY: "PHCDO", PHMNL: "PHMNS"
};
const pod = code => podAliases[code] || code;

function agreementRate(lane, scope, dataset) {
  if (lane.of && SitcRates.originCode(scope) === "CNSHA") {
    return SitcRateView.general(dataset, scope, { code: lane.agreementCode, rates: { [scope.destination]: lane } });
  }
  // The agreement sheet covers 20GP and 40HC. Leave 40GP and any
  // unpriced size empty, even when the market has a price for that box.
  const row = {
    origin_code: scope.origin_code, destination: scope.destination, quote_mode: "fixed",
    of: { "20GP": lane.rate20 ?? null, "40GP": null, "40HC": lane.rate40 ?? null },
    includes: lane.includes || "", lss_included: /\bINCL(?:UDED)?\s+LSS\b/i.test(lane.includes) ? true : null,
    remark: [lane.via && "VIA " + lane.via, lane.terminalNote,
      lane.originDd && t("起运港 D&D ", "Origin D&D ") + lane.originDd,
      lane.destDd && t("目的港 D&D ", "Destination D&D ") + lane.destDd,
      lane.remarks].filter(Boolean).join(" · ")
  };
  const rate = SitcRates.resolveGeneralRate({ base_rate_periods: [row] }, scope);
  return { ...rate, locked: true, code: lane.agreementCode };
}

function localAgreement(query, dataset) {
  const { code, origin, destination, etd } = query;
  try {
    const entries = JSON.parse(localStorage.getItem("sitc-jiaxiang-test-agreements-v12") || "[]");
    const record = entries.find(item => item.code === code);
    const lanes = record?.published_rates?.__lanes;
    if (!record) return null;
    if (!record.active || record.valid_from > etd || (record.valid_to && record.valid_to < etd)) {
      return { valid: false, matched: false };
    }
    const lane = Array.isArray(lanes) && lanes.find(item => item.originCode === origin && item.podCode === pod(destination));
    if (!lane && origin === "CNSHA") {
      return SitcRateView.shanghaiLane(dataset, query, { ...record, rates: record.published_rates });
    }
    return { ...lane, agreementCode: code, valid: true, matched: !!lane };
  } catch { return null; }
}

export function mountLiveRates({ getDataset, state }) {
  const root = $("liveQuote");
  let reference, preview = false, current, pending;
  async function init(network) {
    preview = network.preview;
    if (!preview) return;
    reference = await request("rates/east-my");
    for (const p of Object.values(reference.ports)) {
      network.ports[p.code] ||= { port_name: p.en, port_name_cn: p.zh, port_code: p.code, coordinate_verified: false };
    }
  }
  function clear() {
    pending?.abort();
    pending = current = null;
    root.hidden = true;
    root.replaceChildren();
  }
  function render() {
    if (!current) return;
    const { query, sailing, lane, problem } = current;
    const { origin, destination, code } = query;
    const base = getDataset() || {};
    const useReference = preview && reference && !base.rate_ports && origin !== "CNSHA";
    const dataset = useReference ? { ...base, rate_ports: reference.ports,
      base_rate_periods: [...(base.base_rate_periods || []), ...reference.rows.map(row => row.rate)] } : base;
    const route = { ...sailing, origin, destination: origin === "CNSHA" ? destination : pod(destination), etd: query.etd };
    const context = SitcRateView.route(dataset, route) ||
      { origin_code: origin, destination: route.destination, etd: query.etd };
    const scope = { ...context, lang: en() ? "en" : "zh", agreementCode: lane?.matched ? code : "" };
    const market = SitcRateView.general(dataset, scope);
    const contract = lane?.matched && (lane.rate20 != null || lane.rate40 != null || lane.of?.["40GP"] != null);
    const rate = contract ? agreementRate(lane, scope, dataset) : market;
    const isReference = contract ? lane.reference : useReference;
    const label = contract ? t("协议价", "Agreement") : t("市场价", "Market");
    const review = contract && !lane.of && (lane.via || lane.terminalNote) ?
      t("请核对协议中的中转港或码头要求，系统仅按起运港和目的港匹配。", "Check the agreement's via or terminal terms. Only the origin and destination were matched.") : "";
    const hint = !code || contract ? review : problem ? message(problem) : !lane ?
      t("正在核验协议号…", "Checking agreement…") : lane.valid ?
        t("协议未覆盖该港口组合。", "This route is outside the agreement.") :
        t("未查到有效协议。", "No valid agreement found.");
    const prices = SitcRateView.types.map(type => `<div><dt>${type}</dt><dd>${rate.of[type] == null ? "—" : escape(rate.of[type])}</dd></div>`);
    const terms = SitcRateView.terms(rate, scope.lang);
    const hasPrice = SitcRateView.hasPrice(rate);
    const canQuote = hasPrice && (!code || lane);
    const referenceNote = isReference ? t(" · 本地原表预览", " · Local reference") : "";
    root.hidden = false;
    root.innerHTML = `<div class="live-row"><strong>${label} · ${escape(origin)} → ${escape(destination)}</strong>
        <small>${escape(query.etd)}</small></div>
      ${hint ? `<p class="live-warning">${escape(hint)}</p>` : ""}
      ${hasPrice ? `<dl class="live-grid live-prices">${prices.join("")}</dl>` : ""}
      <small>${escape(terms)}</small>
      ${canQuote ? `<div class="live-row"><small>USD / ${t("箱", "box")}${referenceNote}</small>
        <button type="button" class="live-link" aria-haspopup="dialog" id="liveEstimate">${t("运费试算", "Estimate freight")}</button>
        <button type="button" class="live-link" id="liveCopy">${t("复制报价", "Copy quote")}</button></div>
        <div class="live-field" hidden><label for="liveQuoteText">${t("请手动复制报价", "Copy the quote below")}</label>
          <textarea id="liveQuoteText" rows="6" readonly></textarea></div>` : ""}`;
    if (!canQuote) return;
    $("liveEstimate").onclick = () => SitcRateQuote.open({
      dataset, context: scope, type: SitcRateView.types.find(type => rate.of[type] != null),
      resolveGeneral: contract ? () => rate : undefined
    });
    $("liveCopy").onclick = async event => {
      const button = event.currentTarget;
      const vessels = sailing?.legs?.map(leg => [leg.vessel || leg.vessel_name, leg.voyage || leg.voyage_number]
        .filter(Boolean).join(" ")).filter(Boolean).join(" → ");
      const text = [
        `${label}${referenceNote} · ${origin} → ${destination}`, vessels,
        `ETD ${sailing?.etd || query.etd}` + (sailing?.eta ? " · ETA " + sailing.eta : ""),
        SitcRateView.types.map(type => `${type} ${rate.of[type] == null ? "—" : "USD " + rate.of[type]}`).join(" / "),
        terms, review, t("每箱海运费，舱位及费用以业务确认为准。", "Per box. Space and fees subject to confirmation.")
      ].filter(Boolean).join("\n");
      try {
        await navigator.clipboard.writeText(text);
        button.textContent = t("已复制", "Copied");
      } catch {
        if (!button.isConnected) return;
        const field = $("liveQuoteText");
        field.parentElement.hidden = false;
        field.value = text;
        field.select();
      }
    };
  }
  async function show(query, sailing) {
    const etd = (sailing?.etd || query.dateFrom).slice(0, 10);
    // Two Shanghai sailings on the same date can have different service or via rules.
    const route = query.origin === "CNSHA" && SitcRateView.route(getDataset(), { ...sailing, ...query, etd });
    const service = route?.service || "", via = route?.via || "";
    if (current?.search === query && current.query.etd === etd &&
        current.query.service === service && current.query.via === via) {
      current.sailing = sailing;
      return render();
    }
    clear();
    current = { search: query, query: { ...query, etd, service, via }, sailing };
    render();
    if (!query.code) return;
    const controller = pending = new AbortController();
    const body = { origin: query.origin, destination: query.destination, code: query.code, etd, service, via };
    try {
      const local = preview && ["test", "fallback"].includes(state.cloudMode) && localAgreement(body, getDataset());
      const lane = local || await request("agreements/lookup", { body, signal: controller.signal });
      if (pending === controller) current.lane = lane;
    } catch (error) { if (pending === controller) current.problem = error; }
    if (pending === controller) render();
  }
  return { init, show, render, clear };
}
