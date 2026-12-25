(() => {
  "use strict";
  const targets = { general: "base_rate_periods", special: "special_rate_periods", reefer: "reefer_rate_periods" };
  const categories = { general: "普箱", special: "特种箱", reefer: "冷箱" };
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const fields = ["destination", "service", "via", "delivery", "commodity"];
  const scopeKey = row => JSON.stringify([SitcRates.originCode(row), ...fields.map(k => SitcRates.normalizeCondition(k, row[k]))]);
  const rowKey = row => scopeKey(row) + "|" + (row.valid_from || "");
  const values = row => row.bands ? ["none", "height", "width", "both"].flatMap(b => [row.bands[b]?.[20], row.bands[b]?.[40]])
    : Object.values(row.of || row.add || { 20: row.rate20, 40: row.rate40 });
  function prices(row) {
    if (!row) return "—";
    if (row.status === "refused") return "暂停接载";
    if (row.quote_mode === "on_request") return "单票确认";
    const numbers = values(row).map(v => v ?? "—");
    const of = row.bands ? ["不超", "单超高", "单超宽", "双超"].map((name, i) =>
      name + " " + numbers.slice(i * 2, i * 2 + 2).join("/")).join("  ·  ") : numbers.join("/");
    const lss = row.lss_included ? "含 LSS" : row.lss ? "LSS " + [row.lss[20] ?? "—", row.lss[40] ?? "—"].join("/") : "";
    return [row.base_ref && row.base_ref.destination + " +", of, lss || row.includes].filter(Boolean).join("  ");
  }
  function compare(row, old) {
    if (!old) return ["新增", ""];
    const before = values(old), next = values(row);
    const diffs = next.map((v, i) => v == null || before[i] == null ? 0 : v - before[i]);
    const up = diffs.some(d => d > 0), down = diffs.some(d => d < 0);
    if (up && !down) return ["涨价", "up"];
    if (down && !up) return ["跌价", "down"];
    if (up || down || prices(row) !== prices(old)) return ["价格变更", ""];
    return [rowKey(old) === rowKey(row) ? "同价，核对条款" : "同价新期", ""];
  }

  function mount({ host, getDraft, getAccessToken, onChange }) {
    if (!host) return;
    const launcher = document.createElement("button");
    launcher.type = "button";
    launcher.className = "secondary small";
    launcher.textContent = "导入 Excel";
    launcher.setAttribute("aria-haspopup", "dialog");
    host.append(launcher);
    launcher.addEventListener("click", () => {
      const draft = getDraft();
      const dialog = document.createElement("dialog");
      dialog.className = "ri-dialog";
      dialog.setAttribute("aria-labelledby", "ri-title");
      dialog.innerHTML = `
        <div class="ri-head"><div><h2 id="ri-title">导入运价表</h2><p>勾选要写入草稿的记录，保存并发布后才会更新客户报价。</p></div>
          <button type="button" class="secondary" data-close aria-label="关闭">×</button></div>
        <div class="ri-body">
          <fieldset class="ri-origin">
            <legend>运价表格式</legend>
            <label><input type="radio" name="ri-format" value="shanghai" checked>上海出口</label>
            <label><input type="radio" name="ri-format" value="east">东马三港</label>
          </fieldset>
          <div class="ri-source" hidden>
            <button class="secondary" type="button" id="ri-reference">预览东马原表</button>
            <button class="secondary" type="button" id="ri-template">下载模板</button>
            <button class="secondary" type="button" id="ri-original">下载原表</button>
            <small>按 20GP / 40 尺读取，40GP 与 40HC 共用第二段。异常行需逐条核对，批量选择会跳过。</small>
          </div>
          <label class="ri-drop" for="ri-file"><strong>拖入文件或点击选择</strong>
            <span>上海出口、特种箱或冷箱参考表 · .xls / .xlsx · 单个文件不超过 2 MB</span>
            <input id="ri-file" type="file" accept=".xls,.xlsx"></label>
          <div class="ri-upload" hidden><span></span><progress max="100" value="0"></progress>
            <button type="button" class="secondary" data-remove>删除</button></div>
          <p role="status" class="ri-status"></p>
          <p role="alert" class="agreement-validation" id="ri-unread" hidden></p>
          <div class="ri-tools" hidden>
            <label>查找<input type="search" placeholder="港口、航线、来源" id="ri-search"></label>
            <label>生效日期<select id="ri-dates"></select></label>
            <label><input type="checkbox" id="ri-check">选择筛选结果中的可用项</label>
          </div>
          <div class="ri-table" hidden><table><thead><tr><th>选择</th><th>目的港及原表位置</th><th>航线与有效期</th>
            <th>原价 / 新价（USD）</th><th>核对结果</th></tr></thead><tbody></tbody></table></div>
        </div>
        <div class="ri-foot"><span aria-live="polite"></span><button class="secondary" type="button" data-close>取消</button>
          <button class="primary" type="button" id="ri-apply" disabled>写入草稿</button></div>`;
      document.body.append(dialog);
      const find = selector => dialog.querySelector(selector);
      const drop = find(".ri-drop"), input = find("#ri-file"), upload = find(".ri-upload");
      const body = find("tbody"), status = find(".ri-status"), search = find("#ri-search");
      const dates = find("#ri-dates"), all = find("#ri-check"), apply = find("#ri-apply");
      const east = () => find('[name="ri-format"]:checked').value === "east";
      const ports = draft.destination_groups.flatMap(g => g.ports).map(key => {
        const { zh, en, code } = draft.ports[key];
        return { key, label: zh + " · " + code, search: [zh, code, en].join(" · ") };
      });
      const valid = new Set(ports.map(p => p.key));
      let rows = [], filtered = [], kind = "", request, chosen = new Set(), importedPorts = {};
      function reset() {
        request?.abort();
        request = null;
        input.value = search.value = "";
        rows = [];
        importedPorts = {};
        filtered = [];
        chosen.clear();
        find(".ri-source").hidden = !east();
        drop.querySelector("span").textContent = east() ? "东马普箱表 · .xlsx / .csv · 单个文件不超过 2 MB" :
          "上海出口、特种箱或冷箱参考表 · .xls / .xlsx · 单个文件不超过 2 MB";
        input.accept = east() ? ".xlsx,.csv" : ".xls,.xlsx";
        apply.disabled = true;
        drop.hidden = false;
        upload.hidden = find(".ri-tools").hidden = find(".ri-table").hidden = find("#ri-unread").hidden = true;
        status.textContent = find(".ri-foot span").textContent = "";
        body.replaceChildren();
      }
      function summary() {
        const available = filtered.filter(item => !item.problem && !item.warning);
        const selected = available.filter(item => chosen.has(item)).length;
        all.disabled = !available.length;
        all.checked = !!selected && selected === available.length;
        all.indeterminate = !!selected && selected < available.length;
        apply.disabled = !chosen.size;
        find(".ri-foot span").textContent = "已选 " + chosen.size + " 条，共 " + rows.length + " 条";
      }
      function review() {
        const history = new Map();
        for (const old of draft[targets[kind]] || []) {
          const key = scopeKey(old);
          if (!history.has(key)) history.set(key, []);
          history.get(key).push(old);
        }
        const counts = new Map();
        for (const item of rows) {
          const key = rowKey(item.rate);
          counts.set(key, (counts.get(key) || 0) + 1);
        }
        for (const item of rows) {
          const row = item.rate;
          const matches = (history.get(scopeKey(row)) || []).filter(old => (!old.valid_from || old.valid_from <= row.valid_from)
            && (!old.valid_to || old.valid_to >= row.valid_from)).sort((a,b) => String(b.valid_from).localeCompare(String(a.valid_from)));
          const known = key => east() ? Boolean(importedPorts[key] || draft.rate_ports?.[key]) : valid.has(key);
          item.old = matches[0] || (kind === "general" && !east() ? draft.base_rates?.[row.destination] : null);
          item.problem = item.issue || (!known(row.destination) ? "请选择港口" :
            kind === "special" && matches.some(old => rowKey(old) === rowKey(row) && old.applies_to?.length === 1)
              ? "已有分箱型运价，请分别编辑" :
            counts.get(rowKey(row)) > 1 || matches.filter(old => rowKey(old) === rowKey(row)).length > 1 ? "同条件重复，需核对" :
            row.base_ref && !known(row.base_ref.destination) ? "基港未匹配" : "");
          if (item.problem) chosen.delete(item);
        }
        render();
      }
      function render() {
        const term = search.value.trim().toLowerCase();
        filtered = rows.filter(({ label, source, rate }) => (!dates.value || dates.value === rate.valid_from)
          && [label, source, rate.service, draft.ports[rate.destination]?.zh, draft.ports[rate.destination]?.code, rate.destination]
            .join(" ").toLowerCase().includes(term));
        const issues = filtered.filter(item => item.problem || item.warning).length;
        status.textContent = categories[kind] + " · 当前 " + filtered.length + " 条，" + issues + " 条需核对。选中同条件、同生效日的记录将替换草稿中的原记录。";
        body.innerHTML = filtered.map((item,i) => {
          const { label, source, rate, problem, old } = item;
          const [note, direction] = problem || item.warning ? [problem || item.warning, "warn"] : compare(rate, old);
          const detail = [rate.service, rate.via, rate.delivery, rate.commodity].filter(Boolean).join(" · ");
          const name = (east() ? importedPorts : draft.ports)[rate.destination]?.zh;
          const scope = [rate.valid_from, rate.valid_to].filter(Boolean).join(" 至 ");
          return `<tr data-index="${i}"><td><input type="checkbox" aria-label="选择 ${escape(label)} ${escape(source)}" ${problem?"disabled":""} ${chosen.has(item)?"checked":""}></td>
            <td><strong>${escape(name || label)}</strong><small>${escape(label)} · ${escape(source)}</small>
            ${east() ? "" : `<button type="button" class="ri-map">${name?"更改映射":"匹配港口"}</button>`}</td>
            <td>${escape(detail)}<small>${escape(scope)}</small></td>
            <td><small>${escape(prices(old))}</small>${escape(prices(rate))}<small>${escape(rate.remark)}</small></td>
            <td class="ri-${direction}">${escape(note)}</td></tr>`;
        }).join("");
        summary();
      }

      body.addEventListener("change", event => {
        const item = filtered[event.target.closest("tr").dataset.index];
        if (event.target.checked) chosen.add(item);
        else chosen.delete(item);
        summary();
      });
      body.addEventListener("click", event => {
        if (!event.target.matches(".ri-map")) return;
        const item = filtered[event.target.closest("tr").dataset.index];
        const picker = document.createElement("dialog");
        picker.className = "ri-picker";
        picker.innerHTML = `<label for="ri-port">匹配目的港 · ${escape(item.label)}</label>
          <input type="search" id="ri-port" placeholder="中文、英文或港口代码" role="combobox" aria-expanded="false" autocomplete="off" aria-autocomplete="list" aria-controls="ri-options">
          <ul role="listbox" id="ri-options" class="rq-port-options" hidden></ul>
          <button type="button" class="secondary">取消</button>`;
        document.body.append(picker);
        picker.onclose = () => picker.remove();
        picker.querySelector("button").onclick = () => picker.close();
        SitcRateQuote.portPicker(picker.querySelector("input"), picker.querySelector("ul"), ports, key => {
          if (!key) return;
          item.rate.destination = key;
          chosen.delete(item);
          picker.close();
          review();
        }, "没有匹配的港口，请先在后台补充港口资料");
        picker.showModal();
      });
      dates.onchange = search.oninput = render;
      all.onchange = () => {
        for (const item of filtered) {
          if (item.warning && all.checked) continue;
          if (!item.problem && all.checked) chosen.add(item);
          else chosen.delete(item);
        }
        render();
      };
      apply.onclick = () => {
        if (!chosen.size || getDraft() !== draft) return;
        const key = targets[kind];
        const replace = new Map([...chosen].filter(item => !item.problem).map(({rate}) => [rowKey(rate),rate]));
        if (!replace.size) return;
        draft[key] = [...(draft[key] || []).filter(old => !replace.has(rowKey(old))), ...replace.values()];
        if (east()) draft.rate_ports = { ...draft.rate_ports, ...importedPorts };
        draft.rate_port_aliases ||= {};
        for (const item of chosen) {
          if (item.rate.destination !== item.destination) draft.rate_port_aliases[kind + "/" + item.label] = item.rate.destination;
        }
        onChange();
        if (east()) document.querySelector('#ratesOrigin [value="' + [...chosen][0].rate.origin_code + '"]')?.click();
        dialog.close();
      };
      async function load(file, reference = false) {
        if (!file && !reference) return;
        reset();
        const extensions = east() ? /\.(xlsx|csv)$/i : /\.xlsx?$/i;
        if (!reference && (!extensions.test(file.name) || !file.size || file.size > 2097152)) {
          status.textContent = "请选择不超过 2 MB 的 " + (east() ? ".xlsx 或 .csv" : ".xls 或 .xlsx") + " 文件。";
          return;
        }
        const controller = request = new AbortController();
        const current = () => request === controller && !controller.signal.aborted;
        upload.hidden = false;
        drop.hidden = true;
        const filename = reference ? "东马市场价格原表" : file.name;
        find(".ri-upload span").textContent = filename;
        const progress = find("progress");
        progress.value = 0;
        progress.setAttribute("aria-label", filename);
        status.textContent = "正在核对工作表、港口和执行日期…";
        try {
          const base64 = reference ? "" : await new Promise((resolve,reject) => {
            const reader = new FileReader();
            reader.onprogress = e => { if (current()) progress.value = 60 * e.loaded / file.size; };
            reader.onload = () => resolve(reader.result.split(",")[1]);
            reader.onerror = () => reject(new Error("文件读取失败，请重新选择。"));
            reader.readAsDataURL(file);
          });
          const token = await getAccessToken();
          if (!current()) return;
          progress.value = 75;
          const endpoint = east() ? "./api/rates/east-my" : "./api/rates";
          const response = await fetch(endpoint + (reference ? "" : "/preview"), {
            method: reference ? "GET" : "POST", signal: controller.signal,
            headers: { "Content-Type":"application/json", ...(token ? { Authorization:"Bearer " + token } : {}) },
            body: reference ? undefined : JSON.stringify({base64,filename})
          });
          const data = await response.json();
          if (!current()) return;
          if (!response.ok) throw new Error(response.status === 404 ? "当前服务未启用运价导入，请使用已更新的 Node 服务。" : data.message);
          if (!targets[data.kind] || !data.rows?.length) throw new Error("未找到可识别的运价行。");
          kind = data.kind;
          rows = data.rows;
          importedPorts = data.ports || {};
          find("#ri-unread").textContent = data.unread || "";
          find("#ri-unread").hidden = !data.unread;
          for (const item of rows) {
            item.rate.source_file = filename;
            const alias = draft.rate_port_aliases?.[kind + "/" + item.label];
            item.rate.destination = !item.destination && valid.has(alias) ? alias : item.destination;
          }
          progress.value = 100;
          find(".ri-tools").hidden = find(".ri-table").hidden = false;
          const starts = [...new Set(rows.map(item => item.rate.valid_from).filter(Boolean))].sort().reverse();
          dates.replaceChildren(new Option("全部日期", ""), ...starts.map(day => new Option(day, day)));
          dates.parentElement.hidden = starts.length === 0;
          if (kind === "reefer" && starts.length) dates.value = starts[0];
          review();
        } catch (error) {
          if (current()) status.textContent = error instanceof SyntaxError || error instanceof TypeError
            ? "导入服务不可用，请确认使用本项目的 Node 服务。" : error.message;
        }
      }
      find(".ri-origin").onchange = reset;
      find("#ri-reference").onclick = () => load(null, true);
      async function download(mode) {
        try {
          const token = await getAccessToken();
          const response = await fetch("./api/rates/east-my/template-xlsx?mode=" + mode, {
            headers: token ? { Authorization:"Bearer " + token } : {}
          });
          if (response.status === 503) {
            status.textContent = (await response.json()).message;
            return;
          }
          if (!response.ok || !response.headers.get("content-type")?.includes("spreadsheetml")) throw new Error();
          const link = document.createElement("a");
          link.href = URL.createObjectURL(await response.blob());
          link.download = mode === "template" ? "东马运价维护模板.xlsx" : "东马市场价格表.xlsx";
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        } catch {
          status.textContent = "无法下载东马表，请确认已登录管理后台并使用更新后的 Node 服务。";
        }
      }
      find("#ri-template").onclick = () => download("template");
      find("#ri-original").onclick = () => download("current");
      input.onchange = () => load(input.files[0]);
      drop.ondragover = e => { e.preventDefault(); drop.classList.add("hover"); };
      drop.ondragleave = () => drop.classList.remove("hover");
      drop.ondrop = e => {
        e.preventDefault();
        drop.classList.remove("hover");
        if (e.dataTransfer.files.length === 1) load(e.dataTransfer.files[0]);
        else status.textContent = "请一次选择一份工作簿。";
      };
      find("[data-remove]").onclick = reset;
      dialog.querySelectorAll("[data-close]").forEach(b => b.onclick = () => dialog.close());
      dialog.onclose = () => { reset(); dialog.remove(); };
      dialog.showModal();
    });
  }
  globalThis.SitcRateImport = {mount};
})();
