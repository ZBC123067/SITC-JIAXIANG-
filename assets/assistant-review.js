(() => {
  "use strict";

  const maxBytes = 25 * 1024 * 1024;
  const maxFiles = 4;
  // Sections and labels follow the booking assistant's「核对资料」tab and the SITC booking form.
  const sections = [
    ["basic", ["actualShipper", "bookingParty", "transportTerms", "payType", "freeTime", "billType"]],
    ["shipperSection", ["shipper"]],
    ["consigneeSection", ["consignee", "notify"]],
    ["cargo", ["commodity", "commodityName", "grossWeight", "netWeight", "volume", "packages", "packageType", "packageDesc", "hsCode", "shippingMark", "remark", "priceRemark"]],
  ];
  const multiline = new Set(["shipper", "consignee", "notify", "commodity", "remark", "priceRemark"]);
  const required = {
    TH: new Set(["actualShipper", "transportTerms", "payType", "freeTime", "shipper", "consignee", "commodity", "commodityName", "grossWeight", "packageType", "packageDesc"]),
    other: new Set(["commodity", "grossWeight"]),
  };
  const copies = {
    zh: {
      taskSearch: "搜索资料名称、文件、港口、船名航次或订舱号码", taskFilter: "处理状态", taskAll: "全部", taskOpen: "待处理",
      taskSaved: "已尝试提交", taskStage: "将本票加入任务",
      repeatConfirm: "已核对原回执，客户明确要求使用相同资料另订一票。",
      repeatNotice: number => "同一航次已有相同资料的订舱 " + number + "。如需另订，请单独确认。",
      duplicateNotice: number => "同一航次的相同资料已有结果待核对的提交 " + number + "。请先到「我的订舱」核实，勿重复提交。",
      repeatSubmit: "确认另订一票并提交",
      supplement: "补充资料类型", generalFiles: "本票资料", dgExcel: "危险品明细 Excel",
      dgHint: "仅导入危险品明细，按 UN 号匹配。请先核对文件所属订舱，再逐项确认冲突。",
      dgFormat: "请选择一份本票危险品明细，XLS 或 XLSX，最多 25 MB。",
      dgDone: n => "已读取 " + n + " 行危险品明细，请核对 UN 号、重量和来源冲突。",
      fileBusy: "正在核对 MSDS 原件…", uploadBusy: "正在向 SITC 上传并核对本票 MSDS…",
      uploadUnknown: "上传结果待核实，请复核官网附件窗口，勿重复上传。",
      bookingParty: "订舱方", billType: "提单类型", priceRemark: "价格备注",
      unNos: "对应 UN 号", unHelp: "多个四位 UN 号用逗号分隔。", msdsMissing: "请提供对应 UN 号的 MSDS 原件。",
      acceptCurrent: "已核对，保留当前值", checkValue: label => "请核对" + label,
      copyPending: "复制待补清单", copyOther: "复制英文清单", copied: "已复制", editedTitle: "请保存修改并重新核对官网表单",
      draftId: "官网草稿号", siteCreatedAt: "官网创建时间",
      splitPending: "请先点「识别并加入任务」，再选择要查船期的客户。",
      unread: "资料还未成功识别，请检查内容或清除资料后再查船期。",
      materialMode: "资料导入方式", mergeFiles: "合并为一票", splitFiles: "按客户分票", taskAdd: "识别并加入任务",
      taskTitle: "资料名称（选填）", taskTitleHint: "留空时使用订舱方、文件名或品名。",
      batchFormats: "Excel、Word、PDF、TXT，最多 20 个，共 25 MB", batchFileCount: "分票导入每次最多 20 份文件。",
      filesBusy: "请等文件读取完成，或移除无法读取的文件。",
      title: "核对资料", region: "业务地区", th: "泰国", id: "印尼", my: "西马",
      dateOrder: "资料日期格式", auto: "自动识别", dmy: "日/月/年", mdy: "月/日/年",
      files: "拖入或选择资料文件", formats: "Excel、Word、PDF、TXT，最多 4 个，共 25 MB",
      customerText: "粘贴客户资料",
      readBusy: "正在解析客户资料…", readDone: "资料已解析。",
      addMaterial: "补充客户资料", addMaterialHint: "选择或粘贴后自动解析，并填入当前 SITC 订舱表单。", save: "保存修改并填入官网", check: "复核官网必填项",
      confirm: "我已核对航次及资料，确认提交至 SITC。", submit: "提交订舱",
      receiptCheck: "核对提交回执", remove: "删除", fileFormat: "请选择 Excel、Word、PDF 或 TXT 资料。",
      fileLimit: "资料合计最多 25 MB，请移除较大的文件后重试。", readFailed: "无法读取该文件，请重新选择。",
      fileCount: "一次最多导入 4 个资料文件。",
      importBusy: "正在解析资料并填入 SITC 官网表单…",
      saveBusy: "正在把修改填入 SITC 官网表单…", reviewBusy: "正在核对官网表单和必填项…",
      readyTitle: "订舱资料已齐", notesTitle: count => `订舱资料已齐，另有 ${count} 项提示请核对`,
      missingTitle: count => `${count} 项需要补全或核对`, emptyTitle: "导入客户资料",
      submitBusy: "正在向 SITC 提交订舱，请等待官网回执…", submitted: "SITC 已接收订舱申请。",
      uncertain: "SITC 提交结果待核对。请先在本站「网上订舱 → 我的订舱」核对本票，避免重复提交。",
      fieldMissing: label => `${label}未提供`,
      basic: "基础信息", shipperSection: "发货人信息", consigneeSection: "收货人信息", cargo: "货物信息",
      containers: "下货纸箱信息", addContainer: "添加一行", row: index => `序号 ${index}`,
      containerMissing: "箱型、数量和货类未提供，请添加一行。",
      actualShipper: "实际发货人", transportTerms: "运输条款", payType: "付款方式", freeTime: "F/T审批号",
      shipper: "发货人名称", consignee: "收货人名称", notify: "通知方", commodity: "货描", commodityName: "品名名称",
      grossWeight: "总毛重 KG", netWeight: "总净重 KG", volume: "总体积 CBM", packages: "件数", packageType: "包装类型",
      packageDesc: "包装描述", hsCode: "HS CODE", shippingMark: "唛头", remark: "备注",
      type: "箱型", quantity: "数量", cargoType: "货类",
      applicationNo: "SITC 申请号", carrierBookingNo: "正式订舱号", billOfLadingNo: "提单号", siteBookingNo: "官网记录号", status: "官网状态",
    },
    en: {
      taskSearch: "Search tasks, files, ports, sailings or booking numbers", taskFilter: "Task status", taskAll: "All", taskOpen: "Open",
      taskSaved: "Submission attempted", taskStage: "Add this booking to tasks",
      repeatConfirm: "I checked the previous receipt and the customer explicitly requested another booking with these details.",
      repeatNotice: number => "An identical booking already exists for this sailing (" + number + "). Confirm an additional booking separately.",
      duplicateNotice: number => "An unverified submission already exists for this sailing " + number + ". Check My bookings before proceeding.",
      repeatSubmit: "Submit an additional booking",
      supplement: "Supplement type", generalFiles: "Booking details", dgExcel: "Dangerous goods Excel",
      dgHint: "Only dangerous goods details are imported. Check that the file belongs to this booking, then review the matches by UN number.",
      dgFormat: "Choose one XLS or XLSX file for this booking, up to 25 MB.",
      dgDone: n => "Read " + n + " dangerous goods rows. Check UN numbers, weights and conflicts.",
      fileBusy: "Checking the original MSDS…", uploadBusy: "Uploading the MSDS and checking the SITC response…",
      uploadUnknown: "Upload unconfirmed. Check the attachment on SITC before proceeding.",
      bookingParty: "Booking party", billType: "Bill of lading type", priceRemark: "Price remarks",
      unNos: "Associated UN numbers", unHelp: "Separate four-digit UN numbers with commas.", msdsMissing: "Supply the MSDS for the corresponding UN number.",
      acceptCurrent: "Verified, keep current value", checkValue: label => "Check " + label,
      copyPending: "Copy missing items", copyOther: "Copy in Chinese", copied: "Copied", editedTitle: "Save your changes and check the SITC form again",
      draftId: "Draft ID", siteCreatedAt: "Created on SITC",
      splitPending: "Add the separate tasks and load the customer before searching.",
      unread: "Check the unread material or clear it before searching.",
      materialMode: "Import mode", mergeFiles: "One booking", splitFiles: "Separate tasks", taskAdd: "Read and add tasks",
      taskTitle: "Task name (optional)", taskTitleHint: "Defaults to the booking party, file name or commodity.",
      batchFormats: "Excel, Word, PDF or TXT, up to 20 files and 25 MB total", batchFileCount: "Choose up to 20 files for separate tasks.",
      filesBusy: "Wait for files to finish loading or remove unreadable files.",
      title: "Review details", region: "Region", th: "Thailand", id: "Indonesia", my: "West Malaysia",
      dateOrder: "Date format", auto: "Auto detect", dmy: "Day / month / year", mdy: "Month / day / year",
      files: "Drop or choose booking files", formats: "Excel, Word, PDF or TXT, up to 4 files and 25 MB total",
      customerText: "Paste customer details",
      readBusy: "Reading the customer details…", readDone: "Customer details read.",
      addMaterial: "Add customer details", addMaterialHint: "Files or pasted text are read at once and filled into the current SITC booking form.", save: "Save changes to SITC", check: "Check required fields",
      confirm: "I have reviewed the voyage and details and confirm submission to SITC.", submit: "Submit booking",
      receiptCheck: "Check receipt", remove: "Remove", fileFormat: "Choose an Excel, Word, PDF or TXT file.",
      fileLimit: "Files can total up to 25 MB. Remove larger files and try again.", readFailed: "Unable to read this file. Please select it again.",
      fileCount: "Choose up to 4 files at a time.",
      importBusy: "Reading the customer details and filling the SITC form…",
      saveBusy: "Filling your changes into the SITC form…", reviewBusy: "Checking the SITC form and required fields…",
      readyTitle: "Booking details complete", notesTitle: count => `Booking details complete, ${count} note${count === 1 ? "" : "s"} to check`,
      missingTitle: count => `${count} item${count === 1 ? "" : "s"} to complete or check`, emptyTitle: "Import customer details",
      submitBusy: "Submitting to SITC and waiting for its receipt…", submitted: "SITC received the booking application.",
      uncertain: "Submission is pending verification. Check this booking under e-booking → My bookings before attempting another submission.",
      fieldMissing: label => `${label} is missing`,
      basic: "Basic details", shipperSection: "Shipper", consigneeSection: "Consignee", cargo: "Cargo",
      containers: "Containers", addContainer: "Add a row", row: index => `Row ${index}`,
      containerMissing: "Container type, quantity and cargo type are missing. Add a row.",
      actualShipper: "Actual shipper", transportTerms: "Transport terms", payType: "Pay type", freeTime: "F/T approval no.",
      shipper: "Shipper name", consignee: "Consignee name", notify: "Notify party", commodity: "Cargo description", commodityName: "Commodity name",
      grossWeight: "Gross weight KG", netWeight: "Net weight KG", volume: "Volume CBM", packages: "Packages", packageType: "Package type",
      packageDesc: "Package description", hsCode: "HS CODE", shippingMark: "Shipping mark", remark: "Remark",
      type: "Container type", quantity: "Quantity", cargoType: "Cargo type",
      applicationNo: "SITC application number", carrierBookingNo: "Carrier booking number", billOfLadingNo: "Bill of lading number", siteBookingNo: "SITC record number", status: "SITC status",
    },
  };

  function mount({ form, request, lockForm, onMaterial, showAttempt, currentMaterial }) {
    const el = suffix => document.getElementById(`officialAssistant${suffix}`);
    const panel = el("Review");
    const fields = el("ReviewFields");
    const files = el("Files");
    const drop = el("Drop");
    const list = el("FileList");
    const fileError = el("FileError");
    const input = document.getElementById("officialCustomerText");
    const message = el("ReviewStatus");
    const acknowledgement = el("Confirm");
    const repeat = el("Repeat");
    let duplicate, readyForRepeat = false;
    const submit = el("Submit");
    const receiptCheck = el("ReceiptCheck");
    const receipts = globalThis.SitcAssistantReceipts;
    const editor = el("Form");
    const banner = el("Banner");
    let locale = "zh";
    let id, filesSelected = [], ready = false, edited = false, busy = false, reading = false, submitting = false, outcome;
    let snapshotDocument = null, pendingItems = [], siteReady = false, refill = false;
    let generation = 0, lastText = "", queued = false, readFailed = false;
    const t = (key, ...args) => {
      const value = copies[locale][key];
      return typeof value === "function" ? value(...args) : value;
    };

    const taskTools = globalThis.SitcAssistantTasks.mount({
      form, request, showAttempt,
      currentMaterial,
      hasUnparsed: () => pendingMaterial() || (batchMode() && (filesSelected.length || input.value.trim())),
      stateChanged: () => controls(),
      locked: () => submitting || busy || reading,
      aiSource() {
        const materialId = currentMaterial();
        const dateOrder = form.elements["assistant-date-order"].value;
        if (batchMode() && (filesSelected.length || input.value.trim())) return;
        if (materialId && !pendingMaterial()) return { materialId, dateOrder };
        if (!filesSelected.length && input.value.trim()) return { customerText: input.value.trim(), dateOrder };
      },
      aiLabel(path) {
        const key = path.split(".").at(-1);
        return typeof copies[locale][key] === "string" ? t(key) : null;
      },
      material() {
        if (filesSelected.some(item => item.reading || item.failed)) { displayError("filesBusy"); return; }
        return { customerText: input.value.trim(), files: filesSelected.map(item => ({ name: item.file.name, base64: item.base64 })),
          region: form.elements["assistant-region"].value, dateOrder: form.elements["assistant-date-order"].value };
      },
      apply(output) { clearImport(); displayError(); onMaterial(output, true); },
      clear() { clearImport(); displayError(); onMaterial({}, true); },
    });
    const attachments = globalThis.SitcReviewAttachments.mount(el("Attachments"), (payload, accept = showSnapshot) =>
      run("attachment", payload, payload.action === "upload" ? "uploadBusy" : "fileBusy", accept));
    const batchMode = () => taskTools.split() && !id;
    const supplement = form.elements["assistant-supplement"];
    const dgMode = () => Boolean(id) && supplement.value === "dg";
    const pendingMaterial = () => readFailed || filesSelected.some(item => !item.parsed) || input.value.trim() !== lastText;
    function controls() {
      fields.disabled = busy || Boolean(outcome);
      el("Duplicate").hidden = !duplicate || Boolean(outcome) || edited;
      repeat.closest("label").hidden = !readyForRepeat;
      repeat.disabled = !readyForRepeat || busy || edited || pendingMaterial();
      if (duplicate) el("DuplicateNotice").textContent = t(duplicate.canRepeat ? "repeatNotice" : "duplicateNotice",
        duplicate.reference || duplicate.attemptedAt?.slice(0, 10) || "");
      acknowledgement.disabled = !ready || Boolean(duplicate && !repeat.checked) || edited || busy || Boolean(outcome) || pendingMaterial();
      submit.textContent = t(readyForRepeat ? "repeatSubmit" : "submit");
      submit.disabled = acknowledgement.disabled || !acknowledgement.checked;
      el("Check").disabled = edited || busy;
      el("Save").hidden = !edited && !refill;
      el("Save").disabled = busy;
      receiptCheck.disabled = busy;
      receiptCheck.hidden = !outcome;
      document.getElementById("officialTaskAdd").hidden = !batchMode();
      const format = drop.querySelector('[data-review-text="formats"]');
      if (format) format.textContent = t(dgMode() ? "dgFormat" : batchMode() ? "batchFormats" : "formats");
      files.disabled = input.disabled = Boolean(outcome) || busy || taskTools.busy || edited;
      files.multiple = !dgMode();
      files.accept = dgMode() ? ".xlsx,.xls" : ".xlsx,.xls,.docx,.doc,.pdf,.txt";
      input.closest(".official-import-cell").hidden = dgMode();
      drop.closest(".official-import-grid").classList.toggle("dg-only", dgMode());
      el("Supplement").hidden = !id || Boolean(outcome);
      el("Supplement").disabled = files.disabled || reading || pendingMaterial();
      el("SupplementHint").hidden = !dgMode();
      for (const radio of form.elements["assistant-date-order"]) radio.disabled = files.disabled || reading;
      taskTools.controls();
      panel.setAttribute("aria-busy", String(busy));
    }

    function changed() {
      taskTools.clearPreview();
      repeat.checked = false;
      acknowledgement.checked = false;
      controls();
    }

    function displayError(key = "", text = "") {
      const value = text || (key ? t(key) : "");
      fileError.hidden = !value;
      fileError.textContent = value;
    }

    function fileRow(file) {
      const element = document.createElement("li");
      const label = document.createElement("span");
      const remove = document.createElement("button");
      const progress = document.createElement("progress");
      const reader = new FileReader();
      const item = { file, reader, reading: true, failed: false };
      label.textContent = file.name;
      remove.type = "button";
      remove.className = "official-booking-secondary";
      remove.textContent = t("remove");
      remove.setAttribute("aria-label", `${t("remove")} ${file.name}`);
      progress.max = file.size;
      progress.value = 0;
      progress.setAttribute("aria-label", file.name);
      element.append(label, progress, remove);
      remove.addEventListener("click", () => {
        if (reading || taskTools.busy || busy || edited) return;
        filesSelected = filesSelected.filter(value => value !== item);
        reader.abort();
        element.remove();
        list.hidden = !filesSelected.length;
        if (!filesSelected.some(value => value.failed)) { displayError(); readFailed = false; }
        changed();
        if (!id && !batchMode()) {
          if (!filesSelected.length && !input.value.trim()) onMaterial({}, true);
          else parseWhenReady();
        }
      });
      reader.addEventListener("progress", event => { progress.value = event.loaded; });
      reader.addEventListener("load", () => {
        item.base64 = String(reader.result).split(",", 2)[1];
        progress.value = file.size;
        item.reading = false;
        controls();
        // Files are read as soon as every chosen file has loaded; there is no separate read step.
        parseWhenReady();
      });
      reader.addEventListener("error", () => {
        item.reading = false;
        item.failed = true;
        displayError("readFailed");
        controls();
      });
      filesSelected.push(item);
      list.append(element);
      list.hidden = false;
      reader.readAsDataURL(file);
    }

    function chooseFiles(selection) {
      if (reading || taskTools.busy || busy || outcome || edited) return;
      const next = Array.from(selection);
      if (dgMode() && (filesSelected.length || next.length !== 1 || !/\.xlsx?$/i.test(next[0].name))) return displayError("dgFormat");
      if (next.some(file => !file.size || !/\.(?:xlsx?|docx?|pdf|txt)$/i.test(file.name))) return displayError("fileFormat");
      if (filesSelected.length + next.length > (batchMode() ? 20 : maxFiles)) return displayError(batchMode() ? "batchFileCount" : "fileCount");
      const total = [...filesSelected.map(item => item.file), ...next].reduce((sum, file) => sum + file.size, 0);
      if (total > maxBytes) return displayError("fileLimit");
      if (!filesSelected.some(item => item.failed)) displayError();
      next.forEach(fileRow);
      if (next.length) changed();
    }

    const requiredSet = () => required[snapshotDocument?.region === "TH" ? "TH" : "other"];

    const ui = globalThis.SitcReviewFields;
    let cargoView, catalog = {}, issues = [], sources = {}, unused = {}, unusedOpen, siteDefaults = {}, checklist = {}, resolved = new Set(), initial = new Map();
    const named = key => ({ label: t(key), labels: [copies.zh[key], copies.en[key]] });
    const helps = {
      netWeight: ["可留空，或填写 0 及以上的公斤数。", "Leave blank or enter zero or more kilograms."],
      bookingParty: ["SITC 表单没有这一栏，只留在本站资料中。", "SITC’s form has no such field. It stays with this booking on this site."],
    };
    function field(key, value) {
      const path = "fields." + key;
      const { control, wrap } = ui.field({ id: "officialReview-" + key, path, ...named(key),
        value, options: catalog.choices?.[path], max: 4000, required: requiredSet().has(key),
        rows: multiline.has(key) ? (["commodity", "remark"].includes(key) ? 2 : 3) : 0,
        kind: key === "packages" ? "integer" : key === "netWeight" ? "nonnegative"
          : ["grossWeight", "volume"].includes(key) ? "positive" : "",
        help: helps[key] ? ui.t(...helps[key]) : "",
      });
      control.dataset.reviewField = key;
      return wrap;
    }

    function containerRow(row, index) {
      const group = ui.node("div", "official-review-container");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", t("row", index + 1));
      group.append(ui.node("span", "official-review-row", t("row", index + 1)));
      for (const key of ["type", "quantity", "cargoType", "unNos"]) {
        const un = key === "unNos";
        const { control, wrap } = ui.field({ path: "containers." + index + "." + key,
          id: "officialReview-container-" + index + "-" + key,
          ...named(key), value: row[key], options: catalog.choices?.["containers.*." + key],
          max: un ? 480 : key === "cargoType" ? 40 : key === "type" ? 16 : 4,
          kind: key === "quantity" ? "integer" : "", required: !un && (key !== "cargoType" || snapshotDocument.region === "TH"),
          help: un ? t("unHelp") : "" });
        control.dataset.containerField = key;
        if (key === "cargoType") {
          if (row.thaiDgGrade) control.dataset.thaiGrade = row.thaiDgGrade;
          control.addEventListener("input", () => { control.dataset.edited = "yes"; });
        }
        if (un) { wrap.dataset.containerUns = ""; wrap.hidden = true; }
        group.append(wrap);
      }
      const remove = ui.button(t("remove"), () => {
        const changes = editedDocument();
        changes.containers.splice(index, 1);
        renderEditor(changes);
        markEdited();
      });
      remove.setAttribute("aria-label", t("remove") + " " + t("row", index + 1));
      group.append(remove);
      return group;
    }

    function markEdited() {
      edited = true;
      repeat.checked = false;
      acknowledgement.checked = false;
      renderBanner();
      controls();
    }

    function updateContainerFields() {
      attachments.update(Boolean(cargoView?.active("dg")), edited);
      for (const field of editor.querySelectorAll("[data-container-uns]")) {
        field.hidden = !cargoView?.active("dg");
      }
    }

    function place({ source, locator }) {
      const name = source === "operator-edit" ? ui.t("人工修改", "Manual edit")
        : source === "sitc-default" ? ui.t("SITC 按合约带出", "Supplied by SITC for the contract") : source;
      return [name, locale === "zh" ? locator?.replace(/^line (\d+)$/i, "第 $1 行") : locator].filter(Boolean).join(" · ");
    }

    // What the customer wrote and no field took. A person decides whether SITC needs to know it.
    function showUnused() {
      const { rows = [], total = 0 } = unused;
      if (!rows.length) return;
      const details = ui.node("details", "assistant-unused");
      const summary = ui.node("summary", "", ui.t("客户资料中没有用到的内容", "Customer details that no field took") + " (" + total + ")");
      const list = ui.node("ul");
      for (const row of rows) {
        const item = ui.node("li");
        item.append(ui.node("span", "", row.text), ui.node("small", "", place(row)));
        list.append(item);
      }
      details.append(summary, ui.node("p", "official-field-help", ui.t("以下内容没有填入表单。需要告诉 SITC 的，请填到对应栏位或写进备注。",
        "None of this is in the form. Enter what SITC needs to know in its field or in the remark.")), list);
      const more = total - rows.length;
      if (more > 0) details.append(ui.node("p", "official-field-help", ui.t("另有 " + more + " 行未列出，请对照原件核对。", more + " more not listed. Check the original.")));
      details.open = unusedOpen ?? total <= 6;
      summary.addEventListener("click", () => { unusedOpen = !details.open; });
      editor.prepend(details);
    }

    function showSources() {
      const details = ui.node("details", "assistant-sources");
      const summary = ui.node("summary");
      details.append(summary);
      for (const control of editor.querySelectorAll("[data-path]")) {
        const refs = sources[control.dataset.path];
        if (!refs?.length || control.closest("[hidden]")) continue;
        const label = control.dataset.label;
        const row = control.closest(".official-review-container")?.querySelector(".official-review-row")?.textContent ||
          control.closest(".assistant-cargo-row")?.querySelector("legend")?.textContent;
        const entry = ui.node("div");
        const button = ui.button([row, label].filter(Boolean).join(" · "), () => ui.focus(control));
        button.className = "assistant-inline";
        entry.append(button, ui.node("span", "", refs.map(place).join(" / ")));
        details.append(entry);
      }
      if (details.childElementCount < 2) return;
      summary.textContent = ui.t("字段来源", "Field sources") + " (" + (details.childElementCount - 1) + ")";
      editor.prepend(details);
    }

    function renderEditor(draft = snapshotDocument) {
      cargoView = null;
      editor.replaceChildren();
      editor.hidden = !snapshotDocument;
      if (!snapshotDocument) return;
      const values = draft.fields || {};
      const section = (titleKey, children) => {
        const element = document.createElement("section");
        element.className = "official-review-section";
        const heading = document.createElement("h4");
        heading.textContent = t(titleKey);
        const grid = document.createElement("div");
        grid.className = "official-booking-fields";
        grid.append(...children);
        element.append(heading, grid);
        editor.append(element);
        return element;
      };
      for (const [titleKey, keys] of sections) section(titleKey, keys.map(key => field(key, values[key])));
      const rows = document.createElement("div");
      rows.className = "official-review-containers";
      rows.append(...(draft.containers || []).map(containerRow));
      const missing = document.createElement("p");
      missing.id = "officialReviewContainersMissing";
      missing.className = "official-field-error";
      missing.textContent = t("containerMissing");
      missing.hidden = rows.children.length > 0;
      const add = document.createElement("button");
      add.type = "button";
      add.className = "official-booking-secondary";
      add.textContent = t("addContainer");
      add.dataset.addContainer = "";
      add.disabled = rows.children.length >= 20;
      add.addEventListener("click", () => {
        rows.append(containerRow({}, rows.children.length));
        add.disabled = rows.children.length >= 20;
        missing.hidden = true;
        markEdited();
        rows.lastElementChild.querySelector("input").focus();
      });
      const containers = section("containers", []);
      containers.querySelector(".official-booking-fields").replaceWith(rows, missing, add);
      cargoView = globalThis.SitcReviewCargo.mount(editor, draft.cargo, catalog, snapshotDocument.region, markEdited);
      updateContainerFields();
      showSources();
      showUnused();
    }

    function editedDocument() {
      const values = {};
      for (const control of editor.querySelectorAll("[data-review-field]")) values[control.dataset.reviewField] = control.value;
      const containers = [...editor.querySelectorAll(".official-review-container")].map(row => Object.fromEntries(
        [...row.querySelectorAll("[data-container-field]")].map(control => [control.dataset.containerField, control.value])));
      return { fields: values, containers, ...(cargoView ? { cargo: cargoView.value() } : {}), resolved: [...resolved] };
    }

    function updateThaiGrades() {
      if (!edited || !cargoView || snapshotDocument?.region !== "TH") return null;
      const { cargo, containers } = editedDocument();
      const boxes = [...editor.querySelectorAll('[data-container-field="cargoType"]')];
      const evidence = {};
      for (const [index, input] of boxes.entries()) {
        if (input.dataset.edited || (input.value !== "DRY" && !input.dataset.thaiGrade)) {
          evidence["containers." + index + ".cargoType"] = [{ raw: input.value }];
        }
      }
      const result = globalThis.SitcThaiDG.evaluate({
        region: "TH", containers, evidence,
        cargo: { type: cargo.type, dg: cargo.groups.dg.rows,
          sections: Object.fromEntries(Object.entries(cargo.groups).map(([name, group]) => [name, group.enabled])) },
        conflicts: issues.filter(issue => issue.code === "conflict" && !resolved.has(issue.path)),
      });
      for (const [index, input] of boxes.entries()) {
        const grade = result.rows[index]?.grade;
        if (grade) {
          input.value = grade;
          input.dataset.thaiGrade = grade;
        } else if (input.dataset.thaiGrade) {
          if (input.value === input.dataset.thaiGrade) input.value = "";
          delete input.dataset.thaiGrade;
        }
      }
      return result.issues.map(item => ({ ...item, message: item.zh, messageEn: item.en }));
    }

    const countBoxes = () => JSON.stringify([...editor.querySelectorAll('[data-container-field="type"], [data-container-field="quantity"]')]
      .map(control => control.value));
    const readForm = () => new Map([...editor.querySelectorAll("[data-path]")].map(control => [control.dataset.path, control.value])
      .concat([["containers", countBoxes()]]));

    // A question stands where it is answered: below its field, or below the row of a container.
    function showQuestions(entries) {
      for (const note of editor.querySelectorAll(".assistant-question")) note.remove();
      for (const { message, control, conflict } of entries) {
        if (!conflict) continue;
        const note = ui.node("div", "assistant-question");
        note.id = control.id + "-question";
        note.append(ui.node("p", "official-field-error", message), ui.button(t("acceptCurrent"), () => {
          resolved.add(conflict);
          markEdited();
          ui.focus(control);
        }));
        (control.closest(".official-review-container") || control.closest(".official-field")).append(note);
      }
    }

    const valueOf = key => editor.querySelector('[data-review-field="' + key + '"]')?.value.trim() || "";
    // The approval number that SITC supplies for the sailing, while its field holds another one or none.
    function otherNumber() {
      const number = siteDefaults["fields.freeTime"], own = valueOf("freeTime");
      return number && own.toUpperCase() !== number.toUpperCase() ? { number, own } : null;
    }

    // What can fill a field without typing: SITC's own value for this sailing, or one that the letter gives elsewhere. A person decides.
    function suggestions() {
      const list = [], number = siteDefaults["fields.freeTime"], bill = siteDefaults["fields.billType"];
      const shipper = valueOf("shipper").split("\n")[0].trim();
      if (otherNumber()) {
        list.push({ key: "freeTime", value: number, action: ui.t("采用 SITC 的审批号", "Use SITC’s number"),
          text: ui.t("SITC 按此航次的合约带出 " + number + "。", "SITC supplies " + number + " for the contract of this sailing.") });
      } else if (number) list.push({ key: "freeTime", text: ui.t("SITC 按此航次的合约带出。", "Supplied by SITC for the contract of this sailing.") });
      if (bill && siteDefaults.billTypeLocked) {
        list.push({ key: "billType", text: ui.t("SITC 固定为「" + bill + "」，选其他类型不会写入。", "SITC fixes this to " + bill + ". Another choice is not written.") });
      } else if (bill && !valueOf("billType")) {
        list.push({ key: "billType", text: ui.t("未选择时，SITC 使用「" + bill + "」。", "SITC uses " + bill + " unless you choose another.") });
      }
      if (snapshotDocument.region === "TH" && shipper && !valueOf("actualShipper")) {
        list.push({ key: "actualShipper", value: shipper, action: ui.t("确认与发货人名称相同", "Same as the shipper name") });
      }
      return list;
    }

    function showSuggestions() {
      for (const note of editor.querySelectorAll(".assistant-suggestion")) note.remove();
      if (!snapshotDocument) return;
      for (const { key, text, action, value } of suggestions()) {
        const control = editor.querySelector('[data-review-field="' + key + '"]');
        const note = ui.node("div", "assistant-suggestion");
        note.id = control.id + "-suggestion";
        if (text) note.append(ui.node("p", "official-field-help", text));
        if (action) note.append(ui.button(action, () => {
          control.value = value;
          control.dispatchEvent(new Event("input", { bubbles: true }));
          ui.focus(control);
        }));
        control.closest(".official-field").append(note);
      }
    }

    function renderBanner() {
      showSuggestions();
      updateContainerFields();
      const thai = updateThaiGrades();
      const current = readForm();
      // A corrected value answers its question as well, and a removed row leaves none. Saving settles both.
      const answered = path => resolved.has(path) || (current.has(path) ? initial.has(path) && current.get(path) !== initial.get(path)
        : edited && cargoView?.active(/^cargo\.(extraReefers|\w+)\./.exec(path)?.[1].replace("extraReefers", "reefer")));
      const controlsByPath = new Map([...editor.querySelectorAll("[data-path]")].filter(el => !el.closest("[hidden]"))
        .map(el => [el.dataset.path, el]));
      const entries = new Map();
      function add(key, message, control, copy, conflict) {
        if (!entries.has(key)) entries.set(key, { message, control, copy, conflict });
      }
      for (const [path, control] of controlsByPath) {
        const label = control.dataset.label;
        const missing = control.required && !control.value.trim();
        if (!missing && control.validity.valid) continue;
        const row = control.closest(".official-review-container")?.getAttribute("aria-label") ||
          control.closest(".assistant-cargo-row")?.querySelector("legend")?.textContent;
        const line = missing ? "fieldMissing" : "checkValue", names = { zh: control.dataset.labelZh, en: control.dataset.labelEn };
        add(path, [row, t(line, label)].filter(Boolean).join(" · "), control, language => copies[language][line](names[language]));
      }
      if (snapshotDocument && !editor.querySelector(".official-review-container")) {
        add("containers", t("containerMissing"), editor.querySelector("[data-add-container]"), language => copies[language].containerMissing);
      }
      const currentIssues = thai ? [...issues.filter(issue => !issue.code.startsWith("thai-dg-")), ...thai] : issues;
      for (const issue of currentIssues) {
        const { path, code } = issue;
        if (code === "required" && (entries.has(path) || edited)) continue;
        if (code === "conflict" && answered(path)) continue;
        if (code === "site-required" && entries.has(path)) continue;
        const control = (code.startsWith("msds-") && attachments.target()) ||
          controlsByPath.get(path) || (path === "containers" && controlsByPath.get("containers.0.type")) ||
          [...controlsByPath].find(([key]) => key.startsWith(path + "."))?.[1];
        let text = locale === "en" && issue.messageEn || issue.message;
        const conflict = code === "conflict" && control && (path === "containers" || controlsByPath.has(path));
        if (conflict && locale === "en" && text.startsWith("Sources differ")) text = control.dataset.label + " · " + text;
        if (code === "conflict" && !conflict) text = text.replace(/[。.]$/, "") + ui.t("。请启用对应资料分区，或核对原件后重新导入。",
          ". Enable the matching section or check the original files and import again.");
        const hint = code === "msds-required" ? language => copies[language].msdsMissing : undefined;
        const asked = conflict && entries.get(path + ":" + code);
        // One look at the original answers every question about a field.
        if (asked) asked.message += " " + text;
        else add(path + ":" + code, text, control, hint, conflict ? path : undefined);
      }
      const other = otherNumber();
      if (other?.own) {
        add("fields.freeTime:site", t("freeTime") + " · " + ui.t("本票填写 " + other.own + "，SITC 按合约带出的是 " + other.number + "，请核对。",
          "This booking has " + other.own + ", SITC supplies " + other.number + " for the contract. Please check."), controlsByPath.get("fields.freeTime"));
      }
      // What SITC misses in a field that the list names already is the same question.
      const known = new Set(currentIssues.filter(issue => issue.code === "site-required" && entries.has(issue.path)).map(issue => issue.message));
      const site = pendingItems.filter(item => !known.has(item) && ![...entries.values()].some(entry => entry.message === item ||
        (item.startsWith("SITC 必填 · ") && item.endsWith(entry.control?.dataset.label || "\0"))));
      for (const item of site) add(item, item);
      const items = [...entries.values()].map(({ message, control, conflict }) => {
        const item = document.createElement("li");
        if (control) {
          const link = ui.button(message, () => ui.focus(control));
          link.className = "assistant-inline";
          item.append(link);
        } else item.textContent = message;
        if (conflict) {
          const accept = ui.button(t("acceptCurrent"), () => {
            resolved.add(conflict);
            markEdited();
            (el("Pending").querySelector(".assistant-choice") || el("Save")).focus({ preventScroll: true });
          });
          accept.className = "assistant-inline assistant-choice";
          item.append(accept);
        }
        return item;
      });
      showQuestions(entries.values());
      ready = siteReady && !edited && ![...entries.values()].some(entry => entry.copy);
      el("Pending").replaceChildren(...items);
      el("Pending").hidden = !items.length;
      checklist = Object.fromEntries(["zh", "en"].map(language =>
        [language, [...new Set([...entries.values()].map(entry => entry.copy?.(language)).filter(Boolean))].join("\n")]));
      el("CopyPending").hidden = el("CopyOther").hidden = !checklist.zh;
      el("CopyStatus").textContent = "";
      const state = ready ? "ready" : items.length ? "missing" : "empty";
      banner.dataset.state = state;
      el("BannerTitle").textContent = items.length ? t(ready ? "notesTitle" : "missingTitle", items.length)
        : ready ? t("readyTitle") : edited ? t("editedTitle") : t("emptyTitle");
    }
    async function copyChecklist(language) {
      const list = checklist[language];
      if (!list) return;
      try {
        await navigator.clipboard.writeText(list);
        el("CopyStatus").textContent = t("copied");
      } catch {
        const copy = ui.node("textarea");
        copy.readOnly = true;
        copy.setAttribute("aria-label", t(language === locale ? "copyPending" : "copyOther"));
        copy.value = list;
        el("CopyStatus").replaceChildren(copy);
        copy.select();
      }
    }
    el("CopyPending").addEventListener("click", () => copyChecklist(locale));
    el("CopyOther").addEventListener("click", () => copyChecklist(locale === "zh" ? "en" : "zh"));

    let currentLegs = [];
    function renderLegs(legs = currentLegs) {
      currentLegs = Array.isArray(legs) ? legs : [];
      const list = el("Legs");
      list.hidden = currentLegs.length < 2;
      list.setAttribute("aria-label", ui.t("中转航段", "Connecting legs"));
      list.replaceChildren(...currentLegs.map(leg => {
        const item = ui.node("li");
        const ports = [leg.from, leg.to].filter(Boolean).join(" → ");
        const dates = [leg.etd && "ETD " + leg.etd, leg.eta && "ETA " + leg.eta].filter(Boolean).join(" · ");
        item.append(ui.node("strong", "", [ports, leg.vessel].filter(Boolean).join(" · ")));
        if (dates) item.append(ui.node("span", "", dates));
        if (leg.estimatedDates) item.append(ui.node("em", "", ui.t("支线日期为推算值，请向船公司确认", "Feeder dates are estimated. Confirm with the carrier.")));
        return item;
      }));
    }

    function showSnapshot(snapshot) {
      if (snapshot.booking) renderLegs(snapshot.booking.legs || []);
      catalog = snapshot.catalog || catalog;
      issues = snapshot.issues || [];
      sources = snapshot.sources || {};
      unused = snapshot.unused || {};
      siteDefaults = snapshot.siteDefaults || {};
      resolved.clear();
      pendingItems = [...(snapshot.pending || []), ...(snapshot.warnings || [])]
        .map(item => typeof item === "string" ? item : item?.message).filter(Boolean);
      duplicate = snapshot.duplicate;
      readyForRepeat = Boolean(duplicate?.canRepeat && snapshot.readyForRepeat === true);
      repeat.checked = false;
      siteReady = snapshot.readyToSubmit === true || readyForRepeat;
      refill = snapshot.refill === true;
      if (snapshot.document) snapshotDocument = snapshot.document;
      attachments.render(snapshot.attachment || {}, snapshotDocument?.cargo?.groups?.dg?.enabled);
      acknowledgement.checked = false;
      edited = false;
      message.textContent = "";
      renderEditor();
      initial = readForm();
      renderBanner();
      controls();
    }

    function clearImport() {
      for (const item of filesSelected) item.reader.abort();
      filesSelected = [];
      input.value = "";
      lastText = "";
      readFailed = false;
      files.value = "";
      list.replaceChildren();
      list.hidden = true;
    }

    function showReceipt(output) {
      if (output.status === "blocked") {
        showSnapshot(output);
        if (output.message) message.textContent = output.message;
        return;
      }
      outcome = output.status || "pending-verification";
      renderLegs([]);
      submit.hidden = true;
      banner.hidden = true;
      fields.hidden = true;
      document.getElementById("officialReviewMaterial").hidden = true;
      siteReady = false;
      ready = false;
      acknowledgement.checked = false;
      const receipt = el("Receipt");
      receipt.replaceChildren();
      const shown = new Set();
      for (const key of ["draftId", "applicationNo", "carrierBookingNo", "billOfLadingNo", "siteBookingNo", "status", "siteCreatedAt"]) {
        const value = output.receipt?.[key];
        if (!value || shown.has(value)) continue;
        shown.add(value);
        const dt = document.createElement("dt");
        const dd = document.createElement("dd");
        dt.textContent = t(key);
        dd.textContent = key === "status" ? globalThis.SitcBookingQuery.statusName(value, locale) : value;
        receipt.append(dt, dd);
      }
      receipt.hidden = !receipt.children.length;
      message.textContent = outcome === "pending-verification" && output.operation !== "draft" ? t("uncertain") : receipts.describe(output);
      const update = options => run("receipt", options, "reviewBusy", showReceipt);
      receipts.receiptVersions(el("Versions"), output, paused => update({ paused }), update);
      receipts.change();
      taskTools.load();
      controls();
    }

    async function run(action, payload, notice, accept) {
      if (!id || busy) return;
      const selected = id;
      busy = true;
      const uploading = action === "attachment" && payload.action === "upload";
      submitting = action === "submit" || action === "attachment";
      if (submitting) lockForm(true);
      message.textContent = t(notice);
      controls();
      try {
        const input = typeof payload === "function" ? await payload() : payload;
        if (selected !== id) return;
        const output = await request(action, { id: selected, ...input });
        if (selected === id) {
          message.textContent = "";
          accept(output);
        }
      } catch (error) {
        if (selected !== id) return;
        if (action === "submit" && (!error.status || error.status >= 500)) {
          showReceipt({ status: "pending-verification", operation: action });
        } else if (uploading && (!error.status || error.status >= 500)) {
          el("AttachmentUpload").disabled = true;
          ready = siteReady = acknowledgement.checked = false;
          message.textContent = t("uploadUnknown");
        } else {
          message.textContent = error.message;
          if (action !== "receipt") {
            siteReady = false;
            acknowledgement.checked = false;
            renderBanner();
          }
        }
      } finally {
        if (submitting) lockForm(false);
        submitting = false;
        busy = false;
        controls();
      }
    }

    files.addEventListener("change", () => {
      chooseFiles(files.files);
      files.value = "";
    });
    drop.addEventListener("dragover", event => {
      event.preventDefault();
      if (!reading) drop.classList.add("is-over");
    });
    drop.addEventListener("dragleave", () => drop.classList.remove("is-over"));
    drop.addEventListener("drop", event => {
      event.preventDefault();
      drop.classList.remove("is-over");
      chooseFiles(event.dataTransfer.files);
    });
    input.addEventListener("input", changed);
    for (const radio of supplement) radio.addEventListener("change", () => { displayError(); controls(); });
    editor.addEventListener("input", markEdited);
    acknowledgement.addEventListener("change", controls);
    repeat.addEventListener("change", () => { acknowledgement.checked = false; controls(); });
    // Customer material is read as soon as it is chosen or pasted. Before a sailing is chosen it fills the search
    // criteria; once a sailing is chosen, material added later is filled into that sailing's SITC form.
    function parseWhenReady() {
      if (batchMode() || taskTools.busy || outcome || edited || (busy && !reading) || filesSelected.some(item => item.reading)) return;
      parse();
    }
    async function parse() {
      if (reading) { queued = true; return; }
      if (filesSelected.some(item => item.failed || item.reading)) return;
      const text = input.value.trim();
      const intoForm = Boolean(id) && !outcome && !busy;
      // The search criteria are read from all material; a chosen sailing's form only takes what it has not had yet.
      const items = intoForm ? filesSelected.filter(item => !item.parsed) : filesSelected;
      const textChanged = text !== lastText;
      if (!items.length && !text) {
        const hadText = lastText || readFailed;
        lastText = "";
        readFailed = false;
        if (!intoForm && hadText) onMaterial({}, true);
        if (hadText) displayError();
        controls();
        return;
      }
      if (intoForm && !items.length && !textChanged && !readFailed) return;
      const current = generation;
      displayError("", t(intoForm ? "importBusy" : "readBusy"));
      fileError.classList.add("is-status");
      reading = true;
      if (intoForm) { busy = true; message.textContent = t("importBusy"); }
      controls();
      const sentText = intoForm && !textChanged ? "" : text;
      let declarationCount;
      try {
        const material = {
          customerText: sentText, files: items.map(item => ({ name: item.file.name, base64: item.base64 })),
          region: form.elements["assistant-region"].value, dateOrder: form.elements["assistant-date-order"].value,
        };
        if (intoForm) {
          const selected = id;
          const output = await request("import", { id: selected, ...material, ...(dgMode() ? { dgExcel: true } : {}) });
          if (current !== generation || selected !== id) return;
          declarationCount = output.declarationCount;
          showSnapshot(output);
          clearImport();
        } else {
          const result = await request("read", material);
          if (current !== generation) return;
          taskTools.unselect();
          onMaterial(result);
        }
        for (const item of items) item.parsed = true;
        readFailed = false;
        lastText = intoForm ? "" : text;
        displayError("", declarationCount ? t("dgDone", declarationCount) : intoForm ? t("readDone") : "");
      } catch (error) {
        if (current !== generation) return;
        readFailed = true;
        fileError.classList.remove("is-status");
        displayError("", error.message);
        if (intoForm) message.textContent = error.message;
      } finally {
        if (current !== generation) return;
        fileError.classList.remove("is-status");
        reading = false;
        if (intoForm) busy = false;
        controls();
        if (queued) { queued = false; parseWhenReady(); }
      }
    }
    input.addEventListener("paste", () => setTimeout(parseWhenReady, 0));
    input.addEventListener("change", parseWhenReady);
    for (const radio of form.elements["material-mode"]) radio.addEventListener("change", () => {
      taskTools.mode();
      controls();
      if (!taskTools.split()) parseWhenReady();
    });
    for (const radio of form.elements["assistant-date-order"]) radio.addEventListener("change", () => {
      if (!id) parseWhenReady();
    });
    el("Save").addEventListener("click", () => run("edit", editedDocument(), "saveBusy", showSnapshot));
    el("Check").addEventListener("click", () => run("review", {}, "reviewBusy", showSnapshot));
    submit.addEventListener("click", () => {
      if (!submit.disabled) run("submit", { confirmed: true, ...(readyForRepeat && repeat.checked
        ? { repeatOf: duplicate.id, separateConfirmed: true } : {}) }, "submitBusy", showReceipt);
    });
    receiptCheck.addEventListener("click", () => run("receipt", { refresh: true }, "reviewBusy", showReceipt));

    function reset() {
      if (submitting) return;
      id = undefined;
      renderLegs([]);
      supplement.value = "general";
      duplicate = undefined;
      readyForRepeat = repeat.checked = false;
      ready = false;
      siteReady = false;
      edited = false;
      outcome = undefined;
      refill = false;
      banner.hidden = false;
      fields.hidden = false;
      snapshotDocument = null;
      attachments.render({}, false);
      pendingItems = [];
      resolved.clear();
      issues = [];
      sources = {};
      unused = {};
      siteDefaults = {};
      unusedOpen = undefined;
      el("Receipt").replaceChildren();
      el("Receipt").hidden = true;
      el("Versions").replaceChildren();
      el("Versions").hidden = true;
      message.textContent = "";
      acknowledgement.checked = false;
      panel.hidden = true;
      renderEditor();
      controls();
    }

    function staticText() {
      for (const element of form.querySelectorAll("[data-review-text]")) element.textContent = t(element.dataset.reviewText);
    }

    return {
      reset,
      clearPreview: taskTools.clearPreview,
      closeSensitive: taskTools.closeSensitive,
      loadTasks: taskTools.load,
      resetTasks() {
        generation++;
        reading = queued = false;
        if (!submitting) busy = false;
        taskTools.reset();
        clearImport();
        displayError();
      },
      showAttempt(submissionId) {
        reset();
        id = submissionId;
        panel.hidden = false;
        banner.hidden = fields.hidden = true;
        document.getElementById("officialReviewMaterial").hidden = true;
        outcome = "pending-verification";
        run("receipt", { refresh: true }, "reviewBusy", showReceipt);
      },
      clearMaterial() {
        generation++;
        reading = queued = false;
        taskTools.unselect();
        clearImport();
        displayError();
        controls();
      },
      select(sailingId, snapshot) {
        if (id === sailingId) {
          el("ReviewTitle").focus();
          return;
        }
        reset();
        clearImport();
        displayError();
        id = sailingId;
        const booking = snapshot.booking || {};
        const ports = [booking.pol, booking.del || booking.pod].filter(Boolean).join(" → ");
        el("Selected").textContent = [booking.vessel, ports, booking.etd].filter(Boolean).join(" · ");
        panel.hidden = false;
        showSnapshot(snapshot);
      },
      refresh(language) {
        locale = language === "en" ? "en" : "zh";
        staticText();
        taskTools.refresh(locale);
        renderLegs();
        controls();
        if (snapshotDocument && !outcome) {
          attachments.render();
          renderEditor(edited ? editedDocument() : snapshotDocument);
          renderBanner();
          controls();
        }
      },
      checkMaterial() {
        if (!pendingMaterial() && !(batchMode() && (filesSelected.length || input.value.trim()))) return true;
        if (batchMode() || fileError.hidden) displayError(batchMode() ? "splitPending" : "unread");
        fileError.scrollIntoView({ block: "center" });
        return false;
      },
      get reading() { return reading || taskTools.busy || filesSelected.some(item => item.reading); },
      get completed() { return Boolean(outcome); },
      get locked() { return submitting; },
    };
  }

  globalThis.SitcAssistantReview = { mount };
})();
