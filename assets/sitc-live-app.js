/* SITC JIAXIANG · Live SITC iLog V21 Schedule, Vessel Dynamics & Port Network App */
(async () => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  // Live API-driven state (no hardcoded demo schedules, vessels, or B/L records)
  let PORTS = {};
  let DESTINATION_GROUPS = [];
  let MAP_PORT_KEYS = [];
  let VOYAGES = [];
  let VESSELS = [];
  let DEFAULT_BASE_RATES = {};
  let DEFAULT_BASE_RATE_PERIODS = [];

  const REGION_META = {
    SEA: { key: "SEA", zh: "东南亚", en: "Southeast Asia" },
    CN: { key: "CN", zh: "中国", en: "China" },
    JP: { key: "JP", zh: "日本", en: "Japan" },
    KR: { key: "KR", zh: "韩国", en: "South Korea" },
    OTHER: { key: "OTHER", zh: "其他区域", en: "Other Regions" }
  };

  const TEXT = {
    zh: {
      scheduleTab: "船期与运价",
      trackingTab: "提单跟踪",
      smart: "SITC 官方船期与港口网络",
      route: "航线",
      scheduleTitle: "真实船期、船舶动态与港口网络。",
      scheduleIntro: "接入 SITC iLog V21 官方数据，展示真实航次、挂靠顺序与 ETA/ETD。",
      trackingTitle: "输入提单号，查看真实运输状态。",
      trackingIntro: "已清理早期截图演示数据；正式提单跟踪将于 P5 接入 iLog 订舱与提单状态接口。",
      origin: "起运港",
      destination: "目的港",
      departureDate: "起始日期",
      agreementNo: "协议号（选填）",
      exportAgreementExcel: "运价导出 Excel",
      exportAgreementExcelShort: "运价导出 Excel",
      dataExport: "资料导出",
      rateExportHint: "云端或 P3 报价接入后支持导出",
      exportScheduleExcel: "船期表导出 Excel",
      scheduleExportHint: "当前查询与真实挂靠明细",
      scheduleExcelDownloaded: "船期表 Excel 已下载",
      agreementExportInvalid: "协议号无效或尚未配置云端协议库",
      agreementExcelDownloaded: "协议价 Excel 已下载",
      publicTariffExcelDownloaded: "市场价 Excel 已下载",
      exportPublicTariff: "导出市场价 Excel",
      rateNotConfigured: "当前 P1 阶段尚未配置公开表价，请先接入 P2/P3 商务报价或联系 SITC 嘉祥。",
      viewAgreementExamples: "协议价与报价说明",
      agreementHelp: "当前 P1 阶段展示 SITC 官方真实船期与港口挂靠顺序；正式运价与客户协议将在 P2/P3 接入商务报价引擎及云端协议库。",
      availableSchedules: "可用船期",
      mapReady: "SITC 港口网络已就绪，点击港口可查看实时船期与动态",
      searching: "正在显示真实航次路线…",
      routeShown: "已显示真实航次挂靠顺序",
      cvmRouteTitle: "真实航次挂靠顺序",
      blNo: "提单号 B/L No.",
      track: "查询",
      blExamples: "已清理旧演示提单数据；正式提单跟踪将于 P5 接入 iLog 订舱与提单状态接口。",
      batchBlTitle: "批量提单查询导出",
      batchBlHint: "每行一个提单号，也支持空格、逗号或分号分隔；最多 50 个。",
      batchBlPlaceholder: "每行输入一个正式提单号",
      batchBlExport: "批量查询并导出 Excel",
      batchBlExportHint: "P5 提单跟踪接口接入后开放正式批量查询",
      batchBlEmpty: "请先输入至少一个提单号",
      batchBlTooMany: "最多只能批量查询 50 个提单号",
      batchBlPendingApi: "已移除旧演示 B/L 数据；正式提单跟踪需在 P5 接入 iLog 提单状态接口。",
      cargoProgress: "货物进度",
      routeNodes: "运输节点",
      rateTerms: "运价包含与条款",
      schedulePlan: "船期与挂靠顺序",
      vesselDynamicsTitle: "船舶动态与数据源",
      sailingInfo: "船期信息",
      containerInfo: "集装箱信息",
      copyQuote: "复制船期摘要",
      fitRoute: "查看完整航线",
      customerLogin: "客户登录",
      customerAccount: "客户账户",
      customerBookingAccount: "客户订舱账户",
      customerAuthNote: "查询真实船期不需要登录；提交订舱前登录即可保存邮箱设置和常用资料。",
      loginAndSettings: "登录与邮件设置",
      customerAccountIntro: "登录后维护订舱发件人、抄送邮箱和常用联系人资料。",
      login: "登录",
      register: "注册",
      companyName: "客户公司名称 *",
      loginEmail: "登录邮箱 *",
      password: "密码 *",
      customerCode: "客户英文缩写 *",
      senderEmail: "订舱发件人 / Reply-To 邮箱 *",
      customerCcEmails: "客户抄送邮箱（可多个）",
      defaultShipper: "默认发货人抬头",
      senderSafetyNote: "为保证邮件通过 SPF/DKIM 验证，系统使用已验证域名发信，并把客户设置邮箱设为 Reply-To；所有客户与船司抄送人都会收到邮件并可直接“回复全部”。",
      signOut: "退出登录",
      saveSettings: "保存设置",
      bookingPreviewMode: "订舱资料可先填写和保存模板",
      loginBeforeSubmit: "提交订舱前需要登录并完成邮箱设置",
      cloudLoginRequired: "客户登录需要先配置 Supabase 云端服务",
      loginSuccess: "登录成功",
      signupSuccess: "注册成功，请检查邮箱完成验证后登录",
      profileSaved: "客户邮件设置已保存",
      completeProfileFirst: "请先完整填写并保存客户邮件设置",
      invalidEmails: "请检查邮箱格式，多个邮箱请用换行或逗号分隔",
      emailRouting: "邮件收发设置",
      editSettings: "修改设置",
      tempBlGenerated: "提交后自动生成临时 B/L 号，供邮件往来和订舱跟踪使用。",
      customerSenderLabel: "客户 Reply-To",
      customerCcLabel: "客户抄送",
      carrierRecipientsLabel: "船司收件与抄送",
      bookNow: "一键订舱",
      bookingRequest: "订舱申请",
      oneClickBooking: "一键订舱",
      bookingIntro: "所选真实船期与航次信息将自动附在订舱申请中。",
      bookingTemplate: "订舱模板",
      templateHint: "保存常用资料，下次只修改变化内容",
      loadTemplate: "使用模板",
      deleteTemplate: "删除",
      saveTemplate: "保存为模板",
      containerTypeQty: "箱型与箱量",
      containerHint: "可同时申请多种箱型",
      addContainer: "＋ 添加箱型",
      cargoDetails: "货物资料",
      requiredFields: "标记 * 的项目为必填",
      shipperName: "发货人抬头 *",
      cargoName: "品名 *",
      grossWeight: "总毛重 *",
      contactDetails: "联系人资料",
      contactHint: "用于订舱确认及异常联系",
      contactName: "联系人 *",
      contactPhone: "联系电话 *",
      contactEmail: "联系邮箱 *",
      bookingRemarks: "备注",
      bookingConfirm: "我确认以上资料正确，并接受页面显示的船期和条款以最终业务确认为准。",
      cancel: "取消",
      submitBooking: "提交订舱申请",
      noScheduleBooking: "请先在左侧选择一个真实船期",
      templateSaved: "订舱模板已保存",
      templateLoaded: "模板已载入",
      templateDeleted: "模板已删除",
      templateNameRequired: "请输入模板名称",
      bookingRequired: "请完整填写必填资料",
      bookingSubmitting: "正在提交订舱申请…",
      bookingSavedEmailSent: "订舱申请已提交，邮件已发送",
      bookingSavedEmailFailed: "订舱申请已保存，但邮件发送失败，请记录申请号",
      bookingSavedEmailNotConfigured: "订舱申请已保存，但邮件服务尚未配置",
      bookingEstimate: "预计 OF",
      bookingNumber: "订舱申请号",
      temporaryBlResult: "临时 B/L",
      newTemplate: "不使用模板",
      removeContainer: "删除",
      copied: "船期信息已复制",
      notFound: "P5 正式提单跟踪接口尚未接入，已移除旧演示数据",
      invalidAgreement: "协议号无效或云端协议库尚未配置",
      agreementLocked: "协议价已锁定",
      baseRate: "待商务报价 (P2/P3)",
      options: "个方案",
      noScheduleData: "当前同步窗口内暂无该航线直达、一程或二程中转航次",
      noScheduleAfterDate: "所选起始日期后暂无符合条件的真实航次",
      noScheduleAfterDateHint: "请选择更早日期、切换起运/目的港，或点击“刷新同步”获取最新航次。",
      apiUnavailableTitle: "SITC 官方船期数据暂不可用",
      apiUnavailableHint: "请确认服务端代理已启动且 SITC API 凭据有效，系统不会回退显示旧演示数据。",
      portSelected: "已选择目的港",
      originSelected: "已选择起运港",
      samePortNotice: "起运港与目的港不能相同",
      agreementPending: "正在核验协议号…",
      agreementChecking: "正在验证协议号…",
      direct: "直达",
      transit: "次中转",
      refreshSync: "刷新同步",
      syncing: "同步中…",
      simBanner: "计划航线模拟 · 数据来自 SITC V21 计划船期 · 非实时船位",
      capPlanned: "计划船期 ETA/ETD · 已接入",
      noRateYet: "待报价 (P3)",
      ratePendingNote: "当前聚焦 SITC 真实船期路由与计划航线模拟；正式报价将在后续阶段接入"
    },
    en: {
      scheduleTab: "Schedules & Network",
      trackingTab: "B/L Tracking",
      smart: "SITC Official Schedules & Port Network",
      route: "Route",
      scheduleTitle: "Live schedules, vessel calls & port network.",
      scheduleIntro: "Powered by SITC iLog V21 API: real voyages, itemNo port rotations and ETA/ETD.",
      trackingTitle: "Enter a B/L number to inspect shipment status.",
      trackingIntro: "Legacy demo B/L records removed; official B/L tracking connects in P5.",
      origin: "Origin",
      destination: "Destination",
      departureDate: "Start date",
      agreementNo: "Agreement No. (optional)",
      exportAgreementExcel: "Export rates to Excel",
      exportAgreementExcelShort: "Rate Excel",
      dataExport: "Data export",
      rateExportHint: "Available once cloud/P3 tariffs are connected",
      exportScheduleExcel: "Schedule Excel",
      scheduleExportHint: "Live voyages & port rotation details",
      scheduleExcelDownloaded: "Schedule Excel downloaded",
      agreementExportInvalid: "Agreement invalid or cloud tariff service not configured",
      agreementExcelDownloaded: "Agreement rate Excel downloaded",
      publicTariffExcelDownloaded: "Market rate Excel downloaded",
      exportPublicTariff: "Export market rates to Excel",
      rateNotConfigured: "Public tariff matrix is not configured yet in P1 (connects in P2/P3).",
      viewAgreementExamples: "Quotation & agreement note",
      agreementHelp: "P1 displays live SITC schedules & port call rotations. Commercial quotes & customer agreements connect in P2/P3.",
      availableSchedules: "Available sailings",
      mapReady: "SITC port network ready — click any port to inspect live vessel calls",
      searching: "Rendering planned voyage rotation…",
      routeShown: "Planned voyage rotation displayed",
      cvmRouteTitle: "Live Voyage Port Rotation",
      blNo: "B/L No.",
      track: "Track",
      blExamples: "Legacy demo B/Ls removed; live B/L tracking will connect to iLog booking/BL APIs in P5.",
      batchBlTitle: "Batch B/L tracking export",
      batchBlHint: "One B/L per line or separated by spaces, commas or semicolons (max 50).",
      batchBlPlaceholder: "Enter one official B/L per line",
      batchBlExport: "Query and export Excel",
      batchBlExportHint: "Available after P5 official B/L tracking integration",
      batchBlEmpty: "Enter at least one B/L number",
      batchBlTooMany: "Maximum 50 B/L numbers per batch",
      batchBlPendingApi: "Legacy demo B/Ls removed; live batch tracking connects in P5.",
      cargoProgress: "Cargo progress",
      routeNodes: "Transport nodes",
      rateTerms: "Rate inclusions & terms",
      schedulePlan: "Sailing & Port Rotation",
      vesselDynamicsTitle: "Vessel Dynamics & Data Source",
      sailingInfo: "Sailing information",
      containerInfo: "Container information",
      copyQuote: "Copy schedule",
      fitRoute: "Fit full route",
      customerLogin: "Customer login",
      customerAccount: "Customer account",
      customerBookingAccount: "Customer booking account",
      customerAuthNote: "Schedule search does not require login. Sign in before submitting a booking.",
      loginAndSettings: "Login & email settings",
      customerAccountIntro: "Maintain booking reply-to address, CC recipients and contact details.",
      login: "Sign in",
      register: "Register",
      companyName: "Customer company name *",
      loginEmail: "Login email *",
      password: "Password *",
      customerCode: "Customer code *",
      senderEmail: "Booking sender / Reply-To email *",
      customerCcEmails: "Customer CC emails",
      defaultShipper: "Default shipper name",
      senderSafetyNote: "Emails are sent from a verified domain with customer Reply-To so all parties can Reply All.",
      signOut: "Sign out",
      saveSettings: "Save settings",
      bookingPreviewMode: "You can complete the form and save templates first",
      loginBeforeSubmit: "Sign in and complete email settings before submission",
      cloudLoginRequired: "Customer login requires Supabase cloud configuration",
      loginSuccess: "Signed in",
      signupSuccess: "Registration completed. Check your email to confirm, then sign in.",
      profileSaved: "Customer email settings saved",
      completeProfileFirst: "Complete and save customer email settings first",
      invalidEmails: "Check email formatting",
      emailRouting: "Email routing",
      editSettings: "Edit settings",
      tempBlGenerated: "A temporary B/L number is generated upon submission.",
      customerSenderLabel: "Customer Reply-To",
      customerCcLabel: "Customer CC",
      carrierRecipientsLabel: "Carrier recipients",
      bookNow: "One-click Booking",
      bookingRequest: "Booking request",
      oneClickBooking: "One-click Booking",
      bookingIntro: "Selected live schedule and voyage details will be attached.",
      bookingTemplate: "Booking template",
      templateHint: "Save recurring details for faster booking",
      loadTemplate: "Load",
      deleteTemplate: "Delete",
      saveTemplate: "Save template",
      containerTypeQty: "Containers",
      containerHint: "Add one or more container types",
      addContainer: "+ Add container",
      cargoDetails: "Cargo details",
      requiredFields: "Fields marked * are required",
      shipperName: "Shipper *",
      cargoName: "Commodity *",
      grossWeight: "Gross weight *",
      contactDetails: "Contact details",
      contactHint: "For booking confirmation and updates",
      contactName: "Contact name *",
      contactPhone: "Phone *",
      contactEmail: "Email *",
      bookingRemarks: "Remarks",
      bookingConfirm: "I confirm the details above and understand schedules are subject to carrier confirmation.",
      cancel: "Cancel",
      submitBooking: "Submit booking",
      noScheduleBooking: "Select a live sailing option first",
      templateSaved: "Template saved",
      templateLoaded: "Template loaded",
      templateDeleted: "Template deleted",
      templateNameRequired: "Enter a template name",
      bookingRequired: "Please fill all required fields",
      bookingSubmitting: "Submitting booking…",
      bookingSavedEmailSent: "Booking submitted and email sent",
      bookingSavedEmailFailed: "Booking saved, email failed — keep your request number",
      bookingSavedEmailNotConfigured: "Booking saved; email service not configured",
      bookingEstimate: "Estimated OF",
      bookingNumber: "Request No.",
      temporaryBlResult: "Temporary B/L",
      newTemplate: "No template",
      removeContainer: "Remove",
      copied: "Schedule summary copied",
      notFound: "Official B/L tracking (P5) not connected yet; demo data removed",
      invalidAgreement: "Invalid agreement or cloud agreement service not configured",
      agreementLocked: "Agreement locked",
      baseRate: "Quote pending (P2/P3)",
      options: "options",
      noScheduleData: "No direct, 1-stop or 2-stop SITC voyages found in the current sync window",
      noScheduleAfterDate: "No live voyages depart on or after the selected date",
      noScheduleAfterDateHint: "Choose an earlier date, switch ports, or click Refresh Sync.",
      apiUnavailableTitle: "SITC Official Schedule Data Unavailable",
      apiUnavailableHint: "Ensure the backend proxy is running with valid SITC credentials. Legacy demo schedules will never be shown as fallback.",
      portSelected: "Destination selected",
      originSelected: "Origin selected",
      samePortNotice: "Origin and destination cannot be the same port",
      agreementPending: "Checking agreement…",
      agreementChecking: "Checking agreement…",
      direct: "Direct",
      transit: "transshipment",
      refreshSync: "Refresh Sync",
      syncing: "Syncing…",
      simBanner: "Planned Route Simulation · SITC V21 Schedule Data · Not Real-Time Position",
      capPlanned: "Planned ETA/ETD · Live",
      noRateYet: "Quote pending (P3)",
      ratePendingNote: "Showing live SITC multi-leg schedules and time-driven route simulation"
    }
  };

  const state = {
    lang: localStorage.getItem("sitc-lang") || "zh",
    theme: localStorage.getItem("sitc-theme") || "light",
    view: "schedule",
    selectedSchedule: null,
    selectedRotationStopIndex: null,
    selectedPortPopupCode: null,
    lineLayers: [],
    markers: [],
    permanentMarkers: [],
    routePoints: [],
    routeSignature: "",
    scheduleSearchSequence: 0,
    schedulesList: [],
    scheduleFilter: "all",
    routingRules: null,
    portSearchCache: new Map(),
    portSuggestCtrl: {},
    syncMeta: { data_status: "loading", fetched_at: null, last_error: null },
    capabilities: { planned_schedules: true, actual_port_events: false, ais_realtime_position: false },
    stats: null,
    activeAgreement: null,
    cloudAgreement: null,
    agreementLookupStatus: "idle",
    cloudClient: null,
    customerUser: null,
    customerProfile: null,
    customerAuthMode: "login",
    baseRates: {},
    toastTimer: null,
    tileLayer: null,
    cartoFailed: false,
    sim: {
      timeline: null,
      scheduleId: null,
      simTimeMs: 0,
      playing: false,
      wasPlayingBeforeHide: false,
      speedHoursPerSec: 24,
      rafId: null,
      runToken: 0,
      lastFrameAt: 0,
      vesselMarker: null,
      lastRenderState: null
    }
  };

  function mapConfig() { return window.SITC_MAP_CONFIG || {}; }
  function getCartoKey() {
    const cfg = mapConfig();
    const raw = typeof cfg.cartoApiKey === "string" ? cfg.cartoApiKey.trim() : "";
    if (raw && !raw.includes("YOUR_")) return raw;
    try {
      const params = new URLSearchParams(window.location.search);
      const q = params.get("carto_key") || params.get("cartoApiKey") || "";
      if (q && q.trim()) return q.trim();
    } catch (_) {}
    return "";
  }
  function cloudConfig() { return window.SITC_CLOUD_CONFIG || {}; }
  function isCloudConfigured() {
    const config = cloudConfig();
    return Boolean(
      window.supabase && config.supabaseUrl && config.supabasePublishableKey &&
      !String(config.supabaseUrl).includes("YOUR_PROJECT") &&
      !String(config.supabasePublishableKey).includes("YOUR_PUBLISHABLE")
    );
  }
  function createCloudClient() {
    if (state.cloudClient) return state.cloudClient;
    if (!isCloudConfigured()) return null;
    const config = cloudConfig();
    state.cloudClient = window.supabase.createClient(config.supabaseUrl, config.supabasePublishableKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
    });
    return state.cloudClient;
  }

  function t(key) { return TEXT[state.lang]?.[key] || TEXT.zh[key] || key; }
  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[ch]));
  }
  function portRecord(code) {
    const k = String(code || "").trim().toUpperCase();
    return PORTS[k] || { port_code: k, port_name: k, port_name_cn: k, country_code: k.slice(0, 2), region: "OTHER", coordinate_verified: false };
  }
  function portName(code) {
    const p = portRecord(code);
    return state.lang === "zh" ? (p.port_name_cn || p.port_name || p.port_code) : (p.port_name || p.port_code);
  }
  function portBilingual(code) {
    const p = portRecord(code);
    if (!p.port_name_cn || p.port_name_cn === p.port_name) return p.port_name || p.port_code;
    return `${p.port_name_cn} / ${p.port_name}`;
  }
  function formatDateTimeShort(iso) {
    if (!iso) return "—";
    return String(iso).replace("T", " ").slice(0, 16);
  }
  function formatDateShort(iso) {
    if (!iso) return "—";
    return String(iso).slice(0, 10);
  }
  function formatSyncTimestamp(iso) {
    if (!iso) return "—";
    try { return new Date(iso).toLocaleString(state.lang === "zh" ? "zh-CN" : "en-GB"); }
    catch { return iso; }
  }
  function destinationKeys() { return DESTINATION_GROUPS.flatMap((g) => g.ports); }

  function showToast(message) {
    clearTimeout(state.toastTimer);
    $("toast").textContent = message;
    $("toast").classList.add("show");
    state.toastTimer = setTimeout(() => $("toast").classList.remove("show"), 2600);
  }
  function setStatus(message, tone = "ok") {
    const el = $("routeStatus");
    if (!el) return;
    el.querySelector("span:last-child").textContent = message;
    el.querySelector(".dot").style.background =
      tone === "warn" ? "var(--orange)" : tone === "error" ? "var(--red)" : "var(--green)";
  }

  function updateSyncStatusUi() {
    const pill = $("sitcSyncPill");
    const timeEl = $("sitcSyncTime");
    const meta = state.syncMeta || {};
    const status = meta.data_status || "unavailable";

    if (pill) {
      pill.className = "sitc-sync-pill";
      if (status === "fresh") {
        pill.textContent = state.lang === "zh" ? "实时同步" : "Live";
      } else if (status === "stale" || status === "stale_on_error") {
        pill.classList.add("stale");
        pill.textContent = status === "stale_on_error"
          ? (state.lang === "zh" ? "同步失败·保留缓存" : "Sync err · Cached")
          : (state.lang === "zh" ? "缓存已过期" : "Stale cache");
      } else if (status === "loading") {
        pill.textContent = state.lang === "zh" ? "加载中" : "Loading";
      } else {
        pill.classList.add("error");
        pill.textContent = state.lang === "zh" ? "暂不可用" : "Unavailable";
      }
    }

    if (timeEl) {
      if (meta.fetched_at) {
        const prefix = state.lang === "zh" ? "SITC V21 更新：" : "SITC V21 updated: ";
        const counts = state.stats ? ` · ${state.stats.vessels_total} 船 / ${state.stats.voyages_total} 航次` : "";
        timeEl.textContent = `${prefix}${formatSyncTimestamp(meta.fetched_at)}${counts}`;
        timeEl.title = meta.last_error ? `Last error: ${meta.last_error}` : timeEl.textContent;
      } else if (meta.last_error) {
        timeEl.textContent = meta.last_error;
      } else {
        timeEl.textContent = t("apiUnavailableHint");
      }
    }
  }

  // Initialize Leaflet Map (preserving exact original map style & basemap logic)
  const map = L.map("map", {
    zoomControl: true,
    minZoom: 2,
    maxZoom: 18,
    zoomSnap: 0.25,
    wheelPxPerZoomLevel: 90,
    preferCanvas: true
  }).setView([18, 116], 4.0);

  const osmTiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
  });

  let cartoLayers = null;
  function ensureCartoLayers(key) {
    if (cartoLayers && cartoLayers.key === key) return cartoLayers;
    const encoded = encodeURIComponent(key);
    const cartoAttribution = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>';
    const light = L.tileLayer(`https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=${encoded}`, {
      subdomains: "abcd", maxZoom: 20, attribution: cartoAttribution
    });
    const dark = L.tileLayer(`https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=${encoded}`, {
      subdomains: "abcd", maxZoom: 20, attribution: cartoAttribution
    });
    const handleErr = (name, layerObj) => () => {
      if (state.tileLayer !== layerObj) return;
      console.warn(`CARTO base layer [${name}] tile error, falling back to OpenStreetMap.`);
      state.cartoFailed = true;
      setTiles();
    };
    light.on("tileerror", handleErr("voyager", light));
    dark.on("tileerror", handleErr("dark_all", dark));
    cartoLayers = { key, light, dark };
    return cartoLayers;
  }

  function setTiles() {
    const key = getCartoKey();
    const useCarto = Boolean(key && !state.cartoFailed);
    let targetLayer;
    if (useCarto) {
      const layers = ensureCartoLayers(key);
      targetLayer = state.theme === "dark" ? layers.dark : layers.light;
    } else {
      targetLayer = osmTiles;
    }
    if (state.tileLayer === targetLayer && map.hasLayer(targetLayer)) return;
    if (state.tileLayer && state.tileLayer !== targetLayer && map.hasLayer(state.tileLayer)) map.removeLayer(state.tileLayer);
    if (targetLayer !== osmTiles && map.hasLayer(osmTiles)) map.removeLayer(osmTiles);
    if (cartoLayers) {
      if (targetLayer !== cartoLayers.light && map.hasLayer(cartoLayers.light)) map.removeLayer(cartoLayers.light);
      if (targetLayer !== cartoLayers.dark && map.hasLayer(cartoLayers.dark)) map.removeLayer(cartoLayers.dark);
    }
    state.tileLayer = targetLayer;
    if (!map.hasLayer(targetLayer)) targetLayer.addTo(map);
  }

  document.documentElement.dataset.theme = state.theme;
  setTiles();

  function desktopMapEnabled() {
    return !window.matchMedia("(max-width: 840px), (pointer: coarse) and (hover: none) and (max-width: 1180px)").matches;
  }

  function mapVisible() {
    return desktopMapEnabled() || document.body.dataset.mobileScreen === "map";
  }

  function switchTheme() {
    state.theme = state.theme === "dark" ? "light" : "dark";
    localStorage.setItem("sitc-theme", state.theme);
    document.documentElement.dataset.theme = state.theme;
    setTiles();
  }

  function buildPortGroupsFromNetwork(portsObj) {
    const buckets = { SEA: [], CN: [], JP: [], KR: [], OTHER: [] };
    for (const p of Object.values(portsObj || {})) {
      const r = REGION_META[p.region] ? p.region : "OTHER";
      buckets[r].push(p.port_code);
    }
    for (const k of Object.keys(buckets)) {
      buckets[k].sort((a, b) => portName(a).localeCompare(portName(b)));
    }
    DESTINATION_GROUPS = ["SEA", "CN", "JP", "KR", "OTHER"]
      .filter((k) => buckets[k].length > 0)
      .map((k) => ({ ...REGION_META[k], ports: buckets[k] }));
  }

  function populatePortSelects() {
    const originSel = $("originSelect");
    const destSel = $("destinationSelect");
    if (!originSel || !destSel) return;

    const prevOrigin = originSel.value;
    const prevDest = destSel.value;

    const optionsHtml = DESTINATION_GROUPS.map((group) => {
      const label = state.lang === "zh" ? group.zh : group.en;
      return `<optgroup label="${escapeHtml(label)}">${group.ports.map((code) =>
        `<option value="${escapeHtml(code)}">${escapeHtml(portName(code))} · ${escapeHtml(code)}</option>`
      ).join("")}</optgroup>`;
    }).join("");

    originSel.innerHTML = optionsHtml || '<option value="">—</option>';
    destSel.innerHTML = optionsHtml || '<option value="">—</option>';

    const allCodes = destinationKeys();
    if (prevOrigin && PORTS[prevOrigin]) originSel.value = prevOrigin;
    else if (PORTS.MYKCH) originSel.value = "MYKCH";
    else if (allCodes.length) originSel.value = allCodes[0];

    if (prevDest && PORTS[prevDest] && prevDest !== originSel.value) destSel.value = prevDest;
    else if (PORTS.CNSHK && originSel.value !== "CNSHK") destSel.value = "CNSHK";
    else if (PORTS.CNSHA && originSel.value !== "CNSHA") destSel.value = "CNSHA";
    else {
      const alt = allCodes.find((c) => c !== originSel.value);
      if (alt) destSel.value = alt;
    }

    syncPortInputDisplay("origin");
    syncPortInputDisplay("destination");
    renderRotationWidget();
  }

  function ensureSelectHasPortOption(role, candidate) {
    const code = String(candidate?.port_code || candidate || "").trim().toUpperCase();
    if (!code) return;
    if (candidate && typeof candidate === "object" && !PORTS[code]) {
      PORTS[code] = {
        port_code: code,
        port_name: candidate.port_name || code,
        port_name_cn: candidate.port_name_cn || candidate.port_name || code,
        country_code: candidate.country_code || code.slice(0, 2),
        region: candidate.region || "OTHER",
        subregion: candidate.subregion || candidate.country_code || "",
        latitude: candidate.latitude ?? null,
        longitude: candidate.longitude ?? null,
        coordinate_verified: Boolean(candidate.coordinate_verified)
      };
    }
    const sel = $(role === "origin" ? "originSelect" : "destinationSelect");
    if (!sel) return;
    const exists = [...sel.options].some((o) => o.value === code);
    if (!exists) {
      const opt = document.createElement("option");
      opt.value = code;
      opt.textContent = `${portName(code)} · ${code}`;
      sel.appendChild(opt);
    }
  }

  function syncPortInputDisplay(role) {
    const sel = $(role === "origin" ? "originSelect" : "destinationSelect");
    const input = $(role === "origin" ? "originSearchInput" : "destinationSearchInput");
    if (!sel || !input) return;
    const code = sel.value;
    if (!code) {
      input.value = "";
      return;
    }
    input.value = `${portName(code)} · ${code}`;
    input.dataset.portCode = code;
  }

  function setSelectedPortCode(role, candidate, { triggerSearch = true } = {}) {
    const code = String(candidate?.port_code || candidate || "").trim().toUpperCase();
    if (!code) return;
    ensureSelectHasPortOption(role, candidate);
    const sel = $(role === "origin" ? "originSelect" : "destinationSelect");
    const otherSel = $(role === "origin" ? "destinationSelect" : "originSelect");
    if (!sel) return;
    if (otherSel && otherSel.value === code) {
      if (role === "origin") {
        const alt = destinationKeys().find((c) => c !== code);
        if (alt) {
          otherSel.value = alt;
          syncPortInputDisplay("destination");
        }
      } else {
        showToast(t("samePortNotice"));
      }
    }
    sel.value = code;
    syncPortInputDisplay(role);
    closePortSuggest(role);
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    if (triggerSearch) {
      state.selectedSchedule = null;
      searchSchedules();
    }
  }

  function searchLocalPortsFallback(query, limit = 15) {
    const q = String(query || "").trim();
    const qLower = q.toLowerCase();
    const qUpper = q.toUpperCase();
    const items = [];
    for (const p of Object.values(PORTS)) {
      const code = String(p.port_code || "").toUpperCase();
      const shortCode = code.length === 5 ? code.slice(2) : "";
      const en = String(p.port_name || "").toUpperCase();
      const cn = String(p.port_name_cn || "").toLowerCase();
      let score = 0;
      if (!q) score = p.coordinate_verified ? 200 : 100;
      else if (code === qUpper) score = 1000;
      else if (cn === qLower || en === qUpper) score = 900;
      else if (qUpper.length === 3 && shortCode === qUpper) score = 820;
      else if (code.startsWith(qUpper)) score = 720;
      else if (cn.startsWith(qLower) || en.startsWith(qUpper)) score = 620;
      else if (cn.includes(qLower) || en.includes(qUpper)) score = 500;
      else if (code.includes(qUpper)) score = 320;
      else continue;
      if (p.coordinate_verified) score += 40;
      items.push({ ...p, has_schedule: true, source: "local_fallback", _score: score });
    }
    items.sort((a, b) => b._score - a._score || a.port_code.localeCompare(b.port_code));
    return items.slice(0, limit).map(({ _score, ...rest }) => rest);
  }

  function closePortSuggest(role) {
    const field = $(role === "origin" ? "originField" : "destinationField");
    const listEl = $(role === "origin" ? "originSuggestList" : "destinationSuggestList");
    const input = $(role === "origin" ? "originSearchInput" : "destinationSearchInput");
    field?.classList.remove("is-open");
    listEl?.classList.add("hidden");
    input?.setAttribute("aria-expanded", "false");
    const ctrl = state.portSuggestCtrl[role];
    if (ctrl) ctrl.activeIndex = -1;
  }

  function renderPortSuggestList(role, items, meta = {}) {
    const field = $(role === "origin" ? "originField" : "destinationField");
    const listEl = $(role === "origin" ? "originSuggestList" : "destinationSuggestList");
    const input = $(role === "origin" ? "originSearchInput" : "destinationSearchInput");
    const currentCode = $(role === "origin" ? "originSelect" : "destinationSelect")?.value || "";
    if (!field || !listEl || !input) return;

    const ctrl = state.portSuggestCtrl[role] || { items: [], activeIndex: -1 };
    ctrl.items = items;
    ctrl.activeIndex = items.length ? 0 : -1;
    state.portSuggestCtrl[role] = ctrl;

    if (!items.length) {
      listEl.innerHTML = `<div class="port-suggest-empty">${escapeHtml(state.lang === "zh" ? "未找到匹配的 SITC 港口" : "No matching SITC port found")}</div>`;
    } else {
      const rowsHtml = items.map((p, idx) => {
        const cn = p.port_name_cn && p.port_name_cn !== p.port_name ? p.port_name_cn : p.port_name;
        const en = p.port_name || p.port_code;
        const liveLabel = p.has_schedule ? (state.lang === "zh" ? "有航次" : "Active") : (p.country_code || "");
        return `
          <button type="button" class="port-suggest-item ${idx === 0 ? "active" : ""} ${p.port_code === currentCode ? "selected" : ""}" role="option" data-role="${role}" data-port-idx="${idx}">
            <span class="port-suggest-names">
              <strong>${escapeHtml(cn)} · ${escapeHtml(p.country_code || "")}</strong>
              <small>${escapeHtml(en)}</small>
            </span>
            <span class="port-suggest-meta">
              ${p.has_schedule ? `<span class="port-suggest-live">${escapeHtml(liveLabel)}</span>` : ""}
              <span class="port-suggest-code">${escapeHtml(p.port_code)}</span>
            </span>
          </button>`;
      }).join("");
      const sourceText = meta.api_status === "error_fallback"
        ? (state.lang === "zh" ? "API 异常·使用本地真实港口索引" : "API err · Local real port index")
        : (state.lang === "zh" ? "SITC 真实港口库 · 键盘 ↑↓ 选择 / Enter 确认" : "SITC Port Index · ↑↓ Enter");
      listEl.innerHTML = `${rowsHtml}<div class="port-suggest-foot"><span>${escapeHtml(sourceText)}</span><span>${items.length}</span></div>`;
    }

    field.classList.add("is-open");
    listEl.classList.remove("hidden");
    input.setAttribute("aria-expanded", "true");
  }

  async function queryPortSuggestions(role, keyword, { showAllIfEmpty = false } = {}) {
    const q = String(keyword || "").trim();
    const ctrl = state.portSuggestCtrl[role] || (state.portSuggestCtrl[role] = { seq: 0, timer: null, abort: null, items: [], activeIndex: -1 });
    const seq = ++ctrl.seq;

    if (!q && !showAllIfEmpty) {
      closePortSuggest(role);
      return;
    }

    const cacheKey = `${q.toUpperCase()}|${showAllIfEmpty ? 30 : 15}`;
    const cached = state.portSearchCache.get(cacheKey);
    if (cached && (Date.now() - cached.at) < 60_000) {
      renderPortSuggestList(role, cached.items, cached.meta);
      return;
    }

    if (ctrl.abort) ctrl.abort.abort();
    const abort = new AbortController();
    ctrl.abort = abort;

    try {
      const limit = q ? 15 : 28;
      const resp = await fetch(`./api/sitc/ports/search?q=${encodeURIComponent(q)}&limit=${limit}`, {
        cache: "no-store",
        signal: abort.signal
      });
      if (seq !== ctrl.seq) return;
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const items = Array.isArray(data.items) ? data.items : [];
      state.portSearchCache.set(cacheKey, { at: Date.now(), items, meta: data });
      renderPortSuggestList(role, items, data);
    } catch (err) {
      if (err?.name === "AbortError" || seq !== ctrl.seq) return;
      const fallbackItems = searchLocalPortsFallback(q, q ? 15 : 28);
      renderPortSuggestList(role, fallbackItems, { api_status: "error_fallback" });
    }
  }

  function setupPortAutocomplete(role) {
    const input = $(role === "origin" ? "originSearchInput" : "destinationSearchInput");
    const listEl = $(role === "origin" ? "originSuggestList" : "destinationSuggestList");
    const btn = $(role === "origin" ? "originDropdownButton" : "destinationDropdownButton");
    const otherRole = role === "origin" ? "destination" : "origin";
    if (!input || !listEl) return;

    const ctrl = state.portSuggestCtrl[role] || (state.portSuggestCtrl[role] = { seq: 0, timer: null, abort: null, items: [], activeIndex: -1 });

    input.addEventListener("focus", () => {
      closePortSuggest(otherRole);
      input.select();
    });

    input.addEventListener("input", () => {
      closePortSuggest(otherRole);
      clearTimeout(ctrl.timer);
      const q = input.value.trim();
      ctrl.timer = setTimeout(() => {
        queryPortSuggestions(role, q, { showAllIfEmpty: true });
      }, 240);
    });

    btn?.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      closePortSuggest(otherRole);
      if (!listEl.classList.contains("hidden")) {
        closePortSuggest(role);
      } else {
        queryPortSuggestions(role, "", { showAllIfEmpty: true });
        input.focus();
      }
    });

    listEl.addEventListener("click", (e) => {
      const opt = e.target.closest(".port-suggest-item[data-port-idx]");
      if (!opt) return;
      const item = ctrl.items[Number(opt.dataset.portIdx)];
      if (item) setSelectedPortCode(role, item);
    });

    input.addEventListener("keydown", (e) => {
      const isOpen = !listEl.classList.contains("hidden");
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (!isOpen) {
          queryPortSuggestions(role, "", { showAllIfEmpty: true });
          return;
        }
        if (ctrl.items.length) {
          ctrl.activeIndex = (ctrl.activeIndex + 1) % ctrl.items.length;
          updateActiveSuggestItem(listEl, ctrl.activeIndex);
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (isOpen && ctrl.items.length) {
          ctrl.activeIndex = (ctrl.activeIndex - 1 + ctrl.items.length) % ctrl.items.length;
          updateActiveSuggestItem(listEl, ctrl.activeIndex);
        }
      } else if (e.key === "Enter") {
        if (isOpen && ctrl.items.length) {
          e.preventDefault();
          const chosen = ctrl.items[Math.max(0, ctrl.activeIndex)] || ctrl.items[0];
          if (chosen) setSelectedPortCode(role, chosen);
        }
      } else if (e.key === "Escape") {
        closePortSuggest(role);
        syncPortInputDisplay(role);
      }
    });
  }

  function updateActiveSuggestItem(listEl, activeIndex) {
    const btns = listEl.querySelectorAll(".port-suggest-item");
    btns.forEach((b, idx) => {
      const active = idx === activeIndex;
      b.classList.toggle("active", active);
      if (active) b.scrollIntoView({ block: "nearest" });
    });
  }

  async function loadLiveNetwork() {
    state.syncMeta = { ...state.syncMeta, data_status: "loading" };
    updateSyncStatusUi();
    try {
      const resp = await fetch("./api/sitc/network", { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const payload = await resp.json();

      state.syncMeta = payload.meta || { data_status: payload.ok ? "fresh" : "unavailable" };
      state.capabilities = payload.capabilities || state.capabilities;
      state.stats = payload.stats || null;

      if (!payload.ok || !payload.ports || !Object.keys(payload.ports).length) {
        PORTS = {};
        MAP_PORT_KEYS = [];
        VOYAGES = [];
        VESSELS = [];
        DESTINATION_GROUPS = [];
        updateSyncStatusUi();
        populatePortSelects();
        renderAllPortMarkers();
        setStatus(t("apiUnavailableTitle"), "error");
        return false;
      }

      PORTS = payload.ports;
      VOYAGES = Array.isArray(payload.voyages) ? payload.voyages : [];
      VESSELS = Array.isArray(payload.vessels) ? payload.vessels : [];
      MAP_PORT_KEYS = Object.values(PORTS)
        .filter((p) => p.coordinate_verified && Number.isFinite(p.latitude) && Number.isFinite(p.longitude) && ["SEA", "CN", "JP", "KR"].includes(p.region))
        .map((p) => p.port_code);

      buildPortGroupsFromNetwork(PORTS);
      updateSyncStatusUi();
      populatePortSelects();
      renderAllPortMarkers();
      setStatus(t("mapReady"), state.syncMeta.is_stale ? "warn" : "ok");
      return true;
    } catch (err) {
      console.error("[sitc-live] Failed to load /api/sitc/network:", err);
      state.syncMeta = { data_status: "error", fetched_at: state.syncMeta.fetched_at, last_error: err.message };
      updateSyncStatusUi();
      setStatus(`${t("apiUnavailableTitle")}: ${err.message}`, "error");
      return false;
    }
  }

  async function triggerManualSync() {
    const btn = $("sitcRefreshButton");
    if (btn) {
      btn.disabled = true;
      btn.textContent = t("syncing");
    }
    try {
      const resp = await fetch("./api/sitc/sync?force=1", { method: "POST" });
      const data = await resp.json();
      if (!data.ok && data.error) {
        showToast(data.error);
      } else {
        showToast(state.lang === "zh" ? "SITC 船期数据已更新" : "SITC schedule data refreshed");
      }
      await loadLiveNetwork();
      await searchSchedules();
    } catch (err) {
      showToast(err.message);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = t("refreshSync");
      }
    }
  }

  // Optional Supabase cloud agreement/tariff integration (no hardcoded DEMO-SH-001 fallback)
  async function loadCloudRatesIfConfigured() {
    const client = createCloudClient();
    if (!client) return false;
    try {
      const { data, error } = await client.rpc("get_public_dataset");
      if (error) throw error;
      const dataset = data && data.data ? data.data : data;
      if (dataset && dataset.base_rates) {
        DEFAULT_BASE_RATES = dataset.base_rates;
        DEFAULT_BASE_RATE_PERIODS = Array.isArray(dataset.base_rate_periods) ? dataset.base_rate_periods : [];
        state.baseRates = structuredClone(DEFAULT_BASE_RATES);
        return true;
      }
    } catch (err) {
      console.warn("[sitc-live] Cloud rates skipped:", err.message);
    }
    return false;
  }

  async function resolveAgreementCode(force = false) {
    const code = $("agreementInput").value.trim().toUpperCase();
    if (!code) {
      state.cloudAgreement = null;
      state.agreementLookupStatus = "idle";
      refreshAgreementExportButton();
      return true;
    }
    if (!force && state.cloudAgreement && state.cloudAgreement.code === code && state.agreementLookupStatus === "valid") return true;
    const client = createCloudClient();
    if (!client) {
      state.cloudAgreement = null;
      state.agreementLookupStatus = "invalid";
      refreshAgreementExportButton();
      return false;
    }
    state.agreementLookupStatus = "loading";
    renderSchedules();
    try {
      const { data, error } = await client.rpc("lookup_agreement", { p_code: code });
      if (error || !data || !data.valid) {
        state.cloudAgreement = null;
        state.agreementLookupStatus = "invalid";
        refreshAgreementExportButton();
        return false;
      }
      state.cloudAgreement = {
        code: data.code,
        customer: data.customer,
        rates: data.rates || {},
        validFrom: data.valid_from || null,
        validTo: data.valid_to || null
      };
      state.agreementLookupStatus = "valid";
      refreshAgreementExportButton();
      return true;
    } catch {
      state.cloudAgreement = null;
      state.agreementLookupStatus = "invalid";
      refreshAgreementExportButton();
      return false;
    }
  }

  function scheduleRateDate(value) { return String(value || "").slice(0, 10); }
  function effectiveRate(baseRate, periods, etd) {
    const sailingDate = scheduleRateDate(etd);
    if (!sailingDate || !Array.isArray(periods)) return { ...baseRate };
    const matched = periods.filter((period) => {
      const from = scheduleRateDate(period.valid_from || period.validFrom);
      const to = scheduleRateDate(period.valid_to || period.validTo);
      return (!from || sailingDate >= from) && (!to || sailingDate <= to);
    }).sort((a, b) => scheduleRateDate(b.valid_from || b.validFrom).localeCompare(scheduleRateDate(a.valid_from || a.validFrom)))[0];
    return matched ? { ...baseRate, ...matched } : { ...baseRate };
  }
  function selectedRate(destination, etd = "") {
    const code = $("agreementInput").value.trim().toUpperCase();
    const publicBase = state.baseRates[destination] || DEFAULT_BASE_RATES[destination] || null;
    const publicPeriods = DEFAULT_BASE_RATE_PERIODS.filter((period) => period.destination === destination);
    const publicRate = publicBase ? effectiveRate(publicBase, publicPeriods, etd) : null;
    state.activeAgreement = null;
    if (!code) {
      return publicRate
        ? { ...publicRate, hasRate: true, locked: false }
        : { hasRate: false, rate20: null, rate40: null, includes: t("ratePendingNote"), ft: "—", locked: false };
    }
    if (state.agreementLookupStatus === "loading") {
      return { ...(publicRate || {}), hasRate: Boolean(publicRate), pending: true, locked: false };
    }
    const agreement = state.cloudAgreement;
    const customerRate = agreement && agreement.code === code && agreement.rates && agreement.rates[destination];
    if (state.agreementLookupStatus === "valid" && agreement && customerRate) {
      state.activeAgreement = agreement;
      return {
        ...publicRate,
        ...customerRate,
        hasRate: true,
        rate20: Number(customerRate.rate20),
        rate40: Number(customerRate.rate40),
        locked: true,
        customer: agreement.customer,
        code: agreement.code
      };
    }
    return {
      ...(publicRate || { rate20: null, rate40: null, includes: t("ratePendingNote"), ft: "—" }),
      hasRate: Boolean(publicRate),
      invalid: true,
      locked: false
    };
  }
  function updateAgreementState(rate) {
    const box = $("agreementState");
    if (!box) return;
    if (rate.pending) {
      box.className = "agreement-state show";
      $("agreementStateTitle").textContent = t("agreementChecking");
      $("agreementStateText").textContent = $("agreementInput").value.trim().toUpperCase();
      $("agreementPriceText").textContent = rate.hasRate ? `USD ${rate.rate20} / ${rate.rate40}` : t("noRateYet");
    } else if (rate.invalid) {
      box.className = "agreement-state show invalid";
      $("agreementStateTitle").textContent = t("invalidAgreement");
      $("agreementStateText").textContent = $("agreementInput").value.trim().toUpperCase();
      $("agreementPriceText").textContent = rate.hasRate ? `USD ${rate.rate20} / ${rate.rate40}` : t("noRateYet");
    } else if (rate.locked) {
      box.className = "agreement-state show";
      $("agreementStateTitle").textContent = t("agreementLocked");
      $("agreementStateText").textContent = `${rate.code} · ${rate.customer}`;
      $("agreementPriceText").textContent = `USD ${rate.rate20} / ${rate.rate40}`;
    } else {
      box.className = "agreement-state is-hidden";
    }
  }

  // Map Rendering & Time-Driven Planned Schedule Simulation
  const LEG_COLORS = ["#087cff", "#16a34a", "#f59e0b"];

  function clearTransientRouteMarkers() {
    state.markers.forEach((m) => map.removeLayer(m));
    state.markers = [];
  }
  function clearPermanentPortMarkers() {
    state.permanentMarkers.forEach((m) => map.removeLayer(m));
    state.permanentMarkers = [];
  }
  function stopSimulation({ clearMarker = true } = {}) {
    state.sim.runToken += 1;
    state.sim.playing = false;
    if (state.sim.rafId) {
      cancelAnimationFrame(state.sim.rafId);
      state.sim.rafId = null;
    }
    if (clearMarker && state.sim.vesselMarker) {
      map.removeLayer(state.sim.vesselMarker);
      state.sim.vesselMarker = null;
      state.sim.timeline = null;
      state.sim.scheduleId = null;
      state.sim.lastRenderState = null;
      updateSimDockUi();
    } else {
      updateSimDockUi();
    }
  }
  function clearMapRoute() {
    stopSimulation({ clearMarker: true });
    clearTransientRouteMarkers();
    state.lineLayers.forEach((l) => map.removeLayer(l));
    state.lineLayers = [];
    state.routePoints = [];
    state.routeSignature = "";
  }
  function drawMultiLegPaths(legSegments) {
    state.lineLayers.forEach((l) => map.removeLayer(l));
    state.lineLayers = [];
    const combinedPoints = [];
    legSegments.forEach((seg, idx) => {
      const pts = seg.points || [];
      if (pts.length < 2) return;
      combinedPoints.push(...pts);
      const color = LEG_COLORS[idx % LEG_COLORS.length];
      const glow = L.polyline(pts, {
        color,
        weight: 12,
        opacity: 0.18,
        lineCap: "round",
        lineJoin: "round",
        interactive: false
      }).addTo(map);
      const line = L.polyline(pts, {
        color,
        weight: 4,
        opacity: 0.96,
        dashArray: idx === 0 ? "10 11" : "6 8",
        lineCap: "round",
        lineJoin: "round",
        className: "route-shadow",
        interactive: false
      }).addTo(map);
      state.lineLayers.push(glow, line);
    });
    state.routePoints = combinedPoints;
  }
  function portIcon(code, role = "transit") {
    const label = portName(code);
    return L.divIcon({
      className: "",
      iconSize: [18, 18],
      iconAnchor: [9, 9],
      html: `<div class="port-marker ${role}" data-port="${escapeHtml(code)}" role="button" tabindex="0" aria-label="${escapeHtml(label)}"><div class="port-marker-core"></div><div class="port-marker-label" data-port="${escapeHtml(code)}">${escapeHtml(label)}</div></div>`
    });
  }
  function addRouteStopMarker(call, role, roleText = "") {
    const p = PORTS[call.portCode];
    if (!p || !p.coordinate_verified) return;
    const resolvedRoleText = roleText || (
      role === "origin" ? (state.lang === "zh" ? "起运港" : "Origin")
        : role === "destination" ? (state.lang === "zh" ? "目的港" : "Destination")
        : role === "transfer-hub" ? (state.lang === "zh" ? "中转港（换船）" : "Transshipment Hub")
        : (state.lang === "zh" ? "途中挂靠港" : "Intermediate Call")
    );
    const actualLine = (call.ata || call.atd)
      ? `<br>ATA: ${escapeHtml(formatDateTimeShort(call.ata))} · ATD: ${escapeHtml(formatDateTimeShort(call.atd))}`
      : "";
    const marker = L.marker([p.latitude, p.longitude], {
      icon: portIcon(call.portCode, role),
      zIndexOffset: role === "destination" ? 560 : role === "transfer-hub" ? 540 : role === "origin" ? 520 : 420
    }).addTo(map);
    marker.bindPopup(`
      <div class="port-popup-box">
        <div class="port-popup-head"><strong>${escapeHtml(portBilingual(call.portCode))}</strong><span class="port-popup-code">#${escapeHtml(call.itemNo)} · ${escapeHtml(call.portCode)}</span></div>
        <div class="port-popup-meta">
          <b>${escapeHtml(resolvedRoleText)}</b><br>
          ${state.lang === "zh" ? "计划" : "Planned"} ETA: ${escapeHtml(formatDateTimeShort(call.eta))}<br>
          ${state.lang === "zh" ? "计划" : "Planned"} ETD: ${escapeHtml(formatDateTimeShort(call.etd))}${actualLine}
        </div>
      </div>
    `);
    state.markers.push(marker);
  }
  function fitRoute(animated = true, force = false) {
    if (!state.routePoints.length) return;
    const bounds = L.latLngBounds(state.routePoints);
    if (!force && map.getBounds().isValid() && map.getBounds().pad(-0.06).contains(bounds)) return;
    const isMobile = window.innerWidth < 840;
    const options = {
      paddingTopLeft: isMobile ? [20, 60] : [490, 95],
      paddingBottomRight: isMobile ? [20, 140] : [440, 100],
      maxZoom: 6.5,
      animate: animated,
      duration: animated ? 0.45 : 0
    };
    if (animated && typeof map.flyToBounds === "function") map.flyToBounds(bounds, options);
    else map.fitBounds(bounds, options);
  }

  function parseMsSafe(iso) {
    if (!iso) return null;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : null;
  }

  function bearingDegrees(lat1, lng1, lat2, lng2) {
    const dLng = lng2 - lng1;
    const dLat = lat2 - lat1;
    if (Math.abs(dLng) < 1e-6 && Math.abs(dLat) < 1e-6) return 90;
    return (Math.atan2(dLng, dLat) * 180) / Math.PI;
  }

  function buildSimulationTimeline(schedule) {
    const legs = Array.isArray(schedule?.legs) ? schedule.legs : [];
    const phases = [];
    let cursorMs = null;

    for (let legIdx = 0; legIdx < legs.length; legIdx += 1) {
      const leg = legs[legIdx];
      const rawCalls = Array.isArray(leg.portCalls) ? leg.portCalls : [];
      const stops = rawCalls
        .map((c) => {
          const p = PORTS[c.portCode];
          if (!p || !p.coordinate_verified) return null;
          const etaMs = parseMsSafe(c.eta) ?? parseMsSafe(c.etd);
          const etdMs = parseMsSafe(c.etd) ?? parseMsSafe(c.eta);
          return {
            ...c,
            lat: p.latitude,
            lng: p.longitude,
            etaMs,
            etdMs
          };
        })
        .filter(Boolean);

      if (!stops.length) continue;

      if (legIdx > 0 && phases.length) {
        const prevPhase = phases[phases.length - 1];
        const prevLeg = legs[legIdx - 1];
        const tsStart = prevPhase.endMs;
        const nextDepart = stops[0].etdMs ?? parseMsSafe(leg.depart) ?? (tsStart + 6 * 3_600_000);
        const tsEnd = Math.max(tsStart + 60_000, nextDepart);
        phases.push({
          kind: "dwell_transfer",
          legIndex: legIdx - 1,
          nextLegIndex: legIdx,
          vessel: prevLeg.vessel,
          voyage: prevLeg.voyage,
          nextVessel: leg.vessel,
          nextVoyage: leg.voyage,
          fromPort: stops[0].portCode,
          toPort: leg.to || stops[stops.length - 1]?.portCode || stops[0].portCode,
          fromEtd: prevLeg.arrive,
          nextEta: stops[0].etd || leg.depart,
          startLat: stops[0].lat,
          startLng: stops[0].lng,
          endLat: stops[0].lat,
          endLng: stops[0].lng,
          bearingDeg: 0,
          waitHours: Math.round(((tsEnd - tsStart) / 3_600_000) * 10) / 10,
          startMs: tsStart,
          endMs: tsEnd
        });
        cursorMs = tsEnd;
      }

      for (let i = 0; i < stops.length - 1; i += 1) {
        const curr = stops[i];
        const next = stops[i + 1];

        // Intermediate port dwell before continuing on the same vessel
        if (i > 0 && curr.etaMs && curr.etdMs && curr.etdMs > curr.etaMs) {
          const dwellStart = Math.max(cursorMs ?? curr.etaMs, curr.etaMs);
          const dwellEnd = Math.max(dwellStart + 60_000, curr.etdMs);
          phases.push({
            kind: "dwell_port",
            legIndex: legIdx,
            vessel: leg.vessel,
            voyage: leg.voyage,
            fromPort: curr.portCode,
            toPort: next.portCode,
            fromEtd: curr.etd,
            nextEta: curr.etd,
            startLat: curr.lat,
            startLng: curr.lng,
            endLat: curr.lat,
            endLng: curr.lng,
            bearingDeg: bearingDegrees(curr.lat, curr.lng, next.lat, next.lng),
            startMs: dwellStart,
            endMs: dwellEnd
          });
          cursorMs = dwellEnd;
        }

        const depMs = Math.max(cursorMs ?? (curr.etdMs ?? Date.now()), curr.etdMs ?? (cursorMs ?? Date.now()));
        const arrMs = Math.max(depMs + 3_600_000, next.etaMs ?? (depMs + 12 * 3_600_000));
        phases.push({
          kind: "move",
          legIndex: legIdx,
          vessel: leg.vessel,
          voyage: leg.voyage,
          fromPort: curr.portCode,
          toPort: next.portCode,
          fromEtd: curr.etd || curr.eta,
          nextEta: next.eta || next.etd,
          startLat: curr.lat,
          startLng: curr.lng,
          endLat: next.lat,
          endLng: next.lng,
          bearingDeg: bearingDegrees(curr.lat, curr.lng, next.lat, next.lng),
          startMs: depMs,
          endMs: arrMs
        });
        cursorMs = arrMs;
      }
    }

    if (!phases.length) return null;
    const startMs = phases[0].startMs;
    const endMs = phases[phases.length - 1].endMs;
    return {
      scheduleId: schedule.id,
      routeLabel: `${portName(schedule.origin)} → ${portName(schedule.destination)}`,
      totalLegs: legs.length,
      startMs,
      endMs: Math.max(startMs + 60_000, endMs),
      phases
    };
  }

  function evaluateSimulationAt(timeline, simTimeMs) {
    if (!timeline || !timeline.phases.length) return null;
    const clamped = Math.min(Math.max(simTimeMs, timeline.startMs), timeline.endMs);
    const totalSpan = Math.max(1, timeline.endMs - timeline.startMs);
    const progress = (clamped - timeline.startMs) / totalSpan;

    let phase = timeline.phases[timeline.phases.length - 1];
    for (const p of timeline.phases) {
      if (clamped >= p.startMs && clamped <= p.endMs) {
        phase = p;
        break;
      }
      if (clamped < p.startMs) {
        phase = p;
        break;
      }
    }

    const arrived = clamped >= timeline.endMs;
    const span = Math.max(1, phase.endMs - phase.startMs);
    const ratio = phase.kind === "move" ? Math.min(1, Math.max(0, (clamped - phase.startMs) / span)) : 0;
    const lat = phase.startLat + (phase.endLat - phase.startLat) * ratio;
    const lng = phase.startLng + (phase.endLng - phase.startLng) * ratio;

    return {
      simTimeMs: clamped,
      progress,
      arrived,
      phase,
      lat,
      lng
    };
  }

  function formatSimClock(ms) {
    if (!Number.isFinite(ms)) return "—";
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:00`;
  }

  function createSimVesselIcon(vessel, voyage, legIndex, bearingDeg, isDwell) {
    const color = LEG_COLORS[legIndex % LEG_COLORS.length];
    const tag = `${vessel || "SITC"} · ${voyage || ""}`.trim();
    return L.divIcon({
      className: "",
      iconSize: [38, 38],
      iconAnchor: [19, 19],
      html: `
        <div class="sim-ship-wrap">
          <div class="sim-ship-tag" style="border:1px solid ${color}">${escapeHtml(tag)}</div>
          <div class="ship-marker" style="background:${isDwell ? "#f59e0b" : color};transform:rotate(${Math.round(bearingDeg)}deg)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 19 20l-7-3.5L5 20 12 2Z"/></svg>
          </div>
        </div>`
    });
  }

  function buildVesselPopupHtml(evalState, schedule) {
    const ph = evalState.phase;
    const zh = state.lang === "zh";
    const stateLabel = evalState.arrived
      ? (zh ? "已抵达目的港（模拟完成）" : "Arrived at Destination")
      : ph.kind === "dwell_transfer"
      ? (zh ? `靠港换船中 (${portName(ph.fromPort)} · 等候 ${ph.waitHours}h)` : `Transferring at ${portName(ph.fromPort)}`)
      : ph.kind === "dwell_port"
      ? (zh ? `途中靠泊作业 (${portName(ph.fromPort)})` : `Berthed at ${portName(ph.fromPort)}`)
      : (zh ? "计划航行中" : "Sailing (Planned)");

    const timingHtml = ph.kind === "dwell_transfer"
      ? `${zh ? "当前中转港" : "T/S Hub"}: ${escapeHtml(portName(ph.fromPort))} (${escapeHtml(ph.fromPort)})<br>
         ${zh ? "换乘下程船名" : "Next Vessel"}: ${escapeHtml(ph.nextVessel)} · ${escapeHtml(ph.nextVoyage)} (${escapeHtml(portName(ph.toPort))})<br>
         ${zh ? "前船抵港 ETA" : "Arrived ETA"}: ${escapeHtml(formatDateTimeShort(ph.fromEtd))}<br>
         ${zh ? "下程开航 ETD" : "Next ETD"}: ${escapeHtml(formatDateTimeShort(ph.nextEta))}<br>`
      : `${zh ? "出发港" : "From"}: ${escapeHtml(portName(ph.fromPort))} (${escapeHtml(ph.fromPort)})<br>
         ${zh ? "下一挂靠" : "Next Stop"}: ${escapeHtml(portName(ph.toPort))} (${escapeHtml(ph.toPort)})<br>
         ${zh ? "计划 ETD" : "Planned ETD"}: ${escapeHtml(formatDateTimeShort(ph.fromEtd))}<br>
         ${zh ? "计划 ETA" : "Planned ETA"}: ${escapeHtml(formatDateTimeShort(ph.nextEta))}<br>`;

    return `
      <div class="port-popup-box">
        <div class="port-popup-head"><strong>${escapeHtml(ph.vessel)} · ${escapeHtml(ph.voyage)}</strong><span class="port-popup-code">${zh ? `第 ${ph.legIndex + 1}/${evalState.totalLegs} 程` : `Leg ${ph.legIndex + 1}/${evalState.totalLegs}`}</span></div>
        <div class="port-popup-meta">
          <b>${escapeHtml(stateLabel)}</b><br>
          ${timingHtml}${zh ? "所属方案" : "Route"}: ${escapeHtml(portName(schedule.origin))} → ${escapeHtml(portName(schedule.destination))} (${schedule.transfers} ${t("transit")})<br>
          <em>${escapeHtml(t("simBanner"))}</em>
        </div>
      </div>`;
  }

  function updateSimDockUi() {
    const dock = $("simDock");
    if (!dock) return;
    const timeline = state.sim.timeline;
    const evalState = state.sim.lastRenderState;
    if (!timeline || !evalState || !mapVisible()) {
      dock.classList.remove("show");
      return;
    }
    dock.classList.add("show");
    const zh = state.lang === "zh";
    const ph = evalState.phase;
    const badge = $("simPhaseBadge");
    const statusEl = $("simStatusText");
    const clockEl = $("simClockText");
    const scrubber = $("simScrubber");
    const playBtn = $("simPlayPauseBtn");
    const detailEl = $("simLegDetailText");

    if (badge) {
      badge.className = "sim-badge";
      if (evalState.arrived) {
        badge.classList.add("arrived");
        badge.textContent = zh ? "已抵达" : "Arrived";
      } else if (ph.kind === "dwell_transfer") {
        badge.classList.add("dwell");
        badge.textContent = zh ? "中转换船" : "T/S Switch";
      } else if (ph.kind === "dwell_port") {
        badge.classList.add("dwell");
        badge.textContent = zh ? "靠港停留" : "In Port";
      } else {
        badge.textContent = zh ? "航行中" : "Sailing";
      }
    }

    if (statusEl) {
      statusEl.textContent = ph.kind === "dwell_transfer"
        ? `${portName(ph.fromPort)} · ${ph.vessel} → ${ph.nextVessel} (${ph.nextVoyage})`
        : `${ph.vessel} ${ph.voyage} · ${portName(ph.fromPort)} → ${portName(ph.toPort)}`;
    }
    if (clockEl) clockEl.textContent = formatSimClock(evalState.simTimeMs);
    if (scrubber) scrubber.value = String(Math.round(evalState.progress * 1000));
    if (playBtn) playBtn.textContent = state.sim.playing ? (zh ? "暂停" : "Pause") : (evalState.arrived ? (zh ? "重播" : "Replay") : (zh ? "播放" : "Play"));
    if (detailEl) {
      detailEl.textContent = `${zh ? "程" : "Leg"} ${ph.legIndex + 1}/${timeline.totalLegs} · ${Math.round(evalState.progress * 100)}%`;
    }
  }

  function renderSimulationFrame(schedule) {
    const timeline = state.sim.timeline;
    if (!timeline || !mapVisible()) return;
    const evalState = evaluateSimulationAt(timeline, state.sim.simTimeMs);
    if (!evalState) return;
    evalState.totalLegs = timeline.totalLegs;
    state.sim.lastRenderState = evalState;

    const ph = evalState.phase;
    const isDwell = ph.kind === "dwell_port" || ph.kind === "dwell_transfer";
    const markerSignature = `${ph.vessel}|${ph.voyage}|${ph.legIndex}|${Math.round(ph.bearingDeg / 10)}|${isDwell ? 1 : 0}`;

    if (!state.sim.vesselMarker) {
      state.sim.vesselMarker = L.marker([evalState.lat, evalState.lng], {
        icon: createSimVesselIcon(ph.vessel, ph.voyage, ph.legIndex, ph.bearingDeg, isDwell),
        zIndexOffset: 900
      }).addTo(map);
      state.sim.vesselMarker._sig = markerSignature;
      state.sim.vesselMarker.on("click", () => {
        if (state.sim.lastRenderState && state.selectedSchedule) {
          state.sim.vesselMarker.bindPopup(buildVesselPopupHtml(state.sim.lastRenderState, state.selectedSchedule), { maxWidth: 320 }).openPopup();
        }
      });
    } else {
      state.sim.vesselMarker.setLatLng([evalState.lat, evalState.lng]);
      if (state.sim.vesselMarker._sig !== markerSignature) {
        state.sim.vesselMarker.setIcon(createSimVesselIcon(ph.vessel, ph.voyage, ph.legIndex, ph.bearingDeg, isDwell));
        state.sim.vesselMarker._sig = markerSignature;
      }
      if (state.sim.vesselMarker.isPopupOpen() && state.selectedSchedule) {
        state.sim.vesselMarker.setPopupContent(buildVesselPopupHtml(evalState, state.selectedSchedule));
      }
    }

    updateSimDockUi();
  }

  function startSimulationLoop(schedule) {
    const token = ++state.sim.runToken;
    state.sim.playing = true;
    state.sim.lastFrameAt = performance.now();
    updateSimDockUi();

    const step = (now) => {
      if (token !== state.sim.runToken || !state.sim.playing) return;
      const dtSec = Math.min(0.1, Math.max(0, (now - state.sim.lastFrameAt) / 1000));
      state.sim.lastFrameAt = now;
      const simAdvanceMs = dtSec * state.sim.speedHoursPerSec * 3_600_000;
      state.sim.simTimeMs += simAdvanceMs;

      if (state.sim.timeline && state.sim.simTimeMs >= state.sim.timeline.endMs) {
        state.sim.simTimeMs = state.sim.timeline.endMs;
        state.sim.playing = false;
        renderSimulationFrame(schedule);
        return;
      }
      renderSimulationFrame(schedule);
      state.sim.rafId = requestAnimationFrame(step);
    };

    state.sim.rafId = requestAnimationFrame(step);
  }

  function initAndPlaySimulation(schedule, { autoPlay = true } = {}) {
    stopSimulation({ clearMarker: true });
    if (!schedule || !mapVisible()) return;
    const timeline = buildSimulationTimeline(schedule);
    if (!timeline) return;
    state.sim.timeline = timeline;
    state.sim.scheduleId = schedule.id;
    state.sim.simTimeMs = timeline.startMs;
    renderSimulationFrame(schedule);
    if (autoPlay) startSimulationLoop(schedule);
  }

  function seekSimulationRatio(ratio) {
    const timeline = state.sim.timeline;
    if (!timeline) return;
    const r = Math.min(1, Math.max(0, Number(ratio) || 0));
    state.sim.simTimeMs = timeline.startMs + (timeline.endMs - timeline.startMs) * r;
    if (state.selectedSchedule) renderSimulationFrame(state.selectedSchedule);
  }

  function portColor(code) {
    const orig = $("originSelect")?.value;
    const dest = $("destinationSelect")?.value;
    if (code === orig) return "#0a84ff";
    if (code === dest) return "#ff9f0a";
    const p = PORTS[code];
    if (p?.region === "SEA") return "#34c759";
    if (p?.region === "CN") return "#3aa2ff";
    if (p?.region === "JP") return "#5856d6";
    if (p?.region === "KR") return "#af52de";
    return "#34c759";
  }

  function tooltipDirection(code) {
    if (code === "JPTYO" || code === "CNQZH" || code === "KRINC") return "top";
    if (code === "JPNGO" || code === "CNSHA" || code === "CNSHK") return "left";
    if (code === "JPSMZ" || code === "JPSDJ" || code === "PHMNS") return "right";
    return "bottom";
  }

  function renderAllPortMarkers() {
    clearPermanentPortMarkers();
    if (!mapVisible()) return;
    const orig = $("originSelect")?.value;
    const dest = $("destinationSelect")?.value;

    MAP_PORT_KEYS.forEach((code) => {
      const p = PORTS[code];
      if (!p || !p.coordinate_verified) return;
      const isActive = code === orig || code === dest;
      const marker = L.circleMarker([p.latitude, p.longitude], {
        radius: isActive ? 9 : 7,
        color: "#ffffff",
        weight: isActive ? 4 : 3,
        fillColor: portColor(code),
        fillOpacity: 1,
        opacity: 1,
        className: "port-hit-area",
        bubblingMouseEvents: false
      }).addTo(map);

      // Show permanent tooltips for major regional hubs and selected origin/destination to keep map uncluttered
      const showPermanent = isActive || [
        "MYKCH", "MYPKG", "MYWSP", "SGSIN", "THLCH", "VNSGN", "VNHPH", "IDJKT", "IDBAT", "PHMNS",
        "CNSHK", "CNNSA", "CNSHA", "CNNGB", "CNTAO", "CNXMN", "CNTXG", "JPTYO", "JPOSA", "KRPUS"
      ].includes(code);

      marker.bindTooltip(`${portName(code)} · ${code}`, {
        permanent: showPermanent,
        interactive: true,
        direction: tooltipDirection(code),
        offset: [0, 8],
        className: `port-click-tooltip ${isActive ? "available" : ""}`,
        opacity: isActive ? 1 : 0.88
      });

      const onSelectPort = (event) => {
        if (event && event.originalEvent) L.DomEvent.stop(event.originalEvent);
        openPortInspectorPopup(code, marker);
      };
      const tagTooltip = () => {
        const el = marker.getTooltip()?.getElement();
        if (!el) return;
        el.dataset.port = code;
        el.setAttribute("role", "button");
        el.setAttribute("tabindex", "0");
      };
      marker.on("click", onSelectPort);
      marker.on("tooltipopen", tagTooltip);
      if (showPermanent) {
        marker.openTooltip();
        requestAnimationFrame(tagTooltip);
      }
      state.permanentMarkers.push(marker);
    });
  }

  async function openPortInspectorPopup(portCode, marker) {
    const p = portRecord(portCode);
    state.selectedPortPopupCode = portCode;
    const loadingHtml = `
      <div class="port-popup-box">
        <div class="port-popup-head"><strong>${escapeHtml(portBilingual(portCode))}</strong><span class="port-popup-code">${escapeHtml(portCode)}</span></div>
        <div class="port-popup-meta">${escapeHtml(p.country_code)} · ${escapeHtml(p.subregion || p.region)} · ${state.lang === "zh" ? "正在读取真实靠泊航次…" : "Loading live calls…"}</div>
      </div>
    `;
    marker.bindPopup(loadingHtml, { maxWidth: 340 }).openPopup();

    try {
      const resp = await fetch(`./api/sitc/ports/${encodeURIComponent(portCode)}`, { cache: "no-store" });
      const data = await resp.json();
      const calls = Array.isArray(data.calls) ? data.calls : [];
      const callsHtml = calls.slice(0, 10).map((c) => `
        <div class="port-popup-call" data-popup-voyage="${escapeHtml(c.voyage_id)}">
          <b>${escapeHtml(c.vessel_name)} · ${escapeHtml(c.voyage_number)} (#${escapeHtml(c.item_no)})</b>
          <span>ETA: ${escapeHtml(formatDateTimeShort(c.eta))} · ETD: ${escapeHtml(formatDateTimeShort(c.etd))}</span>
          <span>${state.lang === "zh" ? "下一港" : "Next"}: ${escapeHtml(c.next_port ? `${portName(c.next_port.portCode)} (${c.next_port.portCode})` : "— (终点)")}</span>
          <span>${escapeHtml(state.lang === "zh" ? "点击查看计划航次挂靠顺序" : "Click to inspect planned rotation")}</span>
        </div>
      `).join("") || `<div class="port-popup-meta">${state.lang === "zh" ? "当前同步窗口暂无航次" : "No voyages in current window"}</div>`;

      marker.setPopupContent(`
        <div class="port-popup-box">
          <div class="port-popup-head"><strong>${escapeHtml(portBilingual(portCode))}</strong><span class="port-popup-code">${escapeHtml(portCode)}</span></div>
          <div class="port-popup-meta">
            ${escapeHtml(p.country_code)} · ${escapeHtml(p.subregion || p.region)}<br>
            ${state.lang === "zh" ? "坐标来源" : "Coord"}: ${escapeHtml(p.coordinate_source || "Verified")} (${p.latitude?.toFixed(3)}, ${p.longitude?.toFixed(3)})<br>
            ${state.lang === "zh" ? `计划靠泊航次：${calls.length} 条` : `Planned calls: ${calls.length}`}
          </div>
          <div class="port-popup-actions">
            <button type="button" class="port-popup-btn" data-set-origin="${escapeHtml(portCode)}">${state.lang === "zh" ? "设为起运港" : "Set Origin"}</button>
            <button type="button" class="port-popup-btn primary" data-set-dest="${escapeHtml(portCode)}">${state.lang === "zh" ? "设为目的港" : "Set Destination"}</button>
          </div>
          <div class="port-popup-calls">${callsHtml}</div>
        </div>
      `);
    } catch (err) {
      marker.setPopupContent(`<div class="port-popup-box"><strong>${escapeHtml(portCode)}</strong><div class="port-popup-meta">${escapeHtml(err.message)}</div></div>`);
    }
  }

  function drawVoyageOnMap(voyage) {
    if (!voyage || !Array.isArray(voyage.port_calls)) return;
    const calls = voyage.port_calls.filter((c) => PORTS[c.portCode]?.coordinate_verified);
    if (!calls.length) {
      showToast(state.lang === "zh" ? "该航次港口坐标未核验" : "Voyage ports lack verified coordinates");
      return;
    }
    if (!mapVisible()) return;
    clearMapRoute();
    const points = calls.map((c) => [PORTS[c.portCode].latitude, PORTS[c.portCode].longitude]);
    drawMultiLegPaths([{ points }]);
    calls.forEach((c, idx) => {
      const role = idx === 0 ? "origin" : idx === calls.length - 1 ? "destination" : "transit";
      addRouteStopMarker(c, role);
    });
    state.routeSignature = `voyage:${voyage.voyage_id}`;
    renderRotationWidget(calls, `${voyage.vessel_name} ${voyage.voyage_number}`);
    fitRoute(true, true);
    renderFloatingVoyage(voyage);
    $("floatingCard").classList.add("show");
    setStatus(`${voyage.vessel_name} ${voyage.voyage_number} · ${calls.map((c) => c.portCode).join(" → ")}`, "ok");
  }

  function drawScheduleRoute(schedule, { fit = true, force = false } = {}) {
    const signature = `schedule:${schedule.id}`;
    if (!mapVisible()) {
      clearMapRoute();
      state.routeSignature = signature;
      return;
    }
    if (!force && state.routeSignature === signature && state.lineLayers.length) {
      if (fit) fitRoute(false);
      return;
    }
    clearMapRoute();

    const transferHubs = new Set(schedule.transshipment_ports || (schedule.via ? [schedule.via] : []));
    const legSegments = [];
    const displayCalls = [];
    const seenStopMarkers = new Set();

    (schedule.legs || []).forEach((leg, legIndex) => {
      const legCalls = Array.isArray(leg.portCalls) && leg.portCalls.length ? leg.portCalls : [];
      const legPoints = [];
      legCalls.forEach((c, idx) => {
        const p = PORTS[c.portCode];
        if (p && p.coordinate_verified) {
          legPoints.push([p.latitude, p.longitude]);
          const isOrig = legIndex === 0 && idx === 0;
          const isDest = legIndex === schedule.legs.length - 1 && idx === legCalls.length - 1;
          const isTransferHub = !isOrig && !isDest && ((idx === legCalls.length - 1 && legIndex < schedule.legs.length - 1) || (idx === 0 && legIndex > 0) || transferHubs.has(c.portCode));
          const role = isOrig ? "origin" : isDest ? "destination" : isTransferHub ? "transfer-hub" : "transit";
          const markerKey = `${c.portCode}|${role}`;
          if (!seenStopMarkers.has(markerKey)) {
            seenStopMarkers.add(markerKey);
            const hubOrder = (schedule.transshipment_ports || []).indexOf(c.portCode);
            const roleText = isOrig
              ? (state.lang === "zh" ? "起运港" : "Origin")
              : isDest
              ? (state.lang === "zh" ? "目的港" : "Destination")
              : isTransferHub
              ? (state.lang === "zh" ? `第 ${hubOrder >= 0 ? hubOrder + 1 : 1} 次中转港（换船）` : `Transshipment Hub #${hubOrder >= 0 ? hubOrder + 1 : 1}`)
              : (state.lang === "zh" ? "途中挂靠港" : "Intermediate Call");
            addRouteStopMarker(c, role, roleText);
          }
        }
        if (!(displayCalls.length && displayCalls[displayCalls.length - 1].portCode === c.portCode)) {
          displayCalls.push(c);
        }
      });
      if (legPoints.length >= 2) legSegments.push({ points: legPoints, leg });
    });

    const totalPts = legSegments.reduce((n, s) => n + s.points.length, 0);
    if (totalPts >= 2) {
      drawMultiLegPaths(legSegments);
      state.routeSignature = signature;
      if (fit) fitRoute(true, true);
      initAndPlaySimulation(schedule, { autoPlay: true });
    }
    const firstLeg = schedule.legs?.[0];
    renderRotationWidget(displayCalls, firstLeg ? `${firstLeg.vessel} ${firstLeg.voyage}` : "SITC");
  }

  function renderRotationWidget(calls = null, badgeText = "V21") {
    const linksBox = $("cvmRouteLinks");
    const badgeEl = $("voyageRotationBadge");
    if (!linksBox) return;

    let rotation = calls;
    let labelBadge = badgeText;
    if (!rotation) {
      const sampleVoyage = VOYAGES.find((v) => v.port_calls?.length >= 3 && v.port_calls.some((c) => c.portCode === $("originSelect")?.value)) || VOYAGES.find((v) => v.port_calls?.length >= 3);
      rotation = sampleVoyage ? sampleVoyage.port_calls : [];
      if (sampleVoyage) labelBadge = `${sampleVoyage.vessel_name} ${sampleVoyage.voyage_number}`;
    }

    if (badgeEl) badgeEl.textContent = labelBadge || "V21";

    if (!rotation || !rotation.length) {
      linksBox.innerHTML = `<span>${escapeHtml(state.lang === "zh" ? "同步航次后自动展示真实港口挂靠顺序" : "Port rotation appears after live sync")}</span>`;
      return;
    }

    linksBox.innerHTML = rotation.map((c, idx) => {
      const active = state.selectedRotationStopIndex === idx;
      const btn = `<button type="button" class="cvm-route-port-link ${active ? "active" : ""}" data-rot-idx="${idx}" data-rot-port="${escapeHtml(c.portCode)}" title="ETA ${escapeHtml(formatDateTimeShort(c.eta))} / ETD ${escapeHtml(formatDateTimeShort(c.etd))}"><span>#${escapeHtml(c.itemNo)} ${escapeHtml(portName(c.portCode))}</span></button>`;
      return idx < rotation.length - 1 ? `${btn}<span class="cvm-route-arrow" aria-hidden="true">→</span>` : btn;
    }).join("");
  }

  function computePlannedLegNeighbors(schedule) {
    const leg = schedule?.legs?.[0];
    const calls = leg?.fullRotation || leg?.portCalls || [];
    if (!calls.length) return { prev: "—", next: "—" };
    const nowMs = Date.now();
    const upcomingIdx = calls.findIndex((c) => {
      const ts = Date.parse(c.etd || c.eta || "");
      return Number.isFinite(ts) && ts >= nowMs;
    });
    if (upcomingIdx < 0) {
      const last = calls[calls.length - 1];
      return { prev: `${portName(last.portCode)} (${last.portCode})`, next: state.lang === "zh" ? "航次已过计划ETA" : "Past planned ETA" };
    }
    const prevCall = upcomingIdx > 0 ? calls[upcomingIdx - 1] : null;
    const nextCall = calls[upcomingIdx];
    return {
      prev: prevCall ? `${portName(prevCall.portCode)} (${prevCall.portCode})` : (state.lang === "zh" ? "始发港" : "Origin call"),
      next: `${portName(nextCall.portCode)} (${nextCall.portCode}) · ${formatDateTimeShort(nextCall.eta || nextCall.etd)}`
    };
  }

  function renderVesselDynamicsGrid({ vesselName, voyageNo, carrierName, prevPort, nextPort, totalHours, totalWaitHours }) {
    const grid = $("floatVesselDynamicsGrid");
    if (!grid) return;
    const vesselObj = VESSELS.find((v) => v.vessel_name.toUpperCase() === String(vesselName || "").toUpperCase());
    const imoText = vesselObj?.imo_number || (state.lang === "zh" ? "未提供" : "N/A");
    const zh = state.lang === "zh";
    grid.innerHTML = `
      <div><small>${zh ? "船名 / IMO" : "Vessel / IMO"}</small><b>${escapeHtml(vesselName || "—")} · ${escapeHtml(imoText)}</b></div>
      <div><small>${zh ? "航次 / 承运人" : "Voyage / Carrier"}</small><b>${escapeHtml(voyageNo || "—")} · ${escapeHtml(carrierName || "SITC")}</b></div>
      <div><small>${zh ? "上一港 (计划)" : "Prev Stop (Planned)"}</small><b>${escapeHtml(prevPort)}</b></div>
      <div><small>${zh ? "下一港 (计划)" : "Next Stop (Planned)"}</small><b>${escapeHtml(nextPort)}</b></div>
      <div><small>${zh ? "预计总航程 / 等待" : "Transit / T/S Wait"}</small><b>${totalHours ? `${totalHours}h` : "—"} · ${totalWaitHours ? `${zh ? "等" : "wait"} ${totalWaitHours}h` : (zh ? "直达无换船" : "Direct")}</b></div>
      <div><small>${zh ? "数据来源与更新时间" : "Source & Synced"}</small><b>SITC V21 · ${escapeHtml(formatSyncTimestamp(state.syncMeta.fetched_at))}</b></div>
    `;
  }

  function renderFloatingVoyage(voyage) {
    const calls = voyage.port_calls || [];
    const first = calls[0] || {};
    const last = calls[calls.length - 1] || {};
    $("floatKicker").textContent = `★ ${state.lang === "zh" ? "真实航次挂靠" : "Live SITC Voyage"}`;
    $("floatTitle").textContent = `${portName(first.portCode)} → ${portName(last.portCode)}`;
    $("floatSub").textContent = `${voyage.vessel_name} ${voyage.voyage_number} · ${calls.length} ${state.lang === "zh" ? "个挂靠港" : "port calls"}`;
    $("floatRate20").textContent = t("noRateYet");
    $("floatRate40").textContent = t("noRateYet");
    $("floatPriceNote").textContent = t("ratePendingNote");
    $("floatVessel").textContent = `${voyage.vessel_name} ${voyage.voyage_number}`;
    $("floatRouteText").textContent = `${calls.map((c) => `${portName(c.portCode)}(#${c.itemNo})`).join(" → ")} · ETD ${formatDateTimeShort(voyage.etd)} · ETA ${formatDateTimeShort(voyage.eta)}`;
    const neighbors = computePlannedLegNeighbors({ legs: [{ fullRotation: calls }] });
    renderVesselDynamicsGrid({
      vesselName: voyage.vessel_name,
      voyageNo: voyage.voyage_number,
      carrierName: voyage.carrier_name,
      prevPort: neighbors.prev,
      nextPort: neighbors.next
    });
  }

  function renderFloatingSchedule(schedule) {
    const rate = selectedRate(schedule.destination, schedule.etd);
    const legPorts = [schedule.origin, ...(schedule.legs || []).map((l) => l.to)];
    const intermediate = legPorts.slice(1, -1);
    $("floatKicker").textContent = rate.locked ? `★ ${t("agreementLocked")} · ${rate.code}` : `★ ${t("baseRate")}`;
    $("floatTitle").textContent = `${portName(schedule.origin)} → ${portName(schedule.destination)}`;
    $("floatSub").textContent = intermediate.length
      ? `${state.lang === "zh" ? "经" : "Via"} ${intermediate.map(portName).join(" · ")} · ${schedule.transfers} ${t("transit")}`
      : `${t("direct")} · ${schedule.transfers} ${t("transit")}`;
    $("floatRate20").textContent = rate.hasRate ? `USD ${rate.rate20}` : t("noRateYet");
    $("floatRate40").textContent = rate.hasRate ? `USD ${rate.rate40}` : t("noRateYet");
    $("floatPriceNote").textContent = rate.hasRate ? `${rate.includes || ""} · FT ${rate.ft || ""}` : t("ratePendingNote");
    $("floatVessel").textContent = (schedule.legs || []).map((l) => `${l.vessel} ${l.voyage}`).join(" → ");
    $("floatRouteText").textContent = `${legPorts.map(portName).join(" → ")} · ETD ${formatDateTimeShort(schedule.etd)} · ETA ${formatDateTimeShort(schedule.eta)}`;

    const firstLeg = schedule.legs?.[0] || {};
    const neighbors = computePlannedLegNeighbors(schedule);
    renderVesselDynamicsGrid({
      vesselName: firstLeg.vessel,
      voyageNo: firstLeg.voyage,
      carrierName: schedule.carrier_name || "SITC",
      prevPort: neighbors.prev,
      nextPort: neighbors.next,
      totalHours: schedule.total_transit_hours,
      totalWaitHours: schedule.total_wait_hours
    });
  }

  function findSchedule(id) {
    return state.schedulesList.find((s) => s.id === id) || null;
  }

  function updateSelectedScheduleCard(id) {
    document.querySelectorAll(".schedule-card").forEach((card) => {
      const selected = card.dataset.id === id;
      card.classList.toggle("active", selected);
      card.classList.toggle("open", selected);
    });
  }

  function selectSchedule(id, showCard = true, { fit = true } = {}) {
    const schedule = findSchedule(id);
    if (!schedule) return;
    const changed = state.selectedSchedule?.id !== schedule.id;
    state.selectedSchedule = schedule;
    setBookingButtonState();
    setStatus(t("searching"), "ok");
    if (changed) drawScheduleRoute(schedule, { fit });
    else if (fit) fitRoute(false);
    updateSelectedScheduleCard(schedule.id);
    renderFloatingSchedule(schedule);
    if (showCard) $("floatingCard").classList.add("show");
    setStatus(`${portName(schedule.origin)} → ${portName(schedule.destination)} · ${t("routeShown")}`, state.syncMeta.is_stale ? "warn" : "ok");
  }

  function renderScheduleFilterBar() {
    const bar = $("scheduleFilterBar");
    if (!bar) return;
    const all = state.schedulesList || [];
    if (!all.length) {
      bar.innerHTML = "";
      return;
    }
    const c0 = all.filter((s) => s.transfers === 0).length;
    const c1 = all.filter((s) => s.transfers === 1).length;
    const c2 = all.filter((s) => s.transfers === 2).length;
    const zh = state.lang === "zh";
    const tabs = [
      { key: "all", label: `${zh ? "全部" : "All"} (${all.length})` },
      { key: "0", label: `${zh ? "直达" : "Direct"} (${c0})` },
      { key: "1", label: `${zh ? "1次中转" : "1 T/S"} (${c1})` },
      { key: "2", label: `${zh ? "2次中转" : "2 T/S"} (${c2})` }
    ];
    const ruleText = state.routingRules?.note || "";
    bar.innerHTML = `${tabs.map((tab) =>
      `<button type="button" class="schedule-filter-pill ${state.scheduleFilter === tab.key ? "active" : ""}" data-schedule-filter="${tab.key}">${escapeHtml(tab.label)}</button>`
    ).join("")}${ruleText ? `<div class="routing-rule-note">${escapeHtml(ruleText)}</div>` : ""}`;
  }

  function filteredSchedulesList() {
    if (state.scheduleFilter === "all") return state.schedulesList;
    const target = Number(state.scheduleFilter);
    return (state.schedulesList || []).filter((s) => s.transfers === target);
  }

  function renderSchedules() {
    const destination = $("destinationSelect")?.value || "";
    const allList = state.schedulesList;
    const list = filteredSchedulesList();
    const rate = destination ? selectedRate(destination) : { hasRate: false };
    $("scheduleCount").textContent = `${list.length} ${t("options")}`;
    updateAgreementState(rate);
    renderScheduleFilterBar();

    if (!Object.keys(PORTS).length) {
      $("scheduleList").innerHTML = `
        <div class="empty-schedule-card">
          <strong>${escapeHtml(t("apiUnavailableTitle"))}</strong>
          <p>${escapeHtml(state.syncMeta.last_error || t("apiUnavailableHint"))}</p>
        </div>`;
      return;
    }

    if (!allList.length) {
      $("scheduleList").innerHTML = `
        <div class="empty-schedule-card">
          <strong>${escapeHtml(portName($("originSelect").value))} → ${escapeHtml(portName(destination))} · ${escapeHtml(t("noScheduleData"))}</strong>
          <p>${escapeHtml(t("noScheduleAfterDateHint"))}</p>
        </div>`;
      return;
    }

    if (!list.length) {
      $("scheduleList").innerHTML = `
        <div class="empty-schedule-card">
          <strong>${escapeHtml(state.lang === "zh" ? "该中转层级暂无可用方案，请切换“全部”查看" : "No options in this transfer tier")}</strong>
        </div>`;
      return;
    }

    const zh = state.lang === "zh";
    $("scheduleList").innerHTML = list.map((s) => {
      const stopsHtml = (s.legs || []).map((leg, legIdx) => {
        const calls = leg.portCalls || [];
        const handoffNotice = (legIdx > 0 && Number.isFinite(leg.waitBeforeHours))
          ? `<div class="leg-box"><div><b>${escapeHtml(zh ? `在 ${portName(leg.from)} 换船中转` : `Transshipment at ${portName(leg.from)}`)}</b><small>${escapeHtml(zh ? `衔接等待 ${leg.waitBeforeHours} 小时 · 系统估算` : `Wait ${leg.waitBeforeHours}h`)}</small></div><div class="leg-service"><small>${escapeHtml(zh ? "换乘二程/三程" : "Next Vessel")}</small><b>${escapeHtml(leg.vessel)} ${escapeHtml(leg.voyage)}</b></div></div>`
          : "";
        return `${handoffNotice}${calls.map((c, idx) => {
          const isFirst = legIdx === 0 && idx === 0;
          const isLast = legIdx === s.legs.length - 1 && idx === calls.length - 1;
          const isTransferStop = !isFirst && !isLast && (idx === calls.length - 1 || idx === 0);
          const role = isFirst ? "origin" : isLast ? "destination" : "transit";
          const showLegBox = idx < calls.length - 1;
          const actualLine = (c.ata || c.atd)
            ? `<p>${escapeHtml(`ATA ${formatDateTimeShort(c.ata)} · ATD ${formatDateTimeShort(c.atd)}`)}</p>`
            : `<p>${escapeHtml(isTransferStop ? (zh ? "中转挂靠点（计划 ETA/ETD）" : "Transshipment stop") : (zh ? "计划挂靠（SITC V21）" : "Planned call"))}</p>`;
          return `
            <div class="timeline-stop ${role}">
              <time>#${escapeHtml(c.itemNo)} · ETA ${escapeHtml(formatDateTimeShort(c.eta))} / ETD ${escapeHtml(formatDateTimeShort(c.etd))}</time>
              <strong>${escapeHtml(portName(c.portCode))} · ${escapeHtml(c.portCode)}</strong>
              ${actualLine}
              ${showLegBox ? `<div class="leg-box"><div><b>${escapeHtml(leg.vessel)} ${escapeHtml(leg.voyage)}</b><small>${escapeHtml(leg.carrier_name || s.carrier_name || "SITC")}</small></div><div class="leg-service"><small>${zh ? "挂靠段" : "Segment"}</small><b>#${escapeHtml(c.itemNo)} → #${escapeHtml(calls[idx + 1].itemNo)}</b></div></div>` : ""}
            </div>`;
        }).join("")}`;
      }).join("");

      const vesselsTag = (s.legs || []).map((l) => `${l.vessel} ${l.voyage}`).join(" → ");
      const hubs = s.transshipment_ports || (s.via ? [s.via] : []);
      const viaTag = s.transfers > 0 && hubs.length
        ? ` · ${zh ? "经" : "Via"} ${hubs.map(portName).join(" → ")}`
        : ` · ${t("direct")}`;
      const waitTag = s.total_wait_hours > 0
        ? ` · ${zh ? `等待 ${s.total_wait_hours}h` : `Wait ${s.total_wait_hours}h`}`
        : "";
      const hoursLabel = s.total_transit_hours ? `${s.total_transit_hours}h` : "";
      const transferClass = `transfer-${Math.min(2, s.transfers || 0)}`;
      const transferBadge = s.transfers === 0 ? t("direct") : `${s.transfers} ${t("transit")}`;

      return `
        <article class="schedule-card ${state.selectedSchedule?.id === s.id ? "active open" : ""}" data-id="${escapeHtml(s.id)}">
          <div class="schedule-top">
            <div class="port-block"><small>${escapeHtml(portName(s.origin))}</small><strong>${escapeHtml(formatDateShort(s.etd))}</strong></div>
            <div class="mini-ship"><svg viewBox="0 0 48 48"><path d="M7 29h34l-6 9H13l-6-9Z"/><path d="M15 15h7v12h-7zM24 9h7v18h-7zM33 17h5v10h-5z"/></svg></div>
            <div class="port-block"><small>${escapeHtml(portName(s.destination))}</small><strong>${escapeHtml(formatDateShort(s.eta))}</strong></div>
            <div class="duration"><strong>${s.days ?? "—"} ${zh ? "天" : "d"}</strong><small>${escapeHtml(transferBadge)}${hoursLabel ? ` · ${hoursLabel}` : ""}</small></div>
          </div>
          <div class="schedule-meta">
            <span class="tag ${transferClass}">${escapeHtml(transferBadge)}${escapeHtml(waitTag)}</span>
            <span class="tag route-tag">${escapeHtml(vesselsTag)}${escapeHtml(viaTag)}</span>
          </div>
          <div class="schedule-card-footer-tools">
            <button type="button" class="schedule-map-btn" data-sim-schedule="${escapeHtml(s.id)}">🗺️ ${escapeHtml(zh ? "地图模拟航线" : "Simulate on Map")}</button>
          </div>
          <div class="route-detail"><div class="timeline">${stopsHtml}</div></div>
        </article>`;
    }).join("");

    document.querySelectorAll(".schedule-card").forEach((card) => {
      card.addEventListener("click", () => selectSchedule(card.dataset.id, true));
      const simBtn = card.querySelector("[data-sim-schedule]");
      simBtn?.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = simBtn.dataset.simSchedule;
        selectSchedule(id, !desktopMapEnabled() ? false : true, { fit: true });
        if (!desktopMapEnabled()) {
          window.dispatchEvent(new CustomEvent("sitc:open-mobile-map"));
        } else {
          const sched = findSchedule(id);
          if (sched) initAndPlaySimulation(sched, { autoPlay: true });
        }
      });

      const schedule = findSchedule(card.dataset.id);
      if (!schedule) return;
      const scheduleRate = selectedRate(schedule.destination, schedule.etd);
      const pricing = document.createElement("div");
      pricing.className = "schedule-rate-summary";
      pricing.innerHTML = scheduleRate.hasRate
        ? `<div class="schedule-rate-of"><strong>OF：USD${Number(scheduleRate.rate20)}/${Number(scheduleRate.rate40)}</strong><em>20GP/40HC</em></div>`
        : `<div class="schedule-rate-of"><strong>${escapeHtml(t("noRateYet"))}</strong><em>P2/P3</em></div>`;
      const actions = document.createElement("div");
      actions.className = "schedule-card-actions";
      const quote = document.createElement("button");
      quote.type = "button";
      quote.className = "schedule-quote-button";
      quote.textContent = t("copyQuote");
      quote.addEventListener("click", async (e) => { e.stopPropagation(); selectSchedule(schedule.id, false, { fit: false }); await copyQuote(); });
      const book = document.createElement("button");
      book.type = "button";
      book.className = "schedule-book-button";
      book.textContent = t("bookNow");
      book.addEventListener("click", async (e) => {
        e.stopPropagation();
        selectSchedule(schedule.id, false, { fit: false });
        await new Promise(requestAnimationFrame);
        await openBookingDrawer();
      });
      actions.append(quote, book);
      card.append(pricing, actions);
    });
  }

  async function searchSchedules() {
    const seq = ++state.scheduleSearchSequence;
    await resolveAgreementCode();
    if (seq !== state.scheduleSearchSequence) return;

    const origin = $("originSelect")?.value || "";
    const destination = $("destinationSelect")?.value || "";
    const date = $("departureDate")?.value || "";

    if (!origin || !destination || origin === destination) {
      state.schedulesList = [];
      state.selectedSchedule = null;
      state.routingRules = null;
      setBookingButtonState();
      renderSchedules();
      clearMapRoute();
      renderAllPortMarkers();
      $("floatingCard").classList.remove("show");
      return;
    }

    try {
      const qs = new URLSearchParams({ origin, destination, date, maxTransfers: "2" });
      const resp = await fetch(`./api/sitc/schedules?${qs.toString()}`, { cache: "no-store" });
      if (seq !== state.scheduleSearchSequence) return;
      if (!resp.ok) {
        state.schedulesList = [];
        state.selectedSchedule = null;
        state.routingRules = null;
        renderSchedules();
        clearMapRoute();
        return;
      }
      const data = await resp.json();
      state.syncMeta = data.meta || state.syncMeta;
      state.routingRules = data.routing_rules || null;
      state.scheduleFilter = "all";
      updateSyncStatusUi();

      const transList = Array.isArray(data.transshipment)
        ? data.transshipment
        : [...(data.transshipment1 || []), ...(data.transshipment2 || [])];
      state.schedulesList = [...(data.direct || []), ...transList];
      renderAllPortMarkers();
      renderSchedules();

      if (state.schedulesList.length) {
        selectSchedule(state.schedulesList[0].id, true, { fit: true });
      } else {
        state.selectedSchedule = null;
        setBookingButtonState();
        clearMapRoute();
        $("floatingCard").classList.remove("show");
        setStatus(`${portName(origin)} → ${portName(destination)} · ${t("noScheduleData")}`, "warn");
      }
    } catch (err) {
      console.error("[sitc-live] Schedule query failed:", err);
      state.schedulesList = [];
      renderSchedules();
      setStatus(err.message, "error");
    }
  }

  // Copy & Excel Exports (using real SITC schedule data; zero fake closing dates or tariff demo data)
  function quoteText() {
    const schedule = state.selectedSchedule;
    if (!schedule) return "";
    const rate = selectedRate(schedule.destination, schedule.etd);
    const legLines = (schedule.legs || []).map((leg, i) =>
      `Leg ${i + 1}: ${leg.vessel} ${leg.voyage} (${portName(leg.from)} ${leg.from} → ${portName(leg.to)} ${leg.to}) | ETD ${formatDateTimeShort(leg.depart)} | ETA ${formatDateTimeShort(leg.arrive)}`
    ).join("\n");
    return `SITC JIAXIANG (Source: SITC iLog V21 · ${formatSyncTimestamp(state.syncMeta.fetched_at)})
${portName(schedule.origin)} (${schedule.origin}) → ${portName(schedule.destination)} (${schedule.destination})
${legLines}
ETD: ${formatDateTimeShort(schedule.etd)}
ETA: ${formatDateTimeShort(schedule.eta)}
Transit: ${schedule.days ?? "—"} days | Transshipments: ${schedule.transfers}
OF 20GP/40HC: ${rate.hasRate ? `USD ${rate.rate20} / ${rate.rate40}` : t("noRateYet")}`;
  }
  async function copyQuote() {
    const text = quoteText();
    if (!text) return;
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    showToast(t("copied"));
  }

  function excelXmlEscape(value) {
    return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[ch]));
  }
  function excelCell(value, type = "String", style = "Data") {
    return `<Cell ss:StyleID="${style}"><Data ss:Type="${type}">${excelXmlEscape(value ?? "")}</Data></Cell>`;
  }

  function exportScheduleExcel() {
    if (!VOYAGES.length) {
      showToast(t("apiUnavailableTitle"));
      return;
    }
    const rowsXml = VOYAGES.flatMap((v) =>
      (v.port_calls || []).map((c) => `<Row>
        ${excelCell(v.vessel_name)}
        ${excelCell(v.voyage_number)}
        ${excelCell(v.carrier_name || "SITC")}
        ${excelCell(c.itemNo, "Number")}
        ${excelCell(c.portCode)}
        ${excelCell(portBilingual(c.portCode))}
        ${excelCell(c.region || "")}
        ${excelCell(formatDateTimeShort(c.eta))}
        ${excelCell(formatDateTimeShort(c.etd))}
        ${excelCell("Not provided in V21")}
        ${excelCell(state.syncMeta.fetched_at || "")}
      </Row>`)
    ).join("");

    const headers = ["Vessel", "Voyage", "Carrier", "ItemNo", "PortCode", "PortName", "Region", "Planned ETA", "Planned ETD", "Actual ATA/ATD", "Synced At (UTC)"];
    const xml = `<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#1F4E78" ss:Pattern="Solid"/></Style>
  <Style ss:ID="Data"><Alignment ss:Vertical="Center"/></Style>
 </Styles>
 <Worksheet ss:Name="SITC Live Voyages">
  <Table>
   <Row>${headers.map((h) => excelCell(h, "String", "Header")).join("")}</Row>
   ${rowsXml}
  </Table>
 </Worksheet>
</Workbook>`;
    const blob = new Blob(["\ufeff", xml], { type: "application/vnd.ms-excel;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `SITC_JIAXIANG_Live_Voyages_${new Date().toISOString().slice(0, 10)}.xls`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(t("scheduleExcelDownloaded"));
  }

  async function exportCustomerAgreementExcel() {
    const code = $("agreementInput").value.trim().toUpperCase();
    if (!code && !Object.keys(state.baseRates || {}).length) {
      showToast(t("rateNotConfigured"));
      return;
    }
    if (code) {
      await resolveAgreementCode(true);
      if (state.agreementLookupStatus !== "valid") {
        showToast(t("agreementExportInvalid"));
        return;
      }
    }
    showToast(t("rateNotConfigured"));
  }
  function refreshAgreementExportButton() {
    const btn = $("exportAgreementExcelButton");
    if (!btn) return;
    const ready = Object.keys(state.baseRates || {}).length > 0 || state.agreementLookupStatus === "valid";
    btn.classList.toggle("is-ready", ready);
  }

  // Tracking view (honest P5 notice — all demo B/Ls deleted)
  function parseBatchBlNumbers(value) {
    return [...new Set(String(value || "").toUpperCase().split(/[\s,;，；]+/).map((s) => s.trim()).filter(Boolean))];
  }
  function updateBatchBlCount() {
    const input = $("batchBlInput");
    const box = $("batchBlCount");
    if (!input || !box) return 0;
    const count = parseBatchBlNumbers(input.value).length;
    box.textContent = `${count} / 50`;
    box.classList.toggle("is-over", count > 50);
    return count;
  }
  function searchBL() {
    $("trackingResult")?.classList.add("hidden");
    showToast(t("notFound"));
  }
  function exportBatchTrackingExcel() {
    const nums = parseBatchBlNumbers($("batchBlInput")?.value);
    if (!nums.length) { showToast(t("batchBlEmpty")); return; }
    if (nums.length > 50) { showToast(t("batchBlTooMany")); return; }
    showToast(t("batchBlPendingApi"));
  }

  // Customer Auth & Booking Drawer (cloud-ready for P4, no fake local schedules)
  function parseEmailList(value) {
    return [...new Set(String(value || "").split(/[\n,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean))];
  }
  function validEmail(value) { return /^\S+@\S+\.\S+$/.test(String(value || "").trim()); }
  function validEmailList(items) { return items.every(validEmail); }
  function setCustomerMessage(id, message, type = "error") {
    const el = $(id);
    if (!el) return;
    el.textContent = message || "";
    el.className = `customer-account-message ${message ? "show" : ""} ${type}`.trim();
  }
  function updateCustomerAccountUi() {
    const signedIn = Boolean(state.customerUser);
    $("customerSignedOutView")?.classList.toggle("hidden", signedIn);
    $("customerSignedInView")?.classList.toggle("hidden", !signedIn);
    $("customerAccountButton")?.classList.toggle("signed-in", signedIn);
    const label = $("customerAccountLabel");
    if (label) label.textContent = signedIn ? (state.customerProfile?.customer_code || state.customerProfile?.company_name || "Account") : t("customerLogin");
    setBookingButtonState();
  }
  function openCustomerAccount() {
    updateCustomerAccountUi();
    $("customerAccountBackdrop")?.classList.add("show");
    $("customerAccountBackdrop")?.setAttribute("aria-hidden", "false");
    if (!isCloudConfigured()) setCustomerMessage("customerAuthMessage", t("cloudLoginRequired"));
  }
  function closeCustomerAccount() {
    $("customerAccountBackdrop")?.classList.remove("show");
    $("customerAccountBackdrop")?.setAttribute("aria-hidden", "true");
  }
  async function loadCustomerProfile() {
    if (!state.customerUser) { state.customerProfile = null; updateCustomerAccountUi(); return null; }
    const client = createCloudClient();
    if (!client) return null;
    const { data } = await client.from("customer_profiles").select("*").eq("user_id", state.customerUser.id).maybeSingle();
    state.customerProfile = data || null;
    updateCustomerAccountUi();
    return state.customerProfile;
  }
  async function initializeCustomerAuth() {
    const client = createCloudClient();
    if (!client) { updateCustomerAccountUi(); return; }
    const { data } = await client.auth.getSession();
    state.customerUser = data.session?.user || null;
    if (state.customerUser) await loadCustomerProfile();
    else updateCustomerAccountUi();
    client.auth.onAuthStateChange(async (_e, session) => {
      state.customerUser = session?.user || null;
      if (state.customerUser) await loadCustomerProfile();
      else { state.customerProfile = null; updateCustomerAccountUi(); }
    });
  }

  let bookingContainers = [{ type: "20GP", quantity: 1 }];
  function setBookingButtonState() {
    const enabled = Boolean(state.selectedSchedule && state.view === "schedule");
    const btn = $("bookingButton");
    if (btn) {
      btn.disabled = !enabled;
      btn.title = enabled ? t("bookNow") : t("noScheduleBooking");
    }
  }
  function renderBookingSummary() {
    const s = state.selectedSchedule;
    if (!s) { $("bookingScheduleSummary").innerHTML = ""; return; }
    const rate = selectedRate(s.destination, s.etd);
    const vessels = (s.legs || []).map((l) => `${l.vessel} ${l.voyage}`).join(" → ");
    $("bookingScheduleSummary").innerHTML = `
      <div class="booking-summary-route">
        <div><small>${escapeHtml(t("route"))}</small><strong>${escapeHtml(portName(s.origin))} → ${escapeHtml(portName(s.destination))}</strong></div>
        <span>${s.days ?? "—"} ${state.lang === "zh" ? "天" : "days"} · ${s.transfers} ${t("transit")}</span>
      </div>
      <div class="booking-vessel-highlight"><span>${state.lang === "zh" ? "真实船名航次" : "Selected Vessel / Voyage"}</span><strong>${escapeHtml(vessels)}</strong></div>
      <div class="booking-summary-grid">
        <div><small>ETD</small><strong>${escapeHtml(formatDateTimeShort(s.etd))}</strong></div>
        <div><small>ETA</small><strong>${escapeHtml(formatDateTimeShort(s.eta))}</strong></div>
        <div><small>${state.lang === "zh" ? "运价状态" : "Rate"}</small><strong>${rate.hasRate ? `20GP USD ${rate.rate20} · 40HC USD ${rate.rate40}` : t("noRateYet")}</strong></div>
        <div><small>${state.lang === "zh" ? "数据来源" : "Source"}</small><strong>SITC iLog V21</strong></div>
      </div>`;
  }
  function renderBookingContainers() {
    const s = state.selectedSchedule;
    const rate = s ? selectedRate(s.destination, s.etd) : { hasRate: false };
    $("bookingContainerRows").innerHTML = bookingContainers.map((row, idx) => `
      <div class="booking-container-row" data-container-index="${idx}">
        <select data-container-field="type">${["20GP", "40GP", "40HC"].map((tp) => `<option value="${tp}" ${row.type === tp ? "selected" : ""}>${tp}</option>`).join("")}</select>
        <div class="booking-qty"><button type="button" data-qty-minus="${idx}">−</button><input data-container-field="quantity" type="number" min="1" max="999" value="${Number(row.quantity) || 1}"><button type="button" data-qty-plus="${idx}">＋</button></div>
        <span class="booking-row-price">${rate.hasRate ? `USD ${(row.type === "20GP" ? rate.rate20 : rate.rate40)} × ${row.quantity}` : t("noRateYet")}</span>
        <button type="button" class="booking-remove" data-remove-container="${idx}">×</button>
      </div>`).join("");
    $("bookingEstimate").innerHTML = `<span>${t("bookingEstimate")}</span><strong>${rate.hasRate ? "USD " + bookingContainers.reduce((sum, r) => sum + (r.type === "20GP" ? rate.rate20 : rate.rate40) * r.quantity, 0).toLocaleString() : t("noRateYet")}</strong>`;
  }
  async function openBookingDrawer() {
    if (!state.selectedSchedule) { showToast(t("noScheduleBooking")); return; }
    renderBookingSummary();
    bookingContainers = [{ type: "20GP", quantity: 1 }];
    renderBookingContainers();
    $("bookingEmailRoutingText").innerHTML = state.customerUser && state.customerProfile
      ? `<b>${escapeHtml(t("customerSenderLabel"))}:</b> ${escapeHtml(state.customerProfile.sender_email)}`
      : `<b>${escapeHtml(t("bookingPreviewMode"))}</b><br>${escapeHtml(t("loginBeforeSubmit"))}`;
    $("bookingBackdrop").classList.add("show");
    $("bookingBackdrop").setAttribute("aria-hidden", "false");
    document.body.classList.add("booking-open");
  }
  function closeBookingDrawer() {
    $("bookingBackdrop").classList.remove("show");
    $("bookingBackdrop").setAttribute("aria-hidden", "true");
    document.body.classList.remove("booking-open");
  }

  function switchView(view) {
    state.view = view;
    document.querySelectorAll(".nav-tab").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
    $("scheduleView").classList.toggle("active", view === "schedule");
    $("trackingView").classList.toggle("active", view === "tracking");
    $("workspaceTitle").textContent = state.view === "schedule" ? t("scheduleTitle") : t("trackingTitle");
    $("workspaceIntro").textContent = state.view === "schedule" ? t("scheduleIntro") : t("trackingIntro");
    $("floatingCard").classList.toggle("show", view === "schedule" && Boolean(state.selectedSchedule));
    setBookingButtonState();
  }

  function applyLanguage() {
    document.documentElement.lang = state.lang === "zh" ? "zh-CN" : "en";
    const langBtn = $("languageButton")?.querySelector("b");
    if (langBtn) langBtn.textContent = state.lang === "zh" ? "EN" : "中";
    document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => { el.placeholder = t(el.dataset.i18nPlaceholder); });
    if ($("workspaceTitle")) $("workspaceTitle").textContent = state.view === "schedule" ? t("scheduleTitle") : t("trackingTitle");
    if ($("workspaceIntro")) $("workspaceIntro").textContent = state.view === "schedule" ? t("scheduleIntro") : t("trackingIntro");
    updateSyncStatusUi();
    populatePortSelects();
    renderAllPortMarkers();
    renderSchedules();
    if (state.selectedSchedule) renderFloatingSchedule(state.selectedSchedule);
    updateSimDockUi();
    setBookingButtonState();
    updateCustomerAccountUi();
  }

  // Event Bindings
  setupPortAutocomplete("origin");
  setupPortAutocomplete("destination");
  $("sitcRefreshButton")?.addEventListener("click", triggerManualSync);
  $("scheduleFilterBar")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-schedule-filter]");
    if (!btn) return;
    state.scheduleFilter = btn.dataset.scheduleFilter || "all";
    renderSchedules();
    const visible = filteredSchedulesList();
    if (visible.length && (!state.selectedSchedule || !visible.some((s) => s.id === state.selectedSchedule.id))) {
      selectSchedule(visible[0].id, desktopMapEnabled(), { fit: true });
    }
  });
  $("originSelect")?.addEventListener("change", () => {
    syncPortInputDisplay("origin");
  });
  $("destinationSelect")?.addEventListener("change", () => {
    syncPortInputDisplay("destination");
  });
  $("departureDate")?.addEventListener("change", () => {
    state.selectedSchedule = null;
    searchSchedules();
  });
  $("scheduleForm")?.addEventListener("submit", async (e) => { e.preventDefault(); await searchSchedules(); });

  $("simPlayPauseBtn")?.addEventListener("click", () => {
    const sched = state.selectedSchedule;
    if (!sched || !state.sim.timeline) return;
    if (state.sim.playing) {
      stopSimulation({ clearMarker: false });
    } else {
      if (state.sim.simTimeMs >= state.sim.timeline.endMs) {
        state.sim.simTimeMs = state.sim.timeline.startMs;
      }
      startSimulationLoop(sched);
    }
  });
  $("simReplayBtn")?.addEventListener("click", () => {
    if (state.selectedSchedule) initAndPlaySimulation(state.selectedSchedule, { autoPlay: true });
  });
  $("simScrubber")?.addEventListener("input", (e) => {
    const val = Number(e.target.value) / 1000;
    if (state.sim.playing) stopSimulation({ clearMarker: false });
    seekSimulationRatio(val);
  });
  $("simSpeedSelect")?.addEventListener("change", (e) => {
    const spd = Number(e.target.value);
    if (Number.isFinite(spd) && spd > 0) state.sim.speedHoursPerSec = spd;
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      state.sim.wasPlayingBeforeHide = state.sim.playing;
      if (state.sim.playing) stopSimulation({ clearMarker: false });
    } else if (state.sim.wasPlayingBeforeHide && state.selectedSchedule && mapVisible()) {
      state.sim.wasPlayingBeforeHide = false;
      startSimulationLoop(state.selectedSchedule);
    }
  });

  window.addEventListener("sitc:mobile-screen", (e) => {
    const screen = e?.detail?.screen;
    if (screen === "map") {
      setTimeout(() => {
        map.invalidateSize();
        renderAllPortMarkers();
        if (state.selectedSchedule) {
          drawScheduleRoute(state.selectedSchedule, { fit: true, force: true });
        } else {
          updateSimDockUi();
        }
      }, 90);
    } else {
      if (state.sim.playing) stopSimulation({ clearMarker: false });
      updateSimDockUi();
    }
  });

  $("cvmRouteLinks")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".cvm-route-port-link[data-rot-port]");
    if (!btn) return;
    state.selectedRotationStopIndex = Number(btn.dataset.rotIdx);
    const code = btn.dataset.rotPort;
    const p = PORTS[code];
    if (p && p.coordinate_verified && mapVisible()) {
      map.flyTo([p.latitude, p.longitude], Math.max(map.getZoom(), 5.5), { animate: true, duration: 0.45 });
    }
    document.querySelectorAll(".cvm-route-port-link").forEach((b) => b.classList.toggle("active", b === btn));
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest("#originField")) closePortSuggest("origin");
    if (!e.target.closest("#destinationField")) closePortSuggest("destination");

    const setOrig = e.target.closest("[data-set-origin]");
    if (setOrig) {
      const code = setOrig.dataset.setOrigin;
      map.closePopup();
      setSelectedPortCode("origin", PORTS[code] || code, { triggerSearch: true });
      showToast(`${portName(code)} · ${t("originSelected")}`);
      return;
    }
    const setDest = e.target.closest("[data-set-dest]");
    if (setDest) {
      const code = setDest.dataset.setDest;
      map.closePopup();
      setSelectedPortCode("destination", PORTS[code] || code, { triggerSearch: true });
      showToast(`${portName(code)} · ${t("portSelected")}`);
      return;
    }
    const popVoy = e.target.closest("[data-popup-voyage]");
    if (popVoy) {
      const vid = popVoy.dataset.popupVoyage;
      const voy = VOYAGES.find((v) => v.voyage_id === vid);
      if (voy) {
        map.closePopup();
        drawVoyageOnMap(voy);
      }
    }
  });

  $("map")?.addEventListener("click", (e) => {
    const tip = e.target.closest(".port-click-tooltip[data-port]");
    if (!tip) return;
    const code = tip.dataset.port;
    const marker = state.permanentMarkers.find((m) => m.getTooltip()?.getElement() === tip);
    if (marker && PORTS[code]) {
      L.DomEvent.stop(e);
      openPortInspectorPopup(code, marker);
    }
  }, true);

  let agreementTimer = null;
  $("agreementInput")?.addEventListener("input", () => {
    clearTimeout(agreementTimer);
    agreementTimer = setTimeout(async () => {
      await resolveAgreementCode(true);
      renderSchedules();
      if (state.selectedSchedule) renderFloatingSchedule(state.selectedSchedule);
    }, 380);
  });
  $("clearAgreementButton")?.addEventListener("click", () => {
    $("agreementInput").value = "";
    state.cloudAgreement = null;
    state.agreementLookupStatus = "idle";
    renderSchedules();
    if (state.selectedSchedule) renderFloatingSchedule(state.selectedSchedule);
  });

  document.querySelectorAll(".nav-tab").forEach((btn) => btn.addEventListener("click", () => switchView(btn.dataset.view)));
  $("languageButton")?.addEventListener("click", () => { state.lang = state.lang === "zh" ? "en" : "zh"; localStorage.setItem("sitc-lang", state.lang); applyLanguage(); });
  $("themeButton")?.addEventListener("click", switchTheme);
  $("fitButton")?.addEventListener("click", () => fitRoute(true, true));
  $("fitRouteButton")?.addEventListener("click", () => fitRoute(true, true));
  $("closeFloatButton")?.addEventListener("click", () => $("floatingCard")?.classList.remove("show"));
  $("copyQuoteButton")?.addEventListener("click", copyQuote);
  $("exportScheduleExcelButton")?.addEventListener("click", exportScheduleExcel);
  $("exportAgreementExcelButton")?.addEventListener("click", exportCustomerAgreementExcel);
  $("trackingForm")?.addEventListener("submit", (e) => { e.preventDefault(); searchBL(); });
  $("batchBlInput")?.addEventListener("input", updateBatchBlCount);
  $("exportBatchTrackingExcelButton")?.addEventListener("click", exportBatchTrackingExcel);
  $("bookingButton")?.addEventListener("click", openBookingDrawer);
  $("closeBookingButton")?.addEventListener("click", closeBookingDrawer);
  $("cancelBookingButton")?.addEventListener("click", closeBookingDrawer);
  $("bookingForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!isCloudConfigured()) { showToast(t("cloudLoginRequired")); return; }
    showToast(t("loginBeforeSubmit"));
  });
  $("customerAccountButton")?.addEventListener("click", openCustomerAccount);
  $("closeCustomerAccountButton")?.addEventListener("click", closeCustomerAccount);
  $("adminButton")?.addEventListener("click", () => { location.href = ((cloudConfig().adminPath || "./admin.html") + "").trim() || "./admin.html"; });

  window.addEventListener("resize", () => {
    if (mapVisible()) {
      setTimeout(() => {
        map.invalidateSize();
        renderAllPortMarkers();
        if (state.selectedSchedule && state.sim.timeline) renderSimulationFrame(state.selectedSchedule);
      }, 120);
    }
  });

  // Boot: set default departure date to today (never hardcoded 2026-07-31)
  if ($("departureDate")) $("departureDate").value = new Date().toISOString().slice(0, 10);
  updateBatchBlCount();
  await loadCloudRatesIfConfigured();
  await initializeCustomerAuth();
  applyLanguage();
  const loaded = await loadLiveNetwork();
  if (loaded) await searchSchedules();
  else renderSchedules();
  setTimeout(() => map.invalidateSize(), 180);
})();
