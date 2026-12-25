(() => {
  "use strict";

  const types = ["20GP", "40GP", "40HC"];
  const hasValue = value => value != null && value !== "" && Number.isFinite(Number(value));
  const hasPrice = rate => types.some(type => hasValue(rate.of?.[type]));
  const dateOnly = value => String(value || "").slice(0, 10);

  // A public schedule uses port keys, whereas a SITC sailing normally has port codes.
  function portKey(dataset, input) {
    const raw = String(input || "").trim();
    if (!raw) return "";
    const code = SitcRates.samePort(raw.split("·").at(-1).trim().toUpperCase());
    const matches = Object.entries(dataset.ports || {}).filter(([key, port]) =>
      key === raw || SitcRates.samePort(port.code) === code || port.zh === raw || port.en?.toUpperCase() === raw.toUpperCase());
    return matches.length === 1 ? matches[0][0] : "";
  }

  function route(dataset, sailing) {
    const pol = String(sailing.origin || "").split("·").at(-1).trim().toUpperCase();
    const pod = String(sailing.destination || "").split("·").at(-1).trim().toUpperCase();
    const east = pol !== "CNSHA" && Object.hasOwn(SitcRates.originPorts, pol);
    const origin = portKey(dataset, sailing.origin);
    const destination = east ? pod : portKey(dataset, sailing.destination);
    if (east ? !/^[A-Z]{2}[A-Z0-9]{3}$/.test(pod) || pol === pod :
      origin !== "Shanghai" || !destination || !dataset.destination_groups.some(group => group.ports.includes(destination))) return null;
    const legs = sailing.legs || [];
    const via = sailing.viaCodes?.[0] || (Array.isArray(sailing.via) ? sailing.via[0] : sailing.via) || (legs.length > 1 && legs[0].to);
    return {
      ...(east ? { origin_code: pol } : {}), destination, etd: dateOnly(sailing.etd || sailing.startDate),
      service: String(legs[0]?.service || legs[0]?.service_line_code || sailing.service || "").split("→")[0].trim(),
      via: via ? (east ? String(via) : portKey(dataset, via) || String(via)) : sailing.mode === "direct" || sailing.transfers === 0 ? "direct" : ""
    };
  }

  function shanghaiContract(context, agreement) {
    const { destination, etd } = context;
    const start = agreement.validFrom || agreement.valid_from;
    const end = agreement.validTo || agreement.valid_to;
    const base = agreement.rates?.[destination];
    const periods = [
      ...(agreement.rates?.__periods || []).filter(row => row.destination === destination),
      ...(base?.periods || []).map(row => ({ ...row, destination }))
    ];
    const inactive = agreement.active === false || (start && (!etd || etd < start)) || (end && (!etd || etd > end));
    if (inactive || (!base && !periods.length)) return null;
    const contract = SitcRates.resolveGeneralRate({
      base_rates: base ? { [destination]: base } : {}, base_rate_periods: periods
    }, { ...context, agreement: true });
    return hasPrice(contract) ? contract : null;
  }

  // The live API may expose only the selected selling terms, never a full
  // published agreement, other destinations, or arbitrary source columns.
  function shanghaiLane(dataset, query, agreement) {
    const scope = query.origin === "CNSHA" && route(dataset, query);
    const contract = scope && shanghaiContract(scope, agreement);
    if (!contract) return { valid: true, matched: false };
    const { of, rate20, rate40, lss, lss_included, includes, ft, remark } = contract;
    const text = value => typeof value === "string" ? value : "";
    return {
      valid: true, matched: true, hasRate: true, isAgreement: true, agreementCode: agreement.code,
      originCode: query.origin, podCode: query.destination, rate20, rate40, of, lss,
      lss_included: typeof lss_included === "boolean" ? lss_included : null,
      includes: text(includes), ft: text(ft), remark: text(remark)
    };
  }

  function general(dataset, context, agreement) {
    const market = SitcRates.resolveGeneralRate(dataset, context);
    if (!agreement || SitcRates.originCode(context) !== "CNSHA") return market;
    const { lang } = context;
    const contract = shanghaiContract(context, agreement);
    const invalid = () => ({
      ...market, invalid: true,
      notes: [lang === "en" ? "Agreement does not cover this sailing. Showing market rates." : "协议未覆盖该航次，以下为市场价。", ...market.notes]
    });
    if (!contract) return invalid();
    // Keep the two OF sources separate: the old agreement matrix names only 20GP / 40HC.
    const ownLss = typeof contract.lss_included === "boolean" || Object.values(contract.lss || {}).some(hasValue);
    const fees = ownLss ? contract : market;
    const notes = [];
    if (!hasValue(contract.of["40GP"])) notes.push(lang === "en" ? "40GP agreement rate pending" : "40GP 协议价待确认");
    if (!ownLss && fees.lss_included !== false) notes.push(lang === "en" ? "Confirm agreement LSS" : "协议 LSS 待确认");
    return {
      ...contract, locked: true, customer: agreement.customer || agreement.customer_name, code: agreement.code,
      lss: ownLss || fees.lss_included === false ? fees.lss : null,
      lss_included: ownLss ? contract.lss_included : fees.lss_included === false ? false : null,
      includes: contract.includes || (fees.lss_included === false ? fees.includes : ""),
      ft: contract.ft || market.ft, notes
    };
  }

  function lssText(rate, lang) {
    if (rate.lss_included) return lang === "en" ? "LSS included" : "含 LSS";
    const fees = [rate.lss?.["20"], rate.lss?.["40"]];
    const unknown = lang === "en" ? "Pending" : "待确认";
    if (!fees.some(hasValue)) return "LSS " + unknown;
    return "LSS 20′ / 40′   USD " + fees.map(v => hasValue(v) ? v : unknown).join(" / ");
  }

  function terms(rate, lang) {
    const feeNote = !Object.values(rate.lss || {}).some(hasValue) && rate.notes?.some(note => note.includes("LSS"));
    return [...new Set([hasPrice(rate) && !feeNote && lssText(rate, lang), rate.includes, rate.ft && "FT " + rate.ft,
      rate.remark, ...(rate.notes || [])].filter(Boolean))].join(" · ");
  }

  // Export every distinct scope. Pick the effective rate for that scope at the requested ETD.
  function exportRows(dataset, context, agreement) {
    const rows = [];
    const scopeKey = row => JSON.stringify(["service", "via", "delivery", "commodity"]
      .map(k => SitcRates.normalizeCondition(k, row[k])));
    const source = agreement ? agreement.rates || {} : dataset.base_rates || {};
    const periods = agreement ? source.__periods || [] : dataset.base_rate_periods || [];
    for (const destination of new Set(dataset.destination_groups.flatMap(group => group.ports))) {
      const base = source[destination];
      const entries = periods.filter(p => p.destination === destination && SitcRates.originCode(p) === SitcRates.originCode(context));
      if (agreement) entries.push(...(base?.periods || []));
      if (base) entries.unshift(base);
      const seen = new Set();
      for (const entry of entries) {
        const { service = "", via = "", delivery = "", commodity = "" } = entry;
        const key = scopeKey(entry);
        if (seen.has(key)) continue;
        seen.add(key);
        const scope = { ...context, destination, service, via, delivery, commodity };
        const rate = general(dataset, scope, agreement);
        if (agreement && !rate.locked) continue;
        // A future or expired service may resolve to a generic fallback. Never export that as a service tariff.
        if (scopeKey(rate) !== key || (!hasPrice(rate) && !rate.destination)) continue;
        rows.push({ ...scope, rate });
      }
    }
    return rows;
  }

  globalThis.SitcRateView = { types, hasPrice, route, general, shanghaiLane, terms, lssText, exportRows };
})();
