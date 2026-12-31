(() => {
  "use strict";

  // e-booking: bound SITC ebusiness accounts, and their bookings shown inside SITC-JIAXIANG.
  const copy = {
    zh: {
      launch: "网上订舱", title: "网上订舱 e-booking", close: "关闭",
      intro: "用你注册的 SITC 账号在 SITC 官网登录页登录通过后，即可在本站查询航次、订舱，并查看该账号自己的订舱。",
      customerRequired: "请先用 SITC 账户和密码登录。网上订舱只显示登录账户自己的订舱。", customerLogin: "登录 SITC 账户",
      unavailable: "暂时无法读取网上订舱账户，请稍后重试。",
      accounts: "我的 SITC 账号", addAccount: "＋ 绑定我的 SITC 账号", noAccounts: "尚未绑定 SITC 账号。绑定你自己的 SITC 官网账号，并在官网登录通过后即可使用。",
      chooseAccount: "我的 SITC 账号", bindTitle: "绑定我的 SITC 账号", editTitle: "修改 SITC 账号",
      loginId: "SITC 登录 ID", loginIdHelp: "只能绑定你自己的 ebusiness.sitcline.com 登录 ID（注册时填写的账号）。每个用户只能绑定一个，绑定后不能修改。本站不保存 SITC 密码。",
      verified: "已通过官网登录验证", unverified: "未通过官网登录验证",
      displayName: "别名", optional: "选填", displayNameHelp: "便于区分账号，最多 40 个字符。",
      region: "订舱地区", regionTH: "泰国", regionID: "印尼", regionMY: "马来西亚", regionMissing: "未选择订舱地区",
      regionHelp: "没有对应地区可先不选。查舱、导入客户资料和使用 iLog 前须选好，资料按该地区的格式导入，iLog 显示本地区、嘉祥香港及账号另获授权的连接。",
      cancel: "取消", save: "保存", saving: "正在保存…", saved: "账号已保存。",
      edit: "修改", remove: "删除", confirmRemove: "确认删除", keep: "保留",
      removePrompt: "删除后将解除绑定并清除该账号在本机的 SITC 登录会话。之后只能重新绑定注册时填写的 SITC 账号。官网上的订舱不受影响。",
      removed: "账号已删除。",
      loginIdRequired: "请填写 SITC 登录 ID。", loginIdInvalid: "SITC 登录 ID 为 2–64 位字母、数字或 . _ @ -。",
      displayNameInvalid: "别名不超过 40 个字符。",
      lastSignedIn: "最近登录", neverSignedIn: "尚未登录",
      myBookings: "我的订舱", newBooking: "新建订舱", connect: "登录 SITC", reconnect: "重新登录 SITC",
      checking: "正在检查 SITC 登录状态…",
      recheck: "重新检查登录状态", verify: "继续验证", verification: "请继续完成 SITC 官网验证，无需重新输入密码。",
      sliderWanted: "SITC 要求人工验证，暂时不能查询和订舱。请选择「继续验证」，在 SITC 登录窗口登录并拖动滑块。",
      signedOut: "该账号尚未登录 SITC。点「登录 SITC」，在打开的登录窗口用该账号完成登录和验证，完成后本页自动刷新。",
      waiting: "请在打开的 SITC 登录窗口完成登录和验证…", waitExpired: "等待登录超时。完成登录后再点「查询」。",
      signedIn: "已通过 SITC 官网登录验证，以下只显示该账号的订舱。",
      bookingNo: "订舱号", billNo: "提单号", etdRange: "开航日期", etdFrom: "开航日期起", etdTo: "开航日期止",
      etdHelp: "按列表中的 ETD 筛选。可只填一端；不填则查全部。", rangeInvalid: "结束日期须等于或晚于起始日期。",
      search: "查询", reset: "清空", loading: "正在读取 SITC 订舱…", empty: "没有符合条件的订舱。",
      status: "状态", vesselVoyage: "船名航次", route: "航线", etd: "ETD", etdChanged: (latest, planned) => `${latest}（原 ${planned}）`, containers: "箱型箱量", createdAt: "创建时间",
      actions: "操作", view: "查看详情", prev: "上一页", next: "下一页", pager: "分页",
      pageInfo: (page, pages, total) => `第 ${page}${pages ? ` / ${pages}` : ""} 页${total != null ? ` · 共 ${total} 票` : ""}`,
      backToList: "返回列表", detailLoading: "正在读取订舱详情…", detailTitle: no => `订舱详情 ${no}`,
      basic: "基本信息", shipment: "航线与船期", legs: "航程", parties: "收发通", cargo: "货物", equipment: "箱号明细", remarks: "备注",
      shipper: "发货人", consignee: "收货人", notify: "通知人", notify2: "第二通知人",
      transshipment: "中转", yes: "是", no: "否", specialCargo: "特殊货物",
      por: "接货地", pol: "装货港", pod: "卸货港", del: "交货地", eta: "ETA", transportTerms: "运输条款",
      paymentTerm: "付款方式", paymentPlace: "付款地点", documentType: "单证类型", serviceContract: "协议号", freeTime: "F/T 审批号",
      bookingContact: "订舱联系人", bookingPhone: "联系电话", actualShipper: "实际发货人",
      commodity: "品名", hsCode: "HS 编码", description: "货物描述", marks: "唛头", quantity: "件数", packageType: "包装",
      grossWeight: "毛重", netWeight: "净重", volume: "体积", name: "名称", address: "地址", contact: "联系人", phone: "电话", email: "邮箱",
      seq: "序号", lane: "航线", from: "起", to: "止", type: "箱型", count: "数量", cargoType: "货类", number: "箱号", seal: "封号",
      priceRemark: "价格备注", none: "—",
      useAccount: name => `正在使用 e-booking 账号 ${name}。`,
      needAccount: "请先绑定你自己的 SITC 账号，并在官网登录通过。",
      requestFailed: "暂时无法连接网上订舱服务，请稍后重试。",
      viewerTitle: "SITC 登录与页面", viewerAlt: "SITC 页面画面",
      viewerIntro: "这是该 e-booking 账号在 SITC 的真实页面。输入 SITC 密码后点「登录」，系统自动填写账号和密码；出现滑块验证时在画面上拖动滑块。登录成功后自动保存登录状态。",
      viewerOpening: "正在打开 SITC 页面…", viewerSignin: "已填好 SITC 账号。请在下方输入 SITC 密码并点「登录」，然后在画面上拖动滑块完成验证。",
      viewerSigninManual: "请在画面上点右上角「Not Login」，填写账号和密码，点 Login，并完成验证。",
      viewerAccount: "SITC 账号", viewerPassword: "SITC 密码", viewerLogin: "登录",
      viewerPasswordHelp: "点「登录」后系统自动填写 SITC 账号和密码。出现滑块验证时，请在下方画面上按住滑块拖到缺口处。密码只用于本次登录，本站不保存。",
      viewerPasswordRequired: "请输入 SITC 密码。", viewerLoggingIn: "正在自动填写账号和密码并登录 SITC…",
      viewerSlider: "已提交登录。如画面出现滑块验证，请按住滑块拖到缺口处；验证通过后自动保存登录状态。",
      viewerPage: "当前为该账号的 SITC 页面，可在此补填或核对表单。",
      viewerBusy: "助手正在操作页面，请稍候…",
      viewerText: "发送文字到当前输入框", viewerTextHelp: "先在画面上点击要填写的输入框。内容只发送到 SITC 页面，本站不保存。",
      viewerSend: "发送", keyBackspace: "退格", keyTab: "Tab", keyEnter: "回车", viewPage: "查看 SITC 页面",
    },
    en: {
      launch: "e-booking", title: "Online booking (e-booking)", close: "Close",
      intro: "After your registered SITC account signs in on the SITC official sign-in page, search sailings, book, and view that account's own bookings here.",
      customerRequired: "Sign in with your SITC account and password first. Online booking shows only that account's own bookings.", customerLogin: "Sign in with SITC account",
      unavailable: "Could not load your e-booking account. Please try again shortly.",
      accounts: "My SITC account", addAccount: "＋ Bind my SITC account", noAccounts: "No SITC account bound yet. Bind your own SITC ebusiness account and sign in on the SITC site to start.",
      chooseAccount: "My SITC account", bindTitle: "Bind my SITC account", editTitle: "Edit SITC account",
      loginId: "SITC login ID", loginIdHelp: "Only your own ebusiness.sitcline.com login ID (the one you registered with). One account per user; it cannot be changed after binding. SITC passwords are never stored here.",
      verified: "Verified on the SITC site", unverified: "Not yet verified on the SITC site",
      displayName: "Alias", optional: "Optional", displayNameHelp: "Helps tell accounts apart. Up to 40 characters.",
      region: "Booking region", regionTH: "Thailand", regionID: "Indonesia", regionMY: "Malaysia", regionMissing: "No booking region yet",
      regionHelp: "Leave empty if your region is not listed. Searching sailings, importing customer details and iLog need it. Imports use this region’s format, and iLog shows this region, Jiaxiang Hong Kong and any additional offices authorized for your account.",
      cancel: "Cancel", save: "Save", saving: "Saving…", saved: "Account saved.",
      edit: "Edit", remove: "Delete", confirmRemove: "Confirm delete", keep: "Keep",
      removePrompt: "Deleting unbinds the account and clears its SITC sign-in on this computer. You can then bind only your registered SITC account again. Bookings on SITC are not affected.",
      removed: "Account deleted.",
      loginIdRequired: "Enter the SITC login ID.", loginIdInvalid: "Use 2–64 letters, digits or . _ @ -.",
      displayNameInvalid: "Use up to 40 characters.",
      lastSignedIn: "Last sign-in", neverSignedIn: "Not signed in yet",
      myBookings: "My bookings", newBooking: "New booking", connect: "Sign in to SITC", reconnect: "Sign in again",
      checking: "Checking the SITC sign-in…",
      recheck: "Check sign-in again", verify: "Continue verification", verification: "Complete verification on SITC without re-entering your password.",
      sliderWanted: "SITC asks for a manual check, so searches and bookings are paused. Select Continue verification, then sign in and drag the slider in the SITC window.",
      signedOut: "This account is not signed in to SITC. Select Sign in to SITC and complete sign-in and verification in the window that opens. This page refreshes afterwards.",
      waiting: "Complete sign-in and verification in the SITC window…", waitExpired: "Sign-in timed out. Select Search after signing in.",
      signedIn: "Verified on the SITC official site. Only this account's bookings are shown.",
      bookingNo: "Booking No.", billNo: "B/L No.", etdRange: "Departure date", etdFrom: "Departure from", etdTo: "Departure to",
      etdHelp: "Matches the ETD in the list. Fill either end, or leave both empty for all.", rangeInvalid: "The end date must be on or after the start date.",
      search: "Search", reset: "Clear", loading: "Reading SITC bookings…", empty: "No bookings match.",
      status: "Status", vesselVoyage: "Vessel / voyage", route: "Route", etd: "ETD", etdChanged: (latest, planned) => `${latest} (originally ${planned})`, containers: "Containers", createdAt: "Created",
      actions: "Actions", view: "View details", prev: "Previous", next: "Next", pager: "Pagination",
      pageInfo: (page, pages, total) => `Page ${page}${pages ? ` of ${pages}` : ""}${total != null ? ` · ${total} bookings` : ""}`,
      backToList: "Back to list", detailLoading: "Reading booking details…", detailTitle: no => `Booking ${no}`,
      basic: "Summary", shipment: "Route and schedule", legs: "Legs", parties: "Parties", cargo: "Cargo", equipment: "Containers", remarks: "Remarks",
      shipper: "Shipper", consignee: "Consignee", notify: "Notify party", notify2: "Second notify party",
      transshipment: "Transshipment", yes: "Yes", no: "No", specialCargo: "Special cargo",
      por: "Place of receipt", pol: "Port of loading", pod: "Port of discharge", del: "Place of delivery", eta: "ETA", transportTerms: "Terms",
      paymentTerm: "Payment", paymentPlace: "Payment place", documentType: "Document type", serviceContract: "Contract No.", freeTime: "F/T approval",
      bookingContact: "Booking contact", bookingPhone: "Phone", actualShipper: "Actual shipper",
      commodity: "Commodity", hsCode: "HS code", description: "Description", marks: "Marks", quantity: "Packages", packageType: "Package",
      grossWeight: "Gross weight", netWeight: "Net weight", volume: "Volume", name: "Name", address: "Address", contact: "Contact", phone: "Phone", email: "Email",
      seq: "No.", lane: "Lane", from: "From", to: "To", type: "Type", count: "Qty", cargoType: "Cargo", number: "Container", seal: "Seal",
      priceRemark: "Price remark", none: "—",
      useAccount: name => `Using e-booking account ${name}.`,
      needAccount: "Bind your own SITC account and sign in on the SITC site first.",
      requestFailed: "Could not reach the e-booking service. Please try again shortly.",
      viewerTitle: "SITC sign-in and page", viewerAlt: "SITC page view",
      viewerIntro: "This is the live SITC page of this e-booking account. Enter the SITC password and select Sign in; the account and password are filled in for you. Drag the slider in the picture if one appears. The sign-in is saved afterwards.",
      viewerOpening: "Opening the SITC page…", viewerSignin: "The SITC account is filled in. Enter the SITC password below, select Sign in, then drag the slider in the picture.",
      viewerSigninManual: "Select Not Login at the top right of the picture, enter the account and password, select Login and complete verification.",
      viewerAccount: "SITC account", viewerPassword: "SITC password", viewerLogin: "Sign in",
      viewerPasswordHelp: "Sign in fills the SITC account and password for you. If a slider check appears, drag the slider to the gap in the picture below. The password is only used for this sign-in and is not stored.",
      viewerPasswordRequired: "Enter the SITC password.", viewerLoggingIn: "Filling the account and password and signing in to SITC…",
      viewerSlider: "Sign-in sent. If a slider check appears, drag the slider to the gap. The sign-in is saved once it passes.",
      viewerPage: "This is the account's SITC page. Complete or check the form here.",
      viewerBusy: "The assistant is working on the page. Please wait…",
      viewerText: "Send text to the focused field", viewerTextHelp: "Click the field on the picture first. The text goes only to the SITC page and is not stored here.",
      viewerSend: "Send", keyBackspace: "Backspace", keyTab: "Tab", keyEnter: "Enter", viewPage: "View SITC page",
    },
  };
  const multilineFields = new Set(["shipper", "consignee", "notify", "actualShipper", "bookingParty", "commodity", "shippingMark", "remark", "priceRemark"]);
  const storageKey = "sitc-ebooking-account";
  const byId = id => document.getElementById(id);
  const locale = () => (document.documentElement.lang || "").toLowerCase().startsWith("en") ? "en" : "zh";
  const t = (key, ...args) => {
    const value = copy[locale()][key] ?? copy.zh[key] ?? "";
    return typeof value === "function" ? value(...args) : value;
  };
  const { statusName } = globalThis.SitcBookingQuery;

  const state = {
    accounts: [], selectedId: localStorage.getItem(storageKey) || "",
    editing: null, query: { page: 1, pageSize: 20 }, list: null, signin: null,
  };

  // The signed-in customer is a SITC account; the local service keeps that sign-in in an HttpOnly cookie.
  const customerAuth = () => globalThis.SitcCustomerAuth;

  async function api(path, { method = "GET", body, signal } = {}) {
    let response;
    try {
      response = await fetch(`./api/ebooking${path}`, {
        method, cache: "no-store", mode: "same-origin", redirect: "error", signal,
        headers: body ? { "content-type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (error) {
      if (error.name === "AbortError") throw error;
      throw new Error(t("requestFailed"));
    }
    const payload = await response.json().catch(() => null);
    if (!signal?.aborted && response.status === 401 && payload?.code === "sign-in-required") {
      document.dispatchEvent(new CustomEvent("sitc-ebooking-signed-out"));
    }
    if (!response.ok || !payload) {
      throw Object.assign(new Error(payload?.message || t("requestFailed")), { code: payload?.code, errors: payload?.errors, status: response.status });
    }
    return payload;
  }

  const selected = () => state.accounts.find(account => account.id === state.selectedId);
  const sameAccount = (account, other) => account && other && account.id === other.id && account.sitcLoginId === other.sitcLoginId;
  const accountName = account => account ? (account.displayName ? `${account.displayName}（${account.sitcLoginId}）` : account.sitcLoginId) : "";

  function select(id) {
    if (state.selectedId === id) return;
    state.selectedId = id || "";
    if (id) localStorage.setItem(storageKey, id);
    else localStorage.removeItem(storageKey);
    state.list = null;
    state.query = { page: 1, pageSize: 20 };
    document.dispatchEvent(new CustomEvent("sitc-ebooking-account", { detail: { account: selected() || null } }));
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(label, className, onClick) {
    const node = element("button", className, label);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }

  function applyCopy(root) {
    root.querySelectorAll("[data-eb-copy]").forEach(node => {
      const text = t(node.dataset.ebCopy);
      if (text && node.textContent !== text) node.textContent = text;
    });
    root.querySelectorAll("[data-eb-label]").forEach(node => node.setAttribute("aria-label", t(node.dataset.ebLabel)));
    root.querySelectorAll("[data-eb-alt]").forEach(node => node.setAttribute("alt", t(node.dataset.ebAlt)));
  }

  // ----- in-site SITC page (sign-in and form check) -----
  function mountViewer() {
    const dialog = byId("ebookingViewerDialog");
    if (!dialog) return null;
    const image = byId("ebookingViewerImage");
    const status = byId("ebookingViewerStatus");
    const form = byId("ebookingViewerForm");
    const text = byId("ebookingViewerText");
    let session = null;

    function send(event) {
      const current = session;
      if (!current) return Promise.resolve();
      current.queue = current.queue.then(() => session === current && api(current.paths.input, {
        method: "POST", body: event, signal: current.controller.signal,
      })
        .then(() => {
          current.nextFrame = 0;
          if (event.action === "up" || event.key === "Enter") current.checkAfterInput?.();
        })
        .catch(error => { if (session === current) status.textContent = error.message; }));
      return current.queue;
    }

    async function frameLoop(current) {
      while (session === current) {
        try {
          const frame = await api(current.paths.frame, { signal: current.controller.signal });
          if (session !== current) return;
          image.src = `data:image/jpeg;base64,${frame.image}`;
          current.size = { width: frame.width, height: frame.height };
          image.hidden = false;
          if (frame.busy && current.ready) status.textContent = t("viewerBusy");
          else if (current.ready && status.textContent === t("viewerBusy")) status.textContent = current.message;
        } catch (error) {
          // Before the page has opened there is simply no frame yet.
          if (session === current && current.ready) status.textContent = error.message;
        }
        current.nextFrame = Date.now() + (current.pressed || Date.now() - (current.lastMove || 0) < 1500 ? 150 : 700);
        while (session === current && Date.now() < current.nextFrame) await new Promise(resolve => setTimeout(resolve, 80));
      }
    }

    function signedIn(current) {
      if (session !== current || current.signedIn) return;
      current.signedIn = true;
      byId("ebookingViewerLogin").hidden = true;
      if (current.mode === "page") {
        current.message = t("viewerPage");
        status.textContent = current.message;
      } else {
        finish(current);
      }
      document.dispatchEvent(new CustomEvent("sitc-ebooking-signed-in", { detail: { account: current.account } }));
    }

    function showVerification(current) {
      loginForm.hidden = true;
      password.value = "";
      showPasswordError("");
      current.message = t("viewerSlider");
      status.textContent = current.message;
      image.focus();
    }

    function showPasswordEntry(current, filled) {
      current.message = t(filled ? "viewerSignin" : "viewerSigninManual");
      status.textContent = current.message;
      loginForm.hidden = false;
      password.focus();
    }

    async function statusLoop(current) {
      while (session === current && !current.signedIn) {
        // Check promptly after the slider is released, keeping only one status request in flight.
        await new Promise(resolve => {
          const timer = setTimeout(resolve, 2500);
          current.checkAfterInput = () => {
            current.checkAfterInput = null;
            clearTimeout(timer);
            setTimeout(resolve, 350);
          };
        });
        current.checkAfterInput = null;
        if (session !== current) return;
        let result = null;
        try {
          result = await api(current.paths.status, { signal: current.controller.signal });
        } catch (error) {
          // A sign-in attempt that expired, or another SITC user signed in on the page, ends the attempt.
          if (current.mode === "account" && session === current && [403, 409].includes(error.status)) {
            status.textContent = error.message;
            return;
          }
        }
        if (session !== current) return;
        if (result?.account && (current.mode === "account" ? result.account.sitcLoginId !== current.account.sitcLoginId
          : !sameAccount(current.account, result.account))) {
          finish(current);
          return;
        }
        if (result?.signedIn === true) {
          if (result.account) current.result = result.account;
          signedIn(current);
        } else if (result?.verification && !loginForm.hidden) {
          showVerification(current);
        } else if (current.mode !== "account" && loginForm.hidden && !current.signedIn &&
          result?.signedIn === false && !result.verification) {
          showPasswordEntry(current, false);
        }
      }
    }

    function point(event) {
      const box = image.getBoundingClientRect();
      const size = session?.size || { width: 1280, height: 800 };
      return {
        x: Math.round(Math.max(0, Math.min(box.width, event.clientX - box.left)) * size.width / box.width),
        y: Math.round(Math.max(0, Math.min(box.height, event.clientY - box.top)) * size.height / box.height),
      };
    }

    image.addEventListener("pointerdown", event => {
      if (!session) return;
      event.preventDefault();
      image.focus();
      image.setPointerCapture(event.pointerId);
      session.pressed = true;
      send({ kind: "mouse", action: "down", ...point(event) });
    });
    image.addEventListener("pointermove", event => {
      if (!session?.pressed || Date.now() - (session.lastMove || 0) < 40) return;
      session.lastMove = Date.now();
      send({ kind: "mouse", action: "move", ...point(event) });
    });
    const release = event => {
      if (!session?.pressed) return;
      session.pressed = false;
      send({ kind: "mouse", action: "up", ...point(event) });
    };
    image.addEventListener("pointerup", release);
    image.addEventListener("pointercancel", release);
    image.addEventListener("wheel", event => {
      if (!session) return;
      event.preventDefault();
      send({ kind: "wheel", dy: event.deltaY });
    }, { passive: false });
    const keys = new Set(["Enter", "Tab", "Backspace", "Delete", "Escape", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);
    image.addEventListener("keydown", event => {
      if (!session || event.isComposing) return;
      if (event.ctrlKey && ["a", "c", "v", "x", "z"].includes(event.key.toLowerCase()) && event.key.toLowerCase() !== "v") {
        event.preventDefault();
        send({ kind: "key", key: `Control+${event.key.toLowerCase()}` });
      } else if (keys.has(event.key)) {
        event.preventDefault();
        send({ kind: "key", key: event.shiftKey && event.key === "Tab" ? "Shift+Tab" : event.key });
      } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        send({ kind: "text", text: event.key });
      }
    });
    image.addEventListener("paste", event => {
      const value = event.clipboardData?.getData("text/plain") || "";
      if (!session || !value) return;
      event.preventDefault();
      send({ kind: "text", text: value.replace(/[\r\n\t]+/g, " ").slice(0, 256) });
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (!text.value) return;
      send({ kind: "text", text: text.value.slice(0, 256) });
      text.value = "";
    });
    const loginForm = byId("ebookingViewerLogin");
    const loginButton = byId("ebookingViewerLoginButton");
    const password = byId("ebookingViewerPassword");
    const passwordError = byId("ebookingError-viewerPassword");
    const showPasswordError = message => {
      passwordError.hidden = !message;
      passwordError.textContent = message || "";
      if (message) password.setAttribute("aria-invalid", "true"); else password.removeAttribute("aria-invalid");
    };
    password.addEventListener("blur", () => { if (loginForm.dataset.tried) showPasswordError(password.value ? "" : t("viewerPasswordRequired")); });
    loginForm.addEventListener("submit", async event => {
      event.preventDefault();
      const current = session;
      if (!current || loginForm.hidden || loginButton.disabled || !sameAccount(current.account, selected())) return;
      loginForm.dataset.tried = "1";
      if (!password.value) { showPasswordError(t("viewerPasswordRequired")); password.focus(); return; }
      showPasswordError("");
      loginButton.disabled = password.readOnly = true;
      status.textContent = t("viewerLoggingIn");
      try {
        await current.queue;
        if (session !== current || loginForm.hidden || !sameAccount(current.account, selected())) return;
        const request = api(`/accounts/${current.account.id}/viewer/login`, {
          method: "POST", body: { password: password.value }, signal: current.controller.signal,
        });
        password.value = "";
        const result = await request;
        if (session !== current) return;
        current.nextFrame = 0;
        if (result.signedIn === true) signedIn(current);
        else if (result.verification) showVerification(current);
        else if (result.signedIn === false) showPasswordEntry(current, true);
        else throw new Error(t("requestFailed"));
      } catch (error) {
        if (session === current) showPasswordError(error.message);
      } finally {
        if (session === current) loginButton.disabled = password.readOnly = false;
      }
    });
    form.querySelectorAll("[data-viewer-key]").forEach(button => button.addEventListener("click", () => send({ kind: "key", key: button.dataset.viewerKey })));
    byId("closeEbookingViewer").addEventListener("click", () => dialog.close());
    const screen = image.parentElement;
    // Ends a viewer session, in the viewer dialog or shown inside another page area.
    function finish(current) {
      if (!current || session !== current) return;
      session = null;
      current.controller.abort();
      text.value = "";
      password.value = "";
      loginButton.disabled = password.readOnly = false;
      showPasswordError("");
      delete loginForm.dataset.tried;
      image.removeAttribute("src");
      if (current.inline) {
        // The SITC page and its status return to the viewer dialog.
        status.removeAttribute("aria-live");
        current.inline.statusHome.replaceWith(status);
        current.inline.screenHome.replaceWith(screen);
        current.inline.host.hidden = true;
      } else if (dialog.open) dialog.close();
      current.resolve(current.signedIn ? (current.result ?? true) : false);
    }
    dialog.addEventListener("close", () => { if (!dialog.open && session && !session.inline) finish(session); });

    return {
      close() { finish(session); },
      // A customer sign-in waiting for SITC's slider check: the attempt's own SITC page, until SITC confirms the account.
      // Resolves with the bound account, or false when the window is closed first.
      // With host, the SITC page is shown inside that element (the sign-in window) instead of the viewer dialog.
      openSignIn(loginId, { host } = {}) {
        if (session) finish(session);
        applyCopy(dialog);
        return new Promise(resolve => {
          const current = { account: { sitcLoginId: loginId }, mode: "account", resolve, queue: Promise.resolve(), signedIn: false,
            nextFrame: 0, ready: true, message: t("viewerSlider"), controller: new AbortController(),
            paths: { frame: "/session/viewer/frame", input: "/session/viewer/input", status: "/session/status" } };
          session = current;
          status.textContent = current.message;
          image.hidden = true;
          byId("ebookingViewerLogin").hidden = true;
          byId("ebookingViewerAccount").textContent = loginId;
          if (host) {
            const statusHome = document.createComment("viewer-status"), screenHome = document.createComment("viewer-screen");
            status.before(statusHome);
            screen.before(screenHome);
            host.append(status, screen);
            host.hidden = false;
            current.inline = { host, statusHome, screenHome };
          } else dialog.showModal();
          image.focus();
          frameLoop(current);
          statusLoop(current);
        });
      },
      // Ends a sign-in shown inside another window, e.g. when that window is closed.
      cancelSignIn() {
        if (!session?.inline) return false;
        finish(session);
        return true;
      },
      // mode "signin": close after a saved sign-in; mode "page": stay open to check or complete the SITC form.
      open(account, mode = "signin") {
        if (!account) return Promise.resolve(false);
        if (session?.mode === "account") return Promise.resolve(false);
        if (session?.mode === mode && sameAccount(account, session.account)) return session.completion;
        if (session) finish(session);
        applyCopy(dialog);
        const completion = new Promise(resolve => {
          const base = `/accounts/${account.id}`;
          const current = { account, mode, resolve, queue: Promise.resolve(), signedIn: false, nextFrame: 0, controller: new AbortController(),
            paths: { frame: `${base}/viewer/frame`, input: `${base}/viewer/input`, status: `${base}/status` } };
          session = current;
          status.textContent = t("viewerOpening");
          image.hidden = true;
          byId("ebookingViewerLogin").hidden = true;
          byId("ebookingViewerAccount").textContent = account.sitcLoginId;
          dialog.showModal();
          image.focus();
          // Frames start at once, so the page is visible while SITC is still loading.
          frameLoop(current);
          api(`/accounts/${account.id}/viewer`, { method: "POST", body: {}, signal: current.controller.signal }).then(result => {
            if (session !== current) return;
            current.ready = true;
            if (result.signedIn === true) signedIn(current);
            else if (result.signedIn === false) {
              if (result.verification) showVerification(current);
              else showPasswordEntry(current, result.loginIdFilled);
              statusLoop(current);
            } else status.textContent = t("requestFailed");
          }).catch(error => {
            if (session === current) status.textContent = error.message;
          });
        });
        session.completion = completion;
        return completion;
      },
    };
  }
  let viewer;

  function mount() {
    const dialog = byId("ebookingDialog");
    const launcher = byId("ebookingButton");
    if (!dialog || !launcher) return;
    viewer = mountViewer();
    const list = byId("ebookingAccountList");
    const accountForm = byId("ebookingAccountForm");
    const accountFeedback = byId("ebookingAccountFeedback");
    const bookingsSection = byId("ebookingBookings");
    const receiptHistory = globalThis.SitcAssistantReceipts.mountHistory({ api, selected });
    const detailSection = byId("ebookingDetail");
    const filters = byId("ebookingFilters");
    const listStatus = byId("ebookingListStatus");
    const signin = byId("ebookingSignin");
    const signinActions = byId("ebookingSigninActions");
    const connect = byId("ebookingConnect");
    const rows = byId("ebookingRows");
    const tableWrap = byId("ebookingTableWrap");
    const pager = byId("ebookingPager");
    const customerLogin = byId("ebookingCustomerLogin");
    let listRequest, detailRequest, signinProbe;
    // Keeps the account list in step when the account is changed from the booking dialog.
    document.addEventListener("sitc-ebooking-account", () => renderAccounts());

    // ----- accounts -----
    function renderAccounts() {
      list.querySelectorAll(".ebooking-account").forEach(node => node.remove());
      byId("ebookingAccountsEmpty").hidden = state.accounts.length > 0 || !byId("ebookingUnavailable").hidden;
      // Each user has exactly one SITC account, so there is nothing to choose or add once it is bound.
      byId("ebookingAddAccount").hidden = true;
      for (const account of state.accounts) {
        const row = element("div", "ebooking-account");
        const choice = element("div", "ebooking-account-choice");
        const text = element("span", "ebooking-account-text");
        text.append(element("strong", "", account.sitcLoginId));
        const meta = [account.displayName, account.region ? t(`region${account.region}`) : t("regionMissing"), t(account.verified ? "verified" : "unverified"),
          account.lastSignedInAt ? `${t("lastSignedIn")} ${new Date(account.lastSignedInAt).toLocaleString(locale() === "en" ? "en" : "zh-CN")}` : t("neverSignedIn")]
          .filter(Boolean).join(" · ");
        text.append(element("small", "", meta));
        choice.append(text);
        const actions = element("div", "ebooking-account-actions");
        // The account is the signed-in SITC account: it can be renamed or given a region, not unbound or switched.
        actions.append(button(t("edit"), "official-booking-secondary", () => openAccountForm(account)));
        row.append(choice, actions);
        list.append(row);
      }
    }

    function showBoundAccount(account) {
      if (signinProbe && !sameAccount(signinProbe.account, account)) {
        signinProbe.controller.abort();
        signinProbe = null;
      }
      const notice = byId("ebookingUnavailable");
      const unavailable = !account && customerAuth()?.signedIn();
      notice.hidden = Boolean(account);
      notice.textContent = account ? "" : t(unavailable ? "unavailable" : "customerRequired");
      customerLogin.hidden = Boolean(account) || unavailable;
      state.accounts = account ? [account] : [];
      const changed = state.selectedId !== (account?.id || "");
      select(account?.id || "");
      renderAccounts();
      if (!account) {
        closeAccountForm();
        bookingsSection.hidden = true;
        return;
      }
      if (!changed) document.dispatchEvent(new CustomEvent("sitc-ebooking-account", { detail: { account } }));
    }

    async function loadAccounts() {
      const accountId = customerAuth()?.account()?.id;
      if (!accountId) return showBoundAccount(null);
      const reply = await api("/accounts").catch(() => null);
      if (accountId !== customerAuth()?.account()?.id) return;
      showBoundAccount(reply?.accounts?.find(account => account.id === accountId));
    }

    const accountFields = {
      sitcLoginId: byId("ebookingLoginId"), displayName: byId("ebookingDisplayName"),
    };

    function accountIssues() {
      const issues = {};
      const login = accountFields.sitcLoginId.value.trim();
      if (!state.editing) {
        if (!login) issues.sitcLoginId = t("loginIdRequired");
        else if (!/^[A-Za-z0-9][A-Za-z0-9._@-]{1,63}$/.test(login)) issues.sitcLoginId = t("loginIdInvalid");
      }
      if (accountFields.displayName.value.trim().length > 40) issues.displayName = t("displayNameInvalid");
      return issues;
    }

    function showAccountError(key, message) {
      const error = byId(`ebookingError-${key}`);
      error.hidden = !message;
      error.textContent = message || "";
      const target = key === "region" ? accountForm.querySelector(".ebooking-region") : accountFields[key];
      if (message) target.setAttribute("aria-invalid", "true");
      else target.removeAttribute("aria-invalid");
    }

    function openAccountForm(account = null) {
      state.editing = account;
      accountForm.reset();
      for (const key of ["sitcLoginId", "displayName", "region"]) showAccountError(key);
      accountFeedback.textContent = "";
      byId("ebookingAccountFormTitle").textContent = t(account ? "editTitle" : "bindTitle");
      accountFields.sitcLoginId.value = account?.sitcLoginId || "";
      accountFields.sitcLoginId.disabled = true;
      accountFields.displayName.value = account?.displayName || "";
      const region = account?.region || (state.accounts.length ? "" : "TH");
      for (const radio of accountForm.elements.region) radio.checked = radio.value === region;
      accountForm.hidden = false;
      renderAccounts();
      accountFields.displayName.focus();
    }

    function closeAccountForm() {
      accountForm.hidden = true;
      state.editing = null;
    }

    for (const [key, field] of Object.entries(accountFields)) {
      field.addEventListener("blur", () => showAccountError(key, accountIssues()[key]));
      field.addEventListener("input", () => {
        if (field.hasAttribute("aria-invalid")) showAccountError(key, accountIssues()[key]);
      });
    }
    accountForm.addEventListener("change", event => {
      if (event.target.name === "region") showAccountError("region");
    });

    accountForm.addEventListener("submit", async event => {
      event.preventDefault();
      const issues = accountIssues();
      for (const key of ["sitcLoginId", "displayName", "region"]) showAccountError(key, issues[key]);
      const invalid = Object.keys(issues)[0];
      if (invalid) {
        accountFields[invalid].focus();
        return;
      }
      const save = byId("ebookingSaveAccount");
      save.disabled = true;
      accountFeedback.textContent = t("saving");
      // The region is optional: left out of the request, the account keeps the one it has or stays without.
      const body = { displayName: accountFields.displayName.value.trim(), region: accountForm.elements.region.value || undefined };
      const editing = state.editing;
      try {
        if (!editing) return;
        const { account } = await api(`/accounts/${editing.id}`, { method: "PATCH", body: { ...body, revision: editing.revision } });
        closeAccountForm();
        await loadAccounts();
        if (choosingRegion) return dialog.close();
        showBookings();
        listStatus.textContent = t("saved");
      } catch (error) {
        accountFeedback.textContent = error.message;
        for (const [key, message] of Object.entries(error.errors || {})) if (key in accountFields || key === "region") showAccountError(key, message);
      } finally {
        save.disabled = false;
      }
    });

    byId("ebookingCancelAccount").addEventListener("click", () => {
      closeAccountForm();
      if (choosingRegion) dialog.close();
      else renderAccounts();
    });

    // ----- sign-in -----
    function setSignin(signedIn, message, action) {
      state.signin = signedIn;
      signin.textContent = message;
      signinActions.hidden = signedIn !== false && !action;
      connect.textContent = t(action || (selected()?.lastSignedInAt ? "reconnect" : "connect"));
      filters.querySelector("[type=submit]").disabled = signedIn !== true;
    }

    // Restoring the workbench may coincide with opening My bookings. Share just the live probe.
    function checkSignin() {
      const account = selected();
      if (!account) return Promise.resolve(false);
      if (sameAccount(signinProbe?.account, account)) return signinProbe.promise;
      const probe = { account, controller: new AbortController() };
      signinProbe = probe;
      setSignin(null, t("checking"));
      probe.promise = api(`/accounts/${account.id}/status`, { signal: probe.controller.signal })
        .then(status => {
          if (signinProbe !== probe || !sameAccount(account, selected())) return false;
          if (typeof status.signedIn !== "boolean" || (status.account && !sameAccount(account, status.account))) {
            throw new Error(t("requestFailed"));
          }
          if (status.account) Object.assign(selected(), status.account);
          if (!status.signedIn && status.verification) setSignin(false, t(status.signInNeeded ? "sliderWanted" : "verification"), "verify");
          else setSignin(status.signedIn, t(status.signedIn ? "signedIn" : "signedOut"));
          return status.signedIn;
        })
        .catch(error => {
          // A failed check is not proof the SITC session expired.
          if (signinProbe === probe) setSignin(null, error.message, "recheck");
          return false;
        })
        .finally(() => { if (signinProbe === probe) signinProbe = null; });
      return probe.promise;
    }

    connect.addEventListener("click", async () => {
      const account = selected();
      if (!account || !viewer || connect.disabled) return;
      if (state.signin !== false) {
        if (await checkSignin() && selected() === account && dialog.open) loadBookings();
        return;
      }
      connect.disabled = true;
      const signedIn = await viewer.open(account, "signin");
      connect.disabled = false;
      if (selected() !== account || !dialog.open) return;
      if (signedIn) {
        await loadAccounts().catch(() => {});
        if (!sameAccount(account, selected()) || !dialog.open) return;
        setSignin(true, t("signedIn"));
        loadBookings();
      } else {
        checkSignin().then(ok => { if (ok && selected() === account && dialog.open) loadBookings(); });
      }
    });

    // ----- bookings list -----
    function showBookings() {
      const account = selected();
      bookingsSection.hidden = !account;
      detailSection.hidden = true;
      listRequest?.abort();
      rows.replaceChildren();
      tableWrap.hidden = true;
      pager.hidden = true;
      listStatus.textContent = "";
      if (!account) return;
      void receiptHistory.load();
      checkSignin().then(signedIn => { if (signedIn && selected() === account && dialog.open) loadBookings(); });
    }

    function readFilters() {
      const values = Object.fromEntries(["bookingNo", "billNo", "etdFrom", "etdTo"].map(key => [key, filters.elements[key].value.trim()]));
      const error = byId("ebookingError-etd");
      const invalid = values.etdFrom && values.etdTo && values.etdTo < values.etdFrom;
      error.hidden = !invalid;
      error.textContent = invalid ? t("rangeInvalid") : "";
      for (const key of ["etdFrom", "etdTo"]) {
        if (invalid) filters.elements[key].setAttribute("aria-invalid", "true");
        else filters.elements[key].removeAttribute("aria-invalid");
      }
      return invalid ? null : values;
    }

    for (const key of ["etdFrom", "etdTo"]) filters.elements[key].addEventListener("blur", readFilters);
    filters.addEventListener("submit", event => {
      event.preventDefault();
      const values = readFilters();
      if (!values) {
        filters.elements.etdTo.focus();
        return;
      }
      state.query = { ...values, page: 1, pageSize: 20 };
      loadBookings();
    });
    filters.addEventListener("reset", () => {
      setTimeout(() => {
        readFilters();
        state.query = { page: 1, pageSize: 20 };
        loadBookings();
      });
    });

    async function loadBookings() {
      const account = selected();
      if (!account) return;
      listRequest?.abort();
      const controller = new AbortController();
      listRequest = controller;
      bookingsSection.setAttribute("aria-busy", "true");
      listStatus.textContent = t("loading");
      try {
        const result = await api(`/accounts/${account.id}/bookings`, { method: "POST", body: state.query, signal: controller.signal });
        if (listRequest !== controller) return;
        state.list = result;
        renderBookings();
      } catch (error) {
        if (error.name === "AbortError" || listRequest !== controller) return;
        if (error.code === "assistant-login-required") setSignin(false, t("signedOut"));
        if (error.code === "assistant-verification-required") setSignin(false, t("sliderWanted"), "verify");
        listStatus.textContent = error.message;
      } finally {
        if (listRequest === controller) {
          listRequest = null;
          bookingsSection.removeAttribute("aria-busy");
        }
      }
    }

    function renderBookings() {
      const { bookings = [], page = 1, pageSize = 20, total = null } = state.list || {};
      rows.replaceChildren();
      tableWrap.hidden = bookings.length === 0;
      listStatus.textContent = bookings.length ? "" : t("empty");
      for (const booking of bookings) {
        const row = element("tr");
        const cell = (label, value) => {
          const td = element("td", "", value || t("none"));
          td.dataset.label = label;
          row.append(td);
          return td;
        };
        const number = cell(t("bookingNo"), "");
        number.textContent = "";
        number.append(element("strong", "", booking.bookingNo || t("none")));
        if (booking.billNo && booking.billNo !== booking.bookingNo) number.append(element("small", "", `${t("billNo")} ${booking.billNo}`));
        const status = cell(t("status"), "");
        status.textContent = "";
        status.append(element("span", `ebooking-status ${statusTone(booking.status)}`, statusName(booking.status, locale()) || t("none")));
        cell(t("vesselVoyage"), [booking.vessel, booking.voyage].filter(Boolean).join(" "));
        cell(t("route"), [booking.pol, booking.pod, booking.del && booking.del !== booking.pod ? booking.del : ""].filter(Boolean).join(" → "));
        cell(t("etd"), booking.etd);
        cell(t("containers"), booking.containers);
        cell(t("createdAt"), booking.createdAt);
        const actions = cell(t("actions"), "");
        actions.textContent = "";
        if (booking.id) {
          const view = button(t("view"), "official-booking-secondary", () => openDetail(booking));
          view.setAttribute("aria-label", `${t("view")} ${booking.bookingNo || ""}`.trim());
          actions.append(view);
        }
        rows.append(row);
      }
      const pages = total != null ? Math.max(1, Math.ceil(total / pageSize)) : null;
      pager.hidden = bookings.length === 0 && page === 1;
      byId("ebookingPageInfo").textContent = t("pageInfo", page, pages, total);
      byId("ebookingPrev").disabled = page <= 1;
      byId("ebookingNext").disabled = pages != null ? page >= pages : bookings.length < pageSize;
    }

    // Only a cancelled booking is crossed out. SITC also has states for an asked-for cancellation and for a cancelled split.
    function statusTone(status) {
      const value = statusName(status, "en").toUpperCase();
      if (/^(?:BOOKING )?CANCELL?ED$/.test(value)) return "is-cancelled";
      if (/\bLOCKED|COMPLETED/.test(value)) return "is-locked";
      if (/ACCEPTED|CONFIRMED/.test(value)) return "is-accepted";
      return "is-pending";
    }

    // Counts from the page on screen, so a repeated click or a failed read never skips one. The list moves to its top
    // only after the read: moving at once would put another booking's button under a double click.
    async function turnPage(step) {
      const query = state.query = { ...state.query, page: (state.list?.page || 1) + step };
      await loadBookings();
      if (state.query !== query) return;
      if (!filters.contains(document.activeElement)) tableWrap.focus({ preventScroll: true });
      (listStatus.textContent ? listStatus : tableWrap).scrollIntoView({ block: "start" });
    }
    byId("ebookingPrev").addEventListener("click", () => turnPage(-1));
    byId("ebookingNext").addEventListener("click", () => turnPage(1));

    // ----- booking detail -----
    function definitionList(entries) {
      const shown = entries.filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== "");
      if (!shown.length) return null;
      const list = element("dl", "ebooking-facts");
      for (const [label, value] of shown) {
        const item = element("div");
        item.append(element("dt", "", label), element("dd", "", String(value)));
        list.append(item);
      }
      return list;
    }

    function table(headers, data) {
      if (!data.length) return null;
      const wrap = element("div", "ebooking-table-wrap");
      const tableNode = element("table", "ebooking-table ebooking-table-compact");
      const head = element("thead");
      const headRow = element("tr");
      for (const [, label] of headers) {
        const th = element("th", "", label);
        th.scope = "col";
        headRow.append(th);
      }
      head.append(headRow);
      const body = element("tbody");
      for (const item of data) {
        const row = element("tr");
        for (const [key, label] of headers) {
          const td = element("td", "", item[key] || t("none"));
          td.dataset.label = label;
          row.append(td);
        }
        body.append(row);
      }
      tableNode.append(head, body);
      wrap.append(tableNode);
      return wrap;
    }

    function group(title, ...content) {
      const parts = content.filter(Boolean);
      if (!parts.length) return null;
      const section = element("section", "ebooking-detail-group");
      section.append(element("h4", "", title), ...parts);
      return section;
    }

    function portLabel(code, name) {
      return [code, name && name !== code ? name : ""].filter(Boolean).join(" · ");
    }

    // SITC keeps the ETD planned at booking on the booking itself. The list has the latest one, so a changed day shows both.
    function detailEtd(planned = "", latest = "") {
      if (!planned || !latest || planned.slice(0, 10) === latest.slice(0, 10)) return planned || latest;
      const sameYear = planned.slice(0, 4) === latest.slice(0, 4);
      return t("etdChanged", latest.slice(0, 16), planned.slice(sameYear ? 5 : 0, 16));
    }

    function renderDetail(detail, booking) {
      const s = detail.shipment || {};
      const c = detail.cargo || {};
      const parties = detail.parties || {};
      const body = byId("ebookingDetailBody");
      body.replaceChildren(...[
        group(t("basic"), definitionList([
          [t("bookingNo"), detail.bookingNo], [t("billNo"), detail.billNo], [t("status"), statusName(detail.status, locale())],
          [t("transshipment"), detail.transshipment ? t("yes") : t("no")],
          [t("specialCargo"), (detail.specialCargo || []).join("、")],
          [t("serviceContract"), s.serviceContract], [t("freeTime"), s.freeTime],
        ])),
        group(t("shipment"), definitionList([
          [t("vesselVoyage"), [s.vessel, s.voyage].filter(Boolean).join(" ")],
          [t("por"), portLabel(s.por, s.porName)], [t("pol"), portLabel(s.pol, s.polName)],
          [t("pod"), portLabel(s.pod, s.podName)], [t("del"), portLabel(s.del, s.delName)],
          [t("etd"), detailEtd(s.etd, booking.etd)], [t("eta"), s.eta], [t("transportTerms"), s.transportTerms],
          [t("paymentTerm"), s.paymentTerm], [t("paymentPlace"), s.paymentPlace], [t("documentType"), s.documentType],
          [t("bookingContact"), s.bookingContact], [t("bookingPhone"), s.bookingPhone], [t("actualShipper"), s.actualShipper],
        ])),
        group(t("legs"), table([["sequence", t("seq")], ["lane", t("lane")], ["vessel", t("vesselVoyage")], ["from", t("from")],
          ["to", t("to")], ["etd", t("etd")], ["eta", t("eta")]],
        (detail.routing || []).map(leg => ({ ...leg, vessel: [leg.vessel, leg.voyage].filter(Boolean).join(" ") })))),
        group(t("parties"), ...["shipper", "consignee", "notify", "notify2"].map(role => {
          const party = parties[role];
          if (!party) return null;
          const block = element("div", "ebooking-party");
          block.append(element("h5", "", t(role)), definitionList([
            [t("name"), party.name], [t("address"), [party.address, party.city, party.province, party.postcode, party.country].filter(Boolean).join(", ")],
            [t("contact"), party.contact], [t("phone"), party.phone || party.contactPhone], [t("email"), party.email || party.contactEmail],
          ]));
          return block;
        })),
        group(t("cargo"), definitionList([
          [t("commodity"), s.commodity], [t("hsCode"), s.hsCode], [t("description"), c.description], [t("marks"), c.marks],
          [t("quantity"), c.quantity], [t("packageType"), c.packageType || c.packageDescription], [t("grossWeight"), c.grossWeight],
          [t("netWeight"), s.netWeight], [t("volume"), c.volume],
        ]), table([["type", t("type")], ["quantity", t("count")], ["cargoType", t("cargoType")]], detail.containers || [])),
        group(t("equipment"), table([["number", t("number")], ["type", t("type")], ["seal", t("seal")], ["quantity", t("quantity")],
          ["grossWeight", t("grossWeight")], ["volume", t("volume")]], detail.equipment || [])),
        group(t("specialCargo"), definitionList((detail.specialDetails || []).flatMap(({ label, lines }) =>
          lines.map((line, index) => [label + " · " + (index + 1), line])))),
        group(t("remarks"), definitionList([[t("remarks"), s.remark], [t("priceRemark"), s.priceRemark]])),
      ].filter(Boolean));
    }

    async function openDetail(booking) {
      const account = selected();
      if (!account || !booking.id) return;
      detailRequest?.abort();
      const controller = new AbortController();
      detailRequest = controller;
      bookingsSection.hidden = true;
      detailSection.hidden = false;
      byId("ebookingDetailTitle").textContent = t("detailTitle", booking.bookingNo || "");
      byId("ebookingDetailBody").replaceChildren();
      const status = byId("ebookingDetailStatus");
      status.textContent = t("detailLoading");
      byId("ebookingDetailTitle").focus();
      try {
        const { detail } = await api(`/accounts/${account.id}/bookings/${encodeURIComponent(booking.id)}`, { signal: controller.signal });
        if (detailRequest !== controller) return;
        status.textContent = "";
        renderDetail(detail || {}, booking);
      } catch (error) {
        if (error.name !== "AbortError" && detailRequest === controller) status.textContent = error.message;
      } finally {
        if (detailRequest === controller) detailRequest = null;
      }
    }

    byId("ebookingDetailBack").addEventListener("click", () => {
      detailRequest?.abort();
      detailSection.hidden = true;
      bookingsSection.hidden = false;
      rows.querySelector("button")?.focus();
    });

    byId("ebookingNewBooking").addEventListener("click", () => {
      if (!selected()) {
        listStatus.textContent = t("needAccount");
        return;
      }
      dialog.close();
      globalThis.SitcOnlineBookingInstance?.open();
    });

    // ----- dialog -----
    async function openBookingDialog() {
      if (dialog.open) return;
      applyCopy(document);
      closeAccountForm();
      dialog.showModal();
      byId("ebookingTitle").focus();
      try {
        await loadAccounts();
      } catch (error) {
        listStatus.textContent = error.message;
      }
      if (dialog.open && customerAuth()?.signedIn()) showBookings();
    }
    // Opens the account form on top of the dialog that needs the region, and closes again once it is saved or cancelled.
    let choosingRegion = false;
    chooseRegion = async () => {
      const closed = new Promise(resolve => dialog.addEventListener("close", resolve, { once: true }));
      await openBookingDialog();
      if (dialog.open && selected()) {
        choosingRegion = true;
        openAccountForm(selected());
        accountForm.elements.region[0].focus();
      }
      return closed;
    };
    launcher.addEventListener("click", () => {
      customerAuth()?.requireSignIn(openBookingDialog);
    });
    customerLogin.addEventListener("click", () => {
      dialog.close();
      customerAuth()?.open?.();
    });
    // Signing in or out as another customer shows that customer's own SITC account only.
    reload = () => {
      state.list = null;
      return loadAccounts().then(() => { if (dialog.open) showBookings(); }).catch(() => {});
    };
    document.addEventListener("sitc-customer-auth", event => {
      if (dialog.open) dialog.close();
      viewer?.close();
      state.list = null;
      showBoundAccount(event.detail.account);
      if (selected()) void checkSignin();
    });
    byId("closeEbooking").addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => {
      listRequest?.abort();
      detailRequest?.abort();
      choosingRegion = false;
      launcher.focus();
    });
    applyCopy(document);
    new MutationObserver(() => { applyCopy(document); receiptHistory.render(); }).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
    // The local session identifies the account. Only the SITC probe can confirm the website session.
    showBoundAccount(customerAuth()?.account());
    if (selected()) void checkSignin();
  }

  let reload = () => Promise.resolve();
  let chooseRegion = () => Promise.resolve();
  globalThis.SitcEbooking = {
    // Loads the signed-in customer's SITC account again, e.g. right after signing in.
    reload: () => reload(),
    selectedAccount: selected,
    accounts: () => [...state.accounts],
    selectAccount: id => select(id),
    // Resolves once the customer is back in the dialog that asked for the region.
    chooseRegion: () => chooseRegion(),
    accountName,
    openViewer: (mode = "page") => viewer?.open(selected(), mode) ?? Promise.resolve(false),
    openSignInViewer: (loginId, options) => viewer?.openSignIn(loginId, options) ?? Promise.resolve(false),
    cancelSignIn: () => viewer?.cancelSignIn(),
    assistantBase() {
      const account = selected();
      return account ? `./api/ebooking/accounts/${account.id}/assistant` : "";
    },
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount, { once: true });
  else mount();
})();
