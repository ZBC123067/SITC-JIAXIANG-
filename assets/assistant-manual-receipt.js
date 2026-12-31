(() => {
  "use strict";
  let serial = 0;
  function mount(host, item, request) {
    if (!item.canSupplement || !request) return;
    const { node, button, field, t, focus } = globalThis.SitcReviewFields;
    const prefix = "assistantSupplement-" + ++serial + "-";
    const manual = item.manual || {};
    const known = item.receipt || {};
    const values = { vessel: item.vessel, etd: item.etd?.slice(0, 10), ...known, ...manual };
    if (item.archivedOperator) {
      for (const [key, value] of Object.entries(item.archivedOperator)) if (!values[key]) values[key] = value;
      host.append(node("p", "official-field-help", t("备份保留了上次补录的内容。请在下方逐项重新核实后保存。",
        "Previous entries were restored for reference. Verify each value again before saving.")));
    }
    const today = manual.observedAt;
    if (today) host.append(node("p", "official-field-help", [
      t("人工核实资料", "Operator-verified document"), manual.reference || manual.siteBookingNo || manual.carrierBookingNo,
      new Date(today).toLocaleString(), globalThis.SitcBookingQuery.statusName(manual.status, document.documentElement.lang),
      manual.pending?.length ? t("资料待补全", "Incomplete details") : "",
    ].filter(Boolean).join(" · ")));
    function section(title, help) {
      const details = node("details", "assistant-supplement");
      const group = node("fieldset");
      const note = node("p", "official-field-help", help);
      group.disabled = true;
      group.addEventListener("keydown", event => {
        if (event.key === "Enter" && event.target.tagName === "INPUT") event.preventDefault();
      });
      details.addEventListener("toggle", () => { group.disabled = !details.open; });
      details.append(node("summary", "", title), group);
      group.append(note);
      host.append(details);
      return group;
    }
    const check = section(t("按号码核对官网", "Check a number on SITC"),
      t("只读查询「我的订舱」。仅在本票标记或原编号也吻合时更新官网回执。",
        "Read My bookings. The original number or task marker must also match before the official receipt can change."));
    const number = field({ id: prefix + "number", label: t("申请号、订舱号或提单号", "Application, booking or B/L number"),
      path: "lookup", required: true, value: manual.siteBookingNo || manual.carrierBookingNo || manual.billOfLadingNo || manual.applicationNo || "", max: 64 });
    const checkButton = button(t("只读核对", "Check on SITC"), async () => {
      if (!number.validate()) return focus(number.control);
      check.disabled = true;
      try { await request({ refresh: true, reference: number.control.value.trim() }); }
      finally { check.disabled = false; }
    });
    check.append(number.wrap, checkButton);
    const form = section(t("补录已核实的回执", "Add a verified carrier receipt"),
      t("至少填写一个已核实的编号。资料不全可先保存，信息齐全后生成标有人工来源的回执。官网状态和 iLog 待回写列表仅由官网核对更新。",
        "Enter at least one verified number. Complete entries generate a receipt labelled as operator-verified. Only a SITC check updates the official status and iLog queue."));
    const definitions = [
      ["siteBookingNo", "网站订舱号", "SITC website booking number", 64],
      ["applicationNo", "申请号", "Application number", 64, "EGBK"],
      ["carrierBookingNo", "正式订舱号", "Carrier booking number", 64, "BKSIT"],
      ["billOfLadingNo", "提单号", "Bill of lading number", 40], ["status", "船公司原始状态", "Carrier status", 64],
      ["routeName", "航线名称或代码", "Lane name or code"], ["vessel", "船名航次", "Vessel and voyage"],
      ["etd", "开航日 ETD", "ETD", 10], ["eta", "最终到达日 ETA", "Final ETA", 10],
      ["containers", "箱型箱量", "Containers", 300, "2×40HC + 1×20GP"],
    ];
    const grid = node("div", "official-booking-fields");
    const fields = {};
    for (const [key, label, english, max = 120, help] of definitions) {
      const detail = fields[key] = field({ id: prefix + key, path: "manual." + key, label: t(label, english),
        value: values[key] || "", max, help });
      if (key === "etd" || key === "eta") detail.control.type = "date";
      grid.append(detail.wrap);
    }
    const verifyLabel = node("label", "assistant-supplement-verify");
    const verified = node("input");
    verified.type = "checkbox";
    verified.required = true;
    const star = node("span", "official-required", " *");
    star.setAttribute("aria-hidden", "true");
    const label = node("span", "", t("已与本票船公司资料逐项核对", "I checked these details against this booking’s carrier documents"));
    label.append(star);
    verifyLabel.append(verified, label);
    const error = node("p", "official-field-error");
    error.setAttribute("role", "alert");
    error.id = prefix + "error";
    error.hidden = true;
    const identifiers = ["siteBookingNo", "applicationNo", "carrierBookingNo", "billOfLadingNo"];
    for (const key of identifiers) {
      const input = fields[key].control;
      input.setAttribute("aria-describedby", (input.getAttribute("aria-describedby") + " " + error.id).trim());
    }
    const save = button(t("保存人工核实资料", "Save verified details"), async () => {
      const values = Object.fromEntries(Object.entries(fields).map(([key, { control }]) => [key, control.value.trim()]));
      if (!identifiers.some(key => values[key])) {
        error.textContent = t("请至少填写一个已核实的编号。", "Enter at least one verified number.");
        error.hidden = false;
        return focus(fields.siteBookingNo.control);
      }
      if (!verified.checked) return focus(verified);
      form.disabled = true;
      try { await request({ manual: { ...values, verified: true } }); }
      finally { form.disabled = false; }
    });
    save.disabled = true;
    verified.onchange = () => { save.disabled = !verified.checked; };
    grid.oninput = () => {
      error.hidden = true;
      verified.checked = false;
      save.disabled = true;
    };
    form.append(grid, verifyLabel, error, save);
  }
  globalThis.SitcManualReceipt = { mount };
})();
