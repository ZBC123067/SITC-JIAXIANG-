(() => {
  "use strict";

  const select = document.getElementById("destinationSelect");
  const input = document.getElementById("destinationSearch");
  const label = document.getElementById("destinationLabel");
  const code = document.getElementById("destinationCode");
  const popup = document.getElementById("destinationSuggestions");
  const list = document.getElementById("destinationOptions");
  const noMatch = document.getElementById("destinationNoMatch");
  let matches = [];
  let active = -1;

  // A long port name takes the next smaller size until it fits its field.
  function fitName() {
    for (const size of ["", "dialog", "section", "ui"]) {
      input.dataset.size = size;
      if (!input.value || input.scrollWidth <= input.clientWidth) return;
    }
  }

  function syncSelection() {
    const selected = select.selectedOptions[0];
    input.value = selected?.value ? selected.dataset.name || selected.textContent.trim() : "";
    code.textContent = selected?.value ? selected.dataset.code || "" : "";
    input.placeholder = document.documentElement.lang === "en"
      ? "Enter port name or code"
      : "输入港名或代码";
    fitName();
    popup.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }

  function setActive(index) {
    if (active >= 0) list.children[active]?.setAttribute("aria-selected", "false");
    active = index;
    const option = list.children[index];
    if (!option) {
      input.removeAttribute("aria-activedescendant");
      return;
    }
    option.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", option.id);
    const top = option.offsetTop;
    if (top < list.scrollTop) list.scrollTop = top;
    if (top + option.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = top + option.offsetHeight - list.clientHeight;
    }
  }

  function renderOptions(query) {
    const term = query.trim().toLowerCase();
    matches = Array.from(select.options).filter(option => !option.disabled && option.value
      && `${option.textContent} ${option.dataset.search || ""}`.toLowerCase().includes(term));
    list.replaceChildren(...matches.map((option, index) => {
      const item = document.createElement("li");
      item.id = `${list.id}-${index}`;
      item.dataset.index = String(index);
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", "false");
      const display = option.textContent.trim();
      const searchable = display.toLowerCase().includes(term) ? display : `${display} · ${option.dataset.search}`;
      const start = searchable.toLowerCase().indexOf(term);
      if (term && start >= 0) {
        const mark = document.createElement("mark");
        mark.textContent = searchable.slice(start, start + term.length);
        item.append(searchable.slice(0, start), mark, searchable.slice(start + term.length));
      } else {
        item.textContent = display;
      }
      return item;
    }));
    active = -1;
    list.hidden = !matches.length;
    noMatch.hidden = Boolean(matches.length);
    noMatch.textContent = matches.length ? "" : document.documentElement.lang === "en"
      ? "No matching port. Try another name or code."
      : "没有匹配港口，请换一个港名或代码。";
    popup.hidden = false;
    input.setAttribute("aria-expanded", String(matches.length > 0));
    list.scrollTop = 0;
    setActive(-1);
  }

  function choose(index) {
    const option = matches[index];
    if (!option) return;
    const changed = select.value !== option.value;
    select.value = option.value;
    syncSelection();
    if (changed) select.dispatchEvent(new Event("change", { bubbles: true }));
  }

  input.addEventListener("focus", () => {
    input.select();
    renderOptions("");
  });
  input.addEventListener("click", () => {
    if (popup.hidden) {
      input.select();
      renderOptions("");
    }
  });
  input.addEventListener("input", event => {
    if (!event.isComposing) renderOptions(input.value);
  });
  input.addEventListener("compositionend", () => renderOptions(input.value));
  input.addEventListener("blur", syncSelection);
  input.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (event.key === "Escape" && !popup.hidden) {
      event.preventDefault();
      syncSelection();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (popup.hidden) renderOptions("");
      if (!matches.length) return;
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const start = active < 0 ? (step === 1 ? 0 : matches.length - 1) : active + step;
      setActive((start + matches.length) % matches.length);
    } else if (event.key === "Enter" && !popup.hidden) {
      event.preventDefault();
      if (active >= 0 || matches.length === 1) choose(Math.max(active, 0));
    }
  });

  list.addEventListener("mousedown", event => {
    if (event.target.closest("[data-index]")) event.preventDefault();
  });
  list.addEventListener("click", event => {
    const option = event.target.closest("[data-index]");
    if (option) choose(Number(option.dataset.index));
  });
  select.addEventListener("change", syncSelection);
  select.addEventListener("sitc:destination-sync", syncSelection);
  new MutationObserver(syncSelection).observe(select, { childList: true, subtree: true });
  new ResizeObserver(fitName).observe(input.closest(".route-stack"));

  label.htmlFor = input.id;
  select.hidden = true;
  input.hidden = false;
  syncSelection();
})();
