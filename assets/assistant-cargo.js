(() => {
  "use strict";
  const { node, button, field, t } = globalThis.SitcReviewFields;
  const numberKind = key => {
    if (key === "quantity") return "integer";
    if (/^over[A-Z]/.test(key)) return "offset";
    if (["length", "width", "height", "grossWeight", "netWeight", "totalWeight", "cargoWeight", "size"].includes(key)) return "positive";
    if (["temperature", "maxTemperature", "minTemperature"].includes(key)) return "temperature";
    if (["flashPoint", "reeferTemperature", "sadt", "sapt", "maxStorageTemperature"].includes(key)) return "temperature";
  };
  const prefixFor = (name, index) => name === "reefer" ? (index ? "cargo.extraReefers." + (index - 1) : "cargo.reefer")
    : "cargo." + name + "." + index;
  const helpFor = key => ({
    ventilation: t("请使用 %、CBM/H 或 CLOSED。", "Use %, CBM/H or CLOSED."),
    temperature: t("请核对温度单位，最多两位小数。", "Check the unit. Up to two decimal places."),
    containerNo: t("填写完整箱号。", "Enter the full container number."),
    unNo: t("请输入四位 UN 号。", "Enter the four-digit UN number."),
    casNo: t("按原件填写三段数字和连接符。", "Include all three parts and hyphens."),
  })[key];
  function mount(host, data, catalog, region, onChange) {
    if (!catalog?.groups || !data?.groups) return null;
    const main = node("section", "official-review-section");
    main.append(node("h4", "", t("货物属性与附加资料", "Cargo and additional details")));
    const named = (...labels) => ({ label: t(...labels), labels });
    const type = field({ path: "cargo.type", ...named("货物属性", "Cargo category"), value: data.type, required: true, options: catalog.choices["cargo.type"] });
    const mode = field({ path: "cargo.reeferMode", ...named("冷柜运行方式", "Reefer mode"), value: data.reeferMode,
      required: true, options: catalog.choices["cargo.reeferMode"] });
    const box = node("fieldset", "assistant-cargo-toggles");
    box.append(node("legend", "", t("附加资料，可多选", "Additional details, select all that apply")));
    const toggles = node("div", "assistant-radios");
    box.append(toggles);
    main.append(type.wrap, mode.wrap, box);
    host.append(main);
    const sections = new Map();
    const active = key => sections.get(key)?.toggle.checked;
    const requiredFor = (name, key, definition, data) => definition.required.includes(key) ||
      (name === "soc" && ((key === "contactPerson" && region === "TH") || (key === "fullEmptyType" && data.direction === "1"))) ||
      (name === "dg" && active("reefer") && catalog.dgTemperatureKeys.includes(key));
    function values(group) {
      return [...group.rows.children].map(row => Object.fromEntries([...row.querySelectorAll("[data-cargo-key]")]
        .map(control => [control.dataset.cargoKey, control.value])));
    }
    function renderRows(group, input) {
      const { name, title, definition, rows, add } = group;
      rows.replaceChildren();
      const next = input.length ? input : [{}];
      add.disabled = next.length >= 50;
      next.forEach((item, index) => {
        const row = node("fieldset", "assistant-cargo-row");
        const prefix = prefixFor(name, index);
        row.dataset.sectionPath = prefix;
        row.append(node("legend", "", title + " · " + (index + 1)));
        const grid = node("div", "official-booking-fields");
        const fields = {};
        for (const [key, labels] of Object.entries(definition.fields)) {
          const path = prefix + "." + key;
          const choices = catalog.choices[path.replace(/\.\d+\./g, ".*.")] ||
            (name === "reefer" ? catalog.choices["cargo.reefer." + key] : undefined) ||
            (["equipmentType", "containerType"].includes(key) ? catalog.choices["containers.*.type"] : undefined);
          const { control, wrap } = fields[key] = field({ path, ...named(...labels), value: item[key], options: choices,
            kind: numberKind(key), required: requiredFor(name, key, definition, item), help: helpFor(key) });
          control.dataset.cargoKey = key;
          grid.append(wrap);
          if (name === "soc" && key === "direction") wrap.addEventListener("change", () => {
            renderRows(group, values(group));
            group.rows.children[index]?.querySelector("[data-cargo-key=fullEmptyType]")?.focus();
          });
        }
        if (name === "dg" && fields.temperatureControlled) {
          function refreshClass() {
            const cls = region === "TH" && globalThis.SitcThaiDG.normalizeClass(fields.imoClass.control.value);
            const temperature = fields.temperatureControlled;
            temperature.wrap.hidden = cls !== "4.1" && !temperature.control.value;
            temperature.setRequired(cls === "4.1");
            fields.flashPoint.setRequired(cls === "3");
            fields.flashPointUnit.setRequired(cls === "3" && !globalThis.SitcThaiDG.readFlashPoint(fields.flashPoint.control.value)?.unit);
          }
          fields.imoClass.control.addEventListener("input", refreshClass);
          fields.flashPoint.control.addEventListener("input", refreshClass);
          refreshClass();
        }
        row.append(grid);
        if (next.length > 1) {
          const remove = button(t("移除此行", "Remove row"), () => {
            const items = values(group);
            items.splice(index, 1);
            renderRows(group, items);
            onChange();
          });
          remove.setAttribute("aria-label", t("移除", "Remove ") + title + " " + (index + 1));
          row.append(remove);
        }
        rows.append(row);
      });
      group.summary.textContent = title + " (" + next.length + ")";
    }
    for (const [name, definition] of Object.entries(catalog.groups)) {
      const title = t(...definition.name);
      const toggle = node("input");
      toggle.type = "checkbox";
      toggle.checked = Boolean(data.groups[name]?.enabled);
      const label = node("label");
      label.append(toggle, node("span", "", title));
      toggles.append(label);
      const details = node("details", "assistant-cargo-section");
      const summary = node("summary", "", title);
      details.setAttribute("data-cargo-group", name);
      const rows = node("div", "assistant-cargo-rows");
      const add = button(t("添加一行", "Add row"), () => {
        renderRows(group, [...values(group), {}]);
        const first = rows.lastElementChild.querySelector("[data-cargo-key]");
        globalThis.SitcReviewFields.focus(first);
        onChange();
      });
      const group = { name, title, definition, toggle, details, summary, rows, add };
      sections.set(name, group);
      details.append(summary, rows, add);
      main.append(details);
      toggle.addEventListener("change", () => sync(name));
    }
    function sync(changed) {
      const category = type.control.value.toLowerCase();
      const nor = category === "reefer" && mode.control.value === "NOR";
      mode.wrap.hidden = category !== "reefer";
      for (const [name, group] of sections) {
        const { toggle, details } = group;
        const primary = name === category;
        toggle.disabled = primary;
        if (primary) toggle.checked = !nor;
        const show = toggle.checked;
        if (show && (!group.rows.childElementCount || (name === "dg" && changed))) {
          renderRows(group, group.rows.childElementCount ? values(group) : data.groups[name]?.rows || []);
        }
        if (show && (details.hidden || !changed && name === category)) details.open = true;
        details.hidden = !show;
      }
      if (changed) onChange();
    }
    let prior = type.control.value.toLowerCase();
    type.wrap.addEventListener("change", () => {
      const group = sections.get(prior);
      if (group && !values(group).some(row => Object.values(row).some(Boolean))) group.toggle.checked = false;
      prior = type.control.value.toLowerCase();
      sync("type");
    });
    mode.wrap.addEventListener("change", () => sync("mode"));
    sync();
    return {
      active,
      value() {
        return { type: type.control.value, reeferMode: mode.wrap.hidden ? "OPERATING" : mode.control.value,
          groups: Object.fromEntries([...sections].map(([name, group]) => [name, { enabled: group.toggle.checked,
            rows: group.rows.childElementCount ? values(group) : data.groups[name]?.rows || [] }])) };
      },
    };
  }
  globalThis.SitcReviewCargo = { mount };
})();
