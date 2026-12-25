(() => {
  const generalTypes = ["20GP", "40GP", "40HC"];
  const sizeKeys = ["20", "40"];
  const bands = { none: "不超", height: "单超高", width: "单超宽", both: "双超" };
  const bandKeys = Object.keys(bands);
  const statuses = { fixed: "按价", on_request: "单票确认", refused: "停收" };
  const matchKeys = ["destination", "service", "via", "delivery", "commodity", "valid_from"];
  const clean = s => String(s || "").trim().toUpperCase();
  const money = value => value == null || value === "" ? "—" : Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 });
  const pair = prices => sizeKeys.map(key => money(prices?.[key])).join(" / ");
  const fixedPrices = rate => rate.of || { "20GP": rate.rate20, "40GP": rate.rate40, "40HC": rate.rate40 };
  const $ = id => document.getElementById(id);

  // Every edit is staged in a dialog. Only a validated submission changes the draft.
  function mount({ getDraft, esc, toast, saveDraft, publish, onChange }) {
    const engine = window.SitcRates;
    const form = $("ratesForm");
    const dialog = $("ratesEditor");
    const list = $("ratesList");
    const search = $("ratesSearch");
    const onlySet = $("ratesOnly");
    const status = (message, error = false) => {
      $("ratesStatus").textContent = message;
      $("ratesStatus").classList.toggle("r-error", error);
    };
    let section = "general";
    let ports = [], rows = [], current;
    const isSpecial = () => section === "special";
    let origin = "CNSHA", portMap = {};
    const port = key => portMap[key] || {};
    const name = key => port(key).zh || key;
    const code = key => port(key).code || key;
    function refresh() {
      const data = getDraft();
      data.schema_version = Math.max(3, Number(data.schema_version) || 0);
      data.base_rates ||= {};
      data.base_rate_periods ||= [];
      data.special_rate_periods ||= [];
      data.reefer_rate_periods ||= [];
      data.container_specs = { ...engine.defaultSpecs(), ...data.container_specs };
      data.special_weight_tiers = { ...engine.defaultTiers(), ...data.special_weight_tiers };
      portMap = engine.ratePorts(data, origin);
      const groups = origin === "CNSHA" ? data.destination_groups || [] : Object.keys(portMap).map(key => ({
        zh: portMap[key].area || key.slice(0, 2), ports: [key]
      }));
      ports = groups.flatMap(group => group.ports.map(destination => ({
        destination, region: group.zh, terms: [destination, group.zh, group.en, name(destination), code(destination), port(destination).en].join(" ")
      })));
      render();
    }

    function render() {
      const rates = section === "general" || isSpecial();
      search.closest(".rates-filter").hidden = !rates;
      $("ratesNew").textContent = isSpecial() ? "新增特种箱价" : "新增运价";
      document.querySelectorAll("[data-market]").forEach(button => {
        button.setAttribute("aria-pressed", button.dataset.market === section);
      });
      if (rates) renderRates();
      else if (section === "specs") renderSpecs();
      else renderTiers();
    }

    function records() {
      const data = getDraft();
      const periods = isSpecial() ? data.special_rate_periods : data.base_rate_periods;
      const all = ports.flatMap(p => {
        const found = periods.filter(r => engine.originCode(r) === origin && r.destination === p.destination)
          .sort((a, b) => (b.valid_from || "").localeCompare(a.valid_from || ""));
        const base = origin === "CNSHA" && !isSpecial() && data.base_rates[p.destination];
        if (base) found.push(base);
        if (!found.length) found.push(null);
        return found.map(rate => ({ ...p, rate, base: Boolean(base && base === rate) }));
      });
      const term = clean(search.value);
      return all.filter(({ rate, terms }) => (!onlySet.checked || rate) &&
        clean([terms, rate?.service, rate?.commodity, rate?.delivery].join(" ")).includes(term))
        .sort((a, b) => Number(Boolean(b.rate)) - Number(Boolean(a.rate)));
    }

    function renderRates() {
      rows = records();
      const special = isSpecial();
      const count = rows.filter(r => r.rate).length;
      $("ratesCount").textContent = `${new Set(rows.map(r => r.destination)).size} 个港口 · ${count} 条运价`;
      const columns = special ? Object.values(bands) : generalTypes;
      const heading = ["目的港", "适用条件 / ETD", ...columns, "LSS", "操作"];
      const header = heading.map((title, i) => {
        const unit = i >= 2 && i < heading.length - 1 ? (special || title === "LSS" ? "20′ / 40′" : "OF") : "";
        return `<th scope="col">${title}${unit && `<small>${unit}</small>`}</th>`;
      }).join("");
      const body = rows.map(({ destination, region, rate, base }, i) => {
        const r = rate || {};
        const shipping = [r.service, r.via === "direct" ? "直达" : r.via && `经${name(r.via)}`, r.delivery, r.commodity].filter(Boolean).join(" · ");
        const period = r.valid_from || r.valid_to ? `${r.valid_from || "不限"} 至 ${r.valid_to || "长期"}` : base ? "通用基价" : "不限日期";
        const stopped = [r.status, r.quote_mode].includes("refused");
        const mode = stopped ? "暂停接载" : [r.status, r.quote_mode].includes("on_request") ? "单票确认" : "";
        const relative = r.quote_mode === "relative";
        const details = [relative && `基港加价 · ${name(r.base_ref?.destination || r.base_ref)}`, special && r.weight_tier && `重量第${r.weight_tier}档`,
          r.includes, r.ft && `FT ${r.ft}`, r.remark].filter(Boolean).join(" · ");
        const box = fixedPrices(r);
        const doubtful = !special && !relative && box["20GP"] != null &&
          ["40GP", "40HC"].some(k => box[k] != null && Number(box[k]) < Number(box["20GP"]));
        const cell = (value, title) => `<td class="r-value" data-caption="${title}">${esc(value)}</td>`;
        const amounts = special ? bandKeys.map(k => {
          const state = r.band_status?.[k];
          return cell(state && state !== "fixed" ? statuses[state] : pair(r.bands?.[k]), bands[k]);
        }) : generalTypes.map(k => {
          const value = relative ? r.add?.[k] : fixedPrices(r)[k];
          return cell(`${relative && value != null ? "+" : ""}${money(value)}`, k);
        });
        const lss = r.lss_included ? "已含" : r.lss_source === "general_market" ? "同普箱" :
          r.lss && sizeKeys.some(k => r.lss[k] != null) ? pair(r.lss) : "待确认";
        return `<tr data-row="${i}">
          <td><strong>${esc(name(destination))}</strong><small>${esc(region)} · ${esc(code(destination))}</small></td>
          ${!rate ? `<td class="r-missing" colspan="${columns.length + 2}">未设置</td>` :
            `<td>${esc(shipping || "不限航线")}<small>${esc(period)}</small>${details ? `<small class="r-terms" title="${esc(details)}">${esc(details)}</small>` : ""}
              ${doubtful ? '<small class="r-warning">40 尺价低于 20GP，请核对</small>' : ""}</td>
             ${mode ? `<td class="r-warning" colspan="${columns.length}">${mode}</td>` : amounts.join("")}${cell(lss, "LSS")}`}
          <td><div class="r-ops">
            <button class="r-text" data-edit aria-label="${rate ? "编辑" : "设置"}${esc(name(destination))}运价">${rate ? "编辑" : "设置"}</button>
            ${rate ? '<button class="r-text" data-copy>新增价格期</button><button class="r-text" data-preview>试算</button>' : ""}
          </div></td>
        </tr>`;
      }).join("");
      list.innerHTML = `<div class="table-scroll"><table class="r-prices"><caption>${special ? "特种箱各档海运费和 LSS 均按 20 尺 / 40 尺排列" : "普箱海运费按箱型列示，LSS 按 20 尺 / 40 尺排列"}，单位 USD/箱。</caption>
        <thead><tr>${header}</tr></thead><tbody>${body}</tbody></table></div>
        ${!rows.length ? '<p class="r-empty">没有匹配的运价。可更换搜索条件或新增运价。</p>' : ""}`;
    }

    function renderSpecs() {
      const specs = getDraft().container_specs;
      const titles = ["箱型", "内长 × 内宽 × 内高（米）", "顶部开口（米）", "版本", "箱皮 kg", "最大货重 kg", "最大总重 kg", "操作"];
      const body = Object.entries(specs).map(([type, spec]) => {
        const versions = spec.variants ? Object.entries(spec.variants) : [["", spec]];
        return versions.map(([v, p], i) => `<tr>
          ${i ? "" : `<td rowspan="${versions.length}"><strong>${esc(type)}</strong></td>
          <td rowspan="${versions.length}">${esc([spec.inner.l, spec.inner.w, spec.inner.h].join(" × "))}</td>
          <td rowspan="${versions.length}">${spec.top_opening ? esc([spec.top_opening.l, spec.top_opening.w].join(" × ")) : "—"}</td>`}
          <td>${v === "old" ? "旧柜" : v === "new" ? "新柜" : "通用"}</td>
          <td>${p.tare_kg == null ? "待核实" : money(p.tare_kg)}</td><td>${money(p.payload_kg)}</td><td>${money(p.mgw_kg ?? spec.mgw_kg)}</td>
          ${i ? "" : `<td rowspan="${versions.length}"><button class="r-text" data-spec="${esc(type)}">编辑</button></td>`}
        </tr>`).join("");
      }).join("");
      list.innerHTML = `<p class="r-note">超限按箱内尺寸判定。开顶箱的顶部开口仅用于吊装提醒，箱皮与限重须按实际柜型核实。</p>
        <div class="table-scroll"><table><thead><tr>${titles.map(title => `<th>${title}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`;
    }

    function renderTiers() {
      const tiers = getDraft().special_weight_tiers;
      list.innerHTML = `<p class="r-note">仅框架箱 FR 收取重量附加。带皮总重等于区间端点或超出最高档时，需单票确认。</p>
        <div class="table-scroll"><table><thead><tr><th>重量档</th><th>带皮总重 G（kg）</th><th>20FR 加价（USD）</th><th>40FR 加价（USD）</th><th>操作</th></tr></thead>
        <tbody>${["1","2"].map(t => tiers[t].map((row, i) => `<tr>
          ${i ? "" : `<td rowspan="${tiers[t].length}"><strong>第${t}档</strong></td>`}
          <td>${money(row.min_exclusive_kg)} &lt; G &lt; ${money(row.max_exclusive_kg)}</td>
          <td>${money(row.add?.[20])}</td><td>${money(row.add?.[40])}</td>
          ${i ? "" : `<td rowspan="${tiers[t].length}"><button class="r-text" data-tier="${t}">编辑</button></td>`}
        </tr>`).join("")).join("")}</tbody></table></div>`;
    }

    const input = key => form.elements.namedItem(key);
    const value = key => input(key)?.value?.trim() || "";
    const numeric = key => value(key) === "" ? null : Number(value(key));
    const readNumbers = (keys, prefix) => Object.fromEntries(keys.map(key => [key, numeric(prefix + key)]));

    function field(key, label, val, { type = "text", hint = "", placeholder = "", req = false, min = 0, step = 0.01, portSearch = false } = {}) {
      const id = "r-" + key;
      const combo = portSearch ? `role="combobox" aria-expanded="false" aria-controls="${id}-options" aria-autocomplete="list" data-port="${esc(val)}"` : "";
      const shown = portSearch && val ? name(val) : val;
      return `<div class="r-field">
        <label for="${id}">${esc(label)}${req ? '<span class="r-required" aria-hidden="true"> *</span>' : ""}</label>
        <input id="${id}" name="${key}" type="${type}" value="${esc(shown)}" placeholder="${esc(placeholder)}"
          ${combo} ${req ? "required" : ""} ${type === "number" ? `min="${min}" step="${step}" inputmode="decimal"` : ""}
          aria-describedby="${id}-error${hint ? " " + id + "-help" : ""}">
        ${portSearch ? `<ul id="${id}-options" role="listbox" hidden></ul>` : ""}
        <span id="${id}-error" class="r-error" role="alert"></span>
        ${hint ? `<small id="${id}-help">${esc(hint)}</small>` : ""}
      </div>`;
    }
    const amount = (key, label, val, opts) => field(key, label, val, { type: "number", ...opts });
    const portField = (key, label, val) => field(key, label, val, { req: true, portSearch: true, placeholder: "输入港名或代码" });
    function radios(key, title, options, selected) {
      return `<fieldset class="r-checks"><legend>${title}</legend>${Object.entries(options).map(([v, label]) =>
        `<label><input type="radio" name="${key}" value="${v}"${v === String(selected) ? " checked" : ""}>${label}</label>`).join("")}</fieldset>`;
    }

    function scopeFields(rate) {
      const via = !rate.via ? "" : rate.via === "direct" ? "direct" : "transit";
      const extras = Boolean(via || rate.delivery || rate.commodity);
      return `<div class="r-grid">
        ${portField("destination", "目的港", current.destination)}
        ${field("service", "航线", rate.service, { placeholder: "留空不限，如 KCM" })}
        ${field("valid_from", "生效日（ETD）", rate.valid_from, { type: "date" })}
        ${field("valid_to", "截止日（ETD）", rate.valid_to, { type: "date" })}
      </div>
      <details ${extras ? "open" : ""}>
        <summary>运输路径、交付方式和货类</summary>
        <div class="r-grid">
          ${radios("route", "运输路径", { "": "不限", direct: "直达", transit: "中转" }, via)}
          <div data-show="transit">${portField("via", "中转港", via === "transit" ? rate.via : "")}</div>
          ${radios("delivery", "交付方式", { "": "不限", "CY-CY": "CY-CY", "CY-DOOR": "CY-DOOR" }, rate.delivery || "")}
          ${field("commodity", "货类", rate.commodity, { placeholder: "留空不限，如非纺" })}
        </div>
      </details>`;
    }

    function generalFields(rate) {
      const ref = typeof rate.base_ref === "string" ? { destination: rate.base_ref } : rate.base_ref;
      const prices = rate.quote_mode === "relative" ? rate.add : fixedPrices(rate);
      const mode = rate.quote_mode;
      return `<div class="r-block">
        ${radios("quote_mode", "计价方式", { fixed: "固定价", relative: "基港加价", on_request: "单票确认" },
          ["on_request","relative"].includes(mode) ? mode : "fixed")}
        <div class="r-grid" data-show="relative">${portField("base", "基港", ref?.destination)}
          ${field("baseService", "基港航线", ref?.service, { placeholder: "填写适用航线代码" })}</div>
        <div data-show="priced">
          ${field("quick", "快速填写 OF", "", { placeholder: "$1165/$2330/$2330  LSS $165/330", hint: "可粘贴两段或三段价格及 LSS，失焦后自动拆分。也可直接填写下方金额。" })}
          <div class="r-grid r-three">${generalTypes.map(t => amount(t, t, prices?.[t])).join("")}</div>
        </div>
      </div>`;
    }

    function specialFields(rate) {
      const overrides = rate.price_band_override?.FR;
      return `<div class="r-block">
        <div class="r-grid">
          ${radios("tier", "框架箱重量附加", { 1: "第一档", 2: "第二档" }, rate.weight_tier || 1)}
          ${radios("family", "适用箱型", { both: "FR 和 OT", FR: "仅 FR", OT: "仅 OT" }, rate.applies_to?.length === 1 ? rate.applies_to[0] : "both")}
        </div>
        <small>按整箱海运费录入，OT 仅适用不超和单超高。未报价的尺寸可留空。</small>
        ${bandKeys.map(k => `<div class="r-band">
          <strong>${bands[k]}</strong>
          <div class="r-grid">
            ${sizeKeys.map(s => amount(k+s, `${s} 尺`, rate.bands?.[k]?.[s])).join("")}
          </div>
          ${radios(k+"State", "接载", statuses, rate.band_status?.[k] || "fixed")}
        </div>`).join("")}
        <details ${Object.keys(rate.band_services || {}).length || overrides || rate.max_gross_kg ? "open" : ""}>
          <summary>分档航线和港口限制</summary>
          <div class="r-grid">${bandKeys.map(k => field(k+"Lines", bands[k]+"适用航线", rate.band_services?.[k], { placeholder: "不限，多条用逗号分隔" })).join("")}
            ${amount("maxGross", "港口总重上限（kg）", rate.max_gross_kg, { min: 1, step: 1 })}
          </div>
          <label class="r-flag"><input type="checkbox" name="override" ${overrides?.none === "width" && overrides?.height === "width" ? "checked" : ""}>FR 不超和单超高按单超宽价计算</label>
        </details>
      </div>`;
    }

    function lssFields(rate) {
      const mode = rate.lss_included === true ? "included" : rate.lss_source === "general_market" ? "market" :
        rate.lss_included === false || rate.lss ? "extra" : "pending";
      const modes = { extra: "另收", included: "已含", pending: "待确认" };
      if (isSpecial()) modes.market = "引用普箱";
      return `<div class="r-block">
        ${radios("lssMode", "低硫附加费 LSS", modes, mode)}
        <div data-show="lss" class="r-grid r-quick">
          ${field("quickLss", "快速填写 LSS", "", { placeholder: "$165/330" })}
          ${amount("lss20", "20 尺", rate.lss?.[20])}
          ${amount("lss40", "40 尺", rate.lss?.[40])}
        </div>
        <small data-show="shared">40GP 和 40HC 共用 40 尺 LSS。另收金额留空时仅展示已知海运费。</small>
        <small data-show="market">按同港、同航线和开船日取普箱市场价的 LSS，请先核实适用范围。</small>
      </div>`;
    }

    function priceForm(rate) {
      const stopped = rate.status === "refused" || rate.quote_mode === "refused";
      return `${scopeFields(rate)}${isSpecial() ? specialFields(rate) : generalFields(rate)}
        ${lssFields(rate)}
        <div class="r-grid">${field("includes", "其他附加费及包含项", rate.includes)}
          ${field("ft", "免箱期 FT", rate.ft)}</div>
        ${field("remark", "报价备注", rate.remark, { placeholder: "填写超重费、轻货优惠或其他限制" })}
        ${radios("acceptance", "接载要求", { normal: "按运价执行", on_request: "单票核对接载", refused: "暂停接载" },
          stopped ? "refused" : rate.status === "on_request" ? "on_request" : "normal")}
        ${rate.source ? `<small>来源　${esc(rate.source)}</small>` : ""}`;
    }

    function specForm(spec) {
      const len = (key, label, val) => amount(key, label, val, { min: 0.001, step: 0.001, req: true });
      const kg = (key, label, val, req = true) => amount(key, label, val, { min: 1, step: 1, req });
      const weight = (v, item) => `<div class="r-grid">
        ${kg(v+"Tare", "箱皮（kg）", item.tare_kg, false)}
        ${kg(v+"Payload", "最大货重（kg）", item.payload_kg)}
      </div>`;
      return `<div class="r-grid r-three">${len("l", "内长（米）", spec.inner.l)}${len("w", "内宽（米）", spec.inner.w)}${len("h", "内高（米）", spec.inner.h)}</div>
        ${spec.top_opening ? `<div class="r-grid">${len("topL", "顶部开口长（米）", spec.top_opening.l)}${len("topW", "顶部开口宽（米）", spec.top_opening.w)}</div>` : ""}
        ${kg("mgw", "最大总重（kg）", spec.mgw_kg)}
        <small>箱皮（选填）未核实可留空。总重为单箱货重加箱皮。</small>
        ${spec.variants ? Object.entries(spec.variants).map(([v,p]) => `<div class="r-block"><strong>${v === "old" ? "旧柜" : "新柜"}</strong>${weight(v,p)}</div>`).join("") : weight("",spec)}`;
    }

    function tierForm(tiers) {
      return `<small>重量单位 kg，两个端点均不包含。加价单位 USD/箱。</small>${tiers.map((row,i) =>
        `<div class="r-block"><strong>区间 ${i + 1}</strong><div class="r-grid">
        ${amount("min"+i,"带皮总重下限",row.min_exclusive_kg,{ req:true, step:1 })}
        ${amount("max"+i,"带皮总重上限",row.max_exclusive_kg,{ req:true, step:1, min:1 })}
        ${sizeKeys.map(k => amount(k+"add"+i,k+"FR 加价",row.add[k],{ req:true })).join("")}
        </div></div>`).join("")}`;
    }

    function edit(record, copy = false) {
      current = { ...record, copy };
      const special = isSpecial();
      let title, content;
      if (record.type) {
        title = record.type + " 箱型尺寸";
        content = specForm(getDraft().container_specs[record.type]);
      } else if (record.tier) {
        title = "重量附加 · 第" + record.tier + "档";
        content = tierForm(getDraft().special_weight_tiers[record.tier]);
      } else {
        const rate = record.rate || {};
        title = copy ? "新增价格期" : (record.rate ? "编辑" : "新增") + (special ? "特种箱价" : "普箱运价");
        title += " · " + engine.originPorts[origin].zh + "起运";
        content = priceForm(copy ? { ...rate, valid_from: engine.chinaDay(), valid_to: null, source: "" } : rate);
      }
      form.innerHTML = `<div class="r-top"><div><h2 id="ratesEditorTitle">${esc(title)}</h2>
        ${record.type || record.tier ? "" : '<small>金额单位 USD/箱，日期留空表示不限。</small>'}</div>
        <button type="button" class="r-text" data-dismiss aria-label="关闭编辑">×</button></div>
        <div class="r-body">${content}</div>
        <div class="r-bottom">
          ${!copy && record.rate ? '<button type="button" data-remove class="r-text">删除运价</button>' : ""}
          <button type="button" data-dismiss class="secondary">取消</button>
          <button type="submit" class="primary">应用到草稿</button>
        </div>`;
      sync();
      const options = ports.map(({ destination:key, terms }) => ({
        key, label:name(key), search:terms
      }));
      form.querySelectorAll("[data-port]").forEach(el => {
        window.SitcRateQuote.portPicker(el, $(el.id + "-options"), options, key => {
          el.dataset.port = key;
          if (key) error(el, "");
        }, "未找到港口");
      });
      dialog.showModal();
      form.querySelector(".r-body").scrollTop = 0;
      const focus = record.destination ? input("service") : form.querySelector('.r-body input:not([type="radio"])');
      focus?.focus({ preventScroll: true });
    }

    function sync() {
      if (!input("destination")) return;
      const mode = value("quote_mode"), lss = value("lssMode");
      const visible = {
        relative: mode === "relative", priced: mode !== "on_request", transit: value("route") === "transit",
        lss: ["extra","pending"].includes(lss), shared: ["extra","pending"].includes(lss), market: lss === "market"
      };
      form.querySelectorAll("[data-show]").forEach(group => {
        group.hidden = !visible[group.dataset.show];
        group.querySelectorAll("input").forEach(el => { el.disabled = group.hidden; });
      });
      if (input("quick")) {
        const title = form.querySelector('label[for="r-quick"]');
        title.textContent = mode === "relative" ? "快速填写加价" : "快速填写 OF";
      }
    }

    const error = (el, message) => {
      el.setAttribute("aria-invalid", String(Boolean(message)));
      $(el.id + "-error").textContent = message;
      return !message;
    };

    function findPort(text) {
      const term = clean(text);
      if (!term) return "";
      const exact = ports.find(({destination:k}) =>
        [name(k), code(k), port(k).en, k].some(label => clean(label) === term));
      if (exact) return exact.destination;
      const partial = ports.filter(p => clean(p.terms).includes(term));
      return partial.length === 1 ? partial[0].destination : "";
    }

    function quickFill(el) {
      const raw = el.value.trim();
      const isLss = el.name === "quickLss";
      const [of, surcharge] = raw.split(/\s*LSS\s*[:：]?\s*/i);
      const parsed = isLss ? engine.parseLssText(raw) : engine.parseRateText(of);
      if (!parsed) return error(el, isLss ? "按 20 尺 / 40 尺填写，如 $165/330。" : "请填写两段或三段运价，如 $1165/$2330/$2330。");
      if (isLss || surcharge != null) {
        const amounts = isLss ? parsed : engine.parseLssText(surcharge);
        if (!amounts) return error(el, "请检查 LSS，按 20 尺 / 40 尺填写，如 LSS $165/330。");
        input("lssMode").value = "extra";
        for (const s of sizeKeys) input("lss"+s).value = amounts[s];
      }
      if (!isLss) {
        if (parsed.base_label) {
          const base = findPort(parsed.base_label);
          input("base").dataset.port = base;
          input("base").value = base ? name(base) : parsed.base_label;
          input("baseService").value = "";
        }
        if (parsed.quote_mode !== "fixed" || value("quote_mode") !== "relative") input("quote_mode").value = parsed.quote_mode;
        if (parsed.of || parsed.add) {
          for (const k of generalTypes) {
            input(k).value = (parsed.of || parsed.add)[k];
            error(input(k),"");
          }
        }
      }
      el.value = "";
      sync();
      return error(el, "");
    }

    function validate(el) {
      if (!el || el.disabled || !el.id) return true;
      const raw = el.value.trim();
      let issue = "";
      if (el.validity.badInput || el.validity.rangeUnderflow || el.validity.stepMismatch) {
        issue = el.type === "date" ? "请输入完整日期。" :
          el.step === "1" ? `请输入不小于 ${el.min} 的整数。` :
          el.step === "0.001" ? "请输入正数，最多三位小数。" : "请输入非负金额，最多两位小数。";
      } else if (!raw && el.required) issue = "请填写此项。";
      else if (el.dataset.port !== undefined && raw && !el.dataset.port) {
        const key = findPort(raw);
        if (key) {
          el.dataset.port = key;
          el.value = name(key);
        }
        else issue = "请从候选列表选择港口。";
      } else if (raw && ["quick","quickLss"].includes(el.name)) return quickFill(el);
      else if (el.name === "valid_to" && raw && raw < value("valid_from")) issue = "截止日须等于或晚于生效日。";
      else if (el.name === "base" && el.dataset.port && el.dataset.port === input("destination").dataset.port) issue = "请选择与目的港不同的基港。";
      return error(el, issue);
    }

    function readRate() {
      const original = current.rate || {};
      const rate = {
        ...original, origin_code:origin, destination:input("destination").dataset.port,
        valid_from:value("valid_from") || null, valid_to:value("valid_to") || null,
        service:value("service"), delivery:value("delivery"), commodity:value("commodity"),
        via:value("route") === "transit" ? input("via").dataset.port : value("route"),
        includes:value("includes"), ft:value("ft"), remark:value("remark")
      };
      if (current.copy) delete rate.source;
      if (value("acceptance") === "normal") delete rate.status;
      else rate.status = value("acceptance");
      const lss = value("lssMode");
      rate.lss_included = lss === "pending" ? null : lss === "included";
      rate.lss = lss === "extra" ? readNumbers(sizeKeys,"lss") : null;
      if (lss === "market") rate.lss_source = "general_market";
      else delete rate.lss_source;
      if (!isSpecial()) {
        const mode = value("quote_mode");
        const prices = readNumbers(generalTypes, "");
        if (!rate.status && mode !== "on_request" && Object.values(prices).every(v => v == null)) {
          return error(input("20GP"), "请至少填一档价格，或选择单票确认。");
        }
        rate.quote_mode = mode;
        rate.of = mode === "fixed" ? prices : null;
        rate.rate20 = rate.of?.["20GP"] ?? null;
        rate.rate40 = rate.of?.["40HC"] ?? null;
        rate.add = mode === "relative" ? prices : null;
        const ref = typeof original.base_ref === "object" ? original.base_ref : null;
        rate.base_ref = mode === "relative" ? { ...ref, destination:input("base").dataset.port, service:value("baseService") } : null;
      } else {
        rate.applies_to = value("family") === "both" ? ["FR","OT"] : [value("family")];
        rate.weight_tier = Number(value("tier"));
        rate.bands = {};
        rate.band_status = {};
        rate.band_services = {};
        for (const k of bandKeys) {
          rate.bands[k] = readNumbers(sizeKeys,k);
          const state = value(k+"State");
          if (state !== "fixed") rate.band_status[k] = state;
          const lines = value(k+"Lines").split(/[,，]/).map(s => s.trim()).filter(Boolean);
          if (lines.length) rate.band_services[k] = lines;
        }
        if (!rate.status && !Object.keys(rate.band_status).length &&
            Object.values(rate.bands).every(p => p[20] == null && p[40] == null)) {
          return error(input("none20"), "请至少填写一档价格或设置接载状态。");
        }
        rate.max_gross_kg = numeric("maxGross");
        const override = structuredClone(original.price_band_override || {});
        if (input("override").checked) override.FR = { ...override.FR, none:"width", height:"width" };
        else if (override.FR?.none === "width" && override.FR?.height === "width") {
          delete override.FR.none;
          delete override.FR.height;
        }
        rate.price_band_override = override;
      }
      return rate;
    }

    function storeRate() {
      const rate = readRate();
      if (!rate) return;
      const data = getDraft();
      const periods = isSpecial() ? data.special_rate_periods : data.base_rate_periods;
      const base = origin === "CNSHA" && !isSpecial() && !rate.valid_to && !matchKeys.slice(1).some(key => rate[key]);
      const conflict = existing => engine.originCode(existing) === origin && (current.copy || current.rate !== existing) &&
        matchKeys.every(k => SitcRates.normalizeCondition(k, existing[k]) === SitcRates.normalizeCondition(k, rate[k])) &&
        (!isSpecial() || rate.applies_to.some(f => (existing.applies_to || ["FR","OT"]).includes(f)));
      const oldBase = data.base_rates[rate.destination];
      if ((base && oldBase && (current.copy || oldBase !== current.rate)) || periods.some(conflict)) {
        return error(input("valid_from"), "该条件下已有同日起价。请更改生效日，或编辑原运价。");
      }
      if (current.rate && !current.copy) removeRate();
      if (base) data.base_rates[rate.destination] = rate;
      else periods.push(rate);
      return true;
    }
    function removeRate() {
      const data = getDraft();
      if (current.base) delete data.base_rates[current.destination];
      else {
        const periods = isSpecial() ? data.special_rate_periods : data.base_rate_periods;
        const index = periods.indexOf(current.rate);
        if (index !== -1) periods.splice(index,1);
      }
    }

    function storeSpec() {
      const spec = getDraft().container_specs[current.type];
      const weights = prefix => ({ tare_kg:numeric(prefix+"Tare"), payload_kg:numeric(prefix+"Payload") });
      spec.inner = readNumbers(["l","w","h"], "");
      spec.mgw_kg = numeric("mgw");
      if (spec.top_opening) spec.top_opening = { l:numeric("topL"), w:numeric("topW") };
      if (spec.variants) {
        for (const [key,p] of Object.entries(spec.variants)) Object.assign(p,weights(key));
      } else Object.assign(spec,weights(""));
      return true;
    }
    function storeTiers() {
      const all = getDraft().special_weight_tiers;
      const tiers = all[current.tier].map((_,i) => ({
        min_exclusive_kg:numeric("min"+i), max_exclusive_kg:numeric("max"+i),
        add:{ 20:numeric("20add"+i), 40:numeric("40add"+i) }
      }));
      for (const [i,row] of tiers.entries()) {
        if (row.min_exclusive_kg >= row.max_exclusive_kg) return error(input("max"+i),"上限须大于下限。");
        if (i && row.min_exclusive_kg < tiers[i-1].max_exclusive_kg) return error(input("min"+i),"下限不能与上一区间重叠。");
      }
      all[current.tier] = tiers;
      return true;
    }

    function complete() {
      dialog.close();
      onChange();
      render();
      toast("运价草稿已更新，请保存或发布。");
    }
    form.addEventListener("submit", event => {
      event.preventDefault();
      const valid = Array.from(form.querySelectorAll("input[id]")).map(validate).every(Boolean);
      if (valid && (current.type ? storeSpec() : current.tier ? storeTiers() : storeRate())) return complete();
      const invalid = form.querySelector('input[aria-invalid="true"]:not(:disabled)');
      if (invalid?.closest("details")) invalid.closest("details").open = true;
      invalid?.focus();
    });
    form.addEventListener("focusout", event => {
      const el = event.target;
      if (el.matches("input[id]")) validate(el);
    });
    form.addEventListener("change", event => {
      const el = event.target;
      if (el.type !== "radio") return;
      if (el.name === "lssMode" && value("lssMode") === "pending") {
        input("quickLss").value = input("lss20").value = input("lss40").value = "";
      }
      sync();
    });
    form.addEventListener("input", event => {
      const el = event.target;
      if (["lss20","lss40"].includes(el.name)) input("lssMode").value = "extra";
      if (el.getAttribute("aria-invalid") === "true") error(el,"");
    });
    form.addEventListener("click", event => {
      if (event.target.matches("[data-dismiss]")) dialog.close();
      if (event.target.matches("[data-remove]") && confirm("从草稿中删除此条运价？发布后前台将不再使用此价格。")) {
        removeRate();
        complete();
      }
    });

    function preview(row) {
      const r = row?.rate || {};
      const date = engine.chinaDay();
      window.SitcRateQuote.open({
        dataset: getDraft(), allowRouteEdit:true, preview:true,
        type:section === "general" ? "20GP" : r.applies_to?.length === 1 && r.applies_to[0] === "OT" ? "20OT" : "20FR",
        context: {
          origin_code:origin, destination:row?.destination || "", service:r.service, via:r.via, delivery:r.delivery, commodity:r.commodity,
          lang:"zh", etd:r.valid_from > date ? r.valid_from : r.valid_to && r.valid_to < date ? r.valid_to : date
        }
      });
    }
    list.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (!button) return;
      const row = rows[button.closest("[data-row]")?.dataset.row];
      if (button.dataset.spec) edit({ type:button.dataset.spec });
      else if (button.dataset.tier) edit({ tier:button.dataset.tier });
      else if (button.hasAttribute("data-preview")) preview(row);
      else if (row) edit(row,button.hasAttribute("data-copy"));
    });
    document.querySelectorAll("[data-market]").forEach(button => {
      button.onclick = () => {
        section = button.dataset.market;
        render();
      };
    });
    $("ratesOrigin").addEventListener("change", event => {
      origin = event.target.value;
      search.value = "";
      refresh();
    });
    search.addEventListener("input",renderRates);
    onlySet.onchange = renderRates;
    $("ratesNew").onclick = () => edit({ destination:findPort(search.value) });
    $("ratesPreview").onclick = () => preview(rows.find(row => row.rate) || rows[0]);
    $("ratesSave").onclick = saveDraft;
    $("ratesPublish").onclick = publish;
    return { refresh, status };
  }

  window.SitcAdminRates = { mount };
})();
