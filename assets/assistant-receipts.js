(() => {
  "use strict";
  const t = (zh, en) => document.documentElement.lang.startsWith("en") ? en : zh;
  const el = (tag, value = "", cls = "") => {
    const item = document.createElement(tag);
    item.textContent = value;
    if (cls) item.className = cls;
    return item;
  };
  function button(title, run) {
    const node = el("button", title, "official-booking-secondary");
    node.type = "button";
    node.addEventListener("click", run);
    return node;
  }
  function timestamp(value) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toLocaleString(t("zh-CN", "en-GB"), { hour12: false }) : "";
  }
  function change() { document.dispatchEvent(new Event("sitc-receipts-changed")); }
  function describe(item) {
    if (item.imported) return t("迁移记录待官网核实", "Imported reference awaiting verification on SITC");
    if (item.status === "draft") return t("官网草稿已保存", "Official draft saved");
    if (item.status === "cancelled") return t("订舱已取消，以下回执仅供存档", "Booking cancelled. Receipts are historical.");
    if (item.status === "pending-verification") return item.operation === "draft"
      ? t("草稿保存结果待核对", "Draft save needs verification") : t("提交结果待核对", "Submission needs verification");
    if (item.locked) return t("已锁定，待核对 iLog 补料", "Locked. Review shipping instructions before iLog.");
    if (item.carrierConfirmed) return t("船公司已确认", "Confirmed by carrier");
    return t("申请已提交", "Application submitted");
  }
  function trackingText(item) {
    if (item.paused) return t("已暂停跟踪", "Tracking paused");
    if (item.tracking) return t("正在跟踪", "Tracking active");
    return "";
  }

  function receiptVersions(host, item, onPause, request) {
    host.hidden = false;
    host.replaceChildren();
    const stamp = timestamp(item.lastCheckedAt);
    const note = [trackingText(item), stamp && t("最近核对 ", "Last checked ") + stamp, item.checkMessage].filter(Boolean).join(" · ");
    if (note) host.append(el("p", note, "official-field-help"));
    if (onPause && item.canTrack !== false && (item.tracking || item.paused)) {
      host.append(button(item.paused ? t("继续跟踪", "Resume tracking") : t("暂停跟踪", "Pause tracking"), () => onPause(!item.paused)));
    }
    globalThis.SitcManualReceipt.mount(host, item, request);
    const versions = item.receipts || [];
    if (!versions.some(version => !version.manual && !version.archived) && item.status === "submitted") {
      host.append(el("p", t("正式回执需核实 BKSIT 订舱号、航线、船名航次、起抵时间和箱型箱量。确认回执还需要船公司确认和提单号。",
        "A receipt requires the BKSIT number, lane, sailing, ETD, final ETA and containers. Confirmation also requires carrier confirmation and a bill of lading number."), "official-field-help"));
    }
    for (const [index, version] of versions.entries()) {
      const details = el("details");
      const stage = version.stage === "confirmed" ? t("订舱确认回执", "Booking confirmation") : t("订舱成功回执", "Booking receipt");
      const title = version.archived ? t("迁移存档，未核实", "Unverified archive") :
        version.manual ? t("人工核实 · ", "Operator verified · ") + stage : stage;
      details.append(el("summary", title + " · v" + version.version));
      const text = el("textarea");
      text.value = (version.archived ? title + "\n" : "") + t(version.zh, version.en);
      text.readOnly = true;
      text.rows = 9;
      text.setAttribute("aria-label", title + " v" + version.version);
      const actions = el("div", "", "assistant-receipt-actions");
      const feedback = el("span");
      feedback.setAttribute("role", "status");
      actions.append(button(t("复制回执", "Copy receipt"), async () => {
        try {
          await navigator.clipboard.writeText(text.value);
          feedback.textContent = t("已复制", "Copied");
        } catch {
          text.select();
          feedback.textContent = t("已选中，请复制", "Selected. Copy the text.");
        }
      }), button(t("下载文本", "Download text"), () => {
        const blob = new Blob(["\ufeff", text.value], { type: "text/plain;charset=utf-8" });
        const link = el("a");
        const number = version.manual ? (item.manual?.carrierBookingNo || "SITC") + "-manual" : item.receipt?.carrierBookingNo;
        link.download = [number || "SITC", version.stage, "v" + version.version].join("-") + ".txt";
        link.href = URL.createObjectURL(blob);
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 3000);
      }), feedback);
      details.open = index === 0 && item.status !== "cancelled";
      details.append(text, actions);
      host.append(details);
    }
    host.hidden = !host.children.length;
  }

  function mountHistory({ api, selected }) {
    const byId = id => document.getElementById("ebookingReceipt" + id);
    const area = byId("s"), list = byId("List"), status = byId("Status"), pager = byId("Pager");
    let accountId, generation = 0, view, active, fetching = false, timer;
    const apiFor = (id, action, body) => api("/accounts/" + encodeURIComponent(id) + "/assistant/" + action, { method: "POST", body });
    const matches = id => accountId === id && selected()?.id === id;
    function render() {
      area.hidden = !view?.total;
      if (area.hidden) return;
      byId("Count").textContent = t("订舱回执与跟踪", "Receipts and tracking") + " (" + view.total + ")";
      byId("Help").textContent = t("本页可见时，每分钟只读核对一票，锁定或取消后停止。页面只显示当前账号的记录。",
        "While this page is visible, one booking is checked each minute until locked or cancelled. Only this account’s records are shown.");
      list.replaceChildren();
      for (const item of view.items) {
        const row = el("article", "", "assistant-history-row");
        const ids = item.receipt || {};
        row.append(el("strong", [ids.carrierBookingNo || ids.siteBookingNo || ids.applicationNo || ids.draftId || item.vessel, describe(item)].filter(Boolean).join(" · ")));
        const evidence = [item.vessel, item.etd && "ETD " + item.etd,
          globalThis.SitcBookingQuery.statusName(ids.status, document.documentElement.lang),
          ids.applicationNo && ids.applicationNo !== (ids.carrierBookingNo || ids.siteBookingNo || ids.applicationNo) && ids.applicationNo,
          ids.billOfLadingNo && "B/L " + ids.billOfLadingNo, ids.siteCreatedAt || timestamp(item.attemptedAt), trackingText(item)];
        row.append(el("p", evidence.filter(Boolean).join(" · "), "official-field-help"));
        const actions = el("div", "", "assistant-receipt-actions");
        if (item.versions || item.canSupplement) {
          actions.append(button(active?.id === item.id ? t("收起回执", "Hide receipts") : item.versions
            ? t("查看回执", "View receipts") + " (" + item.versions + ")" : t("核对或补录", "Check or add receipt"), () => {
            if (active?.id === item.id) { active = null; render(); }
            else void read(item.id);
          }));
        }
        if (item.canTrack !== false) actions.append(button(t("刷新号码", "Refresh numbers"), () => read(item.id, { refresh: true })));
        if (item.canTrack !== false && (item.tracking || item.paused)) actions.append(button(item.paused ? t("继续跟踪", "Resume tracking") : t("暂停跟踪", "Pause tracking"),
          () => read(item.id, { paused: !item.paused })));
        if (item.locked && ids.carrierBookingNo) actions.append(button(t("查看 iLog 待回写", "View iLog queue"), () => {
          document.getElementById("ebookingDialog").close();
          document.getElementById("ilogWritebackButton").click();
        }));
        row.append(actions);
        if (active?.id === item.id) {
          const versions = el("div", "", "assistant-versions");
          receiptVersions(versions, active, null, options => read(item.id, options));
          row.append(versions);
        } else if (item.checkMessage) row.append(el("p", item.checkMessage, "official-field-help"));
        list.append(row);
      }
      pager.replaceChildren();
      if (view.page > 1) pager.append(button(t("上一页", "Previous"), () => load(view.page - 1)));
      if (view.page * view.pageSize < view.total) pager.append(button(t("下一页", "Next"), () => load(view.page + 1)));
    }
    function schedule() {
      clearTimeout(timer);
      if (!view?.nextId) return;
      timer = setTimeout(() => {
        if (document.hidden || fetching || list.querySelector(".assistant-supplement[open]")) schedule();
        else void read(view.nextId, { refresh: true, automatic: true });
      }, 60000);
    }
    async function load(page = view?.page || 1) {
      const id = selected()?.id;
      const token = ++generation;
      if (accountId !== id) {
        clearTimeout(timer);
        accountId = id;
        active = view = null;
        list.replaceChildren();
        status.textContent = "";
        area.open = false;
        area.hidden = true;
      }
      if (!id) return;
      try {
        const result = await apiFor(id, "history", { page, pageSize: 10 });
        if (!matches(id) || generation !== token) return;
        view = result;
        render();
        schedule();
      } catch (error) {
        if (matches(id) && generation === token) { status.textContent = error.message; schedule(); }
      }
    }
    async function read(id, options = {}) {
      const owner = accountId;
      if (!owner || !matches(owner) || fetching) return;
      fetching = true;
      if (!options.automatic) {
        status.textContent = t("正在核对本票…", "Checking booking…");
        for (const button of list.querySelectorAll("button:enabled")) {
          button.disabled = true;
          button.dataset.receiptBusy = "";
        }
      }
      try {
        const result = await apiFor(owner, "receipt", { id, ...options });
        if (!matches(owner)) return;
        if (!options.automatic || active?.id === id) active = result;
        status.textContent = "";
        await load();
      } catch (error) {
        if (matches(owner)) { status.textContent = error.message; schedule(); }
      } finally {
        fetching = false;
        if (matches(owner)) for (const button of list.querySelectorAll("[data-receipt-busy]")) {
          delete button.dataset.receiptBusy;
          button.disabled = false;
        }
      }
    }
    document.addEventListener("sitc-receipts-changed", () => { active = null; void load(1); });
    document.addEventListener("sitc-ebooking-account", () => load(1));
    return { load, render };
  }
  globalThis.SitcAssistantReceipts = { receiptVersions, mountHistory, describe, change };
})()
