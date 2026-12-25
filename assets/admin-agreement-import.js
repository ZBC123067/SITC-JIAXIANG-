(() => {
  "use strict";

  // Only these selling fields belong in the customer-visible JSON, even if
  // an older draft or workbook includes additional internal columns.
  const fields = ["originCode", "podCode", "podNameEn", "podNameCn", "terminalNote", "label",
    "via", "country", "currency", "rate20", "rate40", "includes", "originDd", "destDd", "remarks", "updatedAt"];
  const laneKey = lane => lane.originCode + "/" + lane.podCode;
  const sale = lane => Object.fromEntries(fields.map(key => [key, lane[key] ?? null]));
  const termFields = [
    ["via", "中转港"], ["includes", "附加费"], ["originDd", "起运港 D&D"],
    ["destDd", "目的港 D&D"], ["terminalNote", "码头"], ["remarks", "备注"]
  ];

  function matrix(lanes, esc) {
    if (!lanes?.length) return "";
    return `<details class="agreement-lanes">
      <summary>多起运港协议价 · ${lanes.length} 条</summary>
      <p>金额为每箱美元卖价。留空表示该箱型无协议价。勾选移除后，保存草稿时删除该航线。</p>
      <div class="table-scroll"><table aria-label="多起运港协议价"><thead>
        <tr><th>起运港 → 目的港</th><th>20GP</th><th>40HC</th><th>条款</th><th>移除</th></tr></thead>
        <tbody>${lanes.map((lane, i) => {
          const title = esc(lane.originCode + " → " + lane.podCode);
          return `<tr data-lane="${i}"><th scope="row">${title}<small>${esc(lane.podNameCn || lane.podNameEn)}</small></th>
            ${[20, 40].map(size => `<td><input type="number" data-sale="rate${size}" min="0" step="0.01"
              aria-label="${title} ${size === 20 ? "20GP" : "40HC"}" value="${esc(lane["rate" + size])}">
              <small role="alert" class="agreement-validation" hidden></small></td>`).join("")}
            <td><details><summary>${esc(termFields.map(([key]) => lane[key]).filter(Boolean).join(" · ") || "编辑条款")}</summary>
              ${termFields.map(([key, label]) => `<label>${label}<input data-sale="${key}" maxlength="240" value="${esc(lane[key])}"></label>`).join("")}
            </details></td>
            <td><input type="checkbox" data-remove-lane aria-label="移除 ${title}"></td></tr>`;
        }).join("")}</tbody>
      </table></div>
    </details>`;
  }

  function read(card, lanes) {
    if (!Array.isArray(lanes)) return;
    const rows = [...card.querySelectorAll("tr[data-lane]")];
    return rows.filter(row => !row.querySelector("[data-remove-lane]").checked).map(row => {
      const lane = sale(lanes[row.dataset.lane]);
      for (const input of row.querySelectorAll("[data-sale]")) {
        lane[input.dataset.sale] = input.type === "number" ? (input.value === "" ? null : input.valueAsNumber) : input.value.trim();
      }
      return lane;
    });
  }

  function validateLane(row, field) {
    const prices = [...row.querySelectorAll('input[type="number"]')];
    const removed = row.querySelector("[data-remove-lane]").checked;
    const empty = prices.every(input => !input.value && input.validity.valid);
    for (const input of prices) {
      const error = input.nextElementSibling;
      const message = removed ? "" : !input.validity.valid ? "卖价须为非负数，最多两位小数。" :
        empty && input === (field || prices[0]) ? "请至少填写一个箱型的卖价，或勾选移除该航线。" : "";
      error.hidden = !message;
      error.textContent = message;
      if (message) {
        error.id = ["laneError", row.closest(".agreement-card").dataset.index, row.dataset.lane, input.dataset.sale].join("-");
        input.setAttribute("aria-invalid", "true");
        input.setAttribute("aria-describedby", error.id);
      } else {
        input.removeAttribute("aria-invalid");
        input.removeAttribute("aria-describedby");
      }
    }
  }

  function validate(card) {
    for (const row of card.querySelectorAll("tr[data-lane]")) validateLane(row);
    const invalid = card.querySelector('tr[data-lane] [aria-invalid="true"]');
    if (!invalid) return true;
    card.querySelector(".agreement-lanes").open = true;
    invalid.focus();
    return false;
  }

  function mount({ esc, getAccessToken, onApply }) {
    const list = document.getElementById("agreementList");
    list.addEventListener("focusout", ({ target }) => {
      if (target.matches('input[type="number"][data-sale]')) validateLane(target.closest("tr"), target);
    });
    list.addEventListener("input", ({ target }) => {
      const row = target.closest("tr[data-lane]");
      if (row && (target.matches("[data-remove-lane]") || row.querySelector('[aria-invalid="true"]'))) {
        validateLane(row, target.matches("[data-sale][type=number]") ? target : null);
      }
    });
    document.getElementById("importAgreement").onclick = async () => {
      const { request, bindUpload, uploadMarkup } = await import("./live-controls.js");
      const dialog = document.createElement("dialog");
      dialog.className = "ri-dialog ag-dialog";
      dialog.setAttribute("aria-labelledby", "agTitle");
      dialog.innerHTML = `<div class="ri-head"><div><h2 id="agTitle">导入多起运港协议价</h2>
        <p>选择一组协议，核对卖价和条款后写入草稿。相同协议号下只更新匹配的起运港和目的港，上海价格及其他航线保留。</p></div>
        <button type="button" class="secondary" data-close aria-label="关闭">×</button></div>
        <div class="ri-body">
          <div class="ri-source">
            <button class="secondary" type="button" id="agReference">预览协议原表</button>
            <button class="secondary" type="button" id="agTemplate">下载模板</button>
            <button class="secondary" type="button" id="agOriginal">下载内部原表（含底价）</button>
            <small>只将卖价和对客条款写入协议。底价仅用于核对，请妥善保管原表。</small>
          </div>
          ${uploadMarkup("agFile", "XLSX · CSV · 单个文件不超过 2 MB", ".xlsx,.csv", { admin: true })}
          <p role="status" class="ri-status"></p>
          <p role="alert" class="agreement-validation" id="agUnread" hidden></p>
          <div id="agGroup" class="ri-tools"></div>
          <p role="alert" class="agreement-validation" id="agWarning" hidden></p>
          <div class="ri-table" hidden><table><thead><tr><th>起运港 → 目的港</th>
            <th>20GP / 40HC（USD）</th><th>经转及附加费</th><th>起运港 / 目的港 D&D</th></tr></thead>
            <tbody></tbody></table></div>
        </div>
        <div class="ri-foot"><span aria-live="polite"></span>
          <button type="button" class="secondary" data-close>取消</button>
          <button type="button" class="primary" id="agApply" disabled>写入草稿</button></div>`;
      const find = selector => dialog.querySelector(selector);
      const status = find(".ri-status"), apply = find("#agApply"), picker = find("#agGroup");
      let requestId = 0, chosen;
      function reset() {
        requestId++;
        chosen = null;
        status.textContent = "";
        picker.replaceChildren();
        find(".ri-foot span").textContent = "";
        find("#agUnread").hidden = find("#agWarning").hidden = find(".ri-table").hidden = apply.disabled = true;
      }
      function options(data) {
        const groups = data.groups;
        const count = groups.reduce((n, group) => n + group.lanes.length, 0);
        status.textContent = `共 ${groups.length} 组协议，${count} 条航线。每次选择一组。`;
        find("#agUnread").textContent = data.unread;
        find("#agUnread").hidden = !data.unread;
        function choose(i) {
          chosen = groups[i];
          const warning = data.warnings.filter(text => text.includes(chosen.code));
          find("#agWarning").textContent = warning.join(" · ");
          find("#agWarning").hidden = !warning.length;
          find(".ri-foot span").textContent = chosen.code + " · " + chosen.lanes.length + " 条";
          find("tbody").innerHTML = chosen.lanes.map(lane => `<tr>
            <td>${esc(lane.originCode)} → ${esc(lane.podCode)}<small>${esc(lane.podNameCn || lane.podNameEn)}</small></td>
            <td>${esc(lane.rate20 ?? "—")} / ${esc(lane.rate40 ?? "—")}</td>
            <td>${esc([lane.via, lane.includes, lane.terminalNote, lane.remarks].filter(Boolean).join(" · ") || "—")}</td>
            <td>${esc(lane.originDd || "—")} / ${esc(lane.destDd || "—")}</td></tr>`).join("");
          find(".ri-table").hidden = apply.disabled = false;
        }
        const title = g => esc(g.code) + " · " + g.lanes.length + " 条";
        picker.innerHTML = groups.length > 4 ? `<label>选择协议<select id="agSelect">${groups.map((g, i) =>
          `<option value="${i}">${title(g)}</option>`).join("")}</select></label>` :
          `<fieldset class="ri-origin"><legend>选择协议</legend>${groups.map((g,i) =>
            `<label><input type="radio" name="agreements" value="${i}" ${!i ? "checked" : ""}>${title(g)}</label>`).join("")}</fieldset>`;
        picker.onchange = event => choose(Number(event.target.value));
        choose(0);
      }
      async function load(file, progress, signal, count) {
        reset();
        const id = requestId;
        status.textContent = "正在读取协议表…";
        try {
          const token = await getAccessToken();
          let body;
          if (file) {
            if (count !== 1 || !file.size || file.size > 2097152 || !/\.(csv|xlsx)$/i.test(file.name)) {
              throw new Error("请选择一份不超过 2 MB 的 XLSX 或 CSV 文件。");
            }
            const base64 = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onprogress = event => progress(75 * event.loaded / file.size);
              reader.onload = () => resolve(reader.result.split(",")[1]);
              reader.onerror = () => reject(new Error("文件读取失败。"));
              reader.readAsDataURL(file);
            });
            body = { filename: file.name, base64 };
          }
          if (id !== requestId) return;
          const data = await request(file ? "agreements/preview" : "agreements", { token, body, signal });
          if (id !== requestId) return;
          progress?.(100);
          options(data);
        } catch (error) {
          if (id === requestId) status.textContent = error.status || file && error.name === "Error" ? error.message : "请通过本站 Node 服务打开后台。";
        }
      }
      const clearFile = bindUpload(find("#agFile"), load, reset);
      find("#agReference").onclick = () => { clearFile(); load(); };
      for (const [selector, mode] of [["#agTemplate", "template"], ["#agOriginal", "current"]]) {
        find(selector).onclick = async () => {
          try {
            await request("agreements/template-xlsx", { token: await getAccessToken(), query: { mode },
              download: mode === "template" ? "协议价模板.xlsx" : "内部协议原表.xlsx" });
          } catch { status.textContent = "无法下载，请确认已登录管理后台且服务器已配置原表。"; }
        };
      }
      apply.onclick = () => {
        if (!chosen) return;
        const error = onApply(chosen.code, old => {
          const byLane = new Map((old || []).map(item => [laneKey(item), sale(item)]));
          for (const item of chosen.lanes) byLane.set(laneKey(item), sale(item));
          return [...byLane.values()];
        });
        if (error) { status.textContent = error; return; }
        dialog.close();
      };
      dialog.querySelectorAll("[data-close]").forEach(button => button.onclick = () => dialog.close());
      dialog.onclose = () => { clearFile(); dialog.remove(); };
      document.body.append(dialog);
      dialog.showModal();
    };
  }
  window.SitcAgreementImport = { mount, matrix, read, validate };
})();
