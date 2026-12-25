(() => {
  // The editor shows one page of destinations at a time (about 30 schedules), so opening and editing it
  // lays out a page rather than every schedule. A destination's schedules always stay together on one page.
  const PAGE_SIZE = 30;
  const columns = [
    ["from", "起点"], ["to", "终点"], ["vessel", "船名"], ["voyage", "航次"], ["service", "航线"],
    ["depart", "离港日"], ["arrive", "抵港日"], ["duration", "航程"], ["terminalTo", "目的码头"]
  ];
  const dates = ["depart", "arrive"];
  const portFields = ["from", "to"];
  const destinationKeys = data => (data?.destination_groups || []).flatMap(group => group.ports);
  const originKey = data => data.origin || "Shanghai";
  const portName = (data, key) => data.ports?.[key]?.zh || key;
  // The date of a stored time, or "" when there is no such day.
  function day(value) {
    const text = /^\d{4}-\d{2}-\d{2}/.exec(value || "")?.[0];
    const time = Date.parse(text);
    return time && new Date(time).toISOString().startsWith(text) ? text : "";
  }
  // Imported times stay as they are while the person keeps the date.
  const keepTime = (stored, picked) => day(stored) === picked ? stored : picked;

  function sailingDays(etd, eta) {
    const days = Math.round((Date.parse(day(eta)) - Date.parse(day(etd))) / 864e5);
    return days >= 0 ? days : null;
  }
  function findPort(data, text) {
    const term = text.trim().toLowerCase();
    return Object.keys(data.ports || {}).find(key =>
      [key, data.ports[key].zh, data.ports[key].en, data.ports[key].code].some(label => label?.toLowerCase() === term)) || "";
  }

  // Everything a customer would see wrongly. Each entry names its field, so the editor can open and mark it.
  function check(data) {
    const problems = [];
    const ids = new Map();
    const origin = originKey(data);
    for (const destination of destinationKeys(data)) {
      (data.schedules?.[destination] || []).forEach((schedule, index) => {
        const add = (field, message, leg) => problems.push({ destination, index, leg, field, message });
        const { id, etd, eta, legs = [] } = schedule;
        if (!id) add("id", "请填写方案 ID。");
        else if (ids.has(id)) add("id", `与${portName(data, ids.get(id))}的另一方案重复。`);
        else ids.set(id, destination);
        if (!day(etd)) add("etd", "请选择开船日。");
        if (!day(eta)) add("eta", "请选择到港日。");
        else if (day(eta) < day(etd)) add("eta", "到港日须等于或晚于开船日。");
        if (!legs.length) add("legs", "请至少添加一个船段。");
        legs.forEach((leg, i) => {
          const before = legs[i - 1];
          const last = i === legs.length - 1;
          for (const field of portFields) if (!data.ports?.[leg[field]]) add(field, "请从候选列表选择港口。", i);
          if (data.ports?.[leg.from] && leg.from !== (before ? before.to : origin)) {
            add("from", before ? "须与上一段的终点相同。" : `首段须从${portName(data, origin)}出发。`, i);
          }
          if (last && data.ports?.[leg.to] && leg.to !== destination) add("to", `末段须到达${portName(data, destination)}。`, i);
          // The connecting vessel may still be open. The first one may not.
          if (!i || leg.vessel || leg.voyage) {
            if (!leg.vessel) add("vessel", "请填写船名。", i);
            if (!leg.voyage) add("voyage", "请填写航次。", i);
          }
          const from = day(leg.depart), to = day(leg.arrive);
          if (!i && from !== day(etd)) add("depart", "须与开船日相同。", i);
          if (before && from && from < day(before.arrive)) add("depart", "须等于或晚于上一段抵港日。", i);
          if (!to) add("arrive", "请选择抵港日。", i);
          else if (to < (from || day(before?.arrive))) add("arrive", "须等于或晚于离港日。", i);
          else if (last && to !== day(eta)) add("arrive", "须与到港日相同。", i);
        });
      });
    }
    return problems;
  }

  // Edits stay on this page until the draft is saved. Only a checked draft may be published.
  function mount({ editor, status, addButton, getDraft, esc, onChange }) {
    let page = 0;
    let showMissing = false;

    const list = key => getDraft().schedules[key] || [];
    function pages() {
      const result = [];
      let current = [], count = 0;
      for (const destination of destinationKeys(getDraft())) {
        const size = Math.max(1, list(destination).length);
        if (current.length && count + size > PAGE_SIZE) { result.push(current); current = []; count = 0; }
        current.push(destination); count += size;
      }
      if (current.length) result.push(current);
      return result.length ? result : [[]];
    }
    function pager(all, place) {
      const draft = getDraft();
      const sum = keys => keys.reduce((total, key) => total + list(key).length, 0);
      const options = all.map((keys, index) => {
        const range = keys.length ? [portName(draft, keys[0]), keys.length > 1 ? portName(draft, keys.at(-1)) : ""].filter(Boolean).join(" – ") : "—";
        return `<option value="${index}"${index === page ? " selected" : ""}>第 ${index + 1} 页 · ${esc(range)} · ${sum(keys)} 个方案</option>`;
      }).join("");
      return `<nav class="schedule-pager" aria-label="船期分页${place === "bottom" ? "（底部）" : ""}">
        <button type="button" class="secondary small" data-schedule-page="prev"${page === 0 ? " disabled" : ""}>‹ 上一页</button>
        <label><span class="schedule-pager-label">跳到</span><select data-schedule-jump aria-label="选择船期页">${options}</select></label>
        <button type="button" class="secondary small" data-schedule-page="next"${page >= all.length - 1 ? " disabled" : ""}>下一页 ›</button>
        ${place === "top" ? `<span class="schedule-pager-total">共 ${sum(all.flat())} 个方案 · ${all.flat().length} 个目的港 · ${all.length} 页</span>` : ""}
      </nav>`;
    }

    const summary = ({ etd, eta, legs = [] }) => {
      const days = sailingDays(etd, eta);
      return `${days == null ? "—" : `${days} 天`} · ${legs.length > 1 ? `中转 ${legs.length - 1} 次` : "直达"}`;
    };
    function card(destination, schedule, index) {
      const title = portName(getDraft(), destination);
      const date = (field, label) => `<label>${label}<input data-s="${field}" type="date" required value="${esc(day(schedule[field]))}"></label>`;
      const legs = (schedule.legs || []).map((leg, i) => `<tr class="leg-row" data-leg="${i}">
        ${columns.map(([field, label]) => {
          const kind = dates.includes(field) ? `type="date" value="${esc(day(leg[field]))}"` :
            portFields.includes(field) ? `list="schedulePorts" value="${esc(portName(getDraft(), leg[field]))}"` : `value="${esc(leg[field])}"`;
          return `<td><input data-l="${field}" aria-label="第 ${i + 1} 段${label}" ${kind}></td>`;
        }).join("")}
        <td><button type="button" class="danger small" data-delete-leg="${i}" aria-label="删除第 ${i + 1} 个船段">移除</button></td>
      </tr>`).join("");
      return `<article class="schedule-card-admin" data-index="${index}">
        <div class="schedule-fields">
          <label>方案 ID<input data-s="id" required value="${esc(schedule.id)}"></label>
          ${date("etd", "开船日 ETD")}${date("eta", "到港日 ETA")}
          <div class="schedule-summary"><span>航程</span><output>${summary(schedule)}</output></div>
        </div>
        <div class="legs table-scroll">
          <table aria-label="${esc(title)}船段">
            <thead><tr>${columns.map(([, label]) => `<th scope="col">${label}</th>`).join("")}<th scope="col">操作</th></tr></thead>
            <tbody>${legs || '<tr><td class="table-empty" colspan="10"><span>暂无船段</span></td></tr>'}</tbody>
          </table>
        </div>
        <div class="actions"><button type="button" class="secondary small" data-add-leg>＋ 添加船段</button><button type="button" class="danger small" data-delete-schedule>删除方案</button></div>
      </article>`;
    }

    function render({ destination, animate = false } = {}) {
      const draft = getDraft();
      const all = pages();
      if (destination) page = Math.max(0, all.findIndex(keys => keys.includes(destination)));
      page = Math.min(page, all.length - 1);
      editor.innerHTML = `<datalist id="schedulePorts">${Object.entries(draft.ports || {}).map(([key, port]) =>
          `<option value="${esc(portName(draft, key))}">${esc([port.en, port.code].filter(Boolean).join(" · "))}</option>`).join("")}</datalist>
        ${pager(all, "top")}<div class="schedule-page">${all[page].map(key => `<section class="schedule-group" data-destination="${esc(key)}">
          <h3>${esc(portName(draft, key))}<button type="button" class="secondary small" data-add-to="${esc(key)}">＋ 新方案</button></h3>
          ${list(key).map((schedule, index) => card(key, schedule, index)).join("") || "<p>暂无船期。</p>"}
        </section>`).join("")}</div>${all.length > 1 ? pager(all, "bottom") : ""}`;
      if (animate) editor.querySelector(".schedule-page").classList.add("is-entering");
      if (showMissing) mark(check(draft));
    }

    const place = node => {
      const box = node.closest(".schedule-card-admin");
      return { box, destination: box.closest(".schedule-group").dataset.destination, index: Number(box.dataset.index) };
    };
    function collect() {
      const draft = getDraft();
      // Only the shown page is in the editor. The other destinations keep their draft schedules.
      editor.querySelectorAll(".schedule-group").forEach(group => {
        const destination = group.dataset.destination;
        const stored = list(destination);
        draft.schedules[destination] = [...group.querySelectorAll(".schedule-card-admin")].map(box => {
          const previous = stored[box.dataset.index];
          const get = field => box.querySelector(`[data-s="${field}"]`).value.trim();
          const legs = [...box.querySelectorAll(".leg-row")].map(row => {
            const before = previous.legs[row.dataset.leg];
            const leg = Object.fromEntries(columns.map(([field]) => {
              const value = row.querySelector(`[data-l="${field}"]`).value.trim();
              return [field, dates.includes(field) ? keepTime(before[field] || "", value) :
                portFields.includes(field) ? findPort(draft, value) || value : value];
            }));
            // Details that the editor does not show belong to one sailing. Another vessel or date drops them.
            const same = ["from", "to", "vessel", "voyage", "depart", "arrive"].every(field => (before[field] || "") === leg[field]);
            return same ? { ...before, ...leg } : leg;
          });
          const etd = keepTime(previous.etd, get("etd")), eta = keepTime(previous.eta, get("eta"));
          return { ...previous, id: get("id"), origin: originKey(draft), destination, etd, eta,
            days: sailingDays(etd, eta) ?? previous.days, transfers: Math.max(0, legs.length - 1), legs };
        });
      });
    }

    const inputFor = ({ destination, index, leg, field }) => {
      const box = editor.querySelector(`.schedule-group[data-destination="${CSS.escape(destination)}"] .schedule-card-admin[data-index="${index}"]`);
      if (!box || field === "legs") return box?.querySelector("[data-add-leg]");
      return leg === undefined ? box.querySelector(`[data-s="${field}"]`) : box.querySelector(`[data-leg="${leg}"] [data-l="${field}"]`);
    };
    // An empty field is only marked once the person has left it, or has tried to publish.
    function mark(problems) {
      if (!problems.length) showMissing = false;
      editor.querySelectorAll(".r-error").forEach(note => note.remove());
      editor.querySelectorAll("[aria-invalid]").forEach(input => {
        input.removeAttribute("aria-invalid");
        input.removeAttribute("aria-describedby");
      });
      problems.forEach((problem, number) => {
        const input = inputFor(problem);
        if (!input || input.hasAttribute("aria-invalid") || !(showMissing || input.value || input.dataset.left)) return;
        const note = document.createElement("small");
        note.className = "r-error";
        note.id = "schedule-problem-" + number;
        note.textContent = problem.message;
        input.setAttribute("aria-invalid", "true");
        input.setAttribute("aria-describedby", note.id);
        if (problem.field === "legs") input.closest(".actions").before(note);
        else input.after(note);
      });
    }
    function changed() {
      collect();
      onChange();
    }
    // The first leg leaves on the ETD, the last one arrives on the ETA, and each leg starts where the last one ended.
    function follow(input) {
      const { box } = place(input);
      const rows = [...box.querySelectorAll(".leg-row")];
      const row = rows.indexOf(input.closest(".leg-row"));
      const own = field => box.querySelector(`[data-s="${field}"]`);
      const leg = (index, field) => rows[index]?.querySelector(`[data-l="${field}"]`);
      const twin = {
        etd: () => leg(0, "depart"), eta: () => leg(rows.length - 1, "arrive"),
        depart: () => row === 0 && own("etd"), arrive: () => row === rows.length - 1 && own("eta"),
        to: () => leg(row + 1, "from"), from: () => leg(row - 1, "to")
      }[input.dataset.s || input.dataset.l]?.();
      if (twin) twin.value = input.value;
    }

    // Returns the number of schedules that cannot be published yet, and opens the first of them.
    function review() {
      collect();
      const problems = check(getDraft());
      showMissing = problems.length > 0;
      if (!showMissing) { mark([]); return 0; }
      render({ destination: problems[0].destination });
      return new Set(problems.map(({ destination, index }) => destination + "/" + index)).size;
    }
    function focusProblem() {
      const input = editor.querySelector("[aria-invalid]");
      input?.focus({ preventScroll: true });
      input?.scrollIntoView({ block: "center" });
    }

    function showPage(next) {
      collect();
      page = next;
      render({ animate: true });
      editor.closest(".panel").scrollIntoView({ block: "start" });
      editor.querySelector(".schedule-pager select")?.focus({ preventScroll: true });
    }
    function addSchedule(destination) {
      if (!destination) return;
      const draft = getDraft();
      const origin = originKey(draft);
      const prefix = draft.ports[origin]?.code?.slice(2) || "SHA";
      collect();
      draft.schedules[destination] = [...list(destination), {
        id: `${prefix}-${Date.now()}-${list(destination).length}`, origin, destination, days: 0, transfers: 0, etd: "", eta: "", legs: []
      }];
      render({ destination });
      onChange();
      const added = editor.querySelector(`.schedule-group[data-destination="${CSS.escape(destination)}"] .schedule-card-admin:last-child`);
      added.scrollIntoView({ block: "center" });
      added.querySelector('[data-s="etd"]').focus({ preventScroll: true });
    }
    function redraw(destination, index, selector) {
      render();
      onChange();
      const group = editor.querySelector(`.schedule-group[data-destination="${CSS.escape(destination)}"]`);
      (group.querySelector(`.schedule-card-admin[data-index="${index}"] ${selector}`) || group.querySelector("[data-add-to]")).focus({ preventScroll: true });
    }

    editor.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (!button) return;
      const step = button.dataset.schedulePage;
      if (step) return showPage(page + (step === "next" ? 1 : -1));
      if (button.dataset.addTo) return addSchedule(button.dataset.addTo);
      if (!button.closest(".schedule-card-admin")) return;
      const { destination, index } = place(button);
      collect();
      const draft = getDraft();
      const schedule = list(destination)[index];
      if (button.hasAttribute("data-delete-schedule")) {
        const known = [day(schedule.etd), schedule.legs[0]?.vessel, schedule.legs[0]?.voyage].filter(Boolean).join(" ");
        if (known && !confirm(`从草稿中删除${portName(draft, destination)} ${known} 这个方案？发布后前台不再显示。`)) return;
        list(destination).splice(index, 1);
        redraw(destination, index, "[data-delete-schedule]");
      } else if (button.hasAttribute("data-add-leg")) {
        const last = schedule.legs.at(-1);
        schedule.legs.push({ from: last?.to || schedule.origin, to: destination, vessel: "", voyage: "", service: "",
          depart: last ? "" : schedule.etd, arrive: schedule.eta, duration: "", terminalTo: draft.ports[destination]?.terminal || "" });
        redraw(destination, index, ".leg-row:last-child input");
      } else if (button.dataset.deleteLeg) {
        const leg = schedule.legs[button.dataset.deleteLeg];
        const known = [leg.vessel, leg.voyage].filter(Boolean).join(" ");
        if (known && !confirm(`从该方案中移除 ${known} 这个船段？`)) return;
        schedule.legs.splice(button.dataset.deleteLeg, 1);
        redraw(destination, index, "[data-add-leg]");
      }
    });
    editor.addEventListener("input", event => {
      if (event.target.closest(".schedule-card-admin")) onChange();
    });
    editor.addEventListener("change", event => {
      const input = event.target;
      if (input.matches("[data-schedule-jump]")) return showPage(Number(input.value));
      // A port may be typed by either name or its code. The list then shows it like the others.
      if (portFields.includes(input.dataset.l)) input.value = portName(getDraft(), findPort(getDraft(), input.value) || input.value);
      follow(input);
      changed();
      const { box, destination, index } = place(input);
      box.querySelector("output").textContent = summary(list(destination)[index]);
      mark(check(getDraft()));
    });
    editor.addEventListener("focusout", event => {
      const input = event.target;
      if (!input.closest(".schedule-card-admin") || !input.matches("input") || input.value) return;
      input.dataset.left = "1";
      // A new line of text would move the button away while it is being clicked.
      if (!event.relatedTarget?.matches("button")) mark(check(getDraft()));
    });
    addButton.onclick = () => addSchedule(destinationKeys(getDraft())[0]);

    return {
      render, collect, review, focusProblem,
      status(message, error = false) {
        status.textContent = message;
        status.classList.toggle("r-error", error);
      }
    };
  }

  globalThis.SitcAdminSchedules = { check, mount };
})();
