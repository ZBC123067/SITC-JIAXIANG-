(() => {
  "use strict";

  const copy = {
    zh: {
      pickOrigin: "选择起运港", pickDestination: "选择最终目的港", pickReceiptPort: "选择接货地", pickTransit: "选择中转港",
      changeSailing: "确认切换航次并重新核对官网表单？已保存的本票资料会保留，未保存的修改将丢失，MSDS 需重新核对。",
      launch: "一键订舱", title: "SITC 网上订舱",
      origin: "起运港", destination: "目的港（最终收货港）", startDate: "查询起始时间",
      transit: "中转港 POT（选填）", vessel: "船名航次筛选（选填）", optional: "选填",
      range: "查询范围", week1: "1 周内", week2: "2 周内", week3: "3 周内", week4: "4 周内",
      sitcPage: "SITC 页面", resultsTitle: "船期查询结果", resultsCount: count => `选择一个可订航次（${count} 条）`,
      backToQuery: "返回查询条件", backToResults: "返回船期查询结果",
      regionTH: "泰国", regionID: "印尼", regionMY: "西马", regionMissing: "未选择订舱地区",
      regionMissingHint: "该账号尚未选择订舱地区，暂时不能查舱和读取客户资料。", chooseRegion: "去选择订舱地区",
      continueReview: "继续核对资料",
      receiptPortRequired: "请填写接货地 POR。",
      copy: "复制查询条件", continue: "查官网舱位", close: "关闭", cancel: "取消", back: "返回",
      accountLegend: "订舱账号", accountMissing: "还没有绑定 e-booking 账号，请先在「网上订舱」账号管理中绑定。",
      materialTitle: "客户资料", materialHint: "选填。可直接查询船期，选好航次后再补资料。", materialClear: "清除资料", queryTitle: "查询条件",
      materialFilled: (items, unplaced) => `已解析客户资料${items.length ? `，已填入${items.join("、")}` : unplaced ? "" : "，资料中没有港口和日期，请填写查询条件"}。选好航次后自动填入 SITC 订舱表单。`,
      portUnplaced: ({ place, text, wrongCountry, candidates }, name) => `托书${name ? `的${name}` : ""}写的是「${text}」，${wrongCountry ? "与所填国家不符" : candidates.length
        ? `可能是 ${candidates.map(port => `${port.code} ${port.localName || port.name}`).join("、")}` : "没有对应的 SITC 港口"}，请${place === "transit" ? "更正资料后重新识别" : place === "receipt" ? "选「中转」并填写接货地，或更正资料后重新识别" : "核对后选择"}。`,
      materialFields: { origin: "起运港", destination: "目的港", etd: "开航日期", vessel: "船名航次", transit: "中转港", receipt: "接货地", mode: "运输路径" },
      materialPortUnknown: (label, value) => `${label}「${value}」未匹配到 SITC 港口，请从候选中选择。`,
      copyLabel: "待复制的查询条件", carrierRoute: "按托书或手填条件查询 SITC 官网舱位",
      openOfficialSearch: "打开 SITC 官网查舱", copied: "已复制查询条件。",
      liveSource: "SITC 官网订舱查询", noPermission: "当前 SITC 账号没有该起运港的订舱权限。",
      refreshed: "原航次已变化或无法核实，已重新查询，请按最新结果选择。",
      unverified: "无法核实 SITC 官网查询来源，请刷新页面后重新查询。",
      differentEtd: date => `没有匹配要求开航日 ${date} 的可订航次，请核对以下其他日期。`,
      letterPot: code => `托书中转港 ${code} 将在官网订舱明细中核对。`,
      repeatedPot: code => `托书中转港 ${code} 与起运港或目的港相同，不算中转港。`,
      copyManually: "已选中查询条件，可手动复制。",
      queryLog: "执行记录", logRange: (from, to) => `查询范围 ${from} 周 → ${to} 周`,
      logSearch: v => `查船期 ${v.origin} → ${v.destination} · ${v.startDate} 起 ${v.rangeWeeks} 周 · ${v.mode}${v.transit ? ` · POT ${v.transit}` : ""}${v.receiptPort ? ` · POR ${v.receiptPort}` : ""}${v.vessel ? ` · ${v.vessel}` : ""}`,
      viewPage: "查看页面", signinInSite: "请在弹出的 SITC 登录窗口完成登录，完成后自动继续查询。",
      noEbookingAccount: "未绑定 e-booking 账号",
      assistantUpdate: "网页和本机订舱助手版本不一致。请保存资料，重启本机网站服务后刷新页面。",
      firstLeg: "仅首程有舱，全程待核对",
      checkTransfer: "复核中转航段",
      transferPending: "请在已打开的 SITC 原表单核对各段船名、航次及日期，再点击同一航次的「复核中转航段」。",
      originRequired: "请输入起运港。", destinationRequired: "请输入目的港。",
      originRegion: () => {
        const region = globalThis.SitcEbooking?.selectedAccount?.()?.region || "";
        const name = { TH: "泰国", ID: "印尼", MY: "马来西亚" }[region] || region;
        return `当前 e-booking 账号属于${name}（${region}），只能查询从${name}港口起运的航次，请输入${name}港口，如 ${{ TH: "THLCH 林查班", ID: "IDJKT 雅加达", MY: "MYPKG 巴生港" }[region] || ""}。`;
      },
      startDateRequired: "请选择查询起始日期。", invalidDate: "请选择有效的查询起始日期。",
      samePort: "起运港和目的港应为不同港口。",
      unknownPort: "请选择候选中的 SITC 港口或输入准确的港口代码。",
      transport: "运输路径", direct: "直达", transfer: "中转",
      loading: "正在查询 SITC 船期…",
      noSailings: "该航线和日期范围内暂无确认可订的航次。",
      noVesselMatch: "所填船名航次暂无确认可订的结果。",
      officialResultSource: "数据来自 SITC 授权订舱查询。填写时请在官网选择同一航次。",
      importedSource: "来自刚粘贴的 SITC 官网订舱表。填写时请在官网重新核对舱位。",
      signInRequired: "登录 SITC-JIAXIANG 后可使用已授权的自动查询，也可粘贴官网结果。",
      accountAccessRequired: "当前账号尚无自动查询授权，请从已登录的 SITC 官网复制结果。",
      integrationUnavailable: "自动查询尚未启用。请登录 SITC 官网查舱，再复制完整的订舱结果。",
      availabilityUnavailable: "暂时无法自动读取，请从 SITC 官网复制订舱结果。",
      pasteLabel: "粘贴官网订舱表", pasteHelp: "在官网选中订舱结果表中的完整行并复制，要包含舱位和「操作」两列。",
      pasteInvalid: "未识别到匹配的官网订舱行。请核对港口和起始日期，再复制完整行。",
      pasteTransferMismatch: "请核对官网的中转港、接货地和日期。缺少中转港信息时，请在官网查看该航次。",
      pasteUnconfirmed: "部分有舱航次未带按钮状态，请核对官网对应行后勾选。",
      confirmButton: "已核对官网订舱按钮可点", confirmedManually: "已手动核对官网可订",
      thaiReceiptHelp: "曼谷驳船接货地使用相应码头（SHT、TPT 或 LKB），曼谷 PAT 使用直达。",
      continueSailing: "填写订舱", availabilityUnknown: "官网按钮待核对",
      bookable: "可订", space: "有舱", spaceTight: "舱位紧张", via: "经", loadsAt: "起运码头",
      auto: "自动（先查直达）", connectAssistant: "打开登录窗口",
      bookingExtras: "从官网读取或导入结果", loadOfficialResults: "在主站读取或导入官网结果",
      connecting: "正在打开 SITC 登录窗口…", connected: "SITC 窗口已打开。登录成功后回来查询。",
      receiptPort: "接货地 POR",
      waitingSignin: "请在打开的 SITC 窗口完成登录和验证，成功后会自动查询本次航线。",
      signinExpired: "等待登录超时。完成 SITC 登录后，可再次点击查询。",
      assistantUnavailable: "无法连接本地 SITC 助手，请确认预览服务已启动。",
      assistantChoose: "选择此航次",
      assistantAlternative: "未匹配所填船名航次，以下是本次查询的其他航次。",
      assistantNoSpace: "不可订", assistantPreparing: "正在打开所选航次的 SITC 订舱表单…",
    },
    en: {
      pickOrigin: "Choose loading port", pickDestination: "Choose final destination", pickReceiptPort: "Choose place of receipt", pickTransit: "Choose transshipment port",
      changeSailing: "Switch to this sailing and check a new SITC form? Saved details will carry over. Unsaved changes will be lost and MSDS needs a fresh review.",
      launch: "One-click booking", title: "SITC online booking",
      origin: "Port of loading", destination: "Port of discharge (final delivery)", startDate: "Search from",
      transit: "Transshipment port POT (optional)", vessel: "Vessel and voyage filter (optional)", optional: "Optional",
      range: "Search range", week1: "Within 1 week", week2: "Within 2 weeks", week3: "Within 3 weeks", week4: "Within 4 weeks",
      sitcPage: "SITC page", resultsTitle: "Sailing results", resultsCount: count => `Choose a bookable sailing (${count})`,
      backToQuery: "Back to search criteria", backToResults: "Back to sailing results",
      regionTH: "Thailand", regionID: "Indonesia", regionMY: "West Malaysia", regionMissing: "No booking region yet",
      regionMissingHint: "This account has no booking region yet, so sailings and customer details are not available.", chooseRegion: "Choose booking region",
      continueReview: "Continue review",
      receiptPortRequired: "Enter the place of receipt (POR).",
      copy: "Copy search criteria", continue: "Check SITC space", close: "Close", cancel: "Cancel", back: "Back",
      accountLegend: "Booking account", accountMissing: "No e-booking account is bound yet. Bind one in account management first.",
      materialTitle: "Customer details", materialHint: "Optional. Search sailings now and add details after choosing one.", materialClear: "Clear details", queryTitle: "Search criteria",
      materialFilled: (items, unplaced) => `Customer details read${items.length ? `; filled ${items.join(", ")}` : unplaced ? "" : "; no ports or dates found, enter the search criteria"}. They are filled into the SITC booking form after you choose a sailing.`,
      portUnplaced: ({ place, text, wrongCountry, candidates }, name) => `${name ? `The ${name} in the letter is` : "The letter says"} “${text}”, which ${wrongCountry ? "does not fit the country it names" : candidates.length
        ? `could be ${candidates.map(port => `${port.code} ${port.name}`).join(", ")}` : "matches no SITC port"}. ${place === "transit" ? "Correct the letter and read it again" : place === "receipt"
        ? "Choose Transshipment and enter the place of receipt, or correct the letter and read it again" : "Check it and choose the port"}.`,
      materialFields: { origin: "port of loading", destination: "port of discharge", etd: "departure date", vessel: "vessel", transit: "transit port", receipt: "place of receipt", mode: "transport" },
      materialPortUnknown: (label, value) => `${label} "${value}" did not match a SITC port. Choose one from the suggestions.`,
      copyLabel: "Search criteria to copy", carrierRoute: "Check SITC space using booking instructions or manual criteria",
      openOfficialSearch: "Open the SITC booking search", copied: "Search criteria copied.",
      liveSource: "SITC booking search", noPermission: "This SITC account cannot book from the selected loading port.",
      refreshed: "The sailing changed or could not be verified. Choose again from the latest results.",
      unverified: "Could not verify the SITC booking results. Refresh the page and try again.",
      differentEtd: date => `No available sailing matches the requested ETD ${date}. Review the other dates below.`,
      letterPot: code => `The requested transshipment port ${code} will be checked on the SITC booking form.`,
      repeatedPot: code => `The transshipment port ${code} in the letter is the loading or final port, so it does not count as one.`,
      copyManually: "The search criteria are selected and ready to copy.",
      queryLog: "Activity log", logRange: (from, to) => `Search range ${from} → ${to} weeks`,
      logSearch: v => `Sailing search ${v.origin} → ${v.destination} · from ${v.startDate}, ${v.rangeWeeks} weeks · ${v.mode}${v.transit ? ` · POT ${v.transit}` : ""}${v.receiptPort ? ` · POR ${v.receiptPort}` : ""}${v.vessel ? ` · ${v.vessel}` : ""}`,
      viewPage: "View page", signinInSite: "Complete sign-in in the SITC window that opened. The search continues afterwards.",
      noEbookingAccount: "No e-booking account bound",
      assistantUpdate: "The page and local booking assistant versions differ. Save your work, restart the local server and refresh this page.",
      firstLeg: "Space confirmed on the first leg only. Check the onward legs.",
      checkTransfer: "Recheck connections",
      transferPending: "Check each vessel, voyage and date on the open SITC form, then select “Recheck connections” on the same sailing.",
      originRequired: "Enter the port of loading.", destinationRequired: "Enter the port of discharge.",
      originRegion: () => {
        const region = globalThis.SitcEbooking?.selectedAccount?.()?.region || "";
        const name = { TH: "Thailand", ID: "Indonesia", MY: "Malaysia" }[region] || region;
        return `This e-booking account belongs to ${name} (${region}) and can only search sailings loading in ${name}. Enter a port there, such as ${{ TH: "THLCH Laem Chabang", ID: "IDJKT Jakarta", MY: "MYPKG Port Klang" }[region] || ""}.`;
      },
      startDateRequired: "Choose a search start date.", invalidDate: "Choose a valid search start date.",
      samePort: "Choose different loading and discharge ports.",
      unknownPort: "Select a SITC port from the suggestions or enter an exact port code.",
      transport: "Transport", direct: "Direct", transfer: "Transshipment",
      loading: "Searching SITC sailings…",
      noSailings: "No confirmed bookable sailings for this route and date range.",
      noVesselMatch: "No confirmed bookable result for that vessel and voyage.",
      officialResultSource: "Source: authorized SITC booking search. Select the same voyage on SITC.",
      importedSource: "Copied from the SITC booking table. Recheck availability on SITC before booking.",
      signInRequired: "Sign in to SITC-JIAXIANG for authorized lookup, or paste the results from SITC.",
      accountAccessRequired: "Automatic lookup needs account authorization. Copy the results from SITC after signing in there.",
      integrationUnavailable: "Automatic search is unavailable. Sign in to SITC, search for space and copy the full results.",
      availabilityUnavailable: "Automatic lookup is temporarily unavailable. Copy the results from SITC.",
      pasteLabel: "Paste the SITC booking table", pasteHelp: "Copy complete rows from the SITC booking table, including availability and action columns.",
      pasteInvalid: "No matching SITC booking rows were recognized. Check the ports and start date, then copy complete rows.",
      pasteTransferMismatch: "Check the transit port, place of receipt and date on SITC. If the copied rows lack transit details, check the voyage on SITC.",
      pasteUnconfirmed: "Some copied rows show space without button status. Check the corresponding row on SITC and confirm here.",
      confirmButton: "I checked that Booking is enabled on SITC", confirmedManually: "Availability confirmed manually on SITC",
      thaiReceiptHelp: "Bangkok barge receipts use the matching terminal (SHT, TPT or LKB); Bangkok PAT goes direct.",
      continueSailing: "Fill in booking", availabilityUnknown: "Check the booking button on SITC",
      bookable: "Available", space: "Space", spaceTight: "Space tight", via: "via", loadsAt: "Loads at",
      auto: "Automatic (direct first)", connectAssistant: "Open sign-in window",
      bookingExtras: "Load or import SITC results", loadOfficialResults: "Load or import SITC results here",
      connecting: "Opening SITC sign-in…", connected: "The SITC window is open. Sign in, then return here to search.",
      receiptPort: "Place of receipt POR",
      waitingSignin: "Sign in and complete verification in the SITC window. The search will start automatically.",
      signinExpired: "You can search again after signing in to SITC.",
      assistantUnavailable: "Unable to reach the local SITC assistant. Check that the preview server is running.",
      assistantChoose: "Choose this sailing",
      assistantAlternative: "No exact vessel and voyage match. Other sailings from this search are shown below.",
      assistantNoSpace: "Unavailable", assistantPreparing: "Opening the SITC booking form for this sailing…",
    },
  };

  function emphasize(parent, label, value) {
    const query = value.trim();
    const index = label.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
    if (!query || index < 0) {
      parent.textContent = label;
      return;
    }
    const marked = document.createElement("mark");
    marked.textContent = label.slice(index, index + query.length);
    parent.append(label.slice(0, index), marked, label.slice(index + query.length));
  }

  function readClipboardRows(html) {
    if (!html || html.length > 524288) return [];
    const template = document.createElement("template");
    template.innerHTML = html;
    const cellText = node => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent;
      if (node.nodeName === "BR") return "\n";
      const content = Array.from(node.childNodes, cellText).join("");
      return ["DIV", "P"].includes(node.nodeName) ? `${content}\n` : content;
    };
    return Array.from(template.content.querySelectorAll("tr"), row => {
      const cells = Array.from(row.cells);
      const action = Array.from(cells.at(-1)?.querySelectorAll("button, [role=button]") || []).find(button =>
        /^(订舱|訂艙|booking|book)$/i.test(button.textContent.trim()),
      );
      const disabled = action?.matches('[disabled], [aria-disabled="true"], .is-disabled');
      const nativeButton = action?.matches('button.el-button, [aria-disabled="false"]');
      return {
        cells: cells.map(cell => cellText(cell).trim()),
        bookingEnabled: disabled ? false : nativeButton ? true : null,
      };
    });
  }

  function mount({ getView, getAccessToken, estimateBooking, sailingDates }) {
    const query = globalThis.SitcBookingQuery;
    const byId = id => document.getElementById(id);
    const dialog = byId("officialBookingDialog");
    if (!dialog || !query) return null;

    const fields = {
      origin: byId("officialOrigin"), destination: byId("officialDestination"),
      startDate: byId("officialStartDate"), transit: byId("officialTransit"), vessel: byId("officialVessel"),
    };
    const form = byId("officialBookingForm");
    const result = byId("officialBookingFeedback");
    const summary = byId("officialBookingSummary");
    const results = byId("officialScheduleResults");
    const status = byId("officialScheduleStatus");
    const thaiReceiptHelp = byId("officialThaiReceiptHelp");
    const sailings = byId("officialScheduleList");
    const importField = byId("officialBookingImport");
    const importPanel = byId("officialBookingImportPanel");
    const importError = byId("officialBookingImportError");
    const assistantSetup = byId("officialAssistantSetup");
    const assistantConnect = byId("officialAssistantConnect");
    const assistantFeedback = byId("officialAssistantFeedback");
    const receiptPort = byId("officialReceiptPort");
    let followOrigin = true;
    const requestedEtd = byId("officialRequestedEtd");
    const floatingCard = byId("floatingCard");
    const launchers = ["officialBookingButton", "mobileOfficialBookingButton"].map(byId);
    let opener;
    let locale = "zh";
    let activeSearch;
    let activePreparation;
    let assistantEnabled = false;
    let assistantVersion = "";
    let startDateEdited = false;
    let rangeEdited = false;
    let importCriteria;
    let accountId;
    // Three screens as in the booking assistant: search criteria, sailing results, customer details.
    let step = "query";
    let preparedId = "";
    let selectedBooking = null;
    let lastSearch = null;
    const sailingById = new Map();
    const livePorts = new Map();
    const t = (key, ...args) => {
      const value = copy[locale][key] || copy.zh[key] || "";
      return typeof value === "function" ? value(...args) : value;
    };
    // A new account may not have chosen its booking region yet.
    const regionLabel = region => region ? t(`region${region}`) : t("regionMissing");
    const disabledBeforeSubmit = new Map();
    let materialId = "";
    // Loading and final port as the letter writes them, where they name no port of SITC. Their fields say so until a port is chosen.
    let letterPorts = {};
    const review = globalThis.SitcAssistantReview.mount({ form, request: callAssistant, lockForm, onMaterial: applyMaterial,
      currentMaterial: () => materialId,
      showAttempt(submissionId) {
        resetResults();
        showStep("review", { focus: true });
        byId("officialBookingTitle").textContent = locale === "en" ? "Booking receipts" : "订舱回执";
        review.showAttempt(submissionId);
      },
    });

    // Fills the search criteria from the customer material read on the server; the material itself is kept there.
    function applyMaterial(output, separate = false) {
      review.clearPreview();
      const replacing = materialId && materialId !== output.materialId;
      materialId = output.materialId || "";
      const unplaced = output.route?.unplaced || [];
      letterPorts = Object.fromEntries(unplaced.map(item => [item.place, item]));
      if (separate || replacing) {
        for (const key of ["origin", "destination", "vessel", "transit"]) fields[key].value = "";
        Object.keys(fields).forEach(key => setError(key));
        receiptPort.value = requestedEtd.value = "";
        followOrigin = true;
        form.elements.transport.value = assistantEnabled ? "auto" : "direct";
        receiptPortValid();
        rangeEdited = false;
        startDateEdited = false;
        followEtd("");
      }
      if (!materialId) {
        byId("officialMaterialResult").hidden = true;
        byId("officialMaterialSummary").textContent = "";
        resetResults();
        showReceiptPort();
        return;
      }
      const route = output.route || {};
      const filled = [];
      const names = t("materialFields");
      const notes = [];
      const setPort = (field, port, key) => {
        if (!port?.code) return;
        if (port.name) livePorts.set(port.code, port);
        field.value = displayPort(port.code);
        filled.push(names[key]);
      };
      setPort(fields.origin, route.origin, "origin");
      setPort(fields.destination, route.destination, "destination");
      for (const key of ["origin", "destination"]) validateField(key);
      if (route.mode) {
        form.elements.transport.value = route.mode;
        filled.push(names.mode);
      }
      const viaCodes = (route.transitPorts || [route.transitPort]).map(port => port?.code).filter(Boolean);
      if (viaCodes.length) {
        // Letter ports are checked in order on the booking form.
        // Only a manually selected POT narrows the site's sailing list.
        form.elements.transport.value = "transfer";
        notes.push(t("letterPot", viaCodes.join(" → ")));
      }
      const repeated = [...new Set((route.repeatedPorts || []).map(port => port.code))];
      if (repeated.length) notes.push(t("repeatedPot", repeated.join(" / ")));
      if (route.receiptPort?.code) {
        receiptPort.value = route.receiptPort.code;
        // Received at the loading port itself, the cargo can go on a direct sailing as well.
        followOrigin = route.receiptPort.code === route.origin?.code;
        if (!followOrigin) form.elements.transport.value = "transfer";
        if (form.elements.transport.value === "transfer") filled.push(names.receipt);
      }
      if (route.vessel) {
        fields.vessel.value = route.vessel;
        filled.push(names.vessel);
      }
      requestedEtd.value = route.etd || "";
      if (followEtd(route.etd)) filled.push(names.etd);
      showReceiptPort();
      notes.push(...(output.warnings || []).slice(0, 5));
      const summaryLine = byId("officialMaterialSummary");
      // An empty field says so itself. One that was filled in before keeps its port, and the person compares.
      const others = unplaced.filter(({ place }) => !["origin", "destination"].includes(place) || fields[place].value)
        .map(item => t("portUnplaced", item, names[item.place]));
      summaryLine.textContent = [t("materialFilled", filled, unplaced.length > 0), ...others, ...notes].join(" ");
      byId("officialMaterialResult").hidden = false;
      resetResults();
    }

    // The region comes from the SITC account, so the account is chosen here, not a region.
    function renderAccountChoice(account) {
      const box = byId("officialAccountOptions");
      const accounts = globalThis.SitcEbooking?.accounts?.() || [];
      form.elements["assistant-region"].value = account?.region || "TH";
      const key = accounts.map(item => `${item.id}:${item.region}`).join("|") + `#${account?.id || ""}#${document.documentElement.lang}`;
      if (box.dataset.key === key) return;
      box.dataset.key = key;
      if (!accounts.length) {
        const empty = document.createElement("p");
        empty.className = "official-field-error";
        empty.textContent = t("accountMissing");
        box.replaceChildren(empty);
        return;
      }
      box.replaceChildren(...accounts.map(item => {
        const label = document.createElement("label");
        const radio = document.createElement("input");
        radio.type = "radio";
        radio.name = "booking-account";
        radio.value = item.id;
        radio.checked = item.id === account?.id;
        radio.disabled = review.locked;
        radio.addEventListener("change", () => {
          if (review.locked || !radio.checked) return;
          clearMaterial();
          globalThis.SitcEbooking.selectAccount(item.id);
        });
        const text = document.createElement("span");
        text.textContent = `${item.sitcLoginId} · ${regionLabel(item.region)}`;
        label.append(radio, text);
        return label;
      }));
    }

    // Searching and customer material follow the account's region. Until one is chosen the service refuses both,
    // so nothing is requested and one hint leads to the choice.
    const regionNeeded = () => {
      const account = globalThis.SitcEbooking?.selectedAccount?.();
      return assistantEnabled && Boolean(account) && !account.region;
    };

    function renderRegionNeeded() {
      const needed = regionNeeded();
      byId("officialRegionMissing").hidden = !needed;
      for (const id of ["officialMaterialHint", "officialTaskTools", "officialMaterialImport"]) byId(id).hidden = needed;
      if (!review.locked) byId("openOfficialPortal").disabled = needed;
    }

    function loadTasks() {
      if (assistantEnabled && !regionNeeded()) review.loadTasks();
    }

    function clearMaterial() {
      materialId = "";
      letterPorts = {};
      requestedEtd.value = "";
      byId("officialMaterialResult").hidden = true;
      byId("officialMaterialSummary").textContent = "";
      review.clearMaterial();
    }

    function lockForm(locked) {
      if (locked) {
        const reviewPanel = byId("officialAssistantReview");
        for (const node of form.querySelectorAll("button, input, textarea, select")) {
          if (reviewPanel.contains(node)) continue;
          disabledBeforeSubmit.set(node, node.disabled);
          node.disabled = true;
        }
        return;
      }
      for (const [node, disabled] of disabledBeforeSubmit) node.disabled = disabled;
      disabledBeforeSubmit.clear();
    }
    function readQuery() {
      const values = query.normalizeQuery(Object.fromEntries(
        Object.entries(fields).map(([key, field]) => [key, field.value]),
      ));
      for (const key of ["origin", "destination"]) values[key] = values[key].normalize("NFKC").toUpperCase();
      return {
        ...values, mode: form.elements.transport.value, rangeWeeks: Number(form.elements.rangeWeeks.value) || 2,
        originName: portByCode(values.origin)?.name,
        destinationName: portByCode(values.destination)?.name,
      };
    }

    // A quote reads the current form only. It never edits or submits the SITC booking.
    function estimateAction(parent, getSailing, mode) {
      if (!estimateBooking) return;
      const action = document.createElement("div");
      action.className = "booking-estimate";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "rate-launch";
      button.setAttribute("aria-haspopup", "dialog");
      const message = document.createElement("small");
      message.setAttribute("role", "status");
      const label = () => { button.textContent = locale === "en" ? "Estimate freight" : "运费试算"; };
      label();
      action.append(button, message);
      if (mode === "review") parent.after(action);
      else parent.append(action);
      button.addEventListener("click", () => {
        message.textContent = "";
        const sailing = getSailing();
        let rows;
        if (mode === "review") {
          rows = [...dialog.querySelectorAll(".official-review-container")].map(row => {
            const value = key => row.querySelector(`[data-container-field="${key}"]`).value.trim();
            const type = value("type").toUpperCase().replace(/\s/g, "").replace(/^40HQ$/, "40HC").replace(/^([24]0)0T$/, "$1OT");
            return { type, quantity: Number(value("quantity")) };
          });
          if (rows.some(({ type, quantity }) => !/^(?:20GP|40GP|40HC|[24]0(?:FR|OT))$/.test(type)
              || !Number.isSafeInteger(quantity) || quantity <= 0)) {
            message.textContent = locale === "en" ? "Check all container types and quantities. Only GP, 40HC, FR and OT can be estimated."
              : "请核对每行箱型及箱量，目前仅支持普箱、框架箱和开顶箱。";
            return;
          }
        }
        if (!sailing || !estimateBooking(sailing, rows?.length ? rows : undefined, mode === "query")) {
          message.textContent = locale === "en" ? "Select a Shanghai export route with a listed destination and ETD."
            : "请选择上海出口运价表内的目的港和开船日期。";
        }
      });
      return () => { label(); message.textContent = ""; };
    }
    const refreshQueryEstimate = estimateAction(byId("officialRequestedEtd").parentElement, () => {
      const values = readQuery();
      return { ...values, via: values.mode === "transfer" ? values.transit : "" };
    }, "query");
    const refreshReviewEstimate = estimateAction(byId("officialAssistantReviewTitle"), () => selectedBooking, "review");

    function portByCode(value) {
      return /^[A-Z]{2}[A-Z0-9]{3}$/.test(value)
        ? livePorts.get(value) || query.searchPorts(value, locale).find(port => port.code === value) : undefined;
    }

    function portCode(value) {
      return query.normalizeQuery({ origin: value }).origin.normalize("NFKC").toUpperCase();
    }

    function displayPort(value) {
      const port = portByCode(value);
      return port ? query.portLabel(port, locale) : value;
    }

    function refresh() {
      const { active, locale: language } = getView();
      locale = language === "en" ? "en" : "zh";
      review.refresh(locale);
      refreshQueryEstimate?.();
      refreshReviewEstimate?.();
      byId("officialBookingAction").hidden = !active;
      byId("mobileOfficialBookingAction").hidden = !active;
      floatingCard.classList.toggle("official-booking-available", active);
      launchers.forEach(button => { button.disabled = !active; });
      document.querySelectorAll("[data-booking-copy]").forEach(element => {
        const label = t(element.dataset.bookingCopy);
        if (label && element.textContent !== label) element.textContent = label;
      });
      dialog.querySelectorAll("[data-booking-label-key]").forEach(element => {
        element.setAttribute("aria-label", t(element.dataset.bookingLabelKey));
      });
      const account = globalThis.SitcEbooking?.selectedAccount?.();
      assistantConnect.dataset.bookingCopy = account ? "viewPage" : "connectAssistant";
      assistantConnect.textContent = t(assistantConnect.dataset.bookingCopy);
      // Header meta as in the booking assistant: region, then the account used for SITC.
      byId("officialBookingMeta").hidden = !assistantEnabled;
      byId("officialBookingRegion").textContent = account ? regionLabel(account.region) : "";
      byId("officialEbookingAccount").textContent = account ? account.sitcLoginId : t("noEbookingAccount");
      byId("officialSiteAccount").textContent = account ? globalThis.SitcEbooking.accountName(account) : t("noEbookingAccount");
      byId("officialRangeField").hidden = false;
      renderQueryLog();
      byId("officialBookingExtras").hidden = assistantEnabled;
      byId("officialMaterialSection").hidden = !assistantEnabled;
      byId("officialAssistantUpdate").hidden = !assistantEnabled || assistantVersion === "0.8.49";
      renderAccountChoice(account);
      renderRegionNeeded();
      byId("copyOfficialConditions").hidden = assistantEnabled;
      showReceiptPort();
      showStep(step);
      byId("officialBookingRoute").textContent = t("carrierRoute");
    }

    function showStep(next, { focus = false } = {}) {
      step = next;
      dialog.dataset.step = next;
      // The same material area is used before the search and, once a sailing is chosen, to add details to its form.
      const importArea = byId("officialMaterialImport");
      if (next === "review") byId("officialReviewMaterial").append(importArea);
      else byId("officialMaterialResult").before(importArea);
      byId("officialReviewMaterial").hidden = !assistantEnabled || review.completed;
      byId("officialQueryStep").hidden = next !== "query";
      results.hidden = next !== "results";
      byId("officialAssistantReview").hidden = next !== "review";
      const back = byId("officialBookingBack");
      back.hidden = next === "query";
      back.setAttribute("aria-label", t(next === "review" ? "backToResults" : "backToQuery"));
      const title = byId("officialBookingTitle");
      title.textContent = next === "query" ? t("title")
        : next === "results" ? (lastSearch?.available ? t("resultsCount", lastSearch.available) : t("resultsTitle"))
          : selectedBooking?.vessel || t("resultsTitle");
      const route = byId("officialStepRoute");
      const summary = next === "results" ? lastSearch : next === "review" ? selectedBooking : null;
      route.textContent = summary ? [
        `${displayPort(summary.origin)} → ${displayPort(summary.destination)}`,
        ...(next === "results" ? [summary.range] : [t(summary.mode), `ETD ${summary.etd}`, t("liveSource")]),
      ].filter(Boolean).join(" · ") : "";
      route.hidden = !route.textContent;
      // Footer as in the booking request drawer: a quiet left button and one main action.
      byId("officialBookingCancel").textContent = t(next === "query" ? "cancel" : "back");
      byId("openOfficialPortal").hidden = next !== "query";
      byId("copyOfficialConditions").hidden = next !== "query" || assistantEnabled;
      byId("officialAssistantSubmit").hidden = next !== "review" || review.completed;
      dialog.querySelector(".official-drawer-footer").dataset.actions = next === "results" ? "1" : next === "query" && !assistantEnabled ? "3" : "2";
      dialog.querySelector(".official-drawer-scroll").scrollTop = 0;
      if (focus) title.focus();
    }

    // The place of receipt is asked for, and required, only for transshipment, as in the booking assistant.
    function showReceiptPort() {
      const transfer = form.elements.transport.value === "transfer";
      if (transfer && followOrigin) receiptPort.value = readQuery().origin || "";
      byId("officialPorDecision").hidden = !transfer;
      receiptPort.required = transfer;
      receiptPort.setAttribute("aria-required", String(transfer));
      thaiReceiptHelp.hidden = !/^TH/.test(readQuery().origin || "");
    }

    function receiptPortValid({ focus = false } = {}) {
      const transfer = form.elements.transport.value === "transfer";
      const missing = transfer && !receiptPort.value.trim();
      const invalid = transfer && !/^[A-Z]{2}[A-Z0-9]{3}$/.test(portCode(receiptPort.value));
      const error = byId("officialError-receiptPort");
      error.hidden = !invalid;
      error.textContent = missing ? t("receiptPortRequired") : invalid ? t("unknownPort") : "";
      if (invalid) receiptPort.setAttribute("aria-invalid", "true");
      else receiptPort.removeAttribute("aria-invalid");
      if (invalid && focus) receiptPort.focus();
      return !invalid;
    }

    // Query range and activity log are kept in this browser, as in the booking assistant.
    const rangeKey = "sitc.onlineBooking.rangeWeeks";
    const logKey = () => "sitc.onlineBooking.queryLog." + (globalThis.SitcEbooking?.selectedAccount?.()?.id || "local");
    function storedRange() {
      const value = Number(localStorage.getItem(rangeKey));
      return [1, 2, 3, 4].includes(value) ? value : 4;
    }
    // As in booking assistant 0.8.5: a customer ETD not yet past starts the search on that day for one week;
    // without one, or once it has passed, the search starts today over the remembered range.
    // A start date or range changed by hand for this booking is kept.
    function followEtd(etd) {
      const valid = /^\d{4}-\d{2}-\d{2}$/.test(etd || "") && Number.isFinite(Date.parse(`${etd}T00:00:00Z`));
      const today = SitcRates.chinaDay();
      const fromEtd = valid && etd >= today;
      if (!startDateEdited) fields.startDate.value = fromEtd ? etd : today;
      if (!rangeEdited) form.elements.rangeWeeks.value = String(fromEtd ? 1 : storedRange());
      return valid;
    }
    function readLog() {
      try {
        const items = JSON.parse(localStorage.getItem(logKey()) || "[]");
        return Array.isArray(items) ? items : [];
      } catch {
        return [];
      }
    }
    function addLog(entry) {
      try {
        localStorage.setItem(logKey(), JSON.stringify([{ at: new Date().toISOString(), ...entry }, ...readLog()].slice(0, 30)));
      } catch {}
      renderQueryLog();
    }
    function renderQueryLog() {
      const items = readLog();
      byId("officialQueryLog").hidden = !assistantEnabled || !items.length;
      byId("officialQueryLogList").replaceChildren(...items.map(item => {
        const row = document.createElement("li");
        const time = new Date(item.at);
        const stamp = Number.isNaN(time.getTime()) ? "" : time.toLocaleString(locale === "en" ? "en-GB" : "zh-CN", { hour12: false });
        const text = item.type === "range" ? t("logRange", item.from, item.to) : item.type === "search" ? t("logSearch", item) : "";
        row.textContent = [stamp, text].filter(Boolean).join(" · ");
        return row;
      }));
    }

    function setError(key, issue) {
      const element = byId(`officialError-${key}`);
      if (!element) return;
      const message = issue !== "required" ? t(issue) : letterPorts[key] ? t("portUnplaced", letterPorts[key]) : t(`${key}Required`);
      element.hidden = !message;
      element.textContent = message;
      if (message) fields[key].setAttribute("aria-invalid", "true");
      else fields[key].removeAttribute("aria-invalid");
    }

    function bookingIssues(values, inferStart = false) {
      const issues = query.queryIssues(values);
      if (inferStart && issues.startDate === "required" && requestedEtd.value) {
        delete issues.startDate;
      }
      if (values.transit && !/^[A-Z]{2}[A-Z0-9]{3}$/.test(portCode(values.transit))) issues.transit = "unknownPort";
      // An e-booking account only sees sailings loading in its own region.
      const region = assistantEnabled ? globalThis.SitcEbooking?.selectedAccount?.()?.region : "";
      if (region && !issues.origin && /^[A-Z]{2}[A-Z0-9]{3}$/.test(values.origin || "") && !values.origin.startsWith(region)) {
        issues.origin = "originRegion";
      }
      return issues;
    }

    function validateField(key) {
      const issues = bookingIssues(readQuery());
      setError(key, issues[key]);
      // Correcting either port also clears a stale same-port error on the other port.
      if (key === "origin" || key === "destination") {
        const other = key === "origin" ? "destination" : "origin";
        if (fields[other].hasAttribute("aria-invalid")) setError(other, issues[other]);
      }
    }

    function confirmQuery(knownPorts = false, inferStart = false) {
      const values = readQuery();
      const issues = bookingIssues(values, inferStart);
      if (knownPorts) {
        for (const key of ["origin", "destination"]) {
          if (!issues[key] && !/^[A-Z]{2}[A-Z0-9]{3}$/.test(values[key])) issues[key] = "unknownPort";
        }
      }
      Object.keys(fields).forEach(key => setError(key, issues[key]));
      const invalid = Object.keys(fields).find(key => issues[key]);
      if (invalid) {
        fields[invalid].focus();
        result.textContent = "";
        return null;
      }
      return values;
    }

    function resetResults() {
      if (review.locked) return;
      activeSearch?.abort();
      activeSearch = null;
      activePreparation?.abort();
      activePreparation = null;
      importCriteria = undefined;
      preparedId = "";
      selectedBooking = null;
      lastSearch = null;
      sailingById.clear();
      results.removeAttribute("aria-busy");
      sailings.replaceChildren();
      status.textContent = "";
      importPanel.hidden = true;
      importField.value = "";
      importField.removeAttribute("aria-invalid");
      importError.hidden = true;
      importError.textContent = "";
      assistantFeedback.textContent = "";
      review.reset();
      showStep("query");
    }

    function officialUrl(values, sailing) {
      return query.portalUrl?.(values, sailing) || query.PORTAL_URL;
    }

    function officialCriteria(values) {
      const transit = portCode(values.transit);
      return {
        ...values, transit,
        mode: transit ? "transfer" : values.mode === "auto" ? "direct" : values.mode,
        receiptPort: values.mode === "transfer" ? portCode(receiptPort.value) : values.origin,
      };
    }

    function renderSailings(payload, values, imported = false, localAssistant = false, refreshed = false) {
      const rows = payload.permissionDenied ? [] : payload.sailings.filter(row => (row.bookable === true || (imported && row.bookable === null)) &&
        (row.availability === "space" || row.availability === "space-tight"));
      const start = payload.startDate || values.startDate;
      const range = payload.endDate && start ? `${start} – ${payload.endDate}` : "";
      const key = row => `${row.vessel || ""} ${row.voyage || ""}`.normalize("NFKC").toUpperCase()
        .replace(/[^\p{L}\p{N}]/gu, "");
      const needle = values.vessel.normalize("NFKC").toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
      const shown = needle && !localAssistant ? rows.filter(row =>
        key(row).includes(needle) || row.legs?.some(leg => key(leg).includes(needle)),
      ) : rows;
      const routeOrigin = payload.origin || values.origin;
      const routeDestination = payload.destination || values.destination;
      const source = localAssistant ? [t("liveSource"),
        new Date(payload.queriedAt).toLocaleTimeString(locale === "en" ? "en-GB" : "zh-CN", { hour12: false }),
        (payload.queriedModes || []).map(mode => t(mode)).join(" → ")].filter(Boolean).join(" · ") : "";
      lastSearch = {
        values,
        available: localAssistant ? shown.filter(row => row.bookable === true && !row.firstLegOnly).length : 0,
        origin: routeOrigin, destination: routeDestination, range,
      };
      showStep("results");
      const empty = payload.permissionDenied ? t("noPermission") : t(needle && rows.length ? "noVesselMatch" : "noSailings");
      const messages = [
        refreshed && shown.length ? t("refreshed") : "",
        shown.length ? "" : empty,
        localAssistant && payload.unmatchedVessel ? t("assistantAlternative") : "",
        localAssistant && shown.length && requestedEtd.value && !shown.some(row => row.etd?.slice(0, 10) === requestedEtd.value)
          ? t("differentEtd", requestedEtd.value) : "",
        localAssistant && payload.incomplete ? (locale === "en" ? "Not all SITC pages were verified. Review the sailing before selection."
          : "SITC 分页结果未完整核实，请手动核对并选择航次。") : "",
        imported && shown.some(row => row.bookable === null) ? t("pasteUnconfirmed") : "",
      ].filter(Boolean).join(" ");
      status.textContent = source || t(imported ? "importedSource" : "officialResultSource");
      if (messages) status.append(document.createElement("br"), messages);
      sailingById.clear();
      sailings.replaceChildren(...shown.map((sailing, index) => {
        const row = document.createElement("li");
        row.className = "official-schedule-row";
        const element = (tag, className, ...content) => {
          const node = document.createElement(tag);
          if (className) node.className = className;
          node.append(...content);
          return node;
        };
        const quoteRoute = { ...sailing, origin: sailing.origin || values.origin, destination: sailing.destination || values.destination, mode: sailing.mode || values.mode };
        // The final arrival is known only once space on the whole route is.
        const departure = String(sailing.etdTime || sailing.etd || ""), arrival = sailing.firstLegOnly ? "" : String(sailing.eta || "");
        const days = Math.round((Date.parse(arrival.slice(0, 10)) - Date.parse(departure.slice(0, 10))) / 864e5);
        const vessel = [sailing.vessel, sailing.voyage].filter(Boolean).join(" ");
        const dates = element("div", "sailing-dates");
        dates.innerHTML = sailingDates(departure, arrival, Number.isFinite(days) ? days : null);
        const bookable = sailing.bookable === true;
        const capacity = sailing.firstLegOnly ? "firstLeg" : localAssistant && !bookable ? "assistantNoSpace"
          : sailing.availability === "space-tight" ? "spaceTight" : bookable ? "bookable" : "space";
        const availability = element("span", `official-availability${capacity === "bookable" ? " is-open" : capacity === "spaceTight" || capacity === "firstLeg" ? " is-tight" : ""}`);
        const showAvailability = key => { availability.textContent = [t(capacity), key && t(key)].filter(Boolean).join(" · "); };
        showAvailability(bookable || localAssistant ? "" : "availabilityUnknown");
        const transit = sailing.viaCodes || sailing.via;
        const via = (Array.isArray(transit) ? transit : [transit]).filter(Boolean);
        const notes = [
          // The heading of the drawer names the route that was searched.
          quoteRoute.origin !== routeOrigin || quoteRoute.destination !== routeDestination
            ? [quoteRoute.origin, quoteRoute.destination].map(displayPort).join(" → ") : "",
          sailing.terminal ? `${t("loadsAt")} ${sailing.terminal}` : "",
          sailing.receiptPort && sailing.mode === "transfer" ? `POR ${displayPort(sailing.receiptPort)}` : "",
          via.length ? `${t("via")} ${via.map(displayPort).join(" / ")}` : "",
          sailing.podEta && sailing.dischargePort && sailing.dischargePort !== sailing.destination
            ? `${sailing.dischargePort} ETA ${sailing.podEta}` : "",
        ].filter(Boolean).map(note => element("span", "", note));
        const summaryText = element("div", "", dates, element("div", "schedule-meta",
          element("strong", "schedule-vessel", vessel), element("span", "", sailing.service || ""),
          element("span", "", t(quoteRoute.mode)), availability));
        if (notes.length) summaryText.append(element("p", "official-sailing-notes", ...notes));
        summaryText.id = `official-sailing-${index}`;
        const details = element("div", "", summaryText);
        const actions = element("div", "official-schedule-actions");
        if (bookable) estimateAction(actions, () => quoteRoute, "sailing");
        row.append(details, actions);
        if (localAssistant) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "official-booking-primary";
          button.dataset.sailingId = sailing.id;
          button.textContent = t(sailing.id === preparedId ? "continueReview" : "assistantChoose");
          button.disabled = !bookable;
          button.setAttribute("aria-describedby", summaryText.id);
          sailingById.set(sailing.id, quoteRoute);
          button.addEventListener("click", () => {
            if (sailing.id === preparedId) showStep("review", { focus: true });
            else prepareAssistantSailing(sailing.id);
          });
          actions.append(button);
          return row;
        }
        const action = document.createElement("a");
        action.className = "official-booking-primary";
        action.href = officialUrl({ ...values, receiptPort: sailing.receiptPort || values.receiptPort }, sailing);
        action.target = "_blank";
        action.rel = "noopener noreferrer";
        action.textContent = t("continueSailing");
        action.setAttribute("aria-describedby", summaryText.id);
        actions.append(action);
        if (!bookable) {
          const label = document.createElement("label");
          label.className = "official-booking-confirmation";
          const checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          checkbox.setAttribute("aria-label", [vessel, departure && `ETD ${departure}`, t("confirmButton")].filter(Boolean).join(" · "));
          label.append(checkbox, t("confirmButton"));
          details.append(label);
          const disabled = document.createElement("button");
          disabled.type = "button";
          disabled.className = action.className;
          disabled.textContent = action.textContent;
          disabled.disabled = true;
          disabled.setAttribute("aria-describedby", summaryText.id);
          action.hidden = true;
          action.after(disabled);
          checkbox.addEventListener("change", () => {
            action.hidden = !checkbox.checked;
            disabled.hidden = checkbox.checked;
            showAvailability(checkbox.checked ? "confirmedManually" : "availabilityUnknown");
          });
        }
        return row;
      }));
    }

    for (const key of ["origin", "destination", "transit", "receiptPort"]) {
      const field = key === "receiptPort" ? receiptPort : fields[key];
      const list = byId(field.id + "Options");
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "assistant-picker-toggle";
      toggle.dataset.bookingLabelKey = "pick" + key[0].toUpperCase() + key.slice(1);
      toggle.setAttribute("aria-label", t(toggle.dataset.bookingLabelKey));
      toggle.setAttribute("aria-controls", list.id);
      toggle.setAttribute("aria-expanded", "false");
      field.after(toggle);
      let suggestions = [];
      let focused = -1;
      let lookupTimer;
      let lookup;
      function highlight(index) {
        focused = index;
        for (const [position, option] of [...list.children].entries()) {
          option.setAttribute("aria-selected", String(position === index));
        }
        if (index < 0) field.removeAttribute("aria-activedescendant");
        else {
          const option = list.children[index];
          field.setAttribute("aria-activedescendant", option.id);
          option.scrollIntoView({ block: "nearest" });
        }
      }
      function hide() {
        clearTimeout(lookupTimer);
        lookup?.abort();
        toggle.setAttribute("aria-expanded", "false");
        suggestions = [];
        list.replaceChildren();
        list.hidden = true;
        field.setAttribute("aria-expanded", "false");
        highlight(-1);
      }
      function renderOptions(ports) {
        if (!ports.length) {
          toggle.setAttribute("aria-expanded", "false");
          suggestions = [];
          list.replaceChildren();
          list.hidden = true;
          field.setAttribute("aria-expanded", "false");
          highlight(-1);
          return;
        }
        const focusedCode = suggestions[focused]?.code;
        suggestions = ports;
        list.replaceChildren(...suggestions.map((port, index) => {
          const option = document.createElement("li");
          option.id = `${list.id}-${index}`;
          option.dataset.option = String(index);
          option.setAttribute("role", "option");
          const code = document.createElement("span");
          code.className = "official-port-code";
          emphasize(code, `${port.country || port.code.slice(0, 2)} · ${port.code}`, field.value);
          const names = document.createElement("span");
          const localized = locale === "zh" ? [port.localName, port.name] : [port.name, port.localName];
          emphasize(names, [...new Set(localized.filter(Boolean))].join(" · "), field.value);
          option.append(code, names);
          return option;
        }));
        list.hidden = false;
        const rect = field.getBoundingClientRect();
        list.classList.toggle("above", rect.bottom + 235 > innerHeight - 90 && rect.top > 290);
        toggle.setAttribute("aria-expanded", "true");
        field.setAttribute("aria-expanded", "true");
        highlight(suggestions.findIndex(port => port.code === focusedCode));
      }
      function browse() {
        hide();
        const current = query.normalizeQuery({ origin: field.value }).origin;
        const region = globalThis.SitcEbooking?.selectedAccount?.()?.region;
        const preferred = key === "origin" || key === "receiptPort" ? region : "";
        const options = new Map((globalThis.SitcPorts?.all || []).map(port => [port.code, port]));
        for (const [code, port] of livePorts) options.set(code, port);
        const rank = port => port.code === current ? 0 : preferred && port.code.startsWith(preferred) ? 1 : 2;
        renderOptions([...options.values()].sort((a, b) => rank(a) - rank(b) || a.code.localeCompare(b.code)));
      }
      toggle.onmousedown = event => event.preventDefault();
      toggle.onclick = () => {
        const open = list.hidden;
        field.focus();
        if (open) browse(); else hide();
      };
      function show() {
        const term = field.value.trim();
        clearTimeout(lookupTimer);
        lookup?.abort();
        if (!term) return hide();
        const known = query.searchPorts(term, locale);
        renderOptions(known);
        // The list that comes with this page is SITC's own. Only a port it does not have is looked up on SITC.
        if (known.length || term.length > 40) return;
        lookupTimer = setTimeout(async () => {
          const controller = new AbortController();
          lookup = controller;
          try {
            const params = new URLSearchParams({ q: term });
            const response = await fetch(`./api/sitc/ports?${params}`, { signal: controller.signal, cache: "no-store" });
            if (!response.ok) return;
            const payload = await response.json();
            if (controller.signal.aborted || field.value.trim() !== term || !Array.isArray(payload.ports)) return;
            payload.ports.forEach(port => livePorts.set(port.code, port));
            if (payload.ports.length) renderOptions(payload.ports);
          } catch {
            // The port list that comes with this page stays usable on slow or offline connections.
          }
        }, 240);
      }
      function choose(index) {
        const port = suggestions[index];
        if (!port) return;
        field.value = ["transit", "receiptPort"].includes(key) ? port.code : query.portLabel(port, locale);
        resetResults();
        hide();
        field.focus();
        if (key === "receiptPort") { followOrigin = false; receiptPortValid(); }
        else validateField(key);
        if (key === "origin") showReceiptPort();
      }
      field.addEventListener("input", event => { if (!event.isComposing) show(); });
      field.addEventListener("compositionend", show);
      field.addEventListener("blur", hide);
      field.addEventListener("keydown", event => {
        if (event.isComposing) return;
        if (event.key === "Escape" && !list.hidden) {
          event.preventDefault();
          event.stopPropagation();
          hide();
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          if (list.hidden) {
            const current = query.normalizeQuery({ origin: field.value }).origin;
            if (!current || portByCode(current)) browse();
            else show();
          }
          if (!suggestions.length) return;
          event.preventDefault();
          const delta = event.key === "ArrowDown" ? 1 : -1;
          highlight(focused === -1 ? (delta === 1 ? 0 : suggestions.length - 1)
            : (focused + delta + suggestions.length) % suggestions.length);
        } else if (event.key === "Enter" && !list.hidden) {
          event.preventDefault();
          if (focused >= 0 || suggestions.length === 1) choose(Math.max(0, focused));
        }
      });
      list.addEventListener("mousedown", event => event.preventDefault());
      list.addEventListener("click", event => {
        const option = event.target.closest("[data-option]");
        if (option) choose(Number(option.dataset.option));
      });
      dialog.addEventListener("close", hide);
    }
    Object.keys(fields).forEach(key => fields[key].addEventListener("blur", () => validateField(key)));
    form.addEventListener("input", event => {
      if (event.target === fields.startDate) startDateEdited = true;
      if (event.target === receiptPort) followOrigin = false;
      if (event.target === requestedEtd) followEtd(requestedEtd.value);
      if (Object.values(fields).includes(event.target) || event.target === receiptPort || event.target === requestedEtd ||
        ["transport", "rangeWeeks"].includes(event.target.name)) resetResults();
    });
    form.addEventListener("change", event => {
      if (event.target.name === "rangeWeeks") {
        rangeEdited = true;
        const from = storedRange();
        const to = Number(event.target.value);
        if (from !== to) {
          try { localStorage.setItem(rangeKey, String(to)); } catch {}
          addLog({ type: "range", from, to });
        }
        return;
      }
      if (event.target.name !== "transport") return;
      // Like the booking assistant, transshipment starts with the port of loading as the place of receipt.
      if (event.target.value === "transfer" && !receiptPort.value.trim()) followOrigin = true;
      showReceiptPort();
      receiptPortValid();
    });
    fields.origin.addEventListener("blur", showReceiptPort);
    receiptPort.addEventListener("blur", () => receiptPortValid());
    function goBack() {
      if (review.locked) return;
      if (review.completed) { clearMaterial(); applyMaterial({}, true); loadTasks(); }
      else if (step === "review") showStep("results", { focus: true });
      else { resetResults(); byId("officialBookingTitle").focus(); }
    }
    byId("officialBookingBack").addEventListener("click", goBack);

    // Booking is for signed-in customers only: a signed-out customer signs in first, then the booking opens.
    function whenSignedIn(next) {
      globalThis.SitcCustomerAuth?.requireSignIn(next);
    }

    launchers.forEach(button => button.addEventListener("click", () => {
      refresh();
      if (button.disabled) return;
      whenSignedIn(() => openDialog(button));
    }));
    // Signing out ends any booking in progress; the next booking starts after signing in again.
    document.addEventListener("sitc-customer-auth", () => {
      if (dialog.open) dialog.close();
      review.resetTasks();
    });

    function openDialog(button) {
      if (dialog.open || review.locked) return;
      refresh();
      Object.entries(fields).forEach(([key, field]) => {
        field.value = key === "startDate" ? SitcRates.chinaDay() : "";
        setError(key);
      });
      form.elements.transport.value = assistantEnabled ? "auto" : "direct";
      receiptPort.value = "";
      followOrigin = true;
      receiptPortValid();
      form.elements.rangeWeeks.value = assistantEnabled || localStorage.getItem(rangeKey) ? String(storedRange()) : "2";
      startDateEdited = false;
      rangeEdited = false;
      clearMaterial();
      resetResults();
      showReceiptPort();
      opener = button;
      result.textContent = "";
      summary.hidden = true;
      dialog.showModal();
      loadTasks();
      byId("officialBookingTitle").focus();
      showStep("query");
    }
    byId("closeOfficialBooking").addEventListener("click", () => { if (!review.locked) dialog.close(); });
    byId("officialBookingCancel").addEventListener("click", () => {
      if (review.locked) return;
      if (step === "query") dialog.close();
      else goBack();
    });
    byId("officialMaterialClear").addEventListener("click", () => { clearMaterial(); applyMaterial({}, true); });
    byId("officialChooseRegion").addEventListener("click", async () => {
      await globalThis.SitcEbooking.chooseRegion();
      if (dialog.open && !regionNeeded()) byId("officialBookingTitle").focus();
    });
    dialog.addEventListener("cancel", event => { if (review.locked) event.preventDefault(); });
    dialog.addEventListener("close", () => {
      review.closeSensitive();
      resetResults();
      opener?.focus();
    });

    byId("copyOfficialConditions").addEventListener("click", async () => {
      const values = confirmQuery();
      if (!values) return;
      const text = query.formatQuery(values, locale);
      try {
        await navigator.clipboard.writeText(text);
        if (!dialog.open) return;
        summary.hidden = true;
        result.textContent = t("copied");
      } catch {
        if (!dialog.open) return;
        summary.value = text;
        summary.hidden = false;
        summary.focus();
        summary.select();
        result.textContent = t("copyManually");
      }
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      // Enter in a results or customer-details field must not start a new search.
      if (review.locked || step !== "query") return;
      if (assistantEnabled && review.reading) {
        result.textContent = locale === "en" ? "Wait for the customer details to finish loading." : "请等待客户资料读取完成。";
        return;
      }
      // Booking queries are scoped to the signed-in SITC account or the authorized integration.
      if (assistantEnabled) {
        if (!review.checkMaterial()) return;
        const values = confirmQuery(true, true);
        if (values && receiptPortValid({ focus: true })) searchWithAssistant(values);
        return;
      }
      const values = confirmQuery(true);
      if (values && receiptPortValid({ focus: true })) loadOfficialSailings(officialCriteria(values));
    });

    byId("officialAssistantSearch").addEventListener("click", () => {
      if (!assistantEnabled || review.locked || review.reading || !review.checkMaterial()) return;
      const values = confirmQuery(true, true);
      if (values && receiptPortValid({ focus: true })) searchWithAssistant(values);
    });

    byId("loadOfficialBookingResults").addEventListener("click", () => {
      if (review.locked) return;
      const values = confirmQuery(true);
      if (values && receiptPortValid({ focus: true })) loadOfficialSailings(officialCriteria(values));
    });

    async function callAssistant(action, data, signal) {
      const base = globalThis.SitcEbooking?.assistantBase?.() || "./api/sitc/assistant";
      const response = await fetch(`${base}/${action}`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(data), signal, cache: "no-store",
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload) throw Object.assign(new Error(payload?.message || t("assistantUnavailable")), {
        code: payload?.code, status: response.ok ? 502 : response.status,
      });
      return payload;
    }

    assistantConnect.addEventListener("click", async () => {
      if (globalThis.SitcEbooking?.selectedAccount?.()) {
        globalThis.SitcEbooking.openViewer("page");
        return;
      }
      assistantConnect.disabled = true;
      result.textContent = t("connecting");
      try {
        await callAssistant("connect", {});
        if (dialog.open) result.textContent = t("connected");
      } catch (error) {
        if (dialog.open) result.textContent = error.message || t("assistantUnavailable");
      } finally {
        assistantConnect.disabled = false;
      }
    });

    async function searchAfterSignin(input, signal) {
      try {
        return await callAssistant("search", input, signal);
      } catch (error) {
        if (!["assistant-login-required", "assistant-verification-required"].includes(error.code)) throw error;
        if (globalThis.SitcEbooking?.selectedAccount?.()) {
          status.textContent = t("signinInSite");
          const signedIn = await globalThis.SitcEbooking.openViewer("signin");
          signal.throwIfAborted();
          // Without a sign-in the search would only get the same answer again.
          if (!signedIn) throw error;
          return callAssistant("search", input, signal);
        }
      }
      await callAssistant("connect", {}, signal);
      status.textContent = t("waitingSignin");
      const until = Date.now() + 120000;
      while (Date.now() < until) {
        await new Promise(resolve => setTimeout(resolve, 2500));
        signal.throwIfAborted();
        try {
          return await callAssistant("search", input, signal);
        } catch (error) {
          if (error.code !== "assistant-login-required") throw error;
        }
      }
      throw new Error(t("signinExpired"));
    }

    async function searchWithAssistant(values, refreshed = false) {
      resetResults();
      addLog({
        type: "search", origin: values.origin, destination: values.destination, startDate: values.startDate,
        rangeWeeks: values.rangeWeeks, mode: t(values.mode),
        transit: values.transit || "", receiptPort: values.mode === "transfer" ? receiptPort.value.trim().toUpperCase() : "",
        vessel: values.vessel || "",
      });
      const controller = new AbortController();
      activeSearch = controller;
      lastSearch = { available: 0, origin: values.origin, destination: values.destination, range: values.startDate };
      showStep("results", { focus: true });
      results.setAttribute("aria-busy", "true");
      status.textContent = t("loading");
      const transit = portCode(values.transit);
      const receipt = values.mode === "transfer" ? portCode(receiptPort.value) : "";
      try {
        const criteria = {
          origin: values.origin, destination: values.destination, startDate: values.startDate,
          mode: values.mode, vessel: values.vessel, transitPort: transit, receiptPort: receipt,
          rangeWeeks: values.rangeWeeks, requestedEtd: requestedEtd.value,
        };
        // Never silently drop a chosen customer's document and continue with an empty booking.
        const payload = await searchAfterSignin({ ...criteria, ...(materialId ? { materialId } : {}) }, controller.signal);
        if (activeSearch !== controller) return;
        if (payload.source !== "sitc-booking" || !Array.isArray(payload.sailings) || !Number.isFinite(Date.parse(payload.queriedAt))) {
          throw new Error(t("unverified"));
        }
        renderSailings(payload, values, false, true, refreshed);
        if (!refreshed && !payload.incomplete && !payload.unmatchedVessel && sailingById.has(payload.autoPickId)) {
          await prepareAssistantSailing(payload.autoPickId);
        }
      } catch (error) {
        if (activeSearch === controller) status.textContent = error.message || t("assistantUnavailable");
      } finally {
        if (activeSearch === controller) {
          activeSearch = null;
          results.removeAttribute("aria-busy");
          if (!results.hidden && matchMedia("(max-width: 600px)").matches) results.scrollIntoView({ block: "start" });
        }
      }
    }

    async function prepareAssistantSailing(id) {
      if (activePreparation || review.locked) return;
      if (preparedId && preparedId !== id && !confirm(t("changeSailing"))) return;
      const controller = new AbortController();
      activePreparation = controller;
      assistantFeedback.textContent = t("assistantPreparing");
      try {
        const output = await callAssistant("prepare", { id, ...(preparedId ? { replaceId: preparedId } : {}) }, controller.signal);
        if (activePreparation !== controller) return;
        assistantFeedback.textContent = "";
        const sailing = sailingById.get(id) || {};
        const booking = output.booking;
        if (!output.prepared || !booking?.vessel || !booking.etd || !booking.pol || !(booking.del || booking.pod)) throw new Error(t("unverified"));
        preparedId = id;
        const origin = booking.pol || sailing.origin;
        const destination = booking.del || booking.pod || sailing.destination;
        const mode = booking.mode || sailing.mode;
        selectedBooking = { ...sailing, origin, destination, mode, vessel: booking.vessel, firstLegOnly: false,
          etd: booking.etd, eta: booking.eta, receiptPort: booking.por || sailing.receiptPort,
          // The form follows the letter, which may change ships at another port than the listed service.
          ...(booking.legs?.length > 1 ? { viaCodes: booking.legs.slice(0, -1).map(leg => leg.to) } : {}) };
        for (const button of sailings.querySelectorAll("[data-sailing-id]")) {
          button.textContent = t(button.dataset.sailingId === id ? "continueReview" : "assistantChoose");
        }
        review.select(id, output);
        showStep("review", { focus: true });
      } catch (error) {
        if (activePreparation !== controller) return;
        // Only refresh the list. Never retry a form change, upload or submission.
        if (error.code === "assistant-refresh-required" && !preparedId && lastSearch?.values) {
          await searchWithAssistant(lastSearch.values, true);
        } else if (error.code === "assistant-check-transfer") {
          assistantFeedback.textContent = [error.message, t("transferPending")].filter(Boolean).join(" ");
          for (const button of sailings.querySelectorAll("[data-sailing-id]")) {
            if (button.dataset.sailingId === id) button.textContent = t("checkTransfer");
          }
        } else assistantFeedback.textContent = error.message || t("assistantUnavailable");
      } finally {
        if (activePreparation === controller) activePreparation = null;
      }
    }

    async function loadOfficialSailings(values) {
      resetResults();
      const rangeWeeks = form.elements.rangeWeeks.value;
      importCriteria = { ...values, rangeWeeks };
      const controller = new AbortController();
      activeSearch = controller;
      lastSearch = { available: 0, origin: values.origin, destination: values.destination, range: values.startDate };
      showStep("results", { focus: true });
      results.setAttribute("aria-busy", "true");
      status.textContent = t("loading");
      const params = new URLSearchParams({
        origin: values.origin, destination: values.destination, startDate: values.startDate, mode: values.mode, rangeWeeks,
      });
      try {
        const token = await getAccessToken?.();
        if (activeSearch !== controller) return;
        const headers = token ? { Authorization: `Bearer ${token}` } : {};
        if (values.mode === "transfer" && values.transit) params.set("transitPort", values.transit);
        if (values.mode === "transfer" && values.receiptPort) params.set("receiptPort", values.receiptPort);
        const booking = await fetch(`./api/sitc/booking-options?${params}`, {
          headers, signal: controller.signal, cache: "no-store",
        });
        const details = await booking.json().catch(() => null);
        if (activeSearch !== controller) return;
        if (booking.ok && details?.source === "SITC booking" && Array.isArray(details.sailings)) {
          renderSailings(details, values);
          return;
        }
        const notice = ({
          "integration-unavailable": "integrationUnavailable",
          "sign-in-required": "signInRequired",
          "sitc-account-required": "accountAccessRequired",
        })[details?.code];
        showImport(notice || "availabilityUnavailable");
      } catch {
        if (activeSearch === controller) showImport("availabilityUnavailable");
      } finally {
        if (activeSearch === controller) {
          activeSearch = null;
          results.removeAttribute("aria-busy");
          if (matchMedia("(max-width: 600px)").matches) results.scrollIntoView({ block: "start" });
        }
      }
    }

    function showImport(notice) {
      status.textContent = t(notice);
      byId("officialBookingSearchLink").href = officialUrl(importCriteria);
      importPanel.hidden = false;
    }

    importField.addEventListener("paste", event => {
      event.preventDefault();
      if (!event.clipboardData || importPanel.hidden || !importCriteria) return;
      const parser = globalThis.SitcBookingClipboard;
      const html = event.clipboardData.getData("text/html");
      const rows = readClipboardRows(html);
      const transitCode = importCriteria.mode === "transfer" && query.normalizeQuery({ origin: importCriteria.transit }).origin;
      const criteria = { ...importCriteria, transit: portByCode(transitCode)?.code || importCriteria.transit };
      let imported = parser?.parseRows(rows, criteria);
      if (imported?.status === "unrecognized") {
        imported = parser.parseText(event.clipboardData.getData("text/plain"), criteria);
      }
      const valid = imported?.status === "ok";
      importError.hidden = valid;
      const transferMismatch = imported?.status === "no-match" && criteria.mode === "transfer" && criteria.transit;
      importError.textContent = valid ? "" : t(transferMismatch ? "pasteTransferMismatch" : "pasteInvalid");
      if (valid) {
        importField.removeAttribute("aria-invalid");
        renderSailings(imported, importCriteria, true);
      } else {
        importField.setAttribute("aria-invalid", "true");
        sailings.replaceChildren();
        status.textContent = "";
      }
    });
    refresh();
    fetch("./api/sitc/assistant", { cache: "no-store" })
      .then(response => {
        if (!response.ok) return null;
        const version = response.headers.get("X-SITC-Assistant-Version");
        if (/^\d+\.\d+\.\d+$/.test(version)) assistantVersion = version;
        return response.json();
      })
      .then(settings => {
        if (settings?.enabled !== true) return;
        assistantEnabled = true;
        // Sign-in opens by itself when a search needs it, so the SITC page row stays hidden.
        assistantSetup.hidden = true;
        byId("officialAutoMode").hidden = false;
        if (dialog.open && step === "query" && !materialId && form.elements.transport.value === "direct") form.elements.transport.value = "auto";
        refresh();
        if (dialog.open) loadTasks();
      }).catch(() => {});
    let activeAccount;
    document.addEventListener("sitc-ebooking-account", event => {
      const { id, region } = event.detail?.account || {};
      const previous = activeAccount;
      if (id === previous?.id && region === previous?.region) return;
      activeAccount = { id, region };
      review.resetTasks();
      // Choosing the missing region keeps the search already typed: no material was read without one.
      if (!id || id !== previous?.id || previous.region) {
        clearMaterial();
        if (!review.locked) applyMaterial({}, true);
      }
      refresh();
      if (dialog.open) loadTasks();
    });
    const instance = {
      refresh,
      open() {
        whenSignedIn(() => openDialog(launchers.find(Boolean)));
      },
      setAccount(id) {
        if (accountId === id) return;
        accountId = id;
        resetResults();
      },
    };
    globalThis.SitcOnlineBookingInstance = instance;
    return instance;
  }

  globalThis.SitcOnlineBooking = { mount };
})();
