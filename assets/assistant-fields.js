(() => {
  "use strict";
  const en = () => document.documentElement.lang.startsWith("en");
  const t = (zh, english) => en() ? english : zh;
  const english = { 普货: "Dry", 冷柜: "Reefer", 危险品: "Dangerous goods", 特种箱: "Special equipment", 运行制冷: "Operating",
    冻代干: "Non-operating", 预付: "Prepaid", 到付: "Collect", 是: "Yes", 否: "No", 单程: "One way", 双程: "Round trip",
    单杠: "Single bar", 双杠: "Double bar", 普通: "General", 半危: "Semi-hazardous", 全危: "Hazardous", 正本提单: "Original B/L",
    摄氏度: "Celsius", 华氏度: "Fahrenheit" };
  const normalize = value => String(value ?? "").normalize("NFKC").trim().toUpperCase();
  const node = (tag, cls = "", text = "") => {
    const element = document.createElement(tag);
    element.className = cls;
    element.textContent = text;
    return element;
  };
  function button(label, action) {
    const el = node("button", "official-booking-secondary", label);
    el.type = "button";
    el.onclick = action;
    return el;
  }
  function labelFor(option) {
    const name = en() ? english[option.label] || option.label : option.localName || option.label;
    return !name || name === option.value || /^\d+$/.test(option.value) ? name || option.value : name + " · " + option.value;
  }
  function picker(control, options, label) {
    const box = node("div", "assistant-picker");
    const list = node("ul", "assistant-picker-list");
    const toggle = button("", () => {
      const open = list.hidden;
      control.focus();
      if (open) show(""); else close();
    });
    toggle.className = "assistant-picker-toggle";
    toggle.setAttribute("aria-label", t("选择", "Choose ") + label);
    toggle.onmousedown = event => event.preventDefault();
    list.id = control.id + "-options";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", label);
    list.hidden = true;
    control.setAttribute("role", "combobox");
    control.setAttribute("aria-autocomplete", "list");
    for (const item of [control, toggle]) {
      item.setAttribute("aria-controls", list.id);
      item.setAttribute("aria-expanded", "false");
    }
    box.append(control, toggle, list);
    const entries = options.map(option => {
      const label = labelFor(option);
      const keywords = [label, option.value, option.label, option.localName, ...(option.aliases || [])].filter(Boolean);
      return { option, label, keywords };
    });
    let active = -1, items = [];
    function close() {
      list.hidden = true;
      active = -1;
      for (const element of [control, toggle]) element.setAttribute("aria-expanded", "false");
      control.removeAttribute("aria-activedescendant");
    }
    function show(query) {
      const needle = normalize(query);
      items = entries.filter(entry => entry.keywords.some(value => normalize(value).includes(needle)));
      if (!items.length) { close(); return; }
      active = -1;
      control.removeAttribute("aria-activedescendant");
      list.replaceChildren(...items.map(({ label, keywords, option }, index) => {
        const li = node("li");
        li.id = list.id + "-" + index;
        li.dataset.choice = String(index);
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", String(normalize(control.value) === normalize(option.value)));
        const matched = keywords.find(value => normalize(value).includes(needle));
        const line = matched && matched !== label && !normalize(label).includes(needle) ? label + " · " + matched : label;
        const offset = normalize(line).indexOf(needle);
        if (needle && offset >= 0) li.append(line.slice(0, offset), node("mark", "", line.slice(offset, offset + needle.length)), line.slice(offset + needle.length));
        else li.textContent = line;
        return li;
      }));
      list.hidden = false;
      for (const element of [control, toggle]) element.setAttribute("aria-expanded", "true");
      const rect = box.getBoundingClientRect();
      list.classList.toggle("above", rect.bottom + 235 > innerHeight - 90 && rect.top > 265);
    }
    function choose(index) {
      if (!items[index]) return;
      control.value = items[index].option.value;
      control.focus();
      control.dispatchEvent(new Event("input", { bubbles: true }));
      close();
    }
    list.onmousedown = event => event.preventDefault();
    list.onclick = event => {
      const item = event.target.closest("[data-choice]");
      if (item) choose(Number(item.dataset.choice));
    };
    control.addEventListener("input", () => show(control.value));
    box.addEventListener("focusout", event => { if (!box.contains(event.relatedTarget)) close(); });
    box.addEventListener("keydown", event => {
      if (event.isComposing) return;
      if (event.key === "Escape" && !list.hidden) {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (["ArrowDown", "ArrowUp"].includes(event.key)) {
        event.preventDefault();
        if (list.hidden) show(control.value);
        if (!items.length) return;
        const direction = event.key === "ArrowDown" ? 1 : -1;
        active = active < 0 ? direction === 1 ? 0 : items.length - 1 : (active + direction + items.length) % items.length;
        Array.from(list.children).forEach((li, index) => li.setAttribute("aria-selected", String(active === index)));
        control.setAttribute("aria-activedescendant", list.children[active].id);
        list.children[active].scrollIntoView({ block: "nearest" });
      } else if (event.key === "Enter" && !list.hidden) {
        event.preventDefault();
        if (active >= 0 || items.length === 1) choose(Math.max(0, active));
      }
    });
    return box;
  }

  // The same control factory is used for header, container and optional cargo rows.
  // labels holds its name in Chinese and English, for a list that goes to a customer in either language.
  function field({ path, id, label, labels = [label, label], value = "", required, options = [], max = 2000, rows = 0, kind, help = "" }) {
    const current = String(value ?? "");
    const radio = options.length > 0 && options.length < 5;
    const select = options.length >= 5 && options.length < 14;
    const wrap = node(radio ? "fieldset" : "div", "official-field assistant-value" + (radio ? " official-transport" : "") +
      (rows || radio && options.length > 2 ? " official-review-wide" : ""));
    const caption = node(radio ? "legend" : "label", "", label);
    const control = node(rows ? "textarea" : select ? "select" : "input");
    control.id = id || "officialReview-" + path.replaceAll(".", "-");
    control.dataset.path = path;
    control.dataset.label = label;
    [control.dataset.labelZh, control.dataset.labelEn] = labels;
    control.autocomplete = "off";
    if (required) {
      const star = node("span", "official-required", " *");
      star.setAttribute("aria-hidden", "true");
      caption.append(star);
      control.required = true;
    }
    if (!radio) caption.htmlFor = control.id;
    const error = node("p", "official-field-error");
    error.id = control.id + "-error";
    error.hidden = true;
    const hint = node("p", "official-field-help", help);
    hint.id = control.id + "-help";
    const describe = target => target.setAttribute("aria-describedby", [help && hint.id, error.id, control.id + "-question", control.id + "-suggestion"].filter(Boolean).join(" "));
    wrap.append(caption);
    const exact = options.find(item => normalize(item.value) === normalize(current));
    const aliases = current ? options.filter(item => [item.label, item.localName, ...(item.aliases || [])].some(key => normalize(key) === normalize(current))) : [];
    const selected = (exact || (aliases.length === 1 && aliases[0]))?.value ?? current;
    if (radio) {
      control.type = "hidden";
      control.value = selected;
      wrap.append(control);
      const set = node("div", "assistant-radios");
      const choices = [...options];
      if (selected && !choices.some(item => item.value === selected)) choices.push({ label: selected, value: selected });
      for (const item of choices) {
        const option = node("label");
        const input = node("input");
        input.type = "radio";
        input.name = control.id;
        input.required = Boolean(required);
        input.value = item.value;
        input.checked = selected === item.value;
        input.addEventListener("input", () => { if (input.checked) control.value = item.value; });
        describe(input);
        option.append(input, node("span", "", labelFor(item)));
        set.append(option);
      }
      if (!required) {
        const clear = button(t("清空", "Clear"), () => {
          for (const input of set.querySelectorAll("input")) input.checked = false;
          control.value = "";
          control.dispatchEvent(new Event("input", { bubbles: true }));
        });
        clear.className = "assistant-inline";
        set.append(clear);
      }
      wrap.append(set);
      describe(wrap);
    } else {
      if (select) {
        control.add(new Option(t("请选择", "Select"), ""));
        for (const item of options) control.add(new Option(labelFor(item), item.value));
        if (selected && !options.some(item => item.value === selected)) control.add(new Option(selected, selected));
      } else if (rows) control.rows = rows;
      else if (kind && (!selected || /^-?\d+(?:\.\d+)?$/.test(selected))) {
        control.type = "number";
        control.step = kind === "integer" ? "1" : "any";
        if (kind === "integer") control.min = "1";
        if (kind === "positive") control.min = "0.000001";
        if (kind === "offset" || kind === "nonnegative") control.min = "0";
      } else control.type = "text";
      control.maxLength = max;
      control.value = selected;
      describe(control);
      wrap.append(options.length >= 14 ? picker(control, options, label) : control);
    }
    if (help) wrap.append(hint);
    wrap.append(error);
    function validate() {
      const missing = required && !control.value.trim();
      const issue = missing ? t("请填写", "Enter ") + label : !control.validity.valid ? t("请核对数值和单位。", "Check value and units.") : "";
      error.hidden = !issue;
      error.textContent = issue;
      const target = radio ? wrap : control;
      if (issue) target.setAttribute("aria-invalid", "true");
      else target.removeAttribute("aria-invalid");
      return !issue;
    }
    wrap.addEventListener("focusout", event => { if (!wrap.contains(event.relatedTarget)) validate(); });
    wrap.addEventListener("input", () => { if (!error.hidden) validate(); });
    function setRequired(next) {
      if (Boolean(required) === Boolean(next)) return;
      required = control.required = Boolean(next);
      for (const input of wrap.querySelectorAll("input[type=radio]")) input.required = required;
      if (required) {
        const star = node("span", "official-required", " *");
        star.setAttribute("aria-hidden", "true");
        caption.append(star);
      } else caption.querySelector(".official-required")?.remove();
      if (!error.hidden) validate();
    }
    return { wrap, control, validate, setRequired };
  }
  function focus(target) {
    if (!target) return;
    for (let current = target; current; current = current.parentElement) if (current.tagName === "DETAILS") current.open = true;
    if (target.type === "hidden") target = target.closest("fieldset")?.querySelector("input[type=radio]");
    target?.scrollIntoView({ block: "center" });
    target?.focus({ preventScroll: true });
  }
  globalThis.SitcReviewFields = { node, button, field, focus, t };
})();
