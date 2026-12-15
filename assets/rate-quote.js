// A local estimate only. The dialog never submits a booking or changes the source dataset.
(() => {
  "use strict";
  const types = ["20GP", "40GP", "40HC", "20FR", "40FR", "20OT", "40OT"];
  const isSpecial = type => /FR$|OT$/.test(type);
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const format = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
  const money = value => Number.isFinite(value) ? `USD ${format.format(value)}` : "—";
  const amount = value => Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
  const dimensions = (size, keys) => keys.map(key => Number.isFinite(size?.[key])
    ? size[key].toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 3 }) : "—").join(" × ");
  const unique = list => [...new Set(list.filter(Boolean))];

  // The combo box stores a dataset key only after a selection. Typing clears the old price.
  function portPicker(input, list, options, onChange, empty, completeOnBlur = false) {
    let matches = [], active = -1;
    list.classList.add("rq-port-options");
    function select(index) {
      list.children[active]?.setAttribute("aria-selected", "false");
      active = index;
      const item = list.children[active];
      if (!item) return input.removeAttribute("aria-activedescendant");
      item.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", item.id);
      item.scrollIntoView({ block: "nearest" });
    }
    function hide() {
      select(-1);
      list.hidden = true;
      input.setAttribute("aria-expanded", "false");
    }
    function choose(index) {
      const option = matches[index];
      if (!option) return;
      hide();
      input.value = option.label;
      onChange(option.key);
    }
    function render(term = "") {
      select(-1);
      const query = term.trim().toLowerCase();
      matches = options.filter(opt => opt.search.toLowerCase().includes(query));
      list.innerHTML = matches.map(({ label, search }, i) => {
        const name = label.toLowerCase().includes(query) ? label : search;
        const pos = name.toLowerCase().indexOf(query);
        const text = query ? escape(name.slice(0, pos)) + "<mark>" +
          escape(name.slice(pos, pos + query.length)) + "</mark>" + escape(name.slice(pos + query.length)) : escape(name);
        return `<li role="option" aria-selected="false" data-option="${i}" id="${escape(list.id)}-${i}">${text}</li>`;
      }).join("") || `<li aria-disabled="true">${escape(empty)}</li>`;
      list.hidden = false;
      list.scrollTop = 0;
      input.setAttribute("aria-expanded", "true");
    }
    input.addEventListener("focus", () => { input.select(); render(); });
    input.addEventListener("click", () => { if (list.hidden) render(); });
    input.addEventListener("input", event => {
      onChange("");
      if (!event.isComposing) render(input.value);
    });
    input.addEventListener("compositionend", () => render(input.value));
    input.addEventListener("blur", () => {
      // A picker used to edit an import mapping must not commit on Cancel.
      if (completeOnBlur && !list.hidden && matches.length === 1 && input.value.trim()) choose(0);
      hide();
    });
    input.addEventListener("keydown", event => {
      if (event.isComposing) return;
      if (event.key === "Escape" && !list.hidden) {
        event.preventDefault();
        hide();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (list.hidden) render(input.value);
        const delta = event.key === "ArrowDown" ? 1 : -1;
        if (matches.length) select(active < 0 ? (delta === 1 ? 0 : matches.length - 1)
          : (active + delta + matches.length) % matches.length);
      } else if (event.key === "Enter" && !list.hidden) {
        event.preventDefault();
        if (active >= 0 || matches.length === 1) choose(Math.max(0, active));
      }
    });
    list.addEventListener("mousedown", event => event.preventDefault());
    list.addEventListener("click", event => {
      const item = event.target.closest("[data-option]");
      if (item) choose(Number(item.dataset.option));
    });
  }

  function open({ dataset, context = {}, allowRouteEdit = false, resolveGeneral, type, rows, preview = false }) {
    const rates = globalThis.SitcRates;
    const route = { ...context };
    const t = (zh, en) => route.lang === "en" ? en : zh;
    const pol = rates.originCode(route);
    const ports = rates.ratePorts(dataset, pol);
    const port = key => {
      const item = ports[key];
      return item ? t(item.zh, item.en) || item.zh || item.en || key : key;
    };
    const portLabel = key => [port(key), ports[key]?.code].filter(Boolean).join(" · ");
    const originInfo = rates.originPorts[pol];
    const origin = originInfo ? t(originInfo.zh, originInfo.en) : pol;
    const names = {
      service: t("航线", "Service"), via: t("运输路径", "Route"),
      delivery: t("交付方式", "Delivery"), commodity: t("货类", "Commodity")
    };
    const conditionLabel = (key, value) => key !== "via" ? value :
      value === "direct" ? t("直达", "Direct") : t("经", "Via ") + port(value);
    const locked = key => !allowRouteEdit && context[key];
    const fixed = Object.keys(names).filter(locked).map(key => conditionLabel(key, route[key]));
    const bands = {
      none: t("不超", "In gauge"), height: t("单超高", "Overheight"),
      width: t("单超宽", "Overwidth"), both: t("双超", "Overwidth and overheight")
    };
    const pending = t("待确认", "Pending");
    const statuses = {
      pending, on_request: t("单票确认", "On request"),
      refused: t("暂停接载", "Not accepted"), suggest_fr: t("建议改用 FR", "Use FR")
    };
    const variants = { "": t("待核实", "Unspecified"), old: t("旧柜", "Old"), new: t("新柜", "New") };
    const specs = rates.defaultSpecs();
    const specFor = code => dataset.container_specs?.[code] || specs[code];
    const dialog = document.createElement("dialog");
    const find = selector => dialog.querySelector(selector);
    const existing = document.getElementById("rateQuoteDialog");
    existing?.close();
    existing?.remove();
    const previous = document.activeElement;
    dialog.id = "rateQuoteDialog";
    dialog.lang = t("zh-CN", "en");
    dialog.className = "rq-dialog";
    dialog.setAttribute("aria-labelledby", "rq-title");
    const routeText = [locked("destination") && `${origin} → ${portLabel(route.destination)}`,
      locked("etd") && `ETD ${route.etd}`, ...fixed].filter(Boolean).join("  ·  ");
    dialog.innerHTML = `
      <div class="rq-header">
        <div><h2 id="rq-title" tabindex="-1" autofocus>${t("运费试算", "Freight estimate")}${preview ? ` <small>${t("草稿", "Draft")}</small>` : ""}</h2>
        ${routeText ? `<p>${escape(routeText)}</p>` : ""}</div>
        <button type="button" class="rq-close" aria-label="${t("关闭运费试算", "Close estimate")}">
          <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M4 4L16 16M4 16L16 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        </button>
      </div>
      <div class="rq-scroll">
        <div class="rq-route">
          ${!locked("destination") ? `<div class="rq-field">
            <label for="rq-port">${t("目的港", "Destination")} · ${t("从", "From ")}${escape(origin)}${t("起运", "")}</label>
            <div class="rq-port">
              <input type="search" id="rq-port" role="combobox" aria-expanded="false" autocomplete="off" aria-autocomplete="list"
                aria-controls="rq-ports" aria-describedby="rq-port-error" required value="${escape(portLabel(route.destination))}"
                placeholder="${t("输入港名或代码", "Port name or code")}">
              <ul role="listbox" id="rq-ports" hidden></ul>
            </div>
            <small class="rq-error" id="rq-port-error"></small>
          </div>` : ""}
          ${!locked("etd") ? `<div class="rq-field">
            <label for="rq-etd">${t("预计开船日", "Departure")} (ETD)</label>
            <input type="date" id="rq-etd" aria-describedby="rq-etd-error" required value="${escape(route.etd)}">
            <small id="rq-etd-error" class="rq-error"></small></div>` : ""}
        </div>
        <div class="rq-conditions"></div>
        <div class="rq-rows"></div>
        <button type="button" class="rq-add">＋ ${t("添加箱型或货物", "Add container or cargo")}</button>
        <p class="rq-notice"></p>
      </div>
      <div class="rq-footer">
        <div class="rq-totals" role="status"></div>
        <button type="button" class="rq-copy">${t("复制报价", "Copy quote")}</button>
      </div>
      <div class="rq-manual" hidden><label for="rq-text">${t("请手动复制报价", "Copy the quote below")}</label>
        <textarea id="rq-text" rows="3" readonly></textarea></div>`;
    const container = find(".rq-rows");
    const conditions = find(".rq-conditions");
    const copy = find(".rq-copy");
    let serial = 0;
    let quoteText = "";
    let copyVersion = 0;
    function radios(name, label, options, value) {
      return `<fieldset class="rq-radio"><legend>${label}</legend>${options.map(([id, text]) =>
        `<label><input type="radio" name="${name}" value="${escape(id)}" ${value === id ? "checked" : ""}>${escape(text)}</label>`
      ).join("")}</fieldset>`;
    }
    function renderConditions(dateChanged = false) {
      const base = pol === "CNSHA" && dataset.base_rates?.[route.destination];
      const periods = [...(dataset.base_rate_periods || []), ...(dataset.special_rate_periods || [])]
        .filter(row => rates.originCode(row) === pol && row.destination === route.destination && (!route.etd ||
          ((!row.valid_from || row.valid_from <= route.etd) && (!row.valid_to || row.valid_to >= route.etd))));
      if (base) periods.push(base);
      conditions.innerHTML = Object.entries(names).map(([key, label]) => {
        if (locked(key)) return "";
        const candidates = periods.map(record => record[key]);
        if (key === "service") {
          for (const record of periods) for (const value of Object.values(record.band_services || {})) {
            candidates.push(...(Array.isArray(value) ? value : String(value || "").split(/[,，/]/).map(v => v.trim())));
          }
        }
        if (dateChanged && !candidates.includes(route[key])) route[key] = "";
        const options = unique([...candidates, route[key]]).map(value => [value, conditionLabel(key, value)]);
        if (!options.length) return "";
        const prompt = t("未指定", "Unspecified");
        if (options.length < 5) {
          return radios(key, label, [["", prompt], ...options], route[key] || "");
        }
        return `<label class="rq-field">${label}
          <select name="${key}"><option value="">${prompt}</option>
          ${options.map(([id, text]) =>
            `<option value="${escape(id)}" ${id === route[key] ? "selected" : ""}>${escape(text)}</option>`).join("")}
          </select></label>`;
      }).join("");
    }
    function setRoute(key, value) {
      if (route[key] === value) return;
      route[key] = value;
      if (key === "destination") {
        for (const name in names) if (!locked(name)) route[name] = "";
      }
      if (key === "destination" || key === "etd") renderConditions(key === "etd");
      refresh();
    }
    conditions.addEventListener("change", event => setRoute(event.target.name, event.target.value));
    const destination = find("#rq-port");
    if (destination) {
      const grouped = pol === "CNSHA" ? dataset.destination_groups?.flatMap(group => group.ports) || [] : Object.keys(ports);
      const options = unique(grouped.length ? grouped : Object.keys(ports))
        .filter(key => ports[key] && key !== dataset.origin)
        .map(key => ({
          key, label: portLabel(key),
          search: unique([ports[key].zh, ports[key].en, ports[key].code]).join(" · ")
        }));
      portPicker(destination, find("#rq-ports"), options, key => {
        setRoute("destination", key);
        if (key) validate(destination);
      }, t("没有匹配的港口", "No matching ports"), true);
    }
    find("#rq-etd")?.addEventListener("input", event => setRoute("etd", event.target.value));

    function numberField(prefix, key, label, value) {
      const id = prefix + key;
      const whole = key === "quantity";
      return `<div class="rq-field">
        <label for="${id}">${label}</label>
        <input type="number" name="${key}" id="${id}" required min="${whole ? 1 : "0.001"}" step="${whole ? 1 : "0.001"}"
          inputmode="${whole ? "numeric" : "decimal"}" value="${escape(value)}"
          aria-describedby="${id}-error${whole ? "" : " " + prefix + "help"}">
        <small id="${id}-error" class="rq-error"></small></div>`;
    }
    function renderCargo(row, code, initial = {}) {
      const area = row.querySelector(".rq-cargo");
      if (!isSpecial(code)) return area.replaceChildren();
      const id = row.id;
      const spec = specFor(code);
      const options = Object.entries(variants).filter(([key]) => !key || spec?.variants?.[key])
        .map(([key, label]) => {
          const kg = spec?.variants?.[key]?.tare_kg;
          return [key, Number.isFinite(kg) ? `${label} (${kg / 1000} t)` : label];
        });
      area.innerHTML = `<p class="rq-spec"><strong>${t("箱内尺寸", "Internal")} ${dimensions(spec?.inner, ["l", "w", "h"])} m</strong>
        ${spec?.top_opening ? `<span>${t("顶部开口", "Top opening")} ${dimensions(spec.top_opening, ["l", "w"])} m</span>` : ""}</p>
        <div class="rq-dims">
          ${numberField(id, "l", t("货长", "Length") + " (m)", initial.l)}
          ${numberField(id, "w", t("货宽", "Width") + " (m)", initial.w)}
          ${numberField(id, "h", t("货高", "Height") + " (m)", initial.h)}
          ${numberField(id, "weight", t("单箱货重", "Cargo per box") + " (t)", initial.weight)}
        </div>
        <p id="${id}help">${t("按装载方向填写，每箱货重不含箱皮。最多 3 位小数。", "Use the loading orientation. Exclude tare. Up to 3 decimal places.")}</p>
        ${options.length > 1 ? radios(id + "variant", t("柜型版本", "Variant"), options, initial.variant || "") : ""}`;
    }
    function addRow(item) {
      const row = document.createElement("section");
      row.id = `rq-${++serial}-`;
      row.className = "rq-row";
      const code = item.type === "40HQ" ? "40HC" : item.type;
      const invalid = !types.includes(code);
      row.innerHTML = `
        <div class="rq-controls">
          <div class="rq-field"><label for="${row.id}type">${t("箱型", "Container")}</label>
          <select name="type" id="${row.id}type" required aria-describedby="${row.id}type-error">
            ${invalid ? `<option value="">${escape(code)} · ${t("重选箱型", "Select type")}</option>` : ""}
            ${types.map(key => `<option value="${key}" ${code === key ? "selected" : ""}>${key} ${key.endsWith("FR")
              ? t("框架箱", "Flat rack") : key.endsWith("OT") ? t("开顶箱", "Open top") :
              key === "40HC" ? t("高箱", "High cube") : t("普箱", "Standard")}</option>`).join("")}
          </select><small class="rq-error" id="${row.id}type-error"></small></div>
          ${numberField(row.id, "quantity", t("箱量", "Quantity"), item.quantity)}
          <button type="button" class="rq-remove" aria-label="${t("移除此行", "Remove row")}">
            <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
              <path d="M3 5h14M7 5V2.5h6V5M5 5l1 12h8l1-12M8.5 8v6m3-6v6"/>
            </svg>
          </button>
        </div>
        <div class="rq-cargo"></div>
        <div class="rq-amounts" aria-live="polite"></div>`;
      renderCargo(row, code, item.cargo);
      container.append(row);
      return row;
    }
    function cargoValues(row) {
      const values = { variant: row.querySelector(".rq-cargo input:checked")?.value || "" };
      for (const input of row.querySelectorAll(".rq-cargo input[type=number]")) {
        values[input.name] = input.validity.valid ? String(input.valueAsNumber) : "";
      }
      return values;
    }
    function validate(input) {
      let message = "";
      if (input === destination && !route.destination) message = t("请从候选中选择目的港", "Select a port from the list");
      else if (!input.validity.valid || (input.name === "quantity" && !Number.isSafeInteger(input.valueAsNumber))) {
        if (input.type === "date") message = t("请选择开船日期", "Select a departure date");
        else if (input.name === "type") message = t("请选择箱型", "Select a container type");
        else if (input.name === "quantity") message = t("箱量须为正整数", "Enter a positive whole number");
        else message = t("须大于 0，最多 3 位小数", "Enter a positive value with up to 3 decimals");
      }
      input.setAttribute("aria-invalid", String(!!message));
      find(`#${input.id}-error`).textContent = message;
      return !message;
    }
    dialog.addEventListener("focusout", event => {
      if (event.target.required && dialog.open) validate(event.target);
    });
    dialog.addEventListener("input", event => {
      if (event.target.required && event.target.hasAttribute("aria-invalid")) validate(event.target);
    });
    container.addEventListener("input", event => {
      if (event.target.name === "type") {
        const row = event.target.closest(".rq-row");
        renderCargo(row, event.target.value, { ...cargoValues(row), variant: "" });
      }
      refresh();
    });
    container.addEventListener("click", event => {
      const remove = event.target.closest(".rq-remove");
      if (!remove) return;
      const row = remove.closest(".rq-row");
      const next = row.previousElementSibling || row.nextElementSibling;
      row.remove();
      refresh();
      next?.querySelector("select").focus();
    });
    find(".rq-add").onclick = () => {
      const row = addRow({ type: "20GP", quantity: 1 });
      refresh();
      row.querySelector("select").focus();
      row.scrollIntoView({ block: "nearest" });
    };

    function generalQuote(rate, code) {
      const of = rate.of?.[code];
      const lss = rate.lss_included ? 0 : rate.lss?.[code.slice(0, 2)];
      const total = Number.isFinite(of) && Number.isFinite(lss) ? amount(of + lss) : null;
      const status = total === null ? rate.status : "ok";
      return {
        ...rate, status, of, lss, total_per_box: total,
        notes: unique([rate.locked && t("协议价 ", "Agreement ") + rate.code, rate.includes,
          rate.ft && "FT " + rate.ft, rate.remark, ...(rate.notes || [])])
      };
    }
    function detailLines(rate, code) {
      const { over, gross_kg, tare_kg, weight_tier, price_band, band, band_price, weight_add } = rate;
      const lines = [];
      if (over) {
        const measure = [over.l && `${t("超长", "Overlength")} ${over.l} m`,
          over.w && `${t("超宽", "Overwidth")} ${over.w} m`,
          over.h && `${t("超高", "Overheight")} ${over.h} m`];
        lines.push([over.l ? "" : bands[band], ...measure].filter(Boolean).join(" · "));
      }
      if (gross_kg != null) {
        lines.push([`${t("箱皮", "Tare")} ${tare_kg / 1000} t`,
          `${t("带皮总重", "Gross")} ${gross_kg / 1000} t`,
          weight_tier && weight_add != null && code.endsWith("FR") && t(`重量第 ${weight_tier} 档`, `Weight tier ${weight_tier}`)
        ].filter(Boolean).join(" · "));
      }
      if (band_price != null) {
        lines.push([
          price_band !== band && t(`按${bands[price_band]}计费`, `Priced as ${bands[price_band]}`),
          `${t("档位价", "Band price")} ${money(band_price)}`,
          weight_add != null && code.endsWith("FR") && `${t("重量附加", "Weight charge")} ${money(weight_add)}`
        ].filter(Boolean).join(" · "));
      }
      return lines;
    }
    function updateRow(row, general, index) {
      const code = row.querySelector("select").value;
      const count = row.querySelector("[name=quantity]");
      const quantity = count.validity.valid && Number.isSafeInteger(count.valueAsNumber) ? count.valueAsNumber : null;
      const special = isSpecial(code);
      const cargo = cargoValues(row);
      const rate = !code ? { status: "pending", notes: [t("请重新选择箱型", "Select a container type")] }
        : special ? rates.quoteSpecial(dataset, route, code, cargo) : generalQuote(general, code);
      const hasRoute = !!route.destination && !!route.etd;
      const ready = hasRoute && rate.status === "ok" && rate.total_per_box != null && quantity !== null;
      const total = ready ? amount(rate.total_per_box * quantity) : null;
      const needsDimensions = special && (!cargo.l || !cargo.w || !cargo.h);
      const notes = hasRoute ? unique([
        ...(needsDimensions ? [] : rate.notes || []),
        special && route.agreementCode && t("特种箱按市场价，协议客户请与业务确认。", "Special equipment uses market rates. Check with your representative."),
        preview && rate.source && [rate.source, rate.valid_from && `${rate.valid_from} – ${rate.valid_to || t("持续", "open")}`].filter(Boolean).join(" · ")
      ]) : [t("请选择目的港和开船日", "Choose a port and a departure date")];
      const lines = hasRoute ? detailLines(rate, code) : [];
      const status = !hasRoute || needsDimensions ? pending : statuses[rate.status] || pending;
      const labels = [t("每箱海运费 OF", "OF per box"), t("每箱低硫费 LSS", "LSS per box"), t("小计", "Subtotal")];
      const values = [hasRoute ? money(rate.of) : "—", hasRoute && rate.lss_included
        ? t("已含", "Included") : hasRoute ? money(rate.lss) : "—", ready ? money(total) : status];
      const amounts = row.querySelector(".rq-amounts");
      amounts.hidden = needsDimensions && hasRoute && !notes.length;
      amounts.innerHTML = `
        ${lines.map((line, i) => `<p class="${i ? "" : "rq-band"}">${escape(line)}</p>`).join("")}
        <dl>${labels.map((label, i) =>
          `<div><dt>${label}</dt><dd class="${i === 2 && !ready ? "rq-pending" : ""}">${escape(values[i])}</dd></div>`).join("")}
        </dl>
        ${notes.map(note => `<p>${escape(note)}</p>`).join("")}`;
      row.setAttribute("aria-label", t(`第 ${index + 1} 组`, `Container group ${index + 1}`));
      const text = [
        [`${index + 1}. ${code} × ${quantity || "—"}`, special && `${cargo.l} × ${cargo.w} × ${cargo.h} m`,
          special && `${cargo.weight} t`, cargo.variant && variants[cargo.variant]].filter(Boolean).join(" · "),
        ...lines, labels.map((label, i) => label + " " + values[i]).join(" · "), ...notes
      ].join("\n");
      return { special, ready, included: rate.lss_included, total, text,
        of: ready ? amount(rate.of * quantity) : null, lss: ready ? amount(rate.lss * quantity) : null };
    }
    function refresh() {
      const general = resolveGeneral ? resolveGeneral(route) : rates.resolveGeneralRate(dataset, route);
      const parts = Array.from(container.children, (row, i) => updateRow(row, general, i));
      const incomplete = parts.filter(item => !item.ready).length;
      const sum = key => parts.reduce((n, item) => n + item[key], 0);
      const notice = [
        parts.some(item => !item.special) && t("普箱未计超重费及轻货优惠。", "Standard rates exclude weight adjustments."),
        t("试算结果仅供参考，实际接载及费用以业务确认为准。", "Estimates are subject to confirmation of charges and acceptance.")
      ].filter(Boolean).join(" ");
      const totalLabel = t("预估合计", "Estimate");
      const total = incomplete ? t(`${incomplete} 行待确认`, `${incomplete} pending`) : money(sum("total"));
      const summary = incomplete ? "" : parts.every(item => item.included)
        ? `OF ${money(sum("of"))} · ${t("含 LSS", "LSS included")}`
        : `OF ${money(sum("of"))} + ${t("另收 LSS", "extra LSS")} ${money(sum("lss"))}`;
      find(".rq-notice").textContent = notice;
      find(".rq-totals").innerHTML = `<div>${totalLabel} <strong class="${incomplete ? "rq-pending" : ""}">${total}</strong></div>` +
        (summary ? `<small>${summary}</small>` : "");
      const conditionsText = Object.keys(names).filter(key => route[key]).map(key => conditionLabel(key, route[key]));
      quoteText = [
        [preview && t("草稿", "Draft"), `${origin} → ${portLabel(route.destination)}`, `ETD ${route.etd}`, ...conditionsText].filter(Boolean).join(" · "),
        ...parts.map(item => item.text), [`${totalLabel} ${total}`, summary, notice].filter(Boolean).join("\n")
      ].join("\n\n");
      copyVersion++;
      copy.textContent = t("复制报价", "Copy quote");
      find(".rq-manual").hidden = true;
    }
    copy.onclick = async () => {
      const invalid = Array.from(dialog.querySelectorAll("[required]")).filter(input => !validate(input));
      if (invalid.length) return invalid[0].focus();
      const version = ++copyVersion;
      try {
        await navigator.clipboard.writeText(quoteText);
        if (copyVersion === version) copy.textContent = t("已复制", "Copied");
      } catch {
        if (copyVersion !== version || !dialog.open) return;
        const field = find("#rq-text");
        field.value = quoteText;
        find(".rq-manual").hidden = false;
        field.focus();
        field.select();
      }
    };
    find(".rq-close").onclick = () => dialog.close();
    dialog.addEventListener("keydown", event => { if (event.key === "Escape") event.stopPropagation(); });
    dialog.addEventListener("close", () => {
      dialog.remove();
      if (!document.getElementById("rateQuoteDialog") && previous?.isConnected) previous.focus({ preventScroll: true });
    });
    renderConditions();
    for (const item of rows?.length ? rows : [{ type: type || "20GP", quantity: 1 }]) addRow(item);
    refresh();
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
  }

  globalThis.SitcRateQuote = Object.freeze({ open, portPicker });
})();
