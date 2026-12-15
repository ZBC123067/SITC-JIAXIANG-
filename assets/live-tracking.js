import { parseBatchBlInput } from "./tracking-status.js";
import { $, t, copy, en, escape, time, vesselButton, request, message, notice, fieldError, uploadMarkup, bindUpload } from "./live-controls.js";

async function readProgress(stream, onItem) {
  // Some installations buffer batch responses as a single JSON summary.
  if (Array.isArray(stream?.items)) {
    stream.items.forEach(onItem);
    return stream;
  }
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "", doneEvent;
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += value || "";
      const lines = buffer.split("\n");
      buffer = done ? "" : lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === "error") throw Object.assign(new Error(event.message), { status: 400, code: event.code });
        if (event.type === "item") onItem(event.item);
        if (event.type === "done") doneEvent = event.summary;
      }
      if (done) break;
    }
    if (!doneEvent) throw new Error("Incomplete response");
    return doneEvent;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function steps(item) {
  return `<ol class="live-steps">${item.timeline.map(step =>
    `<li class="${step.completed ? "done" : ""}" ${step.current ? 'aria-current="step"' : ""}>
      <b>${step.completed ? "✓" : step.index + 1}</b><span>${escape(t(step.label, step.labelEn))}</span>
      ${step.time ? `<time>${time(step.time)}</time>` : ""}
      ${step.location ? `<small>${escape(step.location)}</small>` : ""}</li>`
  ).join("")}</ol>`;
}

function detail(item) {
  const legs = item.sailing.map(leg => `<div class="live-leg">
    ${vesselButton(leg.vessel, leg.voyage, leg.etd)}
    <p>${escape(t(leg.polName, leg.polNameEn))} → ${escape(t(leg.podName, leg.podNameEn))}</p>
    <dl class="live-grid"><div><dt>ETD</dt><dd>${time(leg.etd)}</dd></div><div><dt>ATD</dt><dd>${time(leg.atd)}</dd></div>
      <div><dt>ETA</dt><dd>${time(leg.eta)}</dd></div><div><dt>ATA</dt><dd>${time(leg.ata)}</dd></div></dl>
    ${leg.atb ? `<p>ATB ${time(leg.atb)}</p>` : ""}
  </div>`).join("");
  const boxes = item.containers.map((box, i) => `<div class="live-leg">
    <strong>${escape(box.containerNo)} · ${escape(box.type)}</strong>
    <p>${escape([box.currentPort, t(box.status, box.statusEn)].filter(Boolean).join(" · "))}</p>
    <small>${t("封号", "Seal")} ${escape(box.sealNo)} · ${t("件数", "Qty")} ${escape(box.qty)}
      · ${t("毛重", "Gross")} ${escape(box.grossWeight)} · ${t("体积", "Volume")} ${escape(box.measurement)}</small>
    <button type="button" class="live-link" data-events="${i}">${t("查看流转记录", "Container events")}</button>
    <div class="live-events" role="status"></div>
  </div>`).join("");
  return `<div class="live-details">
    <small>SITC · ${escape(item.queriedAt)} ${item.cached ? t("（缓存）", "(cached)") : ""}</small>
    ${steps(item)}
    ${[...(item.unknownStatuses || []), ...(item.extraStatuses || []).map(s => s.text)].map(s => `<p>${escape(s)}</p>`).join("")}
    ${legs}
    ${boxes ? `<details><summary>${t("集装箱", "Containers")} · ${item.containerCount}</summary>${boxes}</details>` : ""}
  </div>`;
}

export function mountTracking({ showPorts }) {
  $("trackingView").innerHTML = `
    <form id="trackingForm" class="query-card live-form" novalidate>
      <div class="live-field">
        <div class="live-row"><label for="blInput">${copy("提单号", "Bill of lading")}</label><small id="blCount">0 / 100</small></div>
        <textarea id="blInput" rows="4" required spellcheck="false" autocomplete="off" maxlength="12000" aria-describedby="blHelp blInputError"></textarea>
        <small id="blHelp">${copy("每票 8–30 位字母或数字，可换行或用逗号分隔。重复号码只查一次。", "8–30 letters or digits per B/L. Separate with commas or new lines. Duplicates are removed.")}</small>
        <small id="blInputError" role="alert" hidden></small>
      </div>
      ${uploadMarkup("blFile", "TXT · CSV · XLSX　≤ 4 MB", ".txt,.csv,.xlsx")}
      <small id="blFileStatus" role="status" hidden></small>
      <div class="live-row">
        <button type="submit" class="live-primary" id="blSubmit">${copy("查询 SITC 提单", "Track with SITC")}</button>
        <button type="button" class="live-secondary" id="blReset">${copy("清空", "Clear")}</button>
        <button type="button" class="live-secondary" id="blCancel" hidden>${copy("取消查询", "Cancel")}</button>
      </div>
      <progress id="blProgress" max="100" value="0" aria-labelledby="blStatus" hidden></progress>
      <p id="blStatus" role="status" hidden></p>
    </form>
    <div class="live-row live-tools">
      <button type="button" class="live-link" id="blRetry" hidden>${copy("仅重试失败项", "Retry failed")}</button>
      <button type="button" class="live-link" id="blResume" hidden>${copy("继续未查项", "Resume")}</button>
      <button type="button" class="live-secondary" id="blExport" hidden>${copy("导出 TGL 表格", "Export TGL")} · XLSX</button>
    </div>
    <div id="trackingResult" class="live-list"></div>`;
  const input = $("blInput"), status = $("blStatus"), results = $("trackingResult");
  let order = [], items = new Map(), pending, loadingFile = false, selected = "", outcome = "";
  const remaining = () => order.filter(key => !items.has(key));
  const failed = () => order.filter(key => items.get(key)?.status === "error");

  function updateCount(validate = false) {
    const data = parseBatchBlInput(input.value);
    $("blCount").textContent = data.valid.length + " / 100" +
      (data.duplicateCount ? t(` · 重复 ${data.duplicateCount}`, ` · ${data.duplicateCount} duplicates`) : "");
    if (validate || input.getAttribute("aria-invalid") === "true") {
      const problem = data.invalid.length ? t(`有 ${data.invalid.length} 个号码格式不符，请核对后再查。`, `Check ${data.invalid.length} invalid B/L numbers.`)
        : !data.valid.length ? t("请输入提单号。", "Enter at least one B/L number.")
        : data.valid.length > 100 ? t("每次最多查询 100 票，请分批提交。", "Submit up to 100 bills per batch.") : "";
      if (!fieldError(input, problem)) return [];
    }
    return data.valid;
  }
  function redraw() {
    const item = items.get(selected);
    const ports = (item?.sailing || []).flatMap(leg => [
      { ...leg.polCoord, label: t(leg.polName, leg.polNameEn) },
      { ...leg.podCoord, label: t(leg.podName, leg.podNameEn) }
    ]);
    showPorts("tracking", ports);
  }
  function row(item) {
    const step = item.timeline?.find(s => s.current);
    const text = item.status === "not_found" ? t("未查到", "Not found") : item.status === "error" ? t("查询失败", "Failed")
      : (step ? t(step.label, step.labelEn) : item.currentStepLabel);
    const summary = item.status === "found" ?
      `<small>${escape(en() && item.sailing?.length ? item.sailing[0].polNameEn + " → " + item.sailing.at(-1).podNameEn : item.routeLabel)}</small>
       <small>${escape(item.vesselVoyage)} · ${escape(item.etaAta)}</small>` : "";
    return `<article class="live-card">
      <button class="live-summary" type="button" data-bill="${escape(item.blNo)}" ${item.status === "found" ? `aria-expanded="${selected === item.blNo}"` : "disabled"}>
        <span class="live-row"><strong>${escape(item.blNo)}</strong><span class="live-badge ${item.status}">${escape(text)}</span></span>${summary}
      </button>
      ${selected === item.blNo && item.status === "found" ? detail(item) : ""}
      ${item.status === "error" ? `<p class="live-error">${escape(t(item.error, "Try this bill again later."))}</p>` : ""}
    </article>`;
  }
  function render() {
    results.innerHTML = order.filter(key => items.has(key)).map(key => row(items.get(key))).join("");
  }
  function sync() {
    input.readOnly = !!pending || loadingFile;
    $("blSubmit").disabled = !!pending || loadingFile;
    $("blFile").disabled = !!pending;
    $("blFile").closest("label").nextElementSibling.querySelector("button").disabled = !!pending;
    $("blReset").hidden = !!pending;
    $("blCancel").hidden = !pending;
    $("blRetry").hidden = !!pending || !failed().length;
    $("blResume").hidden = !!pending || !remaining().length;
    $("blExport").hidden = !!pending || !items.size;
    $("blProgress").hidden = !pending;
    $("blProgress").max = order.length || 1;
    $("blProgress").value = items.size;
    if (!order.length) return;
    const found = [...items.values()].filter(item => item.status === "found").length;
    const prefix = pending ? t("查询中", "Tracking") : outcome === "cancel" ? t("已取消", "Cancelled")
      : remaining().length ? t("未完成", "Incomplete") : t("查询完成", "Complete");
    const counts = t(`查到 ${found} · 未查到 ${items.size - found - failed().length} · 失败 ${failed().length}`,
      `${found} found · ${items.size - found - failed().length} missing · ${failed().length} failed`);
    notice(status, `${prefix} ${items.size}/${order.length}　${counts}`);
  }
  function reset() {
    order = [];
    items.clear();
    selected = "";
    notice(status);
    render();
    redraw();
    sync();
  }
  async function run(numbers, retry = false) {
    if (!numbers.length || pending || loadingFile) return;
    if (!retry) { reset(); order = numbers; }
    else numbers.forEach(key => items.delete(key));
    const controller = pending = new AbortController();
    outcome = "";
    sync();
    render();
    let problem;
    try {
      const stream = await request("tracking/query", { stream: true, body: { blNumbers: numbers }, signal: controller.signal });
      const summary = await readProgress(stream, item => {
        if (!numbers.includes(item.blNo) || controller.signal.aborted) return;
        items.set(item.blNo, item);
        if (order.length === 1 && item.status === "found") selected = item.blNo;
        results.insertAdjacentHTML("beforeend", row(item));
        sync();
        if (selected === item.blNo) redraw();
      });
      for (const item of summary.items) if (numbers.includes(item.blNo)) items.set(item.blNo, item);
    } catch (error) {
      if (controller.signal.aborted) outcome = "cancel";
      else problem = message(error);
    } finally {
      pending = null;
      sync();
      if (retry) render();
      if (problem) notice(status, problem, true);
    }
  }

  results.onclick = async event => {
    const toggle = event.target.closest("[data-bill]");
    if (toggle) {
      selected = selected === toggle.dataset.bill ? "" : toggle.dataset.bill;
      render();
      results.querySelector(`[data-bill="${toggle.dataset.bill}"]`)?.focus({ preventScroll: true });
      redraw();
    }
    const button = event.target.closest("[data-events]");
    if (!button) return;
    const item = items.get(selected);
    const box = item.containers[button.dataset.events];
    const target = button.nextElementSibling;
    button.disabled = true;
    notice(target, t("正在查询…", "Loading…"));
    try {
      const result = await request("tracking/detail", { body: { blNo: item.blNo, containerNo: box.containerNo } });
      const events = result.events || [];
      if (result.timeline) {
        item.timeline = result.timeline;
        button.closest("article").querySelector(".live-steps").outerHTML = steps(item);
      }
      target.innerHTML = events.map(ev => `<p>${time(ev.eventDate)} · ${escape(ev.portName)} · ${escape(t(ev.movementName, ev.movementNameEn) || ev.movementCode)}</p>`).join("") || t("暂无流转记录。", "No events yet.");
    } catch (error) { notice(target, message(error), true); }
    finally { button.disabled = false; }
  };
  let beforeFile = "", uploadedValue;
  const clearUpload = bindUpload($("blFile"), async (file, progress, signal, count) => {
    if (pending) return;
    beforeFile = input.value;
    const info = $("blFileStatus");
    if (count !== 1 || !file.size || file.size > 4 * 1024 * 1024 || !/\.(txt|csv|xlsx)$/i.test(file.name)) {
      return notice(info, t("请选择一个不超过 4 MB 的 TXT、CSV 或 XLSX 文件。", "Choose one TXT, CSV or XLSX file up to 4 MB."), true);
    }
    loadingFile = true;
    sync();
    try {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onprogress = event => progress(70 * event.loaded / file.size);
        reader.onload = () => resolve(reader.result.split(",")[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      progress(80);
      const parsed = await request("tracking/parse-file", { body: { base64, filename: file.name }, signal });
      if (signal.aborted) return;
      progress(100);
      uploadedValue = [beforeFile, ...parsed.valid].filter(Boolean).join("\n");
      input.value = uploadedValue;
      reset();
      updateCount(true);
      notice(info, t(`读取 ${parsed.valid.length} 票，忽略 ${parsed.invalid_count} 项无效内容。`,
        `${parsed.valid.length} bills read, ${parsed.invalid_count} invalid entries ignored.`), !parsed.valid.length);
    } catch (error) { if (!signal.aborted) notice(info, message(error), true); }
    finally { if (!signal.aborted) { loadingFile = false; sync(); } }
  }, () => {
    loadingFile = false;
    if (input.value === uploadedValue) input.value = beforeFile;
    uploadedValue = undefined;
    notice($("blFileStatus"));
    fieldError(input);
    reset();
    updateCount();
  });
  input.oninput = () => { if (order.length) reset(); updateCount(); };
  input.onblur = () => { if (input.value.trim()) updateCount(true); };
  $("trackingForm").onsubmit = event => { event.preventDefault(); run(updateCount(true)); };
  $("blReset").onclick = () => { clearUpload(); input.value = ""; updateCount(); input.focus(); };
  $("blCancel").onclick = () => pending?.abort();
  $("blRetry").onclick = () => run(failed(), true);
  $("blResume").onclick = () => run(remaining(), true);
  $("blExport").onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await request("export/tracking-xlsx", { body: { items: order.map(key => items.get(key)).filter(Boolean) }, download: "TRACKING LIST - TGL.xlsx" });
    } catch (error) { notice(status, message(error), true); }
    finally { button.disabled = false; }
  };
  function translate() {
    input.placeholder = t("输入或粘贴提单号，可一次查询 100 票", "Enter or paste up to 100 B/L numbers");
    updateCount();
    sync();
    render();
  }
  return { translate, redraw };
}
