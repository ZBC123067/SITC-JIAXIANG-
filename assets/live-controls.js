export const $ = id => document.getElementById(id);
export const en = () => document.documentElement.lang === "en";
export const t = (zh, english) => en() ? english : zh;
export const escape = value => String(value ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const copy = (zh, english) =>
  `<span class="live-zh" lang="zh-CN">${escape(zh)}</span><span class="live-en" lang="en">${escape(english)}</span>`;
export const time = value => value ? escape(String(value).replace("T", " ").replace(/:00$/, s => String(value).length >= 19 ? "" : s)) : "—";
export const vesselButton = (name, voyage, date) => !name || name === "-" ? "—" :
  `<button type="button" class="live-link" data-live-vessel="${escape(name)}" data-departure="${escape(date)}">${escape([name, voyage].filter(Boolean).join(" "))}</button>`;

export function notice(node, text = "", error = false) {
  node.textContent = text;
  node.hidden = !text;
  node.classList.toggle("live-error", error);
}

export function fieldError(input, message = "") {
  input.setAttribute("aria-invalid", String(Boolean(message)));
  notice($(input.id + "Error"), message, true);
  return !message;
}

export function message(error) {
  if (error?.name === "AbortError") return t("已取消。", "Cancelled.");
  if (error?.code === "verification-required") {
    const minutes = Math.ceil(error.retryAfterMs / 60000);
    return t("SITC 要求人工验证，请先到官网查询。", "SITC asks for a manual check. Use the SITC site for now.") +
      (minutes ? t(`本站约 ${minutes} 分钟后恢复查询。`, ` Searches here resume in about ${minutes} min.`) : "");
  }
  if (error?.status === 429) return t("查询较频繁，请稍后重试。", "Too many requests. Try again later.");
  if (error?.status === 401) return t("请登录后重试。", "Sign in to try again.");
  if (error?.code === "DATA_UNAVAILABLE") return t("暂无同步船期，请改查官网公开船期。", "No snapshot is available. Try the public schedule.");
  if (error?.name === "TimeoutError" || error?.status === 504) return t("查询超时，请稍后重试。", "Request timed out. Please try again.");
  if (error?.status && error.message && !en()) return error.message;
  if (error?.status === 404 && error.code) return t("没有匹配记录。", "No matching records.");
  if (!error?.status || error.status === 404) return t("暂时无法连接查询服务。请确认已联网并通过本站 Node 服务打开。", "Service unavailable. Check your connection and open the site through its Node server.");
  return t("查询未完成，请稍后重试。", "The request failed. Please try again.");
}

export async function debounceQuery(signal) {
  await new Promise(resolve => setTimeout(resolve, 220));
  signal.throwIfAborted();
}

// The server that delivered the page answers, or the one that config.js names for a page on static hosting.
// Never send customer information to the static hosting itself.
export async function request(path, { query, body, signal, token, stream, download } = {}) {
  const service = window.SITC_API_BASE_URL;
  if (!service && (location.protocol === "file:" || location.hostname.endsWith(".github.io"))) throw new Error("Static site");
  const url = new URL("./api/" + path, service ? service.replace(/\/*$/, "/") : location.href);
  if (query) url.search = new URLSearchParams(query);
  const headers = { Accept: stream ? "application/x-ndjson" : download ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  const multipart = body instanceof FormData;
  if (body && !multipart) headers["Content-Type"] = "application/json";
  const timeout = AbortSignal.timeout(stream ? 1800000 : 120000);
  const response = await fetch(url, {
    method: body ? "POST" : "GET", headers, cache: "no-store", redirect: "error",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    body: body ? (multipart ? body : JSON.stringify(body)) : undefined
  });
  const type = response.headers.get("content-type") || "";
  if (!response.ok) {
    const info = type.includes("json") ? await response.json().catch(() => ({})) : {};
    throw Object.assign(new Error(info.message || ""), { status: response.status, code: info.code,
      retryAfterMs: info.retryAfterMs, official_url: info.official_url });
  }
  if (stream && type.includes("ndjson")) return response.body;
  if (download && type.includes("spreadsheetml")) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(await response.blob());
    link.download = download;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    return;
  }
  if (!type.includes("application/json") || download) throw new Error("Service unavailable");
  return response.json();
}

export function bindSuggestions(input, getOptions, onPick) {
  const list = $(input.id + "Options");
  let items = [], active = -1, pending;
  function hide() {
    pending?.abort();
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    list.hidden = true;
    active = -1;
    items = [];
  }
  function select(i) {
    if (!items[i]) return;
    const option = items[i];
    hide();
    input.value = option.label;
    onPick(option);
    fieldError(input);
  }
  async function update(term) {
    hide();
    const controller = pending = new AbortController();
    let results;
    try { results = await getOptions(term.trim(), controller.signal); }
    catch (error) {
      if (!controller.signal.aborted) notice(list, message(error), true);
      return;
    }
    if (controller.signal.aborted || input !== document.activeElement) return;
    items = results;
    list.classList.remove("live-error");
    const query = term.trim().toLowerCase();
    list.innerHTML = items.map(({ label, detail }, i) => {
      const full = [label, detail].filter(Boolean).join(" · ");
      const index = full.toLowerCase().indexOf(query);
      const text = query && index >= 0 ? escape(full.slice(0, index)) + "<mark>" +
        escape(full.slice(index, index + query.length)) + "</mark>" + escape(full.slice(index + query.length)) : escape(full);
      return `<li role="option" id="${list.id}-${i}" data-index="${i}" aria-selected="false">${text}</li>`;
    }).join("") || `<li aria-disabled="true">${t("没有匹配项", "No matches")}</li>`;
    list.hidden = !items.length && !query;
    input.setAttribute("aria-expanded", String(!list.hidden));
  }
  input.addEventListener("focus", () => { input.select(); update(""); });
  input.addEventListener("input", event => { if (!event.isComposing) update(input.value); });
  input.addEventListener("compositionend", () => update(input.value));
  input.addEventListener("blur", hide);
  input.addEventListener("keydown", event => {
    if (event.isComposing || list.hidden) return;
    if (event.key === "Escape") { event.preventDefault(); hide(); }
    else if (event.key === "Enter" && (active >= 0 || items.length === 1)) {
      event.preventDefault();
      select(Math.max(0, active));
    } else if (["ArrowUp", "ArrowDown"].includes(event.key) && items.length) {
      event.preventDefault();
      list.children[active]?.setAttribute("aria-selected", "false");
      const step = event.key === "ArrowDown" ? 1 : -1;
      active = active < 0 ? (step > 0 ? 0 : items.length - 1) : (active + step + items.length) % items.length;
      const node = list.children[active];
      node.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", node.id);
      node.scrollIntoView({ block: "nearest" });
    }
  });
  list.addEventListener("pointerdown", event => { if (event.pointerType !== "touch") event.preventDefault(); });
  list.addEventListener("mousedown", event => event.preventDefault());
  list.addEventListener("click", event => select(Number(event.target.closest("li")?.dataset.index)));
  return hide;
}

export function combo(id, title) {
  return `<div class="live-field">
    <label for="${id}">${title}</label>
    <div class="live-picker"><input id="${id}" type="search" autocomplete="off" spellcheck="false" required
      maxlength="100" aria-describedby="${id}Error" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}Options">
      <ul id="${id}Options" role="listbox" hidden></ul></div>
    <small id="${id}Error" role="alert" hidden></small></div>`;
}

export function uploadMarkup(id, label, accept, { admin = false } = {}) {
  const text = admin ? zh => zh : copy;
  return `<label class="${admin ? "ri-drop" : "live-drop"}" for="${id}"><strong>${text("拖入文件或点击选择", "Drop a file or browse")}</strong>
    <small>${label}</small><input type="file" id="${id}" accept="${accept}"></label>
    <div class="${admin ? "ri-upload" : "live-file"}" hidden><span></span><progress max="100" value="0"></progress>
      <button type="button" class="${admin ? "secondary" : "live-link"}">${text("删除", "Remove")}</button></div>`;
}

export function bindUpload(input, onFile, onClear) {
  const drop = input.closest("label"), row = drop.nextElementSibling, progress = row.querySelector("progress");
  let current;
  function clear() {
    current?.abort();
    row.hidden = true;
    drop.hidden = false;
    input.value = "";
    onClear();
  }
  async function load(files) {
    if (input.disabled || !files?.length) return;
    const file = files[0];
    current?.abort();
    const controller = current = new AbortController();
    const update = value => { if (!controller.signal.aborted) progress.value = value; };
    row.hidden = false;
    drop.hidden = true;
    row.querySelector("span").textContent = file.name;
    progress.setAttribute("aria-label", file.name);
    update(0);
    await onFile(file, update, controller.signal, files.length);
  }
  input.onchange = () => load(input.files);
  drop.ondragover = event => { event.preventDefault(); if (!input.disabled) drop.classList.add("drag"); };
  drop.ondragleave = () => drop.classList.remove("drag");
  drop.ondrop = event => { event.preventDefault(); drop.classList.remove("drag"); load(event.dataTransfer.files); };
  row.querySelector("button").onclick = clear;
  return clear;
}
