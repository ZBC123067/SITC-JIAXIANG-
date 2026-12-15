/* SITC JIAXIANG · Live SITC iLog V21 Schedule, Vessel Dynamics & Port Network App */
(async () => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  function apiUrl(relPath) {
    const base = String(window.SITC_API_BASE_URL || "").trim().replace(/\/+$/, "");
    const clean = String(relPath || "").replace(/^\.\//, "").replace(/^\/+/, "");
    return base ? `${base}/${clean}` : `./${clean}`;
  }

  let intentEngine = null;
  let draftEngine = null;
  try {
    intentEngine = await import(new URL("./assets/intent-search.js?v=30", document.baseURI).href);
  } catch (err) {
    console.warn("[sitc-live] Intent search module load failed:", err);
  }
  try {
    draftEngine = await import(new URL("./assets/shipment-draft.js?v=30", document.baseURI).href);
  } catch (err) {
    console.warn("[sitc-live] Shipment draft module load failed:", err);
  }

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
      scheduleTab: "船期",
      vesselTab: "船舶动态",
      trackingTab: "提单跟踪",
      smart: "SITC 官方船期、船舶动态与港口网络",
      route: "航线",
      scheduleTitle: "东南亚航线船期与港口网络",
      scheduleIntro: "选择起运港与目的港，即刻查看 SITC 东南亚航线船期。",
      vesselTitle: "官网船舶动态与推算方位",
      vesselIntro: "直连 SITC 官网 Vessel Movement 接口，区分实际 ATA/ATB/ATD 与计划预报。",
      vesselQueryLabel: "船名查询 Vessel Movement",
      vesselMovementIntro: "直连 SITC 官网 Vessel Movement 接口，区分实际 ATA/ATB/ATD 与计划预报，并在地图标注推算动态方位。",
      trackingTitle: "提单与集装箱实时跟踪",
      trackingIntro: "全部数据来自 SITC 官方接口，支持单票或批量查询并导出 Excel 跟踪表。",
      origin: "起运港",
      destination: "目的港",
      departureDate: "起始日期",
      departureDateTo: "截止日期",
      agreementNo: "协议号（选填）",
      exportAgreementExcel: "导出",
      exportAgreementExcelShort: "导出",
      dataExport: "资料导出",
      rateExportHint: "联系口岸获取报价",
      exportScheduleExcel: "船期表导出 Excel",
      exportScheduleExcelShort: "导出 Excel",
      scheduleExportHint: "按当前查询结果与挂靠明细导出",
      scheduleExcelDownloaded: "船期表 Excel 已下载",
      agreementExportInvalid: "请联系口岸业务负责人",
      agreementExcelDownloaded: "已导出",
      publicTariffExcelDownloaded: "已导出",
      exportPublicTariff: "导出",
      rateNotConfigured: "如需获取报价，请联系对应口岸负责人。",
      viewAgreementExamples: "业务说明",
      agreementHelp: "如需获取报价或确认中转，请联系对应口岸负责人。",
      availableSchedules: "可用船期",
      mapReady: "SITC 港口网络已就绪，点击港口可查看实时船期与动态",
      searching: "正在显示真实航次路线…",
      routeShown: "已显示真实航次挂靠顺序",
      cvmRouteTitle: "航线到港顺序",
      blNo: "提单号 B/L No.",
      track: "查询",
      blExamples: "输入提单号查询箱子动态，支持一次粘贴多个提单号。",
      batchBlTitle: "提单跟踪与导出",
      batchBlHint: "每行一个提单号，支持空格/逗号/分号分隔；自动去重并限流并发查询（最多 100 票）。",
      batchBlPlaceholder: "输入提单号查询箱子动态，支持一次粘贴多个提单号",
      batchBlQueryBtn: "查询提单",
      batchBlExport: "导出 Excel",
      batchBlExportHint: "导出汇总、集装箱明细及异常清单",
      batchBlEmpty: "请先输入至少一个提单号",
      batchBlTooMany: "单次最多查询 100 个提单号，请分批查询",
      batchBlPendingApi: "正在调用 SITC 官方提单接口…",
      cargoProgress: "货物进度",
      routeNodes: "运输节点",
      rateTerms: "运输条款",
      schedulePlan: "船期与挂靠顺序",
      vesselDynamicsTitle: "船舶动态与数据源",
      sailingInfo: "船期信息",
      containerInfo: "集装箱信息",
      copyQuote: "复制船期信息",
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
      notFound: "未在 SITC 官网查到该提单/箱号记录",
      invalidAgreement: "协议号无效或云端协议库尚未配置",
      agreementLocked: "协议价已锁定",
      baseRate: "待商务报价 (P2/P3)",
      options: "个方案",
      noScheduleData: "当前同步窗口内暂无该航线直达、一程或二程中转航次",
      noScheduleAfterDate: "所选起始日期后暂无符合条件的真实航次",
      noScheduleAfterDateHint: "请选择更早日期、切换起运/目的港，或点击“刷新同步”获取最新航次。",
      apiUnavailableTitle: "SITC 官方船期数据暂不可用",
      apiUnavailableHint: "请确认服务端代理已启动且 SITC API 凭据有效，系统不会回退显示旧演示数据。",
      scheduleApiErrorTitle: "SITC 船期接口请求失败（非无船期）",
      scheduleApiErrorTimeout: "SITC API 响应超时，当前无法确认是否存在船期，请重试。",
      scheduleApiErrorAuth: "SITC API 鉴权凭据失效或暂无访问权限，请联系管理员核查。",
      retryQuery: "重试查询",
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
      routeUnavailable: "路线暂不可绘制（海上路径不可达或缺乏核验港口坐标，已禁止直线穿越陆地）",
      capPlanned: "计划船期 ETA/ETD · 官网原历时间",
      noRateYet: "联系口岸询价",
      ratePendingNote: "数据来源：SITC 官方船期；如需报价或中转确认，请联系对应口岸负责人",
      intakeEntryLabel: "上传订舱资料，或直接粘贴货物信息",
      intakeUploadBtn: "上传资料",
      intakeCameraBtn: "拍照",
      intakePasteBtn: "粘贴",
      intakePasteHint: "支持 PDF / Excel / Word / 图片多文件拖放或 Ctrl+V 直接粘贴"
    },
    en: {
      scheduleTab: "Schedules & Network",
      vesselTab: "Vessel Movement",
      trackingTab: "B/L Tracking",
      smart: "SITC Official Schedules, Vessel Movement & Port Network",
      route: "Route",
      scheduleTitle: "Live schedules, multi-leg routing & port network.",
      scheduleIntro: "Powered by SITC iLog V21 API: Direct-first waterfall sorted by sailing ETD (max 8 upcoming sailings).",
      vesselTitle: "Official Vessel Movement & deduced position.",
      vesselIntro: "Connected to SITC ebusiness Vessel Movement API: actual ATA/ATB/ATD vs forecasts.",
      vesselQueryLabel: "Vessel Query",
      vesselMovementIntro: "Connected to SITC official Vessel Movement API with ATA/ATB/ATD vs planned forecasts and deduced map marker.",
      trackingTitle: "Live B/L & container cargo tracking.",
      trackingIntro: "Connected to SITC official Cargo Tracking API with single/batch B/L queries and legacy 19-col Excel export.",
      origin: "Origin",
      destination: "Destination",
      departureDate: "Start date",
      departureDateTo: "End date",
      agreementNo: "Agreement No. (optional)",
      exportAgreementExcel: "Export rates to Excel",
      exportAgreementExcelShort: "Rate Excel",
      dataExport: "Data export",
      rateExportHint: "Available once cloud/P3 tariffs are connected",
      exportScheduleExcel: "Schedule Excel",
      exportScheduleExcelShort: "Export Excel",
      scheduleExportHint: "Current search & port call details",
      scheduleExcelDownloaded: "Schedule Excel downloaded",
      agreementExportInvalid: "Agreement invalid or cloud tariff service not configured",
      agreementExcelDownloaded: "Agreement rate Excel downloaded",
      publicTariffExcelDownloaded: "Market rate Excel downloaded",
      exportPublicTariff: "Export market rates to Excel",
      rateNotConfigured: "Rate management is reserved for later commercial phase.",
      viewAgreementExamples: "Quotation & agreement note",
      agreementHelp: "Displays live SITC schedules, vessel movements & B/L tracking. Commercial tariffs connect later.",
      availableSchedules: "Available sailings",
      mapReady: "SITC port network ready — click any port to inspect live vessel calls",
      searching: "Rendering planned voyage rotation…",
      routeShown: "Planned voyage rotation displayed",
      cvmRouteTitle: "Live Voyage Port Rotation",
      blNo: "B/L No.",
      track: "Track",
      blExamples: "Connected to SITC official Cargo Tracking API for sailing legs, ATD/ATA, container events & map nodes.",
      batchBlTitle: "Batch B/L tracking & export",
      batchBlHint: "One B/L per line or separated by spaces/commas/semicolons; deduplicated with bounded concurrency (max 50).",
      batchBlPlaceholder: "Enter one or multiple B/L numbers",
      batchBlQueryBtn: "Run Batch Query",
      batchBlExport: "Export Batch Excel",
      batchBlExportHint: "Legacy 19-column merged layout + container milestones",
      batchBlEmpty: "Enter at least one B/L number",
      batchBlTooMany: "Maximum 50 B/L numbers per batch",
      batchBlPendingApi: "Querying official SITC Cargo Tracking API…",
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
      notFound: "No record found on SITC official tracking service",
      invalidAgreement: "Invalid agreement or cloud agreement service not configured",
      agreementLocked: "Agreement locked",
      baseRate: "Quote pending (P2/P3)",
      options: "options",
      noScheduleData: "No direct, 1-stop or 2-stop SITC voyages found in the current sync window",
      noScheduleAfterDate: "No live voyages depart on or after the selected date",
      noScheduleAfterDateHint: "Choose an earlier date, switch ports, or click Refresh Sync.",
      apiUnavailableTitle: "SITC Official Schedule Data Unavailable",
      apiUnavailableHint: "Ensure the backend proxy is running with valid SITC credentials. Legacy demo schedules will never be shown as fallback.",
      scheduleApiErrorTitle: "SITC Schedule API Error (Not Empty Result)",
      scheduleApiErrorTimeout: "SITC API request timed out; unable to verify schedules right now.",
      scheduleApiErrorAuth: "SITC API token or permission check failed.",
      retryQuery: "Retry",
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
      routeUnavailable: "Maritime route unavailable (land avoidance enforced, no straight-line fallback)",
      capPlanned: "Planned ETA/ETD · Official Raw Time",
      noRateYet: "Quote pending (P3)",
      ratePendingNote: "Showing live SITC multi-leg schedules and time-driven route simulation",
      intakeEntryLabel: "Upload booking docs or paste cargo details",
      intakeUploadBtn: "Upload",
      intakeCameraBtn: "Camera",
      intakePasteBtn: "Paste",
      intakePasteHint: "Drag & drop PDF / Excel / Word / Images or paste with Ctrl+V"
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
    voyageRouteSeq: 0,
    scheduleSearchSequence: 0,
    activeTierTab: "direct",
    lastAutoSwitchedToTransfer: false,
    reachableByOrigin: {},
    debounceSearchTimer: null,
    inFlightScheduleKey: "",
    inFlightSchedulePromise: null,
    scheduleAbortCtrl: null,
    loadingPhaseTimer: null,
    schedulesList: [],
    directSchedules: [],
    trans1Schedules: [],
    trans2Schedules: [],
    autoTier: "direct",
    showAltTiers: false,
    totalFound: null,
    queryWindow: null,
    scheduleFilter: "all",
    scheduleSort: "etd_asc",
    activeRoutePreference: null,
    intent: {
      rawQuery: "",
      parsed: null,
      phase: "EMPTY",
      activeSuggestIdx: -1,
      confirmedOverrides: { originPortCode: null, destinationPortCode: null, dateFrom: null, dateTo: null, dateLabel: null, routePreference: null, sortPreference: null },
      lastExecutedSignature: "",
      lastExecutedRawQuery: ""
    },
    draftIntake: {
      loading: false,
      loadingMessage: "",
      error: null,
      draft: null,
      detailsOpen: false,
      editingField: null,
      lastAutoSearchedSig: ""
    },
    quickLaneTab: "recent",
    expandedDetailIds: new Set(),
    activeDatePresetKey: "2w",
    activeWeekSpan: 2,
    customDateDirty: false,
    dateChangeTimer: null,
    recentQueries: [],
    favoriteRoutes: [],
    routingRules: null,
    scheduleError: null,
    incompleteVoyagesCount: 0,
    impreciseDateTransfersSkipped: 0,
    carrierFilter: null,
    portSearchCache: new Map(),
    portSuggestCtrl: {},
    vesselSuggestCache: new Map(),
    vesselSuggestCtrl: { seq: 0, timer: null, abort: null, items: [], activeIndex: -1 },
    vesselMovementData: null,
    vesselCycleOffset: 0,
    vesselSelectedVoyage: "all",
    vesselSelectedCallIdx: null,
    trackingMode: "bl",
    singleTrackingData: null,
    selectedContainerNo: null,
    batchTrackingResults: null,
    batchLoading: false,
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
    return PORTS[k] || window.__SITC_QUICK_PORT_NAMES__?.[k] || { port_code: k, port_name: k, port_name_cn: k, country_code: k.slice(0, 2), region: "OTHER", coordinate_verified: false };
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
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors (<a href="https://opendatacommons.org/licenses/odbl/" target="_blank" rel="noopener">ODbL</a>)'
  });
  let osmTileErrors = 0;
  let osmTileLoaded = false;
  osmTiles.on("tileload", () => {
    osmTileLoaded = true;
    osmTileErrors = 0;
    $("map")?.classList.remove("sx-basemap-fallback");
  });
  osmTiles.on("tileerror", () => {
    osmTileErrors += 1;
    if (osmTileErrors >= 4 && !osmTileLoaded) {
      $("map")?.classList.add("sx-basemap-fallback");
    }
  });
  setTimeout(() => {
    if (!osmTileLoaded && mapVisible()) {
      $("map")?.classList.add("sx-basemap-fallback");
    }
  }, 6000);

  let cartoLayers = null;
  function ensureCartoLayers(key) {
    if (cartoLayers && cartoLayers.key === key) return cartoLayers;
    const encoded = encodeURIComponent(key);
    const cartoAttribution = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors (<a href="https://opendatacommons.org/licenses/odbl/" target="_blank" rel="noopener">ODbL</a>) &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>';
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
    return desktopMapEnabled();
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

  const STORAGE_RECENT_KEY = "sitc-recent-queries-v1";
  const STORAGE_FAV_KEY = "sitc-favorite-routes-v1";
  const STORAGE_LAST_KEY = "sitc-last-query-v1";

  function loadStoredJsonList(key, maxLen) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr
        .filter((x) => x && typeof x.origin === "string" && typeof x.destination === "string" && x.origin !== x.destination)
        .slice(0, maxLen);
    } catch {
      return [];
    }
  }
  function saveStoredJsonList(key, list) {
    try { localStorage.setItem(key, JSON.stringify(list)); } catch {}
  }
  function loadLastQueryPref() {
    try {
      const raw = localStorage.getItem(STORAGE_LAST_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (!obj || typeof obj.origin !== "string" || typeof obj.destination !== "string" || obj.origin === obj.destination) return null;
      return obj;
    } catch {
      return null;
    }
  }
  function saveLastQueryPref({ origin, destination, dateFrom, dateTo, presetKey }) {
    if (!origin || !destination || origin === destination) return;
    try {
      localStorage.setItem(STORAGE_LAST_KEY, JSON.stringify({
        origin,
        destination,
        dateFrom: String(dateFrom || "").slice(0, 10),
        dateTo: String(dateTo || "").slice(0, 10),
        presetKey: presetKey || null,
        updatedAt: new Date().toISOString()
      }));
    } catch {}
  }

  state.recentQueries = loadStoredJsonList(STORAGE_RECENT_KEY, 10);
  state.favoriteRoutes = loadStoredJsonList(STORAGE_FAV_KEY, 8);

  function recordRecentQuery({ origin, destination, dateFrom, dateTo, presetKey }) {
    if (!origin || !destination || origin === destination) return;
    const entry = {
      origin,
      destination,
      originLabel: portName(origin),
      destinationLabel: portName(destination),
      dateFrom: String(dateFrom || "").slice(0, 10),
      dateTo: String(dateTo || "").slice(0, 10),
      spanDays: Math.max(1, diffIsoDaysLocal(dateFrom, dateTo) + 1),
      presetKey: presetKey || null,
      updatedAt: new Date().toISOString()
    };
    const deduped = state.recentQueries.filter((r) => !(r.origin === origin && r.destination === destination));
    state.recentQueries = [entry, ...deduped].slice(0, 10);
    saveStoredJsonList(STORAGE_RECENT_KEY, state.recentQueries);
    saveLastQueryPref(entry);
    renderQuickLaneStrip();
  }

  function removeRecentQuery(idx) {
    state.recentQueries = state.recentQueries.filter((_, i) => i !== idx);
    saveStoredJsonList(STORAGE_RECENT_KEY, state.recentQueries);
    renderQuickLaneStrip();
  }
  function clearRecentQueries() {
    state.recentQueries = [];
    try { localStorage.removeItem(STORAGE_RECENT_KEY); } catch {}
    renderQuickLaneStrip();
    showToast(state.lang === "zh" ? "已清空最近查询记录" : "Recent history cleared");
  }
  function isFavoriteRoute(origin, destination) {
    return state.favoriteRoutes.some((r) => r.origin === origin && r.destination === destination);
  }
  function toggleFavoriteRoute() {
    const origin = $("originSelect")?.value || "";
    const destination = $("destinationSelect")?.value || "";
    if (!origin || !destination || origin === destination) return;
    if (isFavoriteRoute(origin, destination)) {
      state.favoriteRoutes = state.favoriteRoutes.filter((r) => !(r.origin === origin && r.destination === destination));
      saveStoredJsonList(STORAGE_FAV_KEY, state.favoriteRoutes);
      showToast(state.lang === "zh" ? "已从常用收藏移除" : "Removed from favorites");
    } else {
      const entry = {
        origin,
        destination,
        originLabel: portName(origin),
        destinationLabel: portName(destination),
        updatedAt: new Date().toISOString()
      };
      state.favoriteRoutes = [entry, ...state.favoriteRoutes.filter((r) => !(r.origin === origin && r.destination === destination))].slice(0, 8);
      saveStoredJsonList(STORAGE_FAV_KEY, state.favoriteRoutes);
      state.quickLaneTab = "favorites";
      showToast(state.lang === "zh" ? "已加入常用航线收藏" : "Saved to favorites");
    }
    renderQuickLaneStrip();
  }
  function removeFavoriteRoute(idx) {
    state.favoriteRoutes = state.favoriteRoutes.filter((_, i) => i !== idx);
    saveStoredJsonList(STORAGE_FAV_KEY, state.favoriteRoutes);
    renderQuickLaneStrip();
  }

  function renderQuickLaneStrip() {
    const chipsBox = $("quickLaneChips");
    if (!chipsBox) return;
    const zh = state.lang === "zh";
    const curOrigin = $("originSelect")?.value || "";
    const curDest = $("destinationSelect")?.value || "";

    $("laneTabRecent")?.classList.toggle("active", state.quickLaneTab === "recent");
    $("laneTabFav")?.classList.toggle("active", state.quickLaneTab === "favorites");
    if ($("laneTabRecent")) $("laneTabRecent").textContent = `${zh ? "最近" : "Recent"}${state.recentQueries.length ? ` (${state.recentQueries.length})` : ""}`;
    if ($("laneTabFav")) $("laneTabFav").textContent = `★ ${zh ? "收藏" : "Saved"}${state.favoriteRoutes.length ? ` (${state.favoriteRoutes.length})` : ""}`;

    const favBtn = $("toggleFavoriteRouteBtn");
    if (favBtn) {
      const fav = isFavoriteRoute(curOrigin, curDest);
      favBtn.classList.toggle("is-fav", fav);
      favBtn.textContent = fav ? (zh ? "★ 已收藏" : "★ Saved") : (zh ? "☆ 收藏当前" : "☆ Save lane");
    }
    const clearBtn = $("clearHistoryBtn");
    if (clearBtn) {
      clearBtn.hidden = state.quickLaneTab !== "recent" || state.recentQueries.length === 0;
      clearBtn.textContent = zh ? "清空" : "Clear";
    }

    const list = state.quickLaneTab === "favorites" ? state.favoriteRoutes : state.recentQueries;
    if (!list.length) {
      chipsBox.innerHTML = `<span class="quick-lane-empty">${escapeHtml(
        state.quickLaneTab === "favorites"
          ? (zh ? "暂无常用收藏，点击右侧“☆ 收藏当前”可固定高频航线" : "No saved lanes yet")
          : (zh ? "查询后自动记录最近航线，下次一点即查" : "Recent lanes appear here automatically")
      )}</span>`;
      return;
    }
    chipsBox.innerHTML = list.map((item, idx) => {
      const active = item.origin === curOrigin && item.destination === curDest;
      const oLabel = PORTS[item.origin] ? portName(item.origin) : (item.originLabel || item.origin);
      const dLabel = PORTS[item.destination] ? portName(item.destination) : (item.destinationLabel || item.destination);
      const dateHint = item.dateFrom && item.dateTo && state.quickLaneTab === "recent"
        ? ` · ${item.dateFrom.slice(5)}~${item.dateTo.slice(5)}`
        : "";
      return `
        <div class="quick-lane-chip ${active ? "active" : ""}" data-lane-idx="${idx}">
          <button type="button" class="quick-lane-chip-go" data-apply-lane="${idx}">${escapeHtml(oLabel)} → ${escapeHtml(dLabel)}${escapeHtml(dateHint)}</button>
          <button type="button" class="quick-lane-chip-del" data-del-lane="${idx}" aria-label="删除此条">×</button>
        </div>`;
    }).join("");
  }

  function applyQuickLaneItem(idx) {
    const list = state.quickLaneTab === "favorites" ? state.favoriteRoutes : state.recentQueries;
    const item = list[idx];
    if (!item) return;
    ensureSelectHasPortOption("origin", PORTS[item.origin] || item.origin);
    ensureSelectHasPortOption("destination", PORTS[item.destination] || item.destination);
    if ($("originSelect")) $("originSelect").value = item.origin;
    if ($("destinationSelect")) $("destinationSelect").value = item.destination;
    syncPortInputDisplay("origin");
    syncPortInputDisplay("destination");
    if (item.dateFrom && item.dateTo && state.quickLaneTab === "recent") {
      if ($("departureDate")) $("departureDate").value = item.dateFrom;
      if ($("departureDateTo")) $("departureDateTo").value = item.dateTo;
      state.activeDatePresetKey = item.presetKey || null;
      updateDateRangePresetsUi(item.dateFrom, item.dateTo);
    }
    state.selectedSchedule = null;
    closeCustomDatePanel();
    searchSchedules();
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

    originSel.innerHTML = `<option value=""></option>${optionsHtml}`;
    destSel.innerHTML = `<option value=""></option>${optionsHtml}`;

    const urlParams = new URLSearchParams(window.location.search || "");
    const urlPol = String(urlParams.get("pol") || "").trim().toUpperCase();
    const urlPod = String(urlParams.get("pod") || "").trim().toUpperCase();
    const urlFrom = String(urlParams.get("from") || "").trim();
    const urlTo = String(urlParams.get("to") || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(urlFrom) && $("departureDate")) $("departureDate").value = urlFrom;
    if (/^\d{4}-\d{2}-\d{2}$/.test(urlTo) && $("departureDateTo")) $("departureDateTo").value = urlTo;

    if (prevOrigin) {
      ensureSelectHasPortOption("origin", PORTS[prevOrigin] || prevOrigin);
      originSel.value = prevOrigin;
    } else if (urlPol) {
      ensureSelectHasPortOption("origin", PORTS[urlPol] || urlPol);
      originSel.value = urlPol;
    } else {
      originSel.value = "";
    }

    if (prevDest && prevDest !== originSel.value) {
      ensureSelectHasPortOption("destination", PORTS[prevDest] || prevDest);
      destSel.value = prevDest;
    } else if (urlPod && urlPod !== originSel.value) {
      ensureSelectHasPortOption("destination", PORTS[urlPod] || urlPod);
      destSel.value = urlPod;
    } else {
      destSel.value = "";
    }

    syncPortInputDisplay("origin");
    syncPortInputDisplay("destination");
    if (originSel.value) prefetchReachableDestinations(originSel.value);
    renderQuickLaneStrip();
    renderRotationWidget();
  }

  async function prefetchReachableDestinations(originCode) {
    const pol = String(originCode || "").trim().toUpperCase();
    if (!pol) return null;
    if (state.reachableByOrigin[pol]) return state.reachableByOrigin[pol];
    try {
      const resp = await fetch(apiUrl(`api/sitc/ports/reachable?origin=${encodeURIComponent(pol)}`), { cache: "no-store" });
      if (!resp.ok) return null;
      const data = await resp.json();
      if (data?.ok && Array.isArray(data.items)) {
        const map = {};
        for (const it of data.items) {
          map[String(it.port_code || "").toUpperCase()] = it;
        }
        state.reachableByOrigin[pol] = {
          items: data.items,
          map,
          snapshot_fetched_at: data.snapshot_fetched_at || null
        };
        return state.reachableByOrigin[pol];
      }
    } catch {}
    return null;
  }

  function syncUrlQueryParams(origin, destination, dateFrom, dateTo) {
    try {
      const url = new URL(window.location.href);
      if (origin) url.searchParams.set("pol", origin);
      else url.searchParams.delete("pol");
      if (destination) url.searchParams.set("pod", destination);
      else url.searchParams.delete("pod");
      if (dateFrom) url.searchParams.set("from", dateFrom);
      else url.searchParams.delete("from");
      if (dateTo) url.searchParams.set("to", dateTo);
      else url.searchParams.delete("to");
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    } catch {}
  }

  function scheduleDebouncedSearch({ immediate = false } = {}) {
    clearTimeout(state.debounceSearchTimer);
    if (immediate) {
      searchSchedules();
      return;
    }
    state.debounceSearchTimer = setTimeout(() => {
      searchSchedules();
    }, 400);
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
    const otherRole = role === "origin" ? "destination" : "origin";
    if (!sel) return;
    const prevValue = sel.value;
    if (otherSel && otherSel.value === code) {
      if (prevValue && prevValue !== code) {
        ensureSelectHasPortOption(otherRole, PORTS[prevValue] || prevValue);
        otherSel.value = prevValue;
        syncPortInputDisplay(otherRole);
        showToast(state.lang === "zh" ? "起运港与目的港已自动对调" : "Origin and destination swapped");
      } else {
        const alt = destinationKeys().find((c) => c !== code);
        if (alt) {
          otherSel.value = alt;
          syncPortInputDisplay(otherRole);
        }
      }
    }
    sel.value = code;
    syncPortInputDisplay(role);
    closePortSuggest(role);
    if (state.intent?.rawQuery) {
      if (!state.intent.confirmedOverrides) state.intent.confirmedOverrides = {};
      state.intent.confirmedOverrides[role === "origin" ? "originPortCode" : "destinationPortCode"] = code;
      state.intent.lastExecutedRawQuery = "";
      if (["COMPLETE", "PARTIAL", "ERROR"].includes(state.intent.phase)) state.intent.phase = "PARSING";
      const eff = getEffectiveIntentState();
      state.intent.phase = eff.phase;
      updateIntentStateBadge();
      renderIntentTokens(eff);
      renderIntentConfirmCard(eff);
    }
    renderQuickLaneStrip();
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    if (role === "origin") {
      prefetchReachableDestinations(code).then(() => {
        // Refresh destination picker if it is currently open
        const destList = $("destinationSuggestList");
        if (destList && !destList.classList.contains("hidden")) {
          queryPortSuggestions("destination", $("destinationSearchInput")?.value?.trim() || "", { showAllIfEmpty: true });
        }
      });
      // B4: Auto-focus destination after choosing origin when destination is not yet selected
      if (!otherSel?.value) {
        const destInput = $("destinationSearchInput");
        if (destInput) {
          setTimeout(() => {
            destInput.focus();
            queryPortSuggestions("destination", "", { showAllIfEmpty: true });
          }, 40);
        }
      }
    }
    if (triggerSearch && $("originSelect")?.value && $("destinationSelect")?.value) {
      state.selectedSchedule = null;
      scheduleDebouncedSearch();
    } else if (triggerSearch) {
      renderSchedules();
    }
  }

  function swapPortsAtomic() {
    const originSel = $("originSelect");
    const destSel = $("destinationSelect");
    if (!originSel || !destSel || !originSel.value || !destSel.value || originSel.value === destSel.value) return;
    const oldOrigin = originSel.value;
    const oldDest = destSel.value;
    originSel.value = oldDest;
    destSel.value = oldOrigin;
    syncPortInputDisplay("origin");
    syncPortInputDisplay("destination");
    closePortSuggest("origin");
    closePortSuggest("destination");
    if (state.intent?.rawQuery) {
      if (!state.intent.confirmedOverrides) state.intent.confirmedOverrides = {};
      state.intent.confirmedOverrides.originPortCode = oldDest;
      state.intent.confirmedOverrides.destinationPortCode = oldOrigin;
      state.intent.lastExecutedRawQuery = "";
      if (["COMPLETE", "PARTIAL", "ERROR"].includes(state.intent.phase)) state.intent.phase = "PARSING";
      const eff = getEffectiveIntentState();
      state.intent.phase = eff.phase;
      updateIntentStateBadge();
      renderIntentTokens(eff);
      renderIntentConfirmCard(eff);
    }
    renderQuickLaneStrip();
    state.selectedSchedule = null;
    scheduleDebouncedSearch();
  }

  const COUNTRY_META = {
    MY: { order: 1, zh: "马来西亚", en: "Malaysia" },
    CN: { order: 2, zh: "中国", en: "China" },
    SG: { order: 3, zh: "新加坡", en: "Singapore" },
    VN: { order: 4, zh: "越南", en: "Vietnam" },
    TH: { order: 5, zh: "泰国", en: "Thailand" },
    ID: { order: 6, zh: "印度尼西亚", en: "Indonesia" },
    PH: { order: 7, zh: "菲律宾", en: "Philippines" },
    JP: { order: 8, zh: "日本", en: "Japan" },
    KR: { order: 9, zh: "韩国", en: "South Korea" },
    TW: { order: 10, zh: "中国台湾", en: "Taiwan" },
    HK: { order: 11, zh: "中国香港", en: "Hong Kong" },
    KH: { order: 12, zh: "柬埔寨", en: "Cambodia" },
    BN: { order: 13, zh: "文莱", en: "Brunei" },
    MM: { order: 14, zh: "缅甸", en: "Myanmar" },
    IN: { order: 15, zh: "印度", en: "India" },
    BD: { order: 16, zh: "孟加拉国", en: "Bangladesh" },
    AU: { order: 17, zh: "澳大利亚", en: "Australia" },
    RU: { order: 18, zh: "俄罗斯", en: "Russia" }
  };

  function getCountryMeta(cc) {
    const code = String(cc || "").trim().toUpperCase();
    return COUNTRY_META[code] || { order: 99, zh: code || "其他", en: code || "Other" };
  }

  function getAllLocalPortRecords() {
    const merged = new Map();
    for (const p of Object.values(PORTS)) {
      if (p?.port_code) merged.set(String(p.port_code).toUpperCase(), p);
    }
    const quickMap = window.__SITC_QUICK_PORT_NAMES__ || {};
    for (const [k, p] of Object.entries(quickMap)) {
      const code = String(p?.port_code || k).toUpperCase();
      if (!merged.has(code)) merged.set(code, p);
    }
    return [...merged.values()];
  }

  function searchLocalPortsFallback(query, limit = 80) {
    const q = String(query || "").trim();
    const qLower = q.toLowerCase();
    const qUpper = q.toUpperCase();
    const items = [];
    for (const p of getAllLocalPortRecords()) {
      const code = String(p.port_code || "").toUpperCase();
      const shortCode = code.length === 5 ? code.slice(2) : "";
      const en = String(p.port_name || "").toUpperCase();
      const enLower = en.toLowerCase();
      const cn = String(p.port_name_cn || "").toLowerCase();
      const cc = String(p.country_code || code.slice(0, 2)).toUpperCase();
      const cm = getCountryMeta(cc);
      const countryMatch = q && (
        cc === qUpper ||
        cm.zh.toLowerCase().includes(qLower) ||
        cm.en.toLowerCase().includes(qLower)
      );
      let score = 0;
      if (!q) score = p.coordinate_verified ? 200 : 100;
      else if (code === qUpper) score = 1000;
      else if (cn === qLower || enLower === qLower) score = 920;
      else if (qUpper.length === 3 && shortCode === qUpper) score = 860;
      else if (code.startsWith(qUpper)) score = 740;
      else if (cn.startsWith(qLower) || enLower.startsWith(qLower)) score = 650;
      else if (cn.includes(qLower) || enLower.includes(qLower)) score = 520;
      else if (code.includes(qUpper)) score = 380;
      else if (countryMatch) score = 300;
      else continue;
      if (p.coordinate_verified) score += 30;
      items.push({ ...p, country_code: cc, has_schedule: Boolean(PORTS[code]), source: "local_instant", _score: score });
    }
    items.sort((a, b) => {
      if (q) {
        if (b._score !== a._score) return b._score - a._score;
      }
      const ca = getCountryMeta(a.country_code).order;
      const cb = getCountryMeta(b.country_code).order;
      if (ca !== cb) return ca - cb;
      return String(a.port_code || "").localeCompare(String(b.port_code || ""));
    });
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

  function collectRecentPortsForRole(role) {
    const seen = new Set();
    const out = [];
    const pushCode = (code, tagLabel) => {
      const upper = String(code || "").toUpperCase();
      if (!upper || seen.has(upper) || !PORTS[upper]) return;
      seen.add(upper);
      out.push({ ...PORTS[upper], has_schedule: true, _quickTag: tagLabel });
    };
    for (const fav of state.favoriteRoutes) pushCode(role === "origin" ? fav.origin : fav.destination, state.lang === "zh" ? "收藏" : "Saved");
    for (const rec of state.recentQueries) pushCode(role === "origin" ? rec.origin : rec.destination, state.lang === "zh" ? "最近" : "Recent");
    return out.slice(0, 6);
  }

  function renderPortSuggestList(role, items, meta = {}) {
    const field = $(role === "origin" ? "originField" : "destinationField");
    const listEl = $(role === "origin" ? "originSuggestList" : "destinationSuggestList");
    const input = $(role === "origin" ? "originSearchInput" : "destinationSearchInput");
    const currentCode = $(role === "origin" ? "originSelect" : "destinationSelect")?.value || "";
    if (!field || !listEl || !input) return;

    const isBrowseEmpty = !String(meta.query || "").trim();
    const selectedOrigin = $("originSelect")?.value || "";
    const reachInfo = role === "destination" && selectedOrigin ? state.reachableByOrigin[selectedOrigin] : null;
    let mergedItems = Array.isArray(items) ? [...items] : [];

    // Deduplicate & enrich country code
    const dedupMap = new Map();
    for (const p of mergedItems) {
      const code = String(p?.port_code || "").trim().toUpperCase();
      if (!code || (role === "destination" && code === selectedOrigin)) continue;
      if (!dedupMap.has(code)) {
        dedupMap.set(code, { ...p, port_code: code, country_code: String(p.country_code || code.slice(0, 2)).toUpperCase() });
      }
    }
    if (role === "destination" && reachInfo && isBrowseEmpty) {
      for (const rItem of reachInfo.items || []) {
        const rCode = String(rItem.port_code || "").toUpperCase();
        if (!rCode || rCode === selectedOrigin || dedupMap.has(rCode)) continue;
        dedupMap.set(rCode, PORTS[rCode] || {
          port_code: rCode,
          port_name: rItem.port_name,
          port_name_cn: rItem.port_name_cn,
          country_code: String(rItem.country_code || rCode.slice(0, 2)).toUpperCase(),
          has_schedule: true
        });
      }
    }
    mergedItems = [...dedupMap.values()];

    // Sort by Country first (when browsing or multi-country), and inside each country prioritize reachable schedules
    mergedItems.sort((a, b) => {
      if (!isBrowseEmpty) {
        const qU = String(meta.query || "").trim().toUpperCase();
        const aExact = a.port_code === qU || (qU.length === 3 && a.port_code.slice(2) === qU) || String(a.port_name_cn || "").toUpperCase() === qU ? 1 : 0;
        const bExact = b.port_code === qU || (qU.length === 3 && b.port_code.slice(2) === qU) || String(b.port_name_cn || "").toUpperCase() === qU ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;
      }
      const ca = getCountryMeta(a.country_code).order;
      const cb = getCountryMeta(b.country_code).order;
      if (ca !== cb) return ca - cb;
      if (a.country_code !== b.country_code) return a.country_code.localeCompare(b.country_code);
      if (role === "destination" && reachInfo) {
        const ra = reachInfo.map[a.port_code];
        const rb = reachInfo.map[b.port_code];
        const aHas = ra && ra.total_count > 0 ? 1 : 0;
        const bHas = rb && rb.total_count > 0 ? 1 : 0;
        if (aHas !== bHas) return bHas - aHas;
        if (aHas && bHas) {
          return (rb.direct_count - ra.direct_count) || (rb.transshipment_count - ra.transshipment_count);
        }
      }
      return a.port_code.localeCompare(b.port_code);
    });

    const ctrl = state.portSuggestCtrl[role] || { items: [], activeIndex: -1 };
    ctrl.items = mergedItems;
    ctrl.activeIndex = mergedItems.length ? 0 : -1;
    state.portSuggestCtrl[role] = ctrl;

    if (!mergedItems.length) {
      listEl.innerHTML = `<div class="port-suggest-empty">${escapeHtml(state.lang === "zh" ? "未找到匹配的 SITC 港口" : "No matching SITC port found")}</div>`;
    } else {
      const basisBarHtml = (role === "destination" && reachInfo)
        ? `<div class="sx-suggest-basis-bar"><span>按国家分组 · 标示班次（基于当前船期快照）</span><span>${escapeHtml(selectedOrigin)} 出发</span></div>`
        : `<div class="sx-suggest-basis-bar"><span>按国家分组 · 支持中英文/小写港口代码</span><span>${mergedItems.length} 港</span></div>`;
      let lastCc = "";
      const rowsHtml = mergedItems.map((p, idx) => {
        const code = String(p.port_code || "").toUpperCase();
        const cc = String(p.country_code || code.slice(0, 2)).toUpperCase();
        const cm = getCountryMeta(cc);
        let groupHeader = "";
        if (cc !== lastCc) {
          lastCc = cc;
          groupHeader = `<div class="sx-port-country-head"><span>${escapeHtml(cm.zh)} · ${escapeHtml(cm.en)}</span><small>${escapeHtml(cc)}</small></div>`;
        }
        const cn = p.port_name_cn && p.port_name_cn !== p.port_name ? p.port_name_cn : p.port_name;
        const en = p.port_name || code;
        let reachHtml = "";
        if (role === "destination" && reachInfo) {
          const stat = reachInfo.map[code];
          if (stat && stat.total_count > 0) {
            reachHtml = `<span class="sx-port-reach-tag">直达 ${stat.direct_count} · 中转 ${stat.transshipment_count}</span>`;
          } else {
            reachHtml = `<span class="sx-port-reach-tag muted">暂无班期</span>`;
          }
        } else if (p._quickTag || p.has_schedule) {
          const liveLabel = p._quickTag || (state.lang === "zh" ? "有航次" : "Active");
          reachHtml = `<span class="port-suggest-live">${escapeHtml(liveLabel)}</span>`;
        }
        return `${groupHeader}
          <button type="button" class="port-suggest-item ${idx === 0 ? "active" : ""} ${code === currentCode ? "selected" : ""}" role="option" data-role="${role}" data-port-idx="${idx}">
            <span class="port-suggest-names">
              <strong>${escapeHtml(cn)}</strong>
              <small>${escapeHtml(en)}</small>
            </span>
            <span class="port-suggest-meta">
              ${reachHtml}
              <span class="port-suggest-code">${escapeHtml(code)}</span>
            </span>
          </button>`;
      }).join("");
      const sourceText = state.lang === "zh" ? "SITC 港口库 · 支持大小写代码/中英文/国家 · ↑↓ Enter" : "SITC Port Index · ↑↓ Enter";
      listEl.innerHTML = `${basisBarHtml}${rowsHtml}<div class="port-suggest-foot"><span>${escapeHtml(sourceText)}</span><span>${mergedItems.length}</span></div>`;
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

    // Instant 0ms local render first (never lag showing stale default ports while typing!)
    const localItems = searchLocalPortsFallback(q, q ? 40 : 140);
    if (localItems.length || !q) {
      renderPortSuggestList(role, localItems, { query: q, api_status: "local_instant" });
    }

    // Only hit backend port search if user typed a keyword and local matches are sparse (< 8)
    if (!q || localItems.length >= 8) return;

    const cacheKey = `${q.toUpperCase()}|25`;
    const cached = state.portSearchCache.get(cacheKey);
    if (cached && (Date.now() - cached.at) < 60_000) {
      const merged = [...localItems, ...cached.items];
      renderPortSuggestList(role, merged, { ...cached.meta, query: q });
      return;
    }

    if (ctrl.abort) ctrl.abort.abort();
    const abort = new AbortController();
    ctrl.abort = abort;

    try {
      const resp = await fetch(apiUrl(`api/sitc/ports/search?q=${encodeURIComponent(q)}&limit=25`), {
        cache: "no-store",
        signal: abort.signal
      });
      if (seq !== ctrl.seq) return;
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      const items = Array.isArray(data.items) ? data.items : [];
      state.portSearchCache.set(cacheKey, { at: Date.now(), items, meta: data });
      renderPortSuggestList(role, [...localItems, ...items], { ...data, query: q });
    } catch (err) {
      if (err?.name === "AbortError" || seq !== ctrl.seq) return;
      if (!localItems.length) {
        renderPortSuggestList(role, [], { query: q, api_status: "error_fallback" });
      }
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
      if (listEl.classList.contains("hidden")) {
        queryPortSuggestions(role, "", { showAllIfEmpty: true });
      }
    });

    input.addEventListener("click", () => {
      closePortSuggest(otherRole);
      if (listEl.classList.contains("hidden")) {
        queryPortSuggestions(role, "", { showAllIfEmpty: true });
      }
    });

    input.addEventListener("input", () => {
      closePortSuggest(otherRole);
      clearTimeout(ctrl.timer);
      const q = input.value.trim();
      queryPortSuggestions(role, q, { showAllIfEmpty: true });
    });

    btn?.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      closePortSuggest(otherRole);
      if (!listEl.classList.contains("hidden")) {
        closePortSuggest(role);
      } else {
        input.focus();
        if (listEl.classList.contains("hidden")) {
          queryPortSuggestions(role, "", { showAllIfEmpty: true });
        }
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
      const resp = await fetch(apiUrl("api/sitc/network"), { cache: "no-store" });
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
      const resp = await fetch(apiUrl("api/sitc/sync?force=1"), { method: "POST" });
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

  // Live Server Rate Table (maintained via /api/rates — zero legacy hardcoded prices)
  const FRONTEND_POD_ALIASES = {
    CNTSN: "CNTXG",
    CNSHG: "CNSHA",
    IDBTH: "IDBAT",
    THBMT: "THBKK",
    KHSIH: "KHSHV",
    KHPNH: "KHPPH",
    PHCGY: "PHCDO",
    PHMNL: "PHMNS"
  };
  let SERVER_RATES_STORE = { items: [], origins: [], warnings: [], updated_at: "", source_label: "" };
  let SERVER_RATES_INDEX = new Map();
  let SERVER_ACTIVE_AGREEMENT = null; // { code, valid, matched, originCode, podCode, rate20, rate40, includes, via, originDd, destDd, ... }

  async function lookupAgreementOnServer(code, originCode, destinationCode) {
    const cleanCode = String(code || "").trim().toUpperCase();
    const pol = String(originCode || state.selectedSchedule?.origin || $("originSelect")?.value || "").trim().toUpperCase();
    const pod = String(destinationCode || state.selectedSchedule?.destination || $("destinationSelect")?.value || "").trim().toUpperCase();
    if (!cleanCode) {
      SERVER_ACTIVE_AGREEMENT = null;
      if (state.selectedSchedule) renderFloatingSchedule(state.selectedSchedule);
      return null;
    }
    try {
      const qs = new URLSearchParams({ code: cleanCode, origin: pol, destination: pod });
      const resp = await fetch(apiUrl(`api/agreements/lookup?${qs.toString()}`), { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      SERVER_ACTIVE_AGREEMENT = { ...data, code: cleanCode, queryOrigin: pol, queryPod: pod };
      if (state.selectedSchedule) renderFloatingSchedule(state.selectedSchedule);
      return SERVER_ACTIVE_AGREEMENT;
    } catch (err) {
      console.warn("[sitc-live] Agreement lookup error:", err.message);
      return { ok: false, valid: false, matched: false, code: cleanCode, reason: "LOOKUP_ERROR" };
    }
  }

  function rebuildServerRatesIndex(payload) {
    SERVER_RATES_STORE = {
      items: Array.isArray(payload?.items) ? payload.items : [],
      origins: Array.isArray(payload?.origins) ? payload.origins : [],
      warnings: Array.isArray(payload?.warnings) ? payload.warnings : [],
      updated_at: payload?.updated_at || "",
      source_label: payload?.source_label || ""
    };
    const idx = new Map();
    for (const item of SERVER_RATES_STORE.items) {
      if (!item?.originCode || !item?.podCode) continue;
      idx.set(`${String(item.originCode).toUpperCase()}|${String(item.podCode).toUpperCase()}`, item);
    }
    SERVER_RATES_INDEX = idx;
    DEFAULT_BASE_RATES = {};
    DEFAULT_BASE_RATE_PERIODS = [];
    state.baseRates = {};
    window.dispatchEvent(new CustomEvent("sitc:rates-updated", { detail: SERVER_RATES_STORE }));
  }

  async function loadServerRates() {
    try {
      const resp = await fetch(apiUrl("api/rates"), { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      if (data?.ok) {
        rebuildServerRatesIndex(data);
        return true;
      }
    } catch (err) {
      console.warn("[sitc-live] Server rates load skipped:", err.message);
    }
    return false;
  }

  function lookupMaintainedRate(originCode, destinationCode) {
    const pol = String(originCode || state.selectedSchedule?.origin || $("originSelect")?.value || "").trim().toUpperCase();
    const rawPod = String(destinationCode || state.selectedSchedule?.destination || $("destinationSelect")?.value || "").trim().toUpperCase();
    if (!pol || !rawPod) return null;
    const aliasPod = FRONTEND_POD_ALIASES[rawPod] || rawPod;
    const rec = SERVER_RATES_INDEX.get(`${pol}|${rawPod}`) || SERVER_RATES_INDEX.get(`${pol}|${aliasPod}`) || null;
    if (!rec || !Number.isFinite(Number(rec.rate20)) || !Number.isFinite(Number(rec.rate40))) return null;
    return {
      ...rec,
      rate20: Number(rec.rate20),
      rate40: Number(rec.rate40),
      includes: rec.includes || "INCL LSS",
      ft: rec.ft || "—",
      hasRate: true
    };
  }

  async function loadCloudRatesIfConfigured() {
    // Legacy Supabase demo prices removed; load strictly from maintained /api/rates store
    return loadServerRates();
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
  function selectedRate(destination, etd = "", originOverride = "") {
    const pol = String(originOverride || state.selectedSchedule?.origin || $("originSelect")?.value || "").trim().toUpperCase();
    const pod = String(destination || "").trim().toUpperCase();
    const publicRate = lookupMaintainedRate(pol, pod);
    state.activeAgreement = null;

    if (
      SERVER_ACTIVE_AGREEMENT &&
      SERVER_ACTIVE_AGREEMENT.valid &&
      SERVER_ACTIVE_AGREEMENT.matched &&
      SERVER_ACTIVE_AGREEMENT.originCode === pol &&
      (SERVER_ACTIVE_AGREEMENT.podCode === pod || SERVER_ACTIVE_AGREEMENT.queryPod === pod)
    ) {
      state.activeAgreement = SERVER_ACTIVE_AGREEMENT;
      return {
        ...SERVER_ACTIVE_AGREEMENT,
        hasRate: SERVER_ACTIVE_AGREEMENT.rate20 !== null || SERVER_ACTIVE_AGREEMENT.rate40 !== null,
        locked: true,
        isAgreement: true,
        code: SERVER_ACTIVE_AGREEMENT.agreementCode || SERVER_ACTIVE_AGREEMENT.code
      };
    }

    return publicRate
      ? { ...publicRate, hasRate: true, locked: false, isAgreement: false }
      : { hasRate: false, originCode: pol, podCode: pod, rate20: null, rate40: null, includes: "", ft: "—", locked: false, isAgreement: false };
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
    map?.getContainer?.()?.classList.remove("sx-route-active");
    if (typeof updatePortLabelDensity === "function") updatePortLabelDensity();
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
  function addRouteStopMarker(call, role, roleText = "", overrideCoord = null) {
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
    const latLng = Array.isArray(overrideCoord) && overrideCoord.length >= 2
      ? overrideCoord
      : [p.latitude, p.longitude];
    const marker = L.marker(latLng, {
      icon: portIcon(call.portCode, role),
      zIndexOffset: role === "destination" ? 560 : role === "transfer-hub" ? 540 : role === "origin" ? 520 : 420
    }).addTo(map);
    marker.on("mouseover", () => {
      window.dispatchEvent(new CustomEvent("sitc:map-port-hover", { detail: { portCode: call.portCode } }));
    });
    marker.on("mouseout", () => {
      window.dispatchEvent(new CustomEvent("sitc:map-port-hover", { detail: { portCode: null } }));
    });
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
    const isMobile = window.innerWidth < 1100;
    const options = {
      paddingTopLeft: isMobile ? [20, 48] : [48, 52],
      paddingBottomRight: isMobile ? [20, 48] : [48, 72],
      maxZoom: 6.5,
      animate: animated,
      duration: animated ? 0.35 : 0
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

  function haversineKmLocal(lat1, lng1, lat2, lng2) {
    const r = 6371.0088;
    const toRad = Math.PI / 180;
    const dLat = (lat2 - lat1) * toRad;
    const dLng = (lng2 - lng1) * toRad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2;
    return r * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function adjustLngNear(lng, refLng) {
    if (!Number.isFinite(refLng)) return lng;
    let out = lng;
    while (out - refLng > 180) out -= 360;
    while (out - refLng < -180) out += 360;
    return out;
  }

  function buildSeaWaypointMetrics(points) {
    if (!Array.isArray(points) || points.length < 2) return null;
    const cumDistances = [0];
    let totalDist = 0;
    for (let i = 1; i < points.length; i += 1) {
      totalDist += haversineKmLocal(points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]);
      cumDistances.push(totalDist);
    }
    return {
      waypoints: points,
      cumDistances,
      totalDist: Math.max(0.001, totalDist)
    };
  }

  function buildSimulationTimeline(schedule) {
    if (!schedule || schedule.sea_route_status !== "ok") return null;
    const legs = Array.isArray(schedule?.legs) ? schedule.legs : [];
    const phases = [];
    let cursorMs = null;

    for (let legIdx = 0; legIdx < legs.length; legIdx += 1) {
      const leg = legs[legIdx];
      if (leg.sea_path_status !== "ok" || !Array.isArray(leg.sea_segments) || !leg.sea_segments.length) {
        return null;
      }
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

      if (stops.length < 2) return null;

      if (legIdx > 0 && phases.length) {
        const prevPhase = phases[phases.length - 1];
        const prevLeg = legs[legIdx - 1];
        const tsStart = prevPhase.endMs;
        const nextDepart = stops[0].etdMs ?? parseMsSafe(leg.depart) ?? (tsStart + 6 * 3_600_000);
        const tsEnd = Math.max(tsStart + 60_000, nextDepart);
        const firstHopPts = leg.sea_segments[0]?.points;
        const hubLat = firstHopPts?.[0]?.[0] ?? stops[0].lat;
        const hubLng = firstHopPts?.[0]?.[1] ?? stops[0].lng;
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
          startLat: hubLat,
          startLng: hubLng,
          endLat: hubLat,
          endLng: hubLng,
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
        const seg = leg.sea_segments[i] || leg.sea_segments.find((s) => s.from_port === curr.portCode && s.to_port === next.portCode);
        const metrics = buildSeaWaypointMetrics(seg?.points);
        if (!metrics) return null;

        const wPts = metrics.waypoints;
        const startPt = wPts[0];
        const nextPt = wPts[1];
        const initialBearing = bearingDegrees(startPt[0], startPt[1], nextPt[0], nextPt[1]);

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
            startLat: startPt[0],
            startLng: startPt[1],
            endLat: startPt[0],
            endLng: startPt[1],
            bearingDeg: initialBearing,
            startMs: dwellStart,
            endMs: dwellEnd
          });
          cursorMs = dwellEnd;
        }

        const depMs = Math.max(cursorMs ?? (curr.etdMs ?? Date.now()), curr.etdMs ?? (cursorMs ?? Date.now()));
        const arrMs = Math.max(depMs + 3_600_000, next.etaMs ?? (depMs + 12 * 3_600_000));
        const lastPt = wPts[wPts.length - 1];
        phases.push({
          kind: "move",
          legIndex: legIdx,
          vessel: leg.vessel,
          voyage: leg.voyage,
          fromPort: curr.portCode,
          toPort: next.portCode,
          fromEtd: curr.etd || curr.eta,
          nextEta: next.eta || next.etd,
          startLat: startPt[0],
          startLng: startPt[1],
          endLat: lastPt[0],
          endLng: lastPt[1],
          waypoints: metrics.waypoints,
          cumDistances: metrics.cumDistances,
          totalDist: metrics.totalDist,
          bearingDeg: initialBearing,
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

    let lat = phase.startLat;
    let lng = phase.startLng;
    let liveBearingDeg = phase.bearingDeg || 0;

    if (phase.kind === "move" && Array.isArray(phase.waypoints) && phase.waypoints.length >= 2) {
      const targetDist = ratio * (phase.totalDist || 1);
      const cum = phase.cumDistances;
      const wPts = phase.waypoints;
      let segIdx = cum.length - 2;
      for (let k = 0; k < cum.length - 1; k += 1) {
        if (targetDist <= cum[k + 1]) {
          segIdx = k;
          break;
        }
      }
      const d0 = cum[segIdx];
      const d1 = cum[segIdx + 1];
      const segRatio = d1 > d0 ? (targetDist - d0) / (d1 - d0) : 0;
      const [latA, lngA] = wPts[segIdx];
      const [latB, lngB] = wPts[segIdx + 1];
      lat = latA + (latB - latA) * segRatio;
      lng = lngA + (lngB - lngA) * segRatio;
      liveBearingDeg = bearingDegrees(latA, lngA, latB, lngB);
    } else if (phase.kind === "move") {
      lat = phase.startLat + (phase.endLat - phase.startLat) * ratio;
      lng = phase.startLng + (phase.endLng - phase.startLng) * ratio;
    }

    return {
      simTimeMs: clamped,
      progress,
      arrived,
      phase,
      lat,
      lng,
      bearingDeg: liveBearingDeg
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
    if (state.view !== "schedule" || !timeline || !evalState || !mapVisible()) {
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
    const bearing = evalState.bearingDeg ?? ph.bearingDeg ?? 90;
    const markerSignature = `${ph.vessel}|${ph.voyage}|${ph.legIndex}|${Math.round(bearing / 10)}|${isDwell ? 1 : 0}`;

    if (!state.sim.vesselMarker) {
      state.sim.vesselMarker = L.marker([evalState.lat, evalState.lng], {
        icon: createSimVesselIcon(ph.vessel, ph.voyage, ph.legIndex, bearing, isDwell),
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
        state.sim.vesselMarker.setIcon(createSimVesselIcon(ph.vessel, ph.voyage, ph.legIndex, bearing, isDwell));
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
    if (schedule.map_full_route_allowed === false || schedule.evidence_level === "QUERY_PAIR_EVIDENCE_ONLY" || schedule.sea_route_status === "blocked_incomplete_rotation") {
      return;
    }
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

  // Zoom-adaptive port label tiers:
  //   - Low zoom (zoom < 5.75): ONLY 1 country anchor per country (~9 labels) for clean regional orientation
  //   - Mid zoom (5.75 <= zoom < 7.25): Add key regional ports inside viewport
  //   - High zoom (zoom >= 7.25): Adaptively show all port labels inside viewport
  //   - Route active: Hide ALL background port tooltips so the sea route & active route stops are 100% unobstructed
  const COUNTRY_ANCHOR_PORTS = new Set([
    "MYKCH", "CNSHA", "SGSIN", "JPTYO", "KRPUS", "VNSGN", "THLCH", "PHMNS", "IDJKT"
  ]);
  const REGIONAL_HUB_PORTS = new Set([
    "MYBTU", "MYBKI", "MYPKG", "MYWSP", "CNSHK", "CNNSA", "CNXMN", "CNNGB", "CNTAO",
    "CNTXG", "CNDLC", "HKHKG", "TWKHH", "VNHPH", "JPOSA", "JPNGO", "KRINC", "IDSUB",
    "THBKK", "PHCEB", "KHSHV"
  ]);

  function getPortZoomTier(code) {
    if (COUNTRY_ANCHOR_PORTS.has(code)) return "anchor";
    if (REGIONAL_HUB_PORTS.has(code)) return "regional";
    return "local";
  }

  function updatePortLabelDensity() {
    if (!map || !mapVisible()) return;
    const container = map.getContainer?.();
    const zoom = typeof map.getZoom === "function" ? map.getZoom() : 4;
    const routeActive = Boolean(container?.classList.contains("sx-route-active") || state.lineLayers.length > 0);
    if (container) {
      container.classList.toggle("sx-zoom-low", zoom < 5.75);
      container.classList.toggle("sx-zoom-mid", zoom >= 5.75 && zoom < 7.25);
      container.classList.toggle("sx-zoom-high", zoom >= 7.25);
    }

    const bounds = typeof map.getBounds === "function" && map.getBounds().isValid() ? map.getBounds().pad(0.08) : null;
    const orig = $("originSelect")?.value || "";
    const dest = $("destinationSelect")?.value || "";

    for (const marker of state.permanentMarkers) {
      const code = marker._portCode;
      const tier = marker._zoomTier || "local";
      const isSelected = code === orig || code === dest;

      if (routeActive) {
        // Unobstructed route view: close all background permanent tooltips and fade non-route dots
        marker.setStyle({
          radius: 4.2,
          weight: 1.5,
          fillOpacity: 0.34,
          opacity: 0.42
        });
        if (marker.getTooltip()) {
          const tt = marker.getTooltip();
          if (tt.options.permanent) {
            marker.closeTooltip();
          }
        }
        continue;
      }

      // Network browse mode: restore clear dots & zoom-adaptive permanent labels
      marker.setStyle({
        radius: isSelected ? 8.5 : (tier === "anchor" ? 6.8 : 5.5),
        weight: isSelected ? 3.5 : 2.5,
        fillOpacity: 1,
        opacity: 1
      });

      const inView = !bounds || bounds.contains(marker.getLatLng());
      const shouldShowLabel = inView && (
        isSelected ||
        tier === "anchor" ||
        (zoom >= 5.75 && tier === "regional") ||
        (zoom >= 7.25)
      );

      if (marker.getTooltip()) {
        if (shouldShowLabel) {
          marker.openTooltip();
        } else {
          marker.closeTooltip();
        }
      }
    }
  }

  map.on("zoomend moveend", () => {
    updatePortLabelDensity();
  });

  function renderAllPortMarkers() {
    clearPermanentPortMarkers();
    if (!mapVisible()) return;
    const orig = $("originSelect")?.value;
    const dest = $("destinationSelect")?.value;

    MAP_PORT_KEYS.forEach((code) => {
      const p = PORTS[code];
      if (!p || !p.coordinate_verified) return;
      const isActive = code === orig || code === dest;
      const tier = getPortZoomTier(code);
      const marker = L.circleMarker([p.latitude, p.longitude], {
        radius: isActive ? 8.5 : (tier === "anchor" ? 6.8 : 5.5),
        color: "#ffffff",
        weight: isActive ? 3.5 : 2.5,
        fillColor: portColor(code),
        fillOpacity: 1,
        opacity: 1,
        className: `port-hit-area tier-${tier}`,
        bubblingMouseEvents: false
      }).addTo(map);
      marker._portCode = code;
      marker._zoomTier = tier;

      marker.bindTooltip(`${portName(code)} · ${code}`, {
        permanent: true,
        interactive: true,
        direction: tooltipDirection(code),
        offset: [0, 8],
        className: `port-click-tooltip tier-${tier} ${isActive ? "available" : ""}`,
        opacity: isActive ? 1 : 0.9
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
      marker.on("mouseover", () => {
        if (!marker.isTooltipOpen()) marker.openTooltip();
      });
      marker.on("mouseout", () => {
        // Re-apply density rule on mouseout so hover-opened tooltips close cleanly
        const container = map.getContainer?.();
        if (container?.classList.contains("sx-route-active") || state.lineLayers.length > 0) {
          marker.closeTooltip();
        } else {
          updatePortLabelDensity();
        }
      });
      marker.on("tooltipopen", tagTooltip);
      state.permanentMarkers.push(marker);
    });

    updatePortLabelDensity();
    requestAnimationFrame(() => {
      state.permanentMarkers.forEach((m) => {
        const el = m.getTooltip()?.getElement();
        if (el) {
          el.dataset.port = m._portCode;
          el.setAttribute("role", "button");
          el.setAttribute("tabindex", "0");
        }
      });
    });
  }

  async function openPortInspectorPopup(portCode, marker) {
    const p = portRecord(portCode);
    state.selectedPortPopupCode = portCode;
    closeCustomDatePanel({ applyIfDirty: false });
    const loadingHtml = `
      <div class="port-popup-box sx-compact-popup">
        <div class="port-popup-head"><strong>${escapeHtml(portName(portCode))}</strong><span class="port-popup-code">${escapeHtml(portCode)}</span></div>
        <div class="port-popup-meta">${escapeHtml(p.country_code)} · ${state.lang === "zh" ? "读取挂靠航次…" : "Loading calls…"}</div>
      </div>
    `;
    marker.bindPopup(loadingHtml, { maxWidth: 256, minWidth: 224, autoPan: true, className: "sx-maritime-popup" }).openPopup();

    try {
      const resp = await fetch(apiUrl(`api/sitc/ports/${encodeURIComponent(portCode)}`), { cache: "no-store" });
      const data = await resp.json();
      const calls = Array.isArray(data.calls) ? data.calls : [];
      const callsHtml = calls.slice(0, 6).map((c) => `
        <div class="port-popup-call" data-popup-voyage="${escapeHtml(c.voyage_id)}">
          <b>${escapeHtml(c.vessel_name)} ${escapeHtml(c.voyage_number)}</b>
          <span>ETD ${escapeHtml(formatDateTimeShort(c.etd).slice(5))} → ${escapeHtml(c.next_port ? portName(c.next_port.portCode) : "终点")}</span>
        </div>
      `).join("") || `<div class="port-popup-meta">${state.lang === "zh" ? "当前窗口暂无航次" : "No voyages"}</div>`;

      marker.setPopupContent(`
        <div class="port-popup-box sx-compact-popup">
          <div class="port-popup-head"><strong>${escapeHtml(portName(portCode))}</strong><span class="port-popup-code">${escapeHtml(portCode)}</span></div>
          <div class="port-popup-meta">${escapeHtml(p.port_name || portCode)} · ${escapeHtml(p.country_code)} · ${state.lang === "zh" ? `靠泊 ${calls.length} 航次` : `${calls.length} calls`}</div>
          <div class="port-popup-actions">
            <button type="button" class="port-popup-btn" data-set-origin="${escapeHtml(portCode)}">${state.lang === "zh" ? "设为起运港" : "Set POL"}</button>
            <button type="button" class="port-popup-btn primary" data-set-dest="${escapeHtml(portCode)}">${state.lang === "zh" ? "设为目的港" : "Set POD"}</button>
          </div>
          ${calls.length ? `<details class="sx-popup-details"><summary>${state.lang === "zh" ? `查看近期 ${Math.min(6, calls.length)} 条靠泊航次 ▾` : `View ${Math.min(6, calls.length)} calls ▾`}</summary><div class="port-popup-calls">${callsHtml}</div></details>` : ""}
        </div>
      `);
    } catch (err) {
      marker.setPopupContent(`<div class="port-popup-box sx-compact-popup"><strong>${escapeHtml(portCode)}</strong><div class="port-popup-meta">${escapeHtml(err.message)}</div></div>`);
    }
  }

  async function drawVoyageOnMap(voyage) {
    if (!voyage || !Array.isArray(voyage.port_calls)) return;
    const allCalls = [...voyage.port_calls].sort((a, b) => Number(a.itemNo) - Number(b.itemNo));
    const verifiedCalls = allCalls.filter((c) => PORTS[c.portCode]?.coordinate_verified);
    if (verifiedCalls.length < 2) {
      clearMapRoute();
      showToast(t("routeUnavailable"));
      setStatus(t("routeUnavailable"), "warn");
      return;
    }
    if (!mapVisible()) return;
    clearMapRoute();
    const reqToken = ++state.voyageRouteSeq;
    renderRotationWidget(allCalls, `${voyage.vessel_name} ${voyage.voyage_number}`);
    renderFloatingVoyage(voyage);
    $("floatingCard").classList.add("show");
    setStatus(state.lang === "zh" ? "正在计算海上航线几何…" : "Computing maritime sea path…", "ok");

    try {
      const resp = await fetch(apiUrl("api/sitc/maritime-route"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ portCalls: allCalls })
      });
      const data = await resp.json();
      if (reqToken !== state.voyageRouteSeq) return;

      const stopPoints = verifiedCalls.map((c) => [PORTS[c.portCode].latitude, PORTS[c.portCode].longitude]);
      if (!resp.ok || data.sea_route_status !== "ok" || !Array.isArray(data.sea_points) || data.sea_points.length < 2) {
        verifiedCalls.forEach((c, idx) => {
          const role = idx === 0 ? "origin" : idx === verifiedCalls.length - 1 ? "destination" : "transit";
          addRouteStopMarker(c, role);
        });
        state.routePoints = stopPoints;
        if (stopPoints.length) fitRoute(true, true);
        if ($("floatRouteText")) $("floatRouteText").textContent = t("routeUnavailable");
        setStatus(t("routeUnavailable"), "warn");
        showToast(t("routeUnavailable"));
        return;
      }

      const alignedPts = data.sea_points;
      const segs = Array.isArray(data.sea_segments) ? data.sea_segments : [];
      drawMultiLegPaths([{ points: alignedPts }]);
      verifiedCalls.forEach((c, idx) => {
        const role = idx === 0 ? "origin" : idx === verifiedCalls.length - 1 ? "destination" : "transit";
        let overrideCoord = null;
        if (idx === 0 && alignedPts[0]) overrideCoord = alignedPts[0];
        else if (segs[idx - 1]?.points?.length) overrideCoord = segs[idx - 1].points[segs[idx - 1].points.length - 1];
        addRouteStopMarker(c, role, "", overrideCoord);
      });
      state.routeSignature = `voyage:${voyage.voyage_id}`;
      fitRoute(true, true);
      setStatus(`${voyage.vessel_name} ${voyage.voyage_number} · ${allCalls.map((c) => c.portCode).join(" → ")}`, "ok");
    } catch (err) {
      if (reqToken !== state.voyageRouteSeq) return;
      clearMapRoute();
      verifiedCalls.forEach((c, idx) => addRouteStopMarker(c, idx === 0 ? "origin" : idx === verifiedCalls.length - 1 ? "destination" : "transit"));
      setStatus(`${t("routeUnavailable")}: ${err.message}`, "warn");
      showToast(t("routeUnavailable"));
    }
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
    map?.getContainer?.()?.classList.add("sx-route-active");
    updatePortLabelDensity();

    const transferHubs = new Set(schedule.transshipment_ports || (schedule.via ? [schedule.via] : []));
    const legs = Array.isArray(schedule.legs) ? schedule.legs : [];
    const blockedByIncompleteEvidence =
      schedule.map_full_route_allowed === false ||
      schedule.evidence_level === "QUERY_PAIR_EVIDENCE_ONLY" ||
      schedule.sea_route_status === "blocked_incomplete_rotation";
    const hasVerifiedSeaGeometry =
      !blockedByIncompleteEvidence &&
      schedule.sea_route_status === "ok" &&
      legs.length > 0 &&
      legs.every((leg) => leg.sea_path_status === "ok" && Array.isArray(leg.sea_points) && leg.sea_points.length >= 2);

    const legSegments = [];
    const displayCalls = [];
    const seenStopMarkers = new Set();
    const stopBoundsPts = [];

    legs.forEach((leg, legIndex) => {
      const legCalls = Array.isArray(leg.portCalls) && leg.portCalls.length ? [...leg.portCalls].sort((a, b) => Number(a.itemNo) - Number(b.itemNo)) : [];
      const legSeaPts = Array.isArray(leg.sea_points) ? leg.sea_points : [];
      const refLng = legSeaPts.length ? legSeaPts[0][1] : null;
      const segs = Array.isArray(leg.sea_segments) ? leg.sea_segments : [];

      legCalls.forEach((c, idx) => {
        const p = PORTS[c.portCode];
        if (p && p.coordinate_verified) {
          let adjustedCoord = [p.latitude, p.longitude];
          if (hasVerifiedSeaGeometry) {
            if (idx === 0 && legSeaPts[0]) {
              adjustedCoord = legSeaPts[0];
            } else if (segs[idx - 1]?.points?.length) {
              adjustedCoord = segs[idx - 1].points[segs[idx - 1].points.length - 1];
            } else if (Number.isFinite(refLng)) {
              adjustedCoord = [p.latitude, adjustLngNear(p.longitude, refLng)];
            }
          }
          stopBoundsPts.push(adjustedCoord);

          const isOrig = legIndex === 0 && idx === 0;
          const isDest = legIndex === legs.length - 1 && idx === legCalls.length - 1;
          const isTransferHub = !isOrig && !isDest && ((idx === legCalls.length - 1 && legIndex < legs.length - 1) || (idx === 0 && legIndex > 0) || transferHubs.has(c.portCode));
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
            addRouteStopMarker(c, role, roleText, adjustedCoord);
          }
        }
        if (!(displayCalls.length && displayCalls[displayCalls.length - 1].portCode === c.portCode)) {
          displayCalls.push(c);
        }
      });
      if (hasVerifiedSeaGeometry && legSeaPts.length >= 2) {
        legSegments.push({ points: legSeaPts, leg });
      }
    });

    const firstLeg = legs[0];
    renderRotationWidget(displayCalls, firstLeg ? `${firstLeg.vessel} ${firstLeg.voyage}` : "SITC");

    if (blockedByIncompleteEvidence) {
      // Strictly distinguish query-pair evidence from full-voyage sea trajectory
      const warnText = state.lang === "zh"
        ? "仅命中查询港对片段证据（缺少完整挂靠港序或分支核验），已禁止绘制为完整海运航线"
        : "Query-pair fragment only (full port rotation unverified); full sea trajectory blocked";
      state.routePoints = stopBoundsPts;
      state.routeSignature = `${signature}:incomplete_evidence`;
      if (stopBoundsPts.length && fit) fitRoute(true, true);
      if ($("floatRouteText")) $("floatRouteText").textContent = warnText;
      setStatus(warnText, "warn");
      return;
    }

    if (!hasVerifiedSeaGeometry || !legSegments.length) {
      // Strictly forbid overland straight-line fallback (Requirement 5)
      state.routePoints = stopBoundsPts;
      state.routeSignature = `${signature}:unavailable`;
      if (stopBoundsPts.length && fit) fitRoute(true, true);
      if ($("floatRouteText")) $("floatRouteText").textContent = t("routeUnavailable");
      setStatus(t("routeUnavailable"), "warn");
      showToast(t("routeUnavailable"));
      return;
    }

    drawMultiLegPaths(legSegments);
    state.routeSignature = signature;
    if (fit) fitRoute(true, true);
    updatePortLabelDensity();
    stopSimulation({ clearMarker: true });
    if (schedule.sea_land_audit?.status === "WARNING" && Array.isArray(schedule.sea_land_audit.warnings) && schedule.sea_land_audit.warnings.length) {
      const uiState = deriveQueryCompletenessUiState();
      setStatus(`${portName(schedule.origin)} → ${portName(schedule.destination)} · ${state.lang === "zh" ? "独立岸线复核提示" : "Shoreline audit notice"} (${schedule.sea_land_audit.warnings[0]})`, uiState.level !== "ok" ? "warn" : "ok");
    }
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
      linksBox.innerHTML = state.scheduleError
        ? `<span style="color:var(--red);">${escapeHtml(t("scheduleApiErrorTitle"))}</span>`
        : `<span>${escapeHtml(state.lang === "zh" ? "同步航次后自动展示真实港口挂靠顺序" : "Port rotation appears after live sync")}</span>`;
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

  function deriveQueryCompletenessUiState() {
    const zh = state.lang === "zh";
    const qw = state.queryWindow;
    const rq = qw?.recovery_queue || null;
    const budgetExhausted = Boolean(qw?.budget_exhausted);
    const partialFailure = Boolean(qw?.partial_failure);
    const allFailed = Boolean(qw?.all_failed);
    const queueCapReached = Boolean(qw?.queue_cap_reached || rq?.queue_cap_reached);
    const candidatesTotal = Number(qw?.candidates_total ?? rq?.candidates_total ?? 0);
    const candidatesProcessed = Number(qw?.candidates_processed ?? rq?.candidates_processed ?? 0);
    const candidatesUnresolved = Number(qw?.candidates_unresolved ?? rq?.candidates_unresolved ?? 0);
    const deferredByQueueCap = Number(qw?.deferred_by_queue_cap ?? rq?.deferred_by_queue_cap ?? 0);
    const relevantIncomplete = Number(
      qw?.incomplete_breakdown?.relevant_incomplete_voyages ??
      qw?.incomplete_voyages_count ??
      state.incompleteVoyagesCount ??
      0
    );
    const queryPairOnlyCount = Number(qw?.query_pair_only_schedules_count ?? 0);
    const isStale = Boolean(state.syncMeta?.is_stale || qw?.data_completeness === "stale_snapshot_fallback");

    if (state.scheduleError || qw?.data_completeness === "api_failed") {
      return {
        category: "failed",
        level: "error",
        isGlobalPartial: true,
        isComplete: false,
        budgetExhausted,
        queueCapReached,
        partialFailure,
        isStale,
        candidatesTotal,
        candidatesProcessed,
        candidatesUnresolved,
        deferredByQueueCap,
        relevantIncomplete,
        queryPairOnlyCount,
        shortNotice: zh ? `接口查询失败 (${state.scheduleError?.code || "ERROR"})` : `API error (${state.scheduleError?.code || "ERROR"})`,
        warningItems: []
      };
    }

    const warningItems = [];
    const shortTokens = [];

    if (budgetExhausted) {
      const scopesStr = (qw?.unfetched_scopes || []).filter((s) => !s.startsWith("queue_cap:")).slice(0, 3).join("、");
      warningItems.push(zh
        ? `实时补拉请求已达单次预算上限 (${qw.budget_used}/${qw.budget_max}${scopesStr ? `，未完成范围如 ${scopesStr}` : ""})；以下结果未全量覆盖，不完整查询不等同于官方无船期。`
        : `Live fetch budget exhausted (${qw.budget_used}/${qw.budget_max}); results are partial.`);
      shortTokens.push(zh ? `预算上限 ${qw.budget_used}/${qw.budget_max}` : `Budget ${qw.budget_used}/${qw.budget_max}`);
    }
    if (queueCapReached || candidatesUnresolved > 0) {
      const remQueue = deferredByQueueCap > 0 ? deferredByQueueCap : candidatesUnresolved;
      const deferredHint = (rq?.deferred_candidates || []).slice(0, 3).map((d) => d.baseId).join("、");
      warningItems.push(zh
        ? `候选恢复队列共 ${candidatesTotal} 条，本轮已处理 ${candidatesProcessed} 条，尚有 ${candidatesUnresolved} 条候选未完成整船恢复${queueCapReached ? `（含 ${remQueue} 条受单轮 12 条队列容量限制暂缓${deferredHint ? `：${deferredHint}` : ""}）` : ""}${deferredByQueueCap > 0 ? "；已验证航线可正常浏览，再次查询将顺延恢复剩余候选。" : "。"}`
        : `Recovery queue processed ${candidatesProcessed}/${candidatesTotal}; ${candidatesUnresolved} candidate(s) remaining${queueCapReached ? ` (${remQueue} queued beyond 12-item cap)` : ""}.`);
      shortTokens.push(zh
        ? `尚有 ${candidatesUnresolved}/${candidatesTotal} 条候选未处理`
        : `${candidatesUnresolved}/${candidatesTotal} candidates pending`);
    }
    if (partialFailure) {
      warningItems.push(zh
        ? `部分 V21 扩展窗口分片请求失败 (${qw.chunks_failed}/${qw.chunks_queried})，以下仅展示成功拉取/缓存结果，数据可能不完整。`
        : `Partial V21 fetch failure (${qw.chunks_failed}/${qw.chunks_queried} failed); results may be incomplete.`);
      shortTokens.push(zh ? `部分分片失败 (${qw.chunks_failed})` : `Partial failure (${qw.chunks_failed})`);
    }
    if (queryPairOnlyCount > 0) {
      warningItems.push(zh
        ? `当前结果含 ${queryPairOnlyCount} 条仅命中查询港对的片段记录，缺少整船挂靠港序或分支核验，已禁止其进入中转拼接及完整航线绘制。`
        : `${queryPairOnlyCount} query-pair-only record(s) downgraded and excluded from transshipment & full-route map geometry.`);
      shortTokens.push(zh ? `${queryPairOnlyCount} 条仅港对证据` : `${queryPairOnlyCount} query-pair only`);
    }
    if (relevantIncomplete > 0) {
      warningItems.push(zh
        ? `监测到 ${relevantIncomplete} 条与当前查询直接相关的航次缺乏完整挂靠或有效时间戳，已排除不可靠计算。`
        : `${relevantIncomplete} relevant incomplete voyage record(s) excluded from calculation.`);
      shortTokens.push(zh ? `${relevantIncomplete} 条关联不完整` : `${relevantIncomplete} incomplete`);
    }
    if (state.impreciseDateTransfersSkipped > 0) {
      warningItems.push(zh
        ? `监测到 ${state.impreciseDateTransfersSkipped} 条仅含日期、缺乏精确时刻的航段，已跳过亚日级中转衔接估算。`
        : `${state.impreciseDateTransfersSkipped} date-only call(s) skipped from sub-day transfer assembly.`);
    }
    if (state.carrierFilter?.excluded_total > 0) {
      const sampleStr = (state.carrierFilter.excluded_carriers_sample || []).slice(0, 4).join("、");
      warningItems.push(zh
        ? `已过滤 ${state.carrierFilter.excluded_total} 条第三方外订舱或未核验承运人记录${sampleStr ? `（如 ${sampleStr}）` : ""}，仅展示已核验 SITC 自营航次。`
        : `${state.carrierFilter.excluded_total} unverified or third-party carrier records excluded${sampleStr ? ` (${sampleStr})` : ""}.`);
    }
    if (isStale) {
      shortTokens.push(zh ? "缓存/非最新同步数据" : "Stale cache data");
      if (!budgetExhausted && !partialFailure) {
        warningItems.push(zh ? "当前显示来自本地缓存/较早同步快照（非实时最新），建议确认或点击“刷新同步”。" : "Showing cached/stale snapshot data.");
      }
    }

    const isGlobalPartial = Boolean(
      budgetExhausted ||
      partialFailure ||
      allFailed ||
      queueCapReached ||
      candidatesUnresolved > 0 ||
      relevantIncomplete > 0 ||
      queryPairOnlyCount > 0 ||
      (qw?.data_completeness && !["complete", "api_failed"].includes(qw.data_completeness))
    );
    const category = isGlobalPartial ? "partial" : (isStale ? "stale" : "complete");
    const level = category === "complete" ? "ok" : "warn";
    return {
      category,
      level,
      isGlobalPartial,
      isComplete: level === "ok",
      budgetExhausted,
      queueCapReached,
      partialFailure,
      isStale,
      candidatesTotal,
      candidatesProcessed,
      candidatesUnresolved,
      deferredByQueueCap,
      relevantIncomplete,
      queryPairOnlyCount,
      shortNotice: shortTokens.join(" · "),
      warningItems
    };
  }

  function buildScheduleTimelineHtml(s) {
    const zh = state.lang === "zh";
    return (s.legs || []).map((leg, legIdx) => {
      const calls = leg.portCalls || [];
      const handoffNotice = (legIdx > 0 && Number.isFinite(leg.waitBeforeHours))
        ? `<div class="leg-box"><div><b>${escapeHtml(zh ? `在 ${portName(leg.from)} 换船中转` : `Transshipment at ${portName(leg.from)}`)}</b><small>${escapeHtml(zh ? `衔接等待 ${leg.waitBeforeHours} 小时 · 官网日历计算` : `Wait ${leg.waitBeforeHours}h`)}</small></div><div class="leg-service"><small>${escapeHtml(zh ? "换乘二程/三程" : "Next Vessel")}</small><b>${escapeHtml(leg.vessel)} ${escapeHtml(leg.voyage)}</b></div></div>`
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
  }

  function setFloatingCardVisible(visible) {
    const show = Boolean(visible);
    $("floatingCard")?.classList.toggle("show", show);
    $("floatingSheetBackdrop")?.classList.toggle("show", show);
    $("floatingSheetBackdrop")?.setAttribute("aria-hidden", show ? "false" : "true");
  }

  function renderFloatingSchedule(schedule) {
    const rate = selectedRate(schedule.destination, schedule.etd, schedule.origin);
    const legPorts = [schedule.origin, ...(schedule.legs || []).map((l) => l.to)];
    const intermediate = legPorts.slice(1, -1);
    const isQueryPairOnly = schedule.evidence_level === "QUERY_PAIR_EVIDENCE_ONLY" || schedule.map_full_route_allowed === false;
    const uiState = deriveQueryCompletenessUiState();
    const zh = state.lang === "zh";
    $("floatKicker").textContent = isQueryPairOnly
      ? `⚠️ ${zh ? "仅港对片段证据（缺完整挂靠港序）" : "Query-Pair Evidence Only"}`
      : uiState.level === "warn"
        ? `⚠️ ${zh ? "部分查询范围未全量完成 · 请留意完整性提示" : "Partial query scope · Verify completeness"}`
        : (zh ? "✓ SITC 官方船期已核验" : "✓ Verified SITC Official Schedule");
    $("floatTitle").textContent = `${portName(schedule.origin)} → ${portName(schedule.destination)}`;
    $("floatSub").textContent = isQueryPairOnly
      ? (zh ? "已降级展示 · 不得视为已核验完整航线" : "Downgraded · Unverified full rotation")
      : (intermediate.length
        ? `${zh ? "经" : "Via"} ${intermediate.map(portName).join(" · ")} · ${schedule.transfers} ${t("transit")}`
        : `${t("direct")} · ${schedule.transfers} ${t("transit")}`);
    if ($("floatEtdValue")) $("floatEtdValue").textContent = formatDateTimeShort(schedule.etd);
    if ($("floatEtaValue")) $("floatEtaValue").textContent = formatDateTimeShort(schedule.eta);
    if ($("floatTransitDays")) {
      const dur = `${schedule.days ?? "—"} ${zh ? "天" : "d"}`;
      $("floatTransitDays").textContent = dur;
    }
    if ($("floatTransferTag")) {
      const waitDays = schedule.total_wait_hours > 0 ? Math.max(1, Math.round(schedule.total_wait_hours / 24)) : 0;
      $("floatTransferTag").textContent = schedule.transfers > 0
        ? `${schedule.transfers}${zh ? "转" : " T/S"}${waitDays > 0 ? (zh ? ` · 等待 ${waitDays} 天` : ` · Wait ${waitDays}d`) : ""}`
        : t("direct");
    }
    $("floatRate20").textContent = rate.hasRate ? `USD ${rate.rate20}` : t("noRateYet");
    $("floatRate40").textContent = rate.hasRate ? `USD ${rate.rate40}` : t("noRateYet");
    const basePriceNote = rate.hasRate ? `${rate.includes || ""} · FT ${rate.ft || ""}` : t("ratePendingNote");
    $("floatPriceNote").textContent = isQueryPairOnly
      ? (schedule.ambiguity_reason || (zh ? "仅从按港扩展接口命中端点记录，未取得整船全挂靠港序" : "Missing full port rotation evidence"))
      : (uiState.level === "warn" && uiState.shortNotice
        ? `⚠️ ${zh ? `当前路线已核验，但整个查询未全量完成（${uiState.shortNotice}）。` : `Route verified, but query is incomplete (${uiState.shortNotice}).`} ${basePriceNote}`
        : basePriceNote);
    $("floatVessel").textContent = (schedule.legs || []).map((l) => `${l.vessel} ${l.voyage}`).join(" → ");
    const waitDetail = schedule.transfers > 0 && intermediate.length
      ? (zh ? ` · 中转港：${intermediate.map(portName).join(" / ")}${schedule.total_wait_hours > 0 ? `（合计等 ${schedule.total_wait_hours}h）` : ""}` : ` · Via ${intermediate.map(portName).join(" / ")}`)
      : "";
    $("floatRouteText").textContent = isQueryPairOnly
      ? (zh ? `仅端点参考：${portName(schedule.origin)} → ${portName(schedule.destination)}（完整挂靠未验证）` : `Endpoints only: ${schedule.origin} → ${schedule.destination}`)
      : `${legPorts.map(portName).join(" → ")}${waitDetail}`;
    if ($("floatTimeline")) $("floatTimeline").innerHTML = buildScheduleTimelineHtml(schedule);

    const firstLeg = schedule.legs?.[0] || {};
    const displayCalls = [];
    for (const leg of schedule.legs || []) {
      const legCalls = Array.isArray(leg.portCalls) ? [...leg.portCalls].sort((a, b) => Number(a.itemNo) - Number(b.itemNo)) : [];
      for (const c of legCalls) {
        if (!(displayCalls.length && displayCalls[displayCalls.length - 1].portCode === c.portCode)) {
          displayCalls.push(c);
        }
      }
    }
    renderRotationWidget(displayCalls, firstLeg.vessel ? `${firstLeg.vessel} ${firstLeg.voyage}` : "SITC");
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
    document.querySelectorAll(".schedule-card, .sx-sched-card").forEach((card) => {
      const selected = card.dataset.id === id;
      card.classList.toggle("active", selected);
    });
  }

  function selectSchedule(id, showCard = true, { fit = true } = {}) {
    const schedule = findSchedule(id);
    if (!schedule) return;
    const changed = state.selectedSchedule?.id !== schedule.id;
    state.selectedSchedule = schedule;
    setBookingButtonState();
    setStatus(t("searching"), "ok");
    if (state.view === "schedule") {
      if (changed) drawScheduleRoute(schedule, { fit });
      else if (fit) fitRoute(false);
    }
    updateSelectedScheduleCard(schedule.id);
    renderFloatingSchedule(schedule);
    if (state.draftIntake?.draft) renderShipmentDraftCard();
    if (showCard && state.view === "schedule" && !desktopMapEnabled()) setFloatingCardVisible(true);
    window.dispatchEvent(new CustomEvent("sitc:schedule-selected", {
      detail: { schedule, portsMap: PORTS }
    }));
    const uiState = deriveQueryCompletenessUiState();
    const zh = state.lang === "zh";
    if (schedule.map_full_route_allowed === false || schedule.sea_route_status === "blocked_incomplete_rotation" || schedule.evidence_level === "QUERY_PAIR_EVIDENCE_ONLY") {
      const warnText = zh
        ? "仅命中查询港对片段证据（缺少完整挂靠港序或分支核验），已禁止绘制为完整海运航线"
        : "Query-pair fragment only (full port rotation unverified); full sea trajectory blocked";
      if ($("floatRouteText")) $("floatRouteText").textContent = warnText;
      setStatus(warnText, "warn");
    } else if (schedule.sea_route_status && schedule.sea_route_status !== "ok") {
      if ($("floatRouteText")) $("floatRouteText").textContent = t("routeUnavailable");
      setStatus(t("routeUnavailable"), "warn");
    } else if (uiState.level !== "ok") {
      const shownText = zh ? "已显示当前验证航线" : t("routeShown");
      const suffix = uiState.shortNotice ? ` · ⚠️ ${zh ? "整次查询未全量完成：" : "Partial query: "}${uiState.shortNotice}` : "";
      setStatus(`${portName(schedule.origin)} → ${portName(schedule.destination)} · ${shownText}${suffix}`, "warn");
    } else {
      setStatus(`${portName(schedule.origin)} → ${portName(schedule.destination)} · ${t("routeShown")}`, "ok");
    }
  }

  function localTodayIso(now = new Date()) {
    const d = (now && typeof now.getFullYear === "function") ? now : new Date(now);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function addIsoDaysLocal(isoStr, deltaDays) {
    const ms = Date.parse(`${String(isoStr || "").slice(0, 10)}T00:00:00Z`);
    if (!Number.isFinite(ms)) return isoStr;
    return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
  }

  function diffIsoDaysLocal(fromStr, toStr) {
    const a = Date.parse(`${String(fromStr || "").slice(0, 10)}T00:00:00Z`);
    const b = Date.parse(`${String(toStr || "").slice(0, 10)}T00:00:00Z`);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
    return Math.round((b - a) / 86_400_000);
  }

  function computePresetDates(presetKey, baseStartIso = "") {
    const startIso = baseStartIso && /^\d{4}-\d{2}-\d{2}$/.test(baseStartIso)
      ? baseStartIso
      : ($("departureDate")?.value && /^\d{4}-\d{2}-\d{2}$/.test($("departureDate").value) ? $("departureDate").value : localTodayIso());
    const todayIso = localTodayIso();
    const weekMatch = String(presetKey || "").match(/^([1-5])w$/i);
    if (weekMatch) {
      const weeks = Number(weekMatch[1]);
      return { from: startIso, to: addIsoDaysLocal(startIso, weeks * 7), weeks };
    }
    const dt = new Date(`${todayIso}T00:00:00Z`);
    if (presetKey === "this_week") {
      const day = dt.getUTCDay();
      const daysUntilSun = day === 0 ? 0 : 7 - day;
      return { from: todayIso, to: addIsoDaysLocal(todayIso, daysUntilSun) };
    }
    if (presetKey === "next_week") {
      const day = dt.getUTCDay();
      const daysToNextMon = day === 0 ? 1 : 8 - day;
      const mon = addIsoDaysLocal(todayIso, daysToNextMon);
      return { from: mon, to: addIsoDaysLocal(mon, 6) };
    }
    if (presetKey === "this_month") {
      const y = dt.getUTCFullYear();
      const m = dt.getUTCMonth();
      const endOfMonth = new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
      return { from: todayIso, to: endOfMonth };
    }
    const numDays = Number(String(presetKey || "").replace(/d$/i, ""));
    if (Number.isFinite(numDays) && numDays > 0) {
      return { from: startIso, to: addIsoDaysLocal(startIso, numDays) };
    }
    return { from: startIso, to: addIsoDaysLocal(startIso, 14), weeks: 2 };
  }

  function closeCustomDatePanel({ applyIfDirty = false } = {}) {
    const panel = $("customDatePanel");
    const btn = $("toggleCustomDateBtn");
    const wasDirty = state.customDateDirty;
    state.customDateDirty = false;
    panel?.classList.remove("show");
    panel?.setAttribute("aria-hidden", "true");
    btn?.classList.remove("active");
    btn?.setAttribute("aria-expanded", "false");
    if (applyIfDirty && wasDirty) {
      const startIso = $("departureDate")?.value || localTodayIso();
      const weeks = Number(state.activeWeekSpan || 2);
      const toIso = addIsoDaysLocal(startIso, weeks * 7);
      if ($("departureDateTo")) $("departureDateTo").value = toIso;
      state.activeDatePresetKey = `${weeks}w`;
      updateDateRangePresetsUi(startIso, toIso);
      state.selectedSchedule = null;
      searchSchedules();
    }
  }

  function updateDateRangePresetsUi(fromStr, toStr) {
    const days = diffIsoDaysLocal(fromStr, toStr);
    let matchedKey = state.activeDatePresetKey;
    const wkMap = { 7: "1w", 14: "2w", 21: "3w", 28: "4w", 35: "5w" };
    if (wkMap[days]) {
      matchedKey = wkMap[days];
      state.activeWeekSpan = days / 7;
    }
    document.querySelectorAll("#dateRangePresets [data-preset-key]").forEach((btn) => {
      const k = btn.dataset.presetKey;
      btn.classList.toggle("active", Boolean(matchedKey && k === matchedKey));
    });
    const toggleLabel = $("startDateBtnLabel") || $("toggleCustomDateBtn");
    if (toggleLabel && fromStr) {
      const zh = state.lang === "zh";
      const isToday = fromStr === localTodayIso();
      toggleLabel.textContent = zh
        ? `起始日 ${isToday ? "今天" : fromStr.slice(5)}`
        : `Start ${fromStr.slice(5)}`;
    }
  }

  function updateQueryWindowBadge() {
    const el = $("queryWindowBadge");
    if (!el) return;
    const from = $("departureDate")?.value || localTodayIso();
    const to = $("departureDateTo")?.value || addIsoDaysLocal(from, 45);
    const span = Math.max(1, diffIsoDaysLocal(from, to) + 1);
    const zh = state.lang === "zh";
    if (state.scheduleError) {
      el.textContent = zh
        ? `查询区间：${from} ~ ${to} · ⚠️ 接口查询失败 (${state.scheduleError.code || state.scheduleError.status || "ERROR"})`
        : `Window: ${from} ~ ${to} · ⚠️ API Error (${state.scheduleError.code || state.scheduleError.status || "ERROR"})`;
      return;
    }
    const qw = state.queryWindow;
    if (!qw) {
      el.textContent = zh
        ? `查询区间：${from} ~ ${to}（共 ${span} 天）· 直达优先 · 按开船时间(ETD)排序 · 最多 8 条`
        : `Window: ${from} ~ ${to} (${span}d) · Direct-first · Sorted by ETD · Max 8`;
      return;
    }
    const uiState = deriveQueryCompletenessUiState();
    const modeLabel = qw.mode === "live_segmented_merged"
      ? (zh ? `已分段拉取 ${qw.chunks_queried} 次合并` : `${qw.chunks_queried} live segments merged`)
      : qw.mode === "live_supplemental_merged"
        ? (zh ? `已结合快照与按港实时补拉 (${qw.chunks_queried} 次)` : `Snapshot + live port merge (${qw.chunks_queried})`)
        : (zh ? "已命中实时快照窗口" : "Covered by synced window");
    const statusSuffix = uiState.shortNotice ? ` · ⚠️ ${uiState.shortNotice}` : "";
    const upd = state.syncMeta?.fetched_at ? formatSyncTimestamp(state.syncMeta.fetched_at) : "—";
    el.textContent = zh
      ? `查询区间：${qw.date_from} ~ ${qw.date_to}（${qw.span_days} 天 · ${modeLabel}${statusSuffix}）· 更新于 ${upd}`
      : `Window: ${qw.date_from} ~ ${qw.date_to} (${qw.span_days}d · ${modeLabel}${statusSuffix}) · Updated ${upd}`;
  }

  function activeTierSchedules() {
    if (state.showAltTiers) {
      return [...(state.directSchedules || []), ...(state.trans1Schedules || []), ...(state.trans2Schedules || [])];
    }
    if (state.autoTier === "direct") return state.directSchedules || [];
    if (state.autoTier === "transshipment1") return state.trans1Schedules || [];
    if (state.autoTier === "transshipment2") return state.trans2Schedules || [];
    return state.schedulesList || [];
  }

  function renderScheduleFilterBar() {
    const bar = $("scheduleFilterBar");
    if (!bar) return;
    const d0 = (state.directSchedules || []).length;
    const d1 = (state.trans1Schedules || []).length;
    const d2 = (state.trans2Schedules || []).length;
    if (!d0 && !d1 && !d2) {
      bar.innerHTML = "";
      return;
    }
    const zh = state.lang === "zh";
    const visibleAll = activeTierSchedules();
    const totalAlt = d1 + d2;
    let tabsHtml = "";

    if (!state.showAltTiers && d0 > 0) {
      tabsHtml = `
        <button type="button" class="schedule-filter-pill active" data-schedule-filter="all">${escapeHtml(zh ? `自动：直达优先 (${d0})` : `Auto: Direct (${d0})`)}</button>
        ${totalAlt > 0 ? `<button type="button" class="schedule-filter-pill" data-toggle-alt-tiers="1">${escapeHtml(zh ? `查看中转备选 (+${totalAlt})` : `Show T/S Alts (+${totalAlt})`)}</button>` : ""}`;
    } else if (!state.showAltTiers && d1 > 0) {
      tabsHtml = `
        <button type="button" class="schedule-filter-pill active" data-schedule-filter="all">${escapeHtml(zh ? `自动：1次中转 (${d1})` : `Auto: 1 T/S (${d1})`)}</button>
        ${d2 > 0 ? `<button type="button" class="schedule-filter-pill" data-toggle-alt-tiers="1">${escapeHtml(zh ? `查看2次中转 (+${d2})` : `Show 2 T/S (+${d2})`)}</button>` : ""}`;
    } else if (!state.showAltTiers && d2 > 0) {
      tabsHtml = `<button type="button" class="schedule-filter-pill active" data-schedule-filter="all">${escapeHtml(zh ? `自动：2次中转 (${d2})` : `Auto: 2 T/S (${d2})`)}</button>`;
    } else {
      const tabs = [
        { key: "all", label: `${zh ? "全部" : "All"} (${visibleAll.length})` },
        { key: "0", label: `${zh ? "直达" : "Direct"} (${d0})` },
        { key: "1", label: `${zh ? "1次中转" : "1 T/S"} (${d1})` },
        { key: "2", label: `${zh ? "2次中转" : "2 T/S"} (${d2})` }
      ];
      tabsHtml = `${tabs.map((tab) =>
        `<button type="button" class="schedule-filter-pill ${state.scheduleFilter === tab.key ? "active" : ""}" data-schedule-filter="${tab.key}">${escapeHtml(tab.label)}</button>`
      ).join("")}${d0 > 0 || (d0 === 0 && d1 > 0 && d2 > 0) ? `<button type="button" class="schedule-filter-pill" data-toggle-alt-tiers="0">${escapeHtml(zh ? "恢复直达优先" : "Back to Auto-Tier")}</button>` : ""}`;
    }

    const ruleText = state.routingRules?.note || "";
    const scopeNote = zh
      ? "排序与过滤仅作用于当前窗口已返回的真实结果，不代表已穷举全部航次"
      : "Sorting & filters apply only to currently returned live sailings";
    bar.innerHTML = `${tabsHtml}<div class="routing-rule-note">${escapeHtml(ruleText ? `${ruleText} · ${scopeNote}` : scopeNote)}</div>`;
  }

  function sortSchedulesList(items, sortKey = state.scheduleSort) {
    const arr = [...(items || [])];
    const numOrInf = (v) => (Number.isFinite(Number(v)) ? Number(v) : Number.POSITIVE_INFINITY);
    const msOrInf = (iso) => {
      const ms = parseMsSafe(iso);
      return Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
    };
    arr.sort((a, b) => {
      if (sortKey === "eta_asc") {
        return msOrInf(a.eta) - msOrInf(b.eta) || msOrInf(a.etd) - msOrInf(b.etd);
      }
      if (sortKey === "transit_asc") {
        const ta = numOrInf(a.total_transit_hours ?? (a.days != null ? a.days * 24 : null));
        const tb = numOrInf(b.total_transit_hours ?? (b.days != null ? b.days * 24 : null));
        return ta - tb || msOrInf(a.etd) - msOrInf(b.etd);
      }
      if (sortKey === "wait_asc") {
        const wa = a.transfers === 0 ? 0 : numOrInf(a.total_wait_hours);
        const wb = b.transfers === 0 ? 0 : numOrInf(b.total_wait_hours);
        return wa - wb || (a.transfers || 0) - (b.transfers || 0) || msOrInf(a.etd) - msOrInf(b.etd);
      }
      return msOrInf(a.etd) - msOrInf(b.etd);
    });
    return arr;
  }

  function filteredSchedulesList() {
    const base = activeTierSchedules();
    const filtered = state.scheduleFilter === "all"
      ? base
      : base.filter((s) => s.transfers === Number(state.scheduleFilter));
    return sortSchedulesList(filtered, state.scheduleSort);
  }

  function matchesRequestedVesselSchedule(schedule, reqVessel, reqVoyage) {
    const vQuery = String(reqVessel || "").trim().toUpperCase();
    const voyQuery = String(reqVoyage || "").trim().toUpperCase();
    if (!vQuery && !voyQuery) return false;
    return (schedule?.legs || []).some((l) => {
      const vName = String(l.vessel || l.vessel_name || "").toUpperCase();
      const voy = String(l.voyage || l.voyage_number || "").toUpperCase();
      const vOk = !vQuery || vName.includes(vQuery);
      const voyOk = !voyQuery || voy.includes(voyQuery);
      return vOk && voyOk;
    });
  }

  function updateSegmentedControlUi() {
    const directCount = state.directSchedules.length;
    const transferCount = state.trans1Schedules.length + state.trans2Schedules.length;
    const directBtn = $("segDirectBtn");
    const transferBtn = $("segTransferBtn");
    if (directBtn) {
      directBtn.textContent = `直达 ${directCount}`;
      directBtn.classList.toggle("active", state.activeTierTab === "direct");
      directBtn.setAttribute("aria-selected", state.activeTierTab === "direct" ? "true" : "false");
    }
    if (transferBtn) {
      transferBtn.textContent = `中转 ${transferCount}`;
      transferBtn.classList.toggle("active", state.activeTierTab === "transshipment");
      transferBtn.setAttribute("aria-selected", state.activeTierTab === "transshipment" ? "true" : "false");
    }
  }

  function updateSnapshotFooterUi() {
    const foot = $("snapshotUpdatedFoot");
    if (!foot) return;
    const fetchedAt = state.syncMeta?.fetched_at || state.syncMeta?.last_success_at || "";
    if (!fetchedAt) {
      foot.classList.add("hidden");
      return;
    }
    foot.textContent = `船期数据更新于 ${formatSyncTimestamp(fetchedAt)} · 数据来源：SITC 官方`;
    foot.classList.remove("hidden");
  }

  function formatShortDateHm(iso) {
    const s = formatDateTimeShort(iso);
    if (!s || s === "—") return "—";
    // "2026-12-18 14:00" -> "12-18 14:00"
    return s.length >= 16 ? s.slice(5, 16) : s.slice(5);
  }

  function isScheduleCurrentlyUnderway(s) {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const nowKey = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const etd = String(s?.etd || "").replace(" ", "T").slice(0, 16);
    const eta = String(s?.eta || "").replace(" ", "T").slice(0, 16);
    return Boolean(etd && eta && etd <= nowKey && nowKey < eta);
  }

  function renderSchedules() {
    const origin = $("originSelect")?.value || "";
    const destination = $("destinationSelect")?.value || "";
    const zh = state.lang === "zh";
    updateSegmentedControlUi();
    updateSnapshotFooterUi();

    const bannerEl = $("scheduleStatusBanner");
    if (bannerEl) bannerEl.innerHTML = "";

    if (!Object.keys(PORTS).length) {
      $("scheduleList").innerHTML = `
        <div class="sx-empty-result-box">
          <div class="sx-empty-result-head">
            <strong>正在连接 SITC 官方船期服务</strong>
            <p>若稍候仍未加载，请检查网络连接或稍后重试。</p>
          </div>
        </div>`;
      return;
    }

    // C5: Home Empty State when origin or destination is not selected yet
    if (!origin || !destination || origin === destination) {
      if ($("scheduleCount")) $("scheduleCount").textContent = "0 个方案";
      window.dispatchEvent(new CustomEvent("sitc:render-home-empty", {
        detail: {
          container: $("scheduleList"),
          origin,
          destination,
          recentQueries: state.recentQueries || [],
          portsMap: PORTS
        }
      }));
      return;
    }

    if (state.scheduleError) {
      if ($("scheduleCount")) $("scheduleCount").textContent = "查询异常";
      $("scheduleList").innerHTML = `
        <div class="sx-empty-result-box" data-error-card="api-failure">
          <div class="sx-empty-result-head">
            <strong>暂时未能获取 SITC 官方船期</strong>
            <p>官方接口响应较慢或网络波动，请稍后重试，或直接联系口岸确认最新班期。</p>
            <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" class="sx-act-btn primary" id="retryScheduleQueryBtn" style="min-height:38px">重新查询</button>
              <button type="button" class="sx-act-btn" id="errorContactPortBtn" style="min-height:38px">联系口岸</button>
            </div>
          </div>
        </div>`;
      $("retryScheduleQueryBtn")?.addEventListener("click", () => searchSchedules());
      $("errorContactPortBtn")?.addEventListener("click", () => window.dispatchEvent(new CustomEvent("sitc:open-contact-port")));
      return;
    }

    const directList = state.directSchedules || [];
    const transferList = [...(state.trans1Schedules || []), ...(state.trans2Schedules || [])];
    const totalAll = directList.length + transferList.length;

    // B5: Both direct & transshipment empty -> friendly empty state + embedded Contact Port card
    if (totalAll === 0) {
      if ($("scheduleCount")) $("scheduleCount").textContent = "0 个方案";
      $("scheduleList").innerHTML = `
        <div class="sx-empty-result-box" data-empty-schedules="1">
          <div class="sx-empty-result-head">
            <strong>暂未查到该航线班期</strong>
            <p>当前日期区间内未查到 ${escapeHtml(portName(origin))} → ${escapeHtml(portName(destination))} 的公开班期；部分中转班期需口岸人工确认，您可直接联系口岸负责人核实。</p>
          </div>
          <div id="sxInlineEmptyContactHost"></div>
        </div>`;
      window.dispatchEvent(new CustomEvent("sitc:render-empty-contact", {
        detail: {
          host: $("sxInlineEmptyContactHost"),
          origin,
          destination
        }
      }));
      return;
    }

    const tierRaw = state.activeTierTab === "transshipment" ? transferList : directList;
    let list = sortSchedulesList(tierRaw, state.scheduleSort);

    // B8: Pin customer-requested vessel/voyage from ShipmentDraft to top, or show explicit notice if absent
    const activeDraft = state.draftIntake?.draft;
    const reqVessel = activeDraft?.routing?.requested_vessel?.value || "";
    const reqVoyage = activeDraft?.routing?.requested_voyage?.value || "";
    const reqCombined = [reqVessel, reqVoyage].filter(Boolean).join(" ").trim();
    let anyMatchInAll = false;
    if (reqCombined) {
      anyMatchInAll = [...directList, ...transferList].some((s) => matchesRequestedVesselSchedule(s, reqVessel, reqVoyage));
      const matched = [];
      const others = [];
      for (const s of list) {
        if (matchesRequestedVesselSchedule(s, reqVessel, reqVoyage)) matched.push(s);
        else others.push(s);
      }
      list = [...matched, ...others];
    }

    if (bannerEl) {
      const banners = [];
      if (state.lastAutoSwitchedToTransfer && state.activeTierTab === "transshipment" && directList.length === 0 && transferList.length > 0) {
        banners.push(`<div class="sx-auto-tier-banner" data-auto-transfer-notice="1">该航线暂无直达，以下为优选推荐中转方案（每班一程船精选 1–2 个最优方案）</div>`);
      }
      if (state.lastOptimization?.cutoff_filtered_count > 0) {
        banners.push(`<div class="sx-cutoff-hint">已按实际订舱截关规则跳过 ${state.lastOptimization.cutoff_filtered_count} 班今日开船/已截关航次</div>`);
      }
      if (reqCombined && !anyMatchInAll) {
        banners.push(`<div class="sx-vessel-match-banner" data-vessel-missing-notice="1">指定船次 ${escapeHtml(reqCombined)} 不在当前查询范围内</div>`);
      }
      bannerEl.innerHTML = banners.join("");
    }

    if ($("scheduleCount")) $("scheduleCount").textContent = `${list.length} 个方案`;

    if (!list.length) {
      const otherTab = state.activeTierTab === "direct" ? "transshipment" : "direct";
      const otherLabel = otherTab === "transshipment" ? `查看中转方案 (${transferList.length})` : `查看直达方案 (${directList.length})`;
      $("scheduleList").innerHTML = `
        <div class="sx-empty-result-box">
          <div class="sx-empty-result-head">
            <strong>${state.activeTierTab === "direct" ? "当前区间暂无直达班期" : "当前区间暂无中转班期"}</strong>
            <p>${otherTab === "transshipment" ? "该航线已有中转方案可供选择。" : "该航线已有直达方案可供选择。"}</p>
            <div style="margin-top:10px">
              <button type="button" class="sx-act-btn primary" id="switchOtherTierBtn" style="min-height:38px">${escapeHtml(otherLabel)}</button>
            </div>
          </div>
        </div>`;
      $("switchOtherTierBtn")?.addEventListener("click", () => {
        state.activeTierTab = otherTab;
        renderSchedules();
        const nextList = otherTab === "transshipment" ? transferList : directList;
        if (nextList.length) selectSchedule(nextList[0].id, true, { fit: true });
      });
      return;
    }

    const draftCntrSummary = activeDraft?.flat_fields?.container_summary || "";
    const draftCntrHtml = draftCntrSummary
      ? `<span class="sx-card-cargo-tag" data-draft-cntr-tag="1">📦 ${escapeHtml(draftCntrSummary.replace(/\*/g, "×"))}</span>`
      : "";

    // C2: Compact 3-line schedule cards (84-88px desktop -> >=7 cards visible above fold on 1440x900)
    $("scheduleList").innerHTML = list.map((s) => {
      const firstLeg = (s.legs || [])[0] || {};
      const isTransfer = (s.transfers || 0) > 0;
      const vesselTitle = isTransfer
        ? (s.legs || []).map((l) => `${l.vessel || ""} ${l.voyage || ""}`.trim()).join(" / ")
        : `${firstLeg.vessel || s.vessel || ""} ${firstLeg.voyage || s.voyage || ""}`.trim();
      const hubs = s.transshipment_ports || (s.via ? [s.via] : []);
      const hubNames = hubs.map(portName).join("、");
      const waitDays = s.total_wait_hours > 0 ? Math.max(1, Math.round(s.total_wait_hours / 24)) : null;
      const daysText = s.days !== null && s.days !== undefined ? `${s.days}天` : "—";
      const isActive = state.selectedSchedule?.id === s.id;
      const isUnderway = isScheduleCurrentlyUnderway(s);
      const isRequested = reqCombined && matchesRequestedVesselSchedule(s, reqVessel, reqVoyage);

      const lineCodes = (s.service_line_codes && s.service_line_codes.length)
        ? s.service_line_codes
        : (s.legs || []).map((l) => l.service_line_code).filter(Boolean);
      const lineBadge = lineCodes.length
        ? `<span class="sx-line-badge" title="官方航线代码">${escapeHtml(lineCodes.join("→"))}</span>`
        : "";
      const crossTermBadge = s.has_cross_terminal
        ? `<span class="sx-pill cross-term" title="${escapeHtml((s.cross_terminal_warnings || []).join("；"))}">⚠️ 跨码头</span>`
        : "";
      const tierBadge = isTransfer
        ? `<span class="sx-pill transfer">中转 ${s.transfers} 次</span>`
        : `<span class="sx-pill direct">直达</span>`;
      const underwayBadge = isUnderway ? `<span class="sx-pill underway">航行中</span>` : "";
      const reqBadge = isRequested ? `<span class="sx-pill requested">客户指定船次</span>` : "";

      const row3Text = isTransfer
        ? `中转 · 在 ${hubNames || "中转港"} 换船${waitDays ? ` · 等待 ${waitDays} 天` : ""}`
        : `${portName(s.origin)} → ${portName(s.destination)}`;

      const vesselLinksHtml = (s.legs || []).length
        ? (s.legs || []).map((l) => {
            const vName = String(l.vessel || "").trim();
            const label = `${vName} ${l.voyage || ""}`.trim();
            if (!vName) return escapeHtml(label);
            return `<button type="button" class="sx-vessel-link" data-jump-vessel="${escapeHtml(vName)}" title="点击查看 ${escapeHtml(vName)} 船舶动态">${escapeHtml(label)}</button>`;
          }).join(`<span class="sx-vessel-sep"> / </span>`)
        : `<span class="sx-card-vessel">${escapeHtml(vesselTitle || "SITC 航次")}</span>`;

      return `
        <article class="sx-sched-card schedule-card ${isTransfer ? "is-transfer" : ""} ${isActive ? "active" : ""}" data-id="${escapeHtml(s.id)}" tabindex="0" role="button">
          <div class="sx-card-r1">
            <span class="sx-card-vessel" title="${escapeHtml(vesselTitle)}">${lineBadge}${vesselLinksHtml}</span>
            <span class="sx-card-badges">${reqBadge}${underwayBadge}${tierBadge}</span>
          </div>
          <div class="sx-card-r2">
            <div class="sx-card-end">
              <span class="sx-card-code">${escapeHtml(s.origin)}</span>
              <span class="sx-card-etd">${escapeHtml(formatShortDateHm(s.etd))}</span>
            </div>
            <div class="sx-card-mid">
              <span class="sx-card-days">${escapeHtml(daysText)}</span>
              <span class="sx-card-line"></span>
            </div>
            <div class="sx-card-end right">
              <span class="sx-card-eta">${escapeHtml(formatShortDateHm(s.eta))}</span>
              <span class="sx-card-code">${escapeHtml(s.destination)}</span>
            </div>
          </div>
          <div class="sx-card-r3">
            <span class="sx-card-sub" title="${escapeHtml(row3Text)}">${escapeHtml(row3Text)}</span>
            <span style="display:inline-flex;align-items:center;gap:4px;flex-shrink:0">${crossTermBadge}${draftCntrHtml}</span>
          </div>
        </article>`;
    }).join("");

    document.querySelectorAll(".sx-sched-card").forEach((card) => {
      const activate = () => selectSchedule(card.dataset.id, true, { fit: true });
      card.addEventListener("click", activate);
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activate();
        }
      });
    });

    window.dispatchEvent(new CustomEvent("sitc:schedules-updated", {
      detail: { origin, destination, directCount: directList.length, transferCount: transferList.length, visible: list }
    }));
  }

  function activeSchedulePortSet() {
    const set = new Set();
    for (const v of VOYAGES) {
      for (const c of v.port_calls || []) {
        const code = String(c?.portCode || c?.port_code || "").toUpperCase();
        if (code) set.add(code);
      }
    }
    for (const [code, p] of Object.entries(PORTS)) {
      if (p?.has_schedules) set.add(String(code).toUpperCase());
    }
    return set;
  }

  function formatIntentPhaseLabel(phase) {
    const zh = state.lang === "zh";
    switch (phase) {
      case "PARSING": return zh ? "待补全" : "Incomplete";
      case "READY": return zh ? "可查询" : "Ready";
      case "NEEDS_CONFIRMATION": return zh ? "需确认" : "Confirm";
      case "SEARCHING": return zh ? "查询中" : "Searching";
      case "COMPLETE": return zh ? "已定位" : "Done";
      case "PARTIAL": return zh ? "部分结果" : "Partial";
      case "ERROR": return zh ? "查询异常" : "Error";
      default: return "";
    }
  }

  function updateIntentStateBadge() {
    const badge = $("intentStateBadge");
    const clearBtn = $("intentClearBtn");
    const inputVal = $("intentSearchInput")?.value || state.intent.rawQuery || "";
    const phase = state.intent.phase || "EMPTY";
    if (clearBtn) clearBtn.classList.toggle("hidden", !inputVal.trim());
    if (!badge) return;
    if (phase === "EMPTY" && !inputVal.trim()) {
      badge.classList.add("hidden");
      badge.textContent = "";
      badge.removeAttribute("data-state");
      return;
    }
    badge.classList.remove("hidden");
    badge.dataset.state = phase;
    badge.textContent = formatIntentPhaseLabel(phase);
  }

  function getEffectiveIntentState() {
    const parsed = state.intent.parsed;
    const ov = state.intent.confirmedOverrides || {};
    const defaultFrom = $("departureDate")?.value || localTodayIso();
    const defaultTo = $("departureDateTo")?.value || addIsoDaysLocal(defaultFrom, 45);
    if (!parsed) {
      return {
        phase: state.intent.rawQuery?.trim() ? "PARSING" : "EMPTY",
        originPortCode: null,
        destinationPortCode: null,
        dateFrom: defaultFrom,
        dateTo: defaultTo,
        dateLabel: null,
        dateSpecified: false,
        routePreference: null,
        sortPreference: null,
        confirmationPrompts: [],
        suggestions: []
      };
    }

    const originPortCode = ov.originPortCode || parsed.originPortCode || null;
    const destinationPortCode = ov.destinationPortCode || parsed.destinationPortCode || null;
    const dateFrom = ov.dateFrom || parsed.departureDateFrom || defaultFrom;
    const dateTo = ov.dateTo || parsed.departureDateTo || defaultTo;
    const dateSpecified = Boolean(ov.dateFrom || parsed.dateResolution?.dateSpecified);
    const dateLabel = ov.dateLabel || (parsed.dateResolution?.dateSpecified ? parsed.dateResolution.label : null);
    const routePreference = ov.routePreference !== undefined ? ov.routePreference : parsed.routePreference;
    const sortPreference = ov.sortPreference !== undefined ? ov.sortPreference : parsed.sortPreference;

    const remainingPrompts = [];
    for (const p of parsed.confirmationPrompts || []) {
      if (p.type === "port") {
        if (p.role === "origin" && ov.originPortCode) continue;
        if (p.role === "destination" && ov.destinationPortCode) continue;
        remainingPrompts.push(p);
      } else if (p.type === "date") {
        if (ov.dateFrom && ov.dateTo) continue;
        remainingPrompts.push(p);
      } else if (p.type === "same_port") {
        if (originPortCode && destinationPortCode && originPortCode === destinationPortCode) {
          remainingPrompts.push(p);
        }
      } else {
        remainingPrompts.push(p);
      }
    }
    if (originPortCode && destinationPortCode && originPortCode === destinationPortCode && !remainingPrompts.some((p) => p.type === "same_port")) {
      remainingPrompts.push({
        type: "same_port",
        role: "destination",
        reason: `起运港与目的港不能同为 ${originPortCode}，请修改其中一个港口`,
        candidates: []
      });
    }

    let phase = state.intent.phase;
    if (!["SEARCHING", "COMPLETE", "PARTIAL", "ERROR"].includes(phase)) {
      if (remainingPrompts.length > 0) phase = "NEEDS_CONFIRMATION";
      else if (originPortCode && destinationPortCode && originPortCode !== destinationPortCode) phase = "READY";
      else phase = parsed.state || "PARSING";
    }

    return {
      phase,
      originPortCode,
      destinationPortCode,
      dateFrom,
      dateTo,
      dateLabel,
      dateSpecified,
      routePreference,
      sortPreference,
      confirmationPrompts: remainingPrompts,
      suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions : []
    };
  }

  function renderIntentTokens(eff = getEffectiveIntentState()) {
    const bar = $("intentTokenBar");
    if (!bar) return;
    const hasQuery = Boolean((state.intent.rawQuery || "").trim());
    if (!hasQuery && eff.phase !== "ERROR") {
      bar.classList.add("hidden");
      bar.innerHTML = "";
      return;
    }

    const zh = state.lang === "zh";
    const parsed = state.intent.parsed;
    const oPrompt = eff.confirmationPrompts.find((p) => p.type === "port" && p.role === "origin");
    const dPrompt = eff.confirmationPrompts.find((p) => (p.type === "port" && p.role === "destination") || p.type === "same_port");
    const datePrompt = eff.confirmationPrompts.find((p) => p.type === "date");

    const oText = eff.originPortCode
      ? `${PORTS[eff.originPortCode] ? portName(eff.originPortCode) : eff.originPortCode} ${eff.originPortCode}`
      : (oPrompt ? (zh ? `需确认: ${oPrompt.query}` : `Confirm: ${oPrompt.query}`) : (zh ? "选起运港" : "Select POL"));
    const dText = eff.destinationPortCode
      ? `${PORTS[eff.destinationPortCode] ? portName(eff.destinationPortCode) : eff.destinationPortCode} ${eff.destinationPortCode}`
      : (dPrompt ? (zh ? `需确认: ${dPrompt.query || dPrompt.reason}` : `Confirm POD`) : (zh ? "选目的港" : "Select POD"));

    const dateText = datePrompt
      ? (zh ? `日期需确认` : `Confirm date`)
      : (eff.dateLabel || `${eff.dateFrom.slice(5)}~${eff.dateTo.slice(5)}${eff.dateSpecified ? "" : (zh ? " (默认)" : " (default)")}`);

    const prefTokens = [];
    if (eff.routePreference === "direct_only") {
      prefTokens.push(`<button type="button" class="intent-token" data-intent-token="routePref" title="${zh ? "点击取消直达限定" : "Clear direct-only filter"}">${zh ? "仅看直达 ×" : "Direct only ×"}</button>`);
    } else if (eff.routePreference === "include_transshipment") {
      prefTokens.push(`<button type="button" class="intent-token" data-intent-token="routePref" title="${zh ? "点击取消中转限定" : "Clear preference"}">${zh ? "含中转 ×" : "With trans ×"}</button>`);
    }
    if (eff.sortPreference) {
      const sortNames = {
        etd_asc: zh ? "最早开船" : "Earliest ETD",
        eta_asc: zh ? "最快到达" : "Fastest arrival",
        duration_asc: zh ? "航程最短" : "Shortest transit",
        wait_asc: zh ? "等待最短" : "Shortest wait"
      };
      prefTokens.push(`<button type="button" class="intent-token" data-intent-token="sortPref" title="${zh ? "点击恢复默认排序" : "Reset sort"}">${escapeHtml(sortNames[eff.sortPreference] || eff.sortPreference)} ×</button>`);
    }

    const sig = `${eff.originPortCode || ""}|${eff.destinationPortCode || ""}|${eff.dateFrom}|${eff.dateTo}`;
    const canQuickRun = eff.originPortCode && eff.destinationPortCode && eff.originPortCode !== eff.destinationPortCode && !eff.confirmationPrompts.length && (eff.phase === "READY" || eff.phase === "ERROR" || sig !== state.intent.lastExecutedSignature);

    bar.classList.remove("hidden");
    bar.innerHTML = `
      <button type="button" class="intent-token ${eff.originPortCode ? "" : "warn"}" data-intent-token="origin" title="${zh ? "点击修改起运港" : "Edit origin"}">${escapeHtml(oText)}</button>
      <span class="intent-token-arrow">→</span>
      <button type="button" class="intent-token ${eff.destinationPortCode ? "" : "warn"}" data-intent-token="destination" title="${zh ? "点击修改目的港" : "Edit destination"}">${escapeHtml(dText)}</button>
      <button type="button" class="intent-token ${datePrompt ? "warn" : ""}" data-intent-token="date" title="${zh ? "点击修改出发日期范围" : "Edit departure dates"}">${escapeHtml(dateText)}</button>
      ${prefTokens.join("")}
      ${canQuickRun ? `<button type="button" class="intent-token" style="border-color:var(--blue);color:var(--blue)" data-intent-token="run">${zh ? "查询" : "Search"}</button>` : ""}
    `;
  }

  function renderIntentConfirmCard(eff = getEffectiveIntentState()) {
    const card = $("intentConfirmCard");
    if (!card) return;
    const prompts = eff.confirmationPrompts || [];
    if (!prompts.length || !["NEEDS_CONFIRMATION", "PARSING"].includes(eff.phase)) {
      card.classList.add("hidden");
      card.innerHTML = "";
      return;
    }
    const zh = state.lang === "zh";
    const blocks = prompts.map((p) => {
      if (p.type === "port") {
        const opts = (p.candidates || []).slice(0, 6).map((c) => {
          const schedTag = c.has_schedule ? (zh ? "近期有活跃航次" : "Active schedules") : (zh ? "当前快照无直挂航次" : "No direct snapshot voyages");
          const labelCn = c.port_name_cn || c.port_name || c.port_code;
          return `<button type="button" class="intent-confirm-btn" data-confirm-type="port" data-confirm-role="${escapeHtml(p.role)}" data-confirm-code="${escapeHtml(c.port_code)}">
            ${escapeHtml(labelCn)} · ${escapeHtml(c.port_code)}
            <small>${escapeHtml(c.port_name || "")} · ${escapeHtml(c.country_code || "")} · ${escapeHtml(schedTag)}</small>
          </button>`;
        }).join("");
        const fallbackBtn = opts
          ? ""
          : `<button type="button" class="intent-confirm-btn" data-confirm-type="pick_port" data-confirm-role="${escapeHtml(p.role)}">${zh ? `从${p.role === "origin" ? "起运港" : "目的港"}列表选择` : "Pick from port list"}</button>`;
        return `<div class="intent-confirm-block">
          <div class="intent-confirm-title">⚠️ ${escapeHtml(p.reason)}</div>
          <div class="intent-confirm-options">${opts || fallbackBtn}</div>
        </div>`;
      }
      if (p.type === "date") {
        const opts = (p.candidates || []).slice(0, 4).map((c) => `
          <button type="button" class="intent-confirm-btn" data-confirm-type="date" data-confirm-from="${escapeHtml(c.from)}" data-confirm-to="${escapeHtml(c.to)}" data-confirm-label="${escapeHtml(c.label || `${c.from}~${c.to}`)}">
            ${escapeHtml(c.label || `${c.from} ~ ${c.to}`)}
            <small>${zh ? "点击确认此日期区间" : "Confirm this date range"}</small>
          </button>`).join("");
        return `<div class="intent-confirm-block">
          <div class="intent-confirm-title">⚠️ ${escapeHtml(p.reason)}</div>
          <div class="intent-confirm-options">
            ${opts}
            <button type="button" class="intent-confirm-btn" data-confirm-type="custom_date">${zh ? "手动选择日期区间" : "Pick custom dates"}</button>
          </div>
        </div>`;
      }
      if (p.type === "same_port") {
        return `<div class="intent-confirm-block">
          <div class="intent-confirm-title">⚠️ ${escapeHtml(p.reason)}</div>
          <div class="intent-confirm-options">
            <button type="button" class="intent-confirm-btn" data-confirm-type="pick_port" data-confirm-role="destination">${zh ? "重新选择目的港" : "Choose destination"}</button>
          </div>
        </div>`;
      }
      return "";
    }).join("");

    card.classList.remove("hidden");
    card.innerHTML = blocks;
  }

  function closeIntentSuggest() {
    const list = $("intentSuggestList");
    const inp = $("intentSearchInput");
    list?.classList.add("hidden");
    inp?.setAttribute("aria-expanded", "false");
    state.intent.activeSuggestIdx = -1;
  }

  function updateActiveIntentSuggestItem() {
    const list = $("intentSuggestList");
    if (!list) return;
    const btns = list.querySelectorAll(".intent-suggest-item");
    btns.forEach((b, idx) => {
      const active = idx === state.intent.activeSuggestIdx;
      b.classList.toggle("active", active);
      if (active) b.scrollIntoView({ block: "nearest" });
    });
  }

  function renderIntentSuggestList(items) {
    const list = $("intentSuggestList");
    const inp = $("intentSearchInput");
    if (!list || !inp) return;
    const limited = Array.isArray(items) ? items.slice(0, 5) : [];
    if (!limited.length) {
      closeIntentSuggest();
      list.innerHTML = "";
      return;
    }
    list.innerHTML = limited.map((item, idx) => `
      <button type="button" class="intent-suggest-item ${idx === state.intent.activeSuggestIdx ? "active" : ""}" role="option" data-intent-suggest-idx="${idx}">
        <span class="intent-suggest-copy">
          <strong>${escapeHtml(item.title || "")}</strong>
          <small>${escapeHtml(item.subtitle || "")}</small>
        </span>
        <span class="intent-suggest-tag">${escapeHtml(item.badge || "")}</span>
      </button>`).join("");
    list.classList.remove("hidden");
    inp.setAttribute("aria-expanded", "true");
  }

  function evaluateIntentInput({ openSuggest = true, resetOverrides = false } = {}) {
    const raw = $("intentSearchInput")?.value ?? "";
    const trimmed = raw.trim();
    if (resetOverrides || raw !== state.intent.rawQuery) {
      state.intent.confirmedOverrides = {
        originPortCode: null,
        destinationPortCode: null,
        dateFrom: null,
        dateTo: null,
        dateLabel: null,
        routePreference: undefined,
        sortPreference: undefined
      };
      if (["COMPLETE", "PARTIAL", "ERROR", "SEARCHING"].includes(state.intent.phase)) {
        state.intent.phase = trimmed ? "PARSING" : "EMPTY";
      }
    }
    state.intent.rawQuery = raw;

    if (!intentEngine) {
      updateIntentStateBadge();
      return null;
    }

    const todayIso = localTodayIso();
    const parsed = intentEngine.parseSearchIntent(raw, {
      portsMap: PORTS,
      activePortCodes: activeSchedulePortSet(),
      todayIso,
      defaultFrom: $("departureDate")?.value || todayIso,
      defaultTo: $("departureDateTo")?.value || addIsoDaysLocal(todayIso, 45),
      recentQueries: state.recentQueries,
      favoriteRoutes: state.favoriteRoutes
    });
    state.intent.parsed = parsed;
    if (!trimmed) {
      state.intent.phase = "EMPTY";
    } else if (!["SEARCHING", "COMPLETE", "PARTIAL", "ERROR"].includes(state.intent.phase)) {
      state.intent.phase = parsed.state;
    }

    const eff = getEffectiveIntentState();
    state.intent.phase = eff.phase;
    state.intent.activeSuggestIdx = -1;
    updateIntentStateBadge();
    renderIntentTokens(eff);
    renderIntentConfirmCard(eff);
    if (openSuggest && eff.phase !== "NEEDS_CONFIRMATION") renderIntentSuggestList(eff.suggestions);
    else closeIntentSuggest();
    return eff;
  }

  async function executeResolvedIntentSearch(eff = getEffectiveIntentState()) {
    if (!eff || eff.phase === "NEEDS_CONFIRMATION" || eff.confirmationPrompts?.length) {
      showToast(state.lang === "zh" ? "请先确认歧义港口或日期后再查询" : "Please confirm ambiguous ports or dates first");
      return false;
    }
    if (!eff.originPortCode || !eff.destinationPortCode || eff.originPortCode === eff.destinationPortCode) {
      showToast(state.lang === "zh" ? "请补充有效的起运港与目的港" : "Please specify valid origin and destination ports");
      return false;
    }
    const sig = `${eff.originPortCode}|${eff.destinationPortCode}|${eff.dateFrom}|${eff.dateTo}`;
    if (state.intent.phase === "SEARCHING") return false;
    if (
      sig === state.intent.lastExecutedSignature &&
      state.intent.rawQuery === state.intent.lastExecutedRawQuery &&
      (state.intent.phase === "COMPLETE" || state.intent.phase === "PARTIAL")
    ) {
      state.activeRoutePreference = eff.routePreference || null;
      if (eff.sortPreference) state.scheduleSort = eff.sortPreference;
      renderSchedules();
      showToast(state.lang === "zh" ? "当前条件结果已展示" : "Results already displayed");
      return false;
    }

    ensureSelectHasPortOption("origin", PORTS[eff.originPortCode] || eff.originPortCode);
    ensureSelectHasPortOption("destination", PORTS[eff.destinationPortCode] || eff.destinationPortCode);
    if ($("originSelect")) $("originSelect").value = eff.originPortCode;
    if ($("destinationSelect")) $("destinationSelect").value = eff.destinationPortCode;
    syncPortInputDisplay("origin");
    syncPortInputDisplay("destination");

    if ($("departureDate")) $("departureDate").value = eff.dateFrom;
    if ($("departureDateTo")) $("departureDateTo").value = eff.dateTo;
    state.activeDatePresetKey = null;
    state.customDateDirty = false;
    closeCustomDatePanel({ applyIfDirty: false });
    updateDateRangePresetsUi(eff.dateFrom, eff.dateTo);

    state.activeRoutePreference = eff.routePreference || null;
    state.scheduleSort = eff.sortPreference || "etd_asc";
    if ($("sortSchedulesSelect")) $("sortSchedulesSelect").value = state.scheduleSort;
    state.selectedSchedule = null;
    closePortSuggest("origin");
    closePortSuggest("destination");
    closeIntentSuggest();
    renderQuickLaneStrip();

    state.intent.phase = "SEARCHING";
    state.intent.lastExecutedRawQuery = state.intent.rawQuery;
    updateIntentStateBadge();
    renderIntentTokens(eff);
    renderIntentConfirmCard(eff);
    await searchSchedules();
    return true;
  }

  async function applyIntentConfirm(type, payload = {}) {
    if (!state.intent.confirmedOverrides) {
      state.intent.confirmedOverrides = { originPortCode: null, destinationPortCode: null, dateFrom: null, dateTo: null, dateLabel: null, routePreference: undefined, sortPreference: undefined };
    }
    if (type === "port" && payload.portCode) {
      const code = String(payload.portCode).toUpperCase();
      if (payload.role === "destination") {
        state.intent.confirmedOverrides.destinationPortCode = code;
        ensureSelectHasPortOption("destination", PORTS[code] || code);
        if ($("destinationSelect")) $("destinationSelect").value = code;
        syncPortInputDisplay("destination");
      } else {
        state.intent.confirmedOverrides.originPortCode = code;
        ensureSelectHasPortOption("origin", PORTS[code] || code);
        if ($("originSelect")) $("originSelect").value = code;
        syncPortInputDisplay("origin");
      }
      if (["COMPLETE", "PARTIAL", "ERROR"].includes(state.intent.phase)) state.intent.phase = "PARSING";
    } else if (type === "date" && payload.from && payload.to) {
      state.intent.confirmedOverrides.dateFrom = payload.from;
      state.intent.confirmedOverrides.dateTo = payload.to;
      state.intent.confirmedOverrides.dateLabel = payload.label || `${payload.from.slice(5)}~${payload.to.slice(5)}`;
      if (["COMPLETE", "PARTIAL", "ERROR"].includes(state.intent.phase)) state.intent.phase = "PARSING";
    } else if (type === "custom_date") {
      closeIntentSuggest();
      const panel = $("customDatePanel");
      const btn = $("toggleCustomDateBtn");
      panel?.classList.add("show");
      panel?.setAttribute("aria-hidden", "false");
      btn?.classList.add("active");
      btn?.setAttribute("aria-expanded", "true");
      $("departureDate")?.focus();
      return;
    } else if (type === "pick_port") {
      const role = payload.role === "destination" ? "destination" : "origin";
      const inp = $(role === "origin" ? "originSearchInput" : "destinationSearchInput");
      inp?.focus();
      inp?.select();
      await openPortSuggest(role, "");
      return;
    }

    const eff = getEffectiveIntentState();
    state.intent.phase = eff.phase;
    updateIntentStateBadge();
    renderIntentTokens(eff);
    renderIntentConfirmCard(eff);
    closeIntentSuggest();

    if (eff.phase === "READY" && eff.originPortCode && eff.destinationPortCode && !eff.confirmationPrompts.length) {
      await executeResolvedIntentSearch(eff);
    }
  }

  async function applyIntentSuggestion(item) {
    if (!item) return;
    if (item.action === "execute_intent") {
      await executeResolvedIntentSearch(getEffectiveIntentState());
      return;
    }
    if (item.action === "confirm_port" && item.port?.port_code) {
      await applyIntentConfirm("port", { role: item.role, portCode: item.port.port_code });
      return;
    }
    if (item.action === "confirm_date" && item.dateCandidate) {
      await applyIntentConfirm("date", item.dateCandidate);
      return;
    }
    if (item.action === "fill_origin" && item.port?.port_code) {
      await applyIntentConfirm("port", { role: "origin", portCode: item.port.port_code });
      return;
    }
    if (item.action === "apply_route" && item.route) {
      const r = item.route;
      ensureSelectHasPortOption("origin", PORTS[r.origin] || r.origin);
      ensureSelectHasPortOption("destination", PORTS[r.destination] || r.destination);
      if ($("originSelect")) $("originSelect").value = r.origin;
      if ($("destinationSelect")) $("destinationSelect").value = r.destination;
      syncPortInputDisplay("origin");
      syncPortInputDisplay("destination");
      if (r.dateFrom && r.dateTo) {
        if ($("departureDate")) $("departureDate").value = r.dateFrom;
        if ($("departureDateTo")) $("departureDateTo").value = r.dateTo;
        updateDateRangePresetsUi(r.dateFrom, r.dateTo);
      }
      state.intent.rawQuery = `${portName(r.origin)} (${r.origin}) → ${portName(r.destination)} (${r.destination})`;
      if ($("intentSearchInput")) $("intentSearchInput").value = state.intent.rawQuery;
      evaluateIntentInput({ openSuggest: false, resetOverrides: true });
      state.intent.confirmedOverrides.originPortCode = r.origin;
      state.intent.confirmedOverrides.destinationPortCode = r.destination;
      if (r.dateFrom && r.dateTo) {
        state.intent.confirmedOverrides.dateFrom = r.dateFrom;
        state.intent.confirmedOverrides.dateTo = r.dateTo;
        state.intent.confirmedOverrides.dateLabel = `${r.dateFrom.slice(5)}~${r.dateTo.slice(5)}`;
      }
      const eff = getEffectiveIntentState();
      state.intent.phase = eff.phase;
      updateIntentStateBadge();
      renderIntentTokens(eff);
      renderIntentConfirmCard(eff);
      if (eff.phase === "READY") await executeResolvedIntentSearch(eff);
    }
  }

  async function submitCurrentIntent() {
    const eff = getEffectiveIntentState();
    if (eff.phase === "NEEDS_CONFIRMATION") {
      renderIntentConfirmCard(eff);
      $("intentConfirmCard")?.scrollIntoView({ block: "nearest" });
      showToast(state.lang === "zh" ? "请先从下方确认具体港口或日期" : "Please confirm candidate port or date first");
      return;
    }
    if (eff.phase === "READY" || eff.phase === "ERROR" || eff.phase === "COMPLETE" || eff.phase === "PARTIAL") {
      await executeResolvedIntentSearch(eff);
      return;
    }
    showToast(state.lang === "zh" ? "请同时包含起运港和目的港，如“古晋到上海 下周”" : "Enter origin and destination, e.g. Kuching to Shanghai");
  }

  /* ==========================================================================
   * P10-R3: Unified Document Intake & Shipment Draft Controller
   * ========================================================================== */
  function formatSourceBadge(src = {}) {
    const zh = state.lang === "zh";
    switch (src.kind) {
      case "pdf": return src.is_scanned_or_image ? (zh ? "扫描PDF OCR" : "Scanned PDF") : "PDF";
      case "xlsx": return "Excel";
      case "csv": return "CSV";
      case "docx": return "Word";
      case "image": return zh ? "图片OCR" : "Image OCR";
      case "eml": return zh ? "邮件" : "Email";
      case "pasted_text": return zh ? "粘贴资料" : "Pasted";
      default: return (src.kind || "DOC").toUpperCase();
    }
  }

  function renderShipmentDraftCard() {
    const card = $("shipmentDraftCard");
    const qCard = $("scheduleQueryCard") || document.querySelector(".schedule-query-card");
    if (!card) return;
    const di = state.draftIntake;
    const zh = state.lang === "zh";
    qCard?.classList.toggle("has-active-draft", Boolean(di.draft));

    if (di.loading) {
      card.classList.remove("hidden");
      card.innerHTML = `
        <div class="draft-loading-row" data-draft-state="loading">
          <span class="draft-spinner" aria-hidden="true"></span>
          <span>${escapeHtml(di.loadingMessage || (zh ? "正在识别资料……" : "Recognizing booking documents…"))}</span>
        </div>`;
      return;
    }

    if (di.error && !di.draft) {
      card.classList.remove("hidden");
      card.innerHTML = `
        <div class="draft-head" data-draft-state="error">
          <div class="draft-head-title" style="color:var(--red)">⚠️ ${escapeHtml(di.error)}</div>
          <button type="button" class="draft-tool-btn" data-draft-action="clear">${escapeHtml(zh ? "关闭" : "Dismiss")}</button>
        </div>`;
      return;
    }

    const draft = di.draft;
    if (!draft) {
      card.classList.add("hidden");
      card.innerHTML = "";
      window.dispatchEvent(new CustomEvent("sitc:draft-updated", { detail: { draft: null, phase: "IDLE" } }));
      return;
    }

    const val = draft.validation || {};
    const prompts = val.confirmation_prompts || [];
    const qr = val.quote_readiness || {};
    const sr = val.schedule_readiness || {};
    const recCount = val.recognized_fields_count || 0;
    const srcTags = (draft.sources || []).map((s) => formatSourceBadge(s)).join(" + ");

    const statusSummary = sr.ready
      ? (zh ? `已识别 ${recCount} 项资料 · 已自动匹配船期` : `Recognized ${recCount} fields · Schedules matched`)
      : (zh ? `已识别 ${recCount} 项资料 · 请确认 ${prompts.filter((p) => p.blocking_schedule).length || prompts.length} 项待定条件` : `Recognized ${recCount} fields · Confirm pending items`);

    const coreBadgeText = qr.core_fields_ready
      ? (zh ? "关键资料已齐全" : "Key Info Complete")
      : (zh ? `关键资料 ${(qr.core_present || []).length}/5` : `Key Info ${(qr.core_present || []).length}/5`);

    const confirmHtml = prompts.map((p) => {
      if (p.kind === "port_candidates") {
        const btns = (p.candidates || []).slice(0, 6).map((c) => {
          const schedNote = c.has_schedule ? (zh ? "近期有航次" : "Active") : (zh ? "快照无直挂" : "No direct");
          return `<button type="button" class="intent-confirm-btn" data-draft-confirm="port" data-draft-role="${escapeHtml(p.role)}" data-draft-code="${escapeHtml(c.port_code)}">
            ${escapeHtml(c.port_name_cn || c.port_name || c.port_code)} · ${escapeHtml(c.port_code)}
            <small>${escapeHtml(c.port_name || "")} · ${escapeHtml(schedNote)}</small>
          </button>`;
        }).join("");
        return `<div class="draft-confirm-box" data-draft-prompt="${escapeHtml(p.id)}">
          <div class="draft-confirm-box-title">⚠️ ${escapeHtml(p.title)}</div>
          <div class="draft-confirm-opts">${btns}</div>
        </div>`;
      }
      if (p.kind === "port_picker") {
        return `<div class="draft-confirm-box" data-draft-prompt="${escapeHtml(p.id)}">
          <div class="draft-confirm-box-title">⚠️ ${escapeHtml(p.title)}</div>
          <div class="draft-confirm-opts">
            <button type="button" class="intent-confirm-btn" data-draft-edit="${escapeHtml(p.field)}">${escapeHtml(zh ? `点击输入/修改${p.role === "origin" ? "起运港" : "目的港"}` : "Specify port")}</button>
          </div>
        </div>`;
      }
      if (p.kind === "date_candidates") {
        const btns = (p.candidates || []).map((c) => `
          <button type="button" class="intent-confirm-btn" data-draft-confirm="date" data-draft-from="${escapeHtml(c.from)}" data-draft-to="${escapeHtml(c.to)}" data-draft-iso="${escapeHtml(c.iso_date || c.from)}">
            ${escapeHtml(c.label)}
          </button>`).join("");
        return `<div class="draft-confirm-box" data-draft-prompt="${escapeHtml(p.id)}">
          <div class="draft-confirm-box-title">⚠️ ${escapeHtml(p.title)}</div>
          <div class="draft-confirm-opts">${btns}</div>
        </div>`;
      }
      if (p.kind === "unit_candidates") {
        const btns = (p.candidates || []).map((c) => `
          <button type="button" class="intent-confirm-btn" data-draft-confirm="unit" data-draft-unit="${escapeHtml(c.unit)}">
            ${escapeHtml(c.label)}
          </button>`).join("");
        return `<div class="draft-confirm-box" data-draft-prompt="${escapeHtml(p.id)}">
          <div class="draft-confirm-box-title">⚠️ ${escapeHtml(p.title)}</div>
          <div class="draft-confirm-opts">${btns}</div>
        </div>`;
      }
      return `<div class="draft-confirm-box" data-draft-prompt="${escapeHtml(p.id)}">
        <div class="draft-confirm-box-title">⚠️ ${escapeHtml(p.title)}</div>
        <div class="draft-confirm-opts">
          <button type="button" class="intent-confirm-btn" data-draft-edit="${escapeHtml(p.field)}">${escapeHtml(zh ? "点击确认修改" : "Edit")}</button>
        </div>
      </div>`;
    }).join("");

    const polLabel = draft.routing.pol.port_code
      ? `${portName(draft.routing.pol.port_code)} (${draft.routing.pol.port_code})`
      : (draft.routing.pol.raw || (zh ? "待确认起运港" : "POL pending"));
    const podLabel = draft.routing.pod.port_code
      ? `${portName(draft.routing.pod.port_code)} (${draft.routing.pod.port_code})`
      : (draft.routing.pod.raw || (zh ? "待确认目的港" : "POD pending"));
    const etdLabel = draft.routing.etd.status === "needs_confirmation"
      ? `${draft.routing.etd.raw || "ETD"} (${zh ? "待确认" : "Confirm"})`
      : (draft.routing.etd.iso_date || `${(draft.routing.etd.query_from || "").slice(5)}~${(draft.routing.etd.query_to || "").slice(5)}`);
    const cntrLabel = draft.flat_fields.container_summary
      ? draft.flat_fields.container_summary.replace(/\*/g, "×")
      : (zh ? "补充箱型箱量" : "+ Containers");
    const gwLabel = draft.cargo.gross_weight.value
      ? `${Number(draft.cargo.gross_weight.value).toLocaleString()} ${draft.cargo.gross_weight_unit.value || (zh ? "(待确认单位)" : "(unit?)")}`
      : (zh ? "补充毛重" : "+ Gross Weight");
    const cargoLabel = draft.cargo.cargo_description.value || (zh ? "补充货物品名" : "+ Commodity");
    const shipperLabel = draft.cargo.shipper.value || (zh ? "补充发货人抬头" : "+ Shipper");

    const editorField = di.editingField;
    let editorCurrentVal = "";
    let editorPlaceholder = "";
    if (editorField) {
      const mapVal = {
        pol: [draft.routing.pol.port_code || draft.routing.pol.raw || "", "输入起运港名称或 5 位代码，如 MYWSP / 巴生西港"],
        pod: [draft.routing.pod.port_code || draft.routing.pod.raw || "", "输入目的港名称或 5 位代码，如 CNTAO / 青岛"],
        etd: [draft.routing.etd.iso_date || draft.routing.etd.raw || "", "输入开船日期 YYYY-MM-DD，如 2026-12-20"],
        containers: [draft.flat_fields.container_summary || "", "输入多箱型组合，如 2*20GP + 1*40HC"],
        gross_weight: [draft.cargo.gross_weight.value ? `${draft.cargo.gross_weight.value} ${draft.cargo.gross_weight_unit.value || "KG"}` : "", "输入总毛重及单位，如 180900 KG 或 180.9 MT"],
        cargo_description: [draft.cargo.cargo_description.value || "", "输入货物品名 Cargo Description"],
        shipper: [draft.cargo.shipper.value || "", "输入发货人抬头 Shipper"]
      };
      [editorCurrentVal, editorPlaceholder] = mapVal[editorField] || ["", ""];
    }

    const editorHtml = editorField ? `
      <div class="draft-inline-editor" data-editing-field="${escapeHtml(editorField)}">
        <input type="text" id="draftInlineEditInput" value="${escapeHtml(editorCurrentVal)}" placeholder="${escapeHtml(editorPlaceholder)}" />
        <button type="button" class="intake-action-btn primary-pill" data-draft-action="save-edit">${escapeHtml(zh ? "保存" : "Save")}</button>
        <button type="button" class="draft-tool-btn" data-draft-action="cancel-edit">${escapeHtml(zh ? "取消" : "Cancel")}</button>
      </div>` : "";

    const vvlNote = draft.routing.requested_vessel.value
      ? `${draft.routing.requested_vessel.value}${draft.routing.requested_voyage.value ? ` ${draft.routing.requested_voyage.value}` : ""}`
      : null;

    const allDetailItems = [
      ["Shipper 发货人", draft.cargo.shipper.value],
      ["Consignee 收货人", draft.cargo.consignee.value],
      ["Notify 通知人", draft.cargo.notify_party.value],
      ["Cargo Desc 品名", draft.cargo.cargo_description.value],
      ["Container 箱型箱量", draft.flat_fields.container_summary],
      ["Gross Weight 毛重", draft.cargo.gross_weight.value ? `${Number(draft.cargo.gross_weight.value).toLocaleString()} ${draft.cargo.gross_weight_unit.value || ""}` : null],
      ["Package 件数包装", [draft.cargo.package_count.value, draft.cargo.package_type.value].filter((x) => x !== null && x !== undefined && x !== "").join(" ")],
      ["Volume 体积(CBM)", draft.cargo.volume_cbm.value !== null ? `${draft.cargo.volume_cbm.value} CBM` : null],
      ["HS CODE", draft.cargo.hs_code.value],
      ["Shipping Mark 唛头", draft.cargo.shipping_mark.value],
      ["Cargo Type 货类", draft.cargo.cargo_type.value],
      ["Pay Type 付款方式", draft.commercial.pay_type.value],
      ["Transport Terms 条款", draft.routing.transport_terms.value],
      ["Requested VVL 意向船次", vvlNote],
      ["Remark 备注", draft.commercial.remark.value || draft.commercial.remark.raw]
    ].filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "");

    const warnHtml = (val.warnings || []).map((w) => `<div style="margin-top:5px;font-size:9.5px;color:#b45309;font-weight:750">⚠️ ${escapeHtml(w)}</div>`).join("");

    const sourcesHtml = (draft.sources || []).map((s) => `
      <div class="draft-source-box">
        <div><strong>${escapeHtml(s.filename || (zh ? "粘贴文本原文" : "Pasted Text"))}</strong> · ${escapeHtml(s.parser || s.kind)} · SHA256: <code>${escapeHtml(String(s.sha256 || "").slice(0, 12))}…</code></div>
        ${s.raw_text_preview ? `<pre>${escapeHtml(s.raw_text_preview.slice(0, 900))}</pre>` : ""}
      </div>`).join("");

    card.classList.remove("hidden");
    card.innerHTML = `
      <div class="draft-head" data-draft-state="ready">
        <div class="draft-head-title">
          <span>📋 ${escapeHtml(statusSummary)}</span>
          ${srcTags ? `<span class="draft-badge info">${escapeHtml(srcTags)}</span>` : ""}
          <span class="draft-badge ${qr.core_fields_ready ? "" : "warn"}">${escapeHtml(coreBadgeText)}</span>
        </div>
        <div class="draft-head-tools">
          <button type="button" class="draft-tool-btn" data-draft-action="toggle-details">${escapeHtml(di.detailsOpen ? (zh ? "收起详情" : "Hide all") : (zh ? `全部资料 (${allDetailItems.length})` : `All (${allDetailItems.length})`))}</button>
          <button type="button" class="draft-tool-btn" data-draft-action="clear" title="${escapeHtml(zh ? "清除业务草稿" : "Clear draft")}">×</button>
        </div>
      </div>

      ${confirmHtml ? `<div class="draft-confirm-stack">${confirmHtml}</div>` : ""}

      <div class="draft-pills-bar" aria-label="核心字段快捷编辑">
        <button type="button" class="draft-pill ${draft.routing.pol.port_code ? "" : "missing"}" data-draft-edit="pol" title="点击修改起运港"><small>POL</small>${escapeHtml(polLabel)}</button>
        <button type="button" class="draft-pill ${draft.routing.pod.port_code ? "" : "missing"}" data-draft-edit="pod" title="点击修改目的港"><small>POD</small>${escapeHtml(podLabel)}</button>
        <button type="button" class="draft-pill ${draft.routing.etd.status === "needs_confirmation" ? "missing" : ""}" data-draft-edit="etd" title="点击修改开船日期"><small>ETD</small>${escapeHtml(etdLabel)}</button>
        <button type="button" class="draft-pill ${draft.flat_fields.container_summary ? "" : "missing"}" data-draft-edit="containers" title="点击修改箱型箱量"><small>${zh ? "箱型" : "Cntr"}</small>${escapeHtml(cntrLabel)}</button>
        <button type="button" class="draft-pill ${(draft.cargo.gross_weight.value && draft.cargo.gross_weight_unit.value) ? "" : "missing"}" data-draft-edit="gross_weight" title="点击修改毛重"><small>${zh ? "毛重" : "GW"}</small>${escapeHtml(gwLabel)}</button>
        <button type="button" class="draft-pill ${draft.cargo.cargo_description.value ? "" : "missing"}" data-draft-edit="cargo_description" title="点击修改货物品名"><small>${zh ? "品名" : "Cargo"}</small>${escapeHtml(cargoLabel.slice(0, 24))}</button>
        <button type="button" class="draft-pill ${draft.cargo.shipper.value ? "" : "missing"}" data-draft-edit="shipper" title="点击修改发货人"><small>Shipper</small>${escapeHtml(shipperLabel.slice(0, 22))}</button>
      </div>

      ${editorHtml}
      ${warnHtml}

      <div class="draft-quote-strip ${qr.core_fields_ready ? "ready" : ""}">
        <span>${escapeHtml(qr.message || "")}${vvlNote ? ` · ${zh ? "客户原单船次" : "Requested VVL"}: ${vvlNote}` : ""}</span>
        ${state.selectedSchedule ? `<button type="button" class="draft-tool-btn" data-draft-action="open-booking" style="color:var(--blue);border-color:color-mix(in srgb,var(--blue) 35%,var(--line))">${escapeHtml(zh ? "用这些资料预填订舱单 →" : "Pre-fill Booking →")}</button>` : ""}
      </div>

      <div class="draft-details-panel ${di.detailsOpen ? "" : "hidden"}" id="draftDetailsPanel">
        <div class="draft-kv-grid">
          ${allDetailItems.map(([k, v]) => `<div class="draft-kv-item"><small>${escapeHtml(k)}</small><b>${escapeHtml(String(v))}</b></div>`).join("")}
        </div>
        ${sourcesHtml}
      </div>`;
    window.dispatchEvent(new CustomEvent("sitc:draft-updated", { detail: { draft, phase: "READY" } }));
  }

  async function syncDraftToScheduleControlsAndSearch(draft, { forceSearch = false } = {}) {
    if (!draft) return;
    const polCode = draft.routing?.pol?.port_code || null;
    const podCode = draft.routing?.pod?.port_code || null;
    const sr = draft.validation?.schedule_readiness || {};

    if (polCode) {
      ensureSelectHasPortOption("origin", PORTS[polCode] || polCode);
      if ($("originSelect")) $("originSelect").value = polCode;
      syncPortInputDisplay("origin");
    }
    if (podCode) {
      ensureSelectHasPortOption("destination", PORTS[podCode] || podCode);
      if ($("destinationSelect")) $("destinationSelect").value = podCode;
      syncPortInputDisplay("destination");
    }
    if (sr.query_date_from && sr.query_date_to && draft.routing?.etd?.status !== "needs_confirmation") {
      if ($("departureDate")) $("departureDate").value = sr.query_date_from;
      if ($("departureDateTo")) $("departureDateTo").value = sr.query_date_to;
      state.activeDatePresetKey = null;
      state.customDateDirty = false;
      updateDateRangePresetsUi(sr.query_date_from, sr.query_date_to);
    }

    renderShipmentDraftCard();

    if (sr.ready && polCode && podCode && polCode !== podCode) {
      const sig = `${draft.draft_id}|${polCode}|${podCode}|${sr.query_date_from}|${sr.query_date_to}`;
      if (forceSearch || sig !== state.draftIntake.lastAutoSearchedSig) {
        state.draftIntake.lastAutoSearchedSig = sig;
        await searchSchedules();
        renderShipmentDraftCard();
      }
    }
  }

  async function submitIntakePayload({ files = [], pastedText = "" } = {}) {
    const fileArr = Array.from(files || []).filter(Boolean);
    const cleanText = String(pastedText || "").trim();
    if (!fileArr.length && !cleanText) {
      showToast(state.lang === "zh" ? "请选择文件或粘贴订舱资料" : "Select files or paste booking info");
      return;
    }

    // Clear quick single-line intent bar state so UI does not show duplicate confirm cards
    if ($("intentSearchInput")) $("intentSearchInput").value = "";
    state.intent.rawQuery = "";
    state.intent.parsed = null;
    state.intent.phase = "EMPTY";
    updateIntentStateBadge();
    renderIntentTokens();
    renderIntentConfirmCard();
    closeIntentSuggest();

    const panel = $("intakePastePanel");
    panel?.classList.add("hidden");
    $("intakePasteToggleBtn")?.setAttribute("aria-expanded", "false");

    state.draftIntake.loading = true;
    state.draftIntake.loadingMessage = state.lang === "zh"
      ? (fileArr.length ? `正在识别 ${fileArr.length} 份资料……` : "正在识别资料……")
      : "Recognizing booking details…";
    state.draftIntake.error = null;
    state.draftIntake.editingField = null;
    renderShipmentDraftCard();

    try {
      const todayIso = localTodayIso();
      let resp;
      if (fileArr.length > 0) {
        const fd = new FormData();
        fd.append("todayIso", todayIso);
        if (cleanText) fd.append("text", cleanText);
        for (const f of fileArr) fd.append("files", f, f.name || "upload");
        resp = await fetch(apiUrl("api/intake/parse"), { method: "POST", body: fd });
      } else {
        resp = await fetch(apiUrl("api/intake/parse"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: cleanText, todayIso })
        });
      }

      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data || data.ok === false || !data.draft) {
        throw new Error(data?.message || `资料识别失败 (HTTP ${resp.status})`);
      }

      let draft = data.draft;
      if (draftEngine && Object.keys(PORTS).length > 0) {
        draft = draftEngine.recomputeDraftValidation(draft, {
          todayIso,
          hasLiveTariff: false
        });
      }

      state.draftIntake.loading = false;
      state.draftIntake.draft = draft;
      state.draftIntake.error = null;
      state.draftIntake.lastAutoSearchedSig = "";
      renderShipmentDraftCard();

      const recCount = draft.validation?.recognized_fields_count || 0;
      showToast(state.lang === "zh"
        ? `已识别 ${recCount} 项资料，正在检查船期条件`
        : `Recognized ${recCount} items, checking schedule criteria`);

      await syncDraftToScheduleControlsAndSearch(draft, { forceSearch: true });
    } catch (err) {
      state.draftIntake.loading = false;
      state.draftIntake.error = err?.message || "资料识别异常";
      renderShipmentDraftCard();
      showToast(state.draftIntake.error);
    } finally {
      if ($("intakeFileInput")) $("intakeFileInput").value = "";
      if ($("intakeCameraInput")) $("intakeCameraInput").value = "";
    }
  }

  async function updateCurrentDraftWithAction(action) {
    if (!state.draftIntake.draft || !draftEngine) return;
    const updated = draftEngine.applyDraftFieldUpdate(state.draftIntake.draft, action, {
      portsMap: PORTS,
      activePortCodes: activeSchedulePortSet(),
      todayIso: localTodayIso(),
      hasLiveTariff: false
    });
    state.draftIntake.draft = updated;
    state.draftIntake.editingField = null;
    renderShipmentDraftCard();
    await syncDraftToScheduleControlsAndSearch(updated, { forceSearch: true });
  }

  async function searchSchedules() {
    clearTimeout(state.debounceSearchTimer);
    clearTimeout(state.loadingPhaseTimer);

    const origin = $("originSelect")?.value || "";
    const destination = $("destinationSelect")?.value || "";
    const dateFrom = $("departureDate")?.value || localTodayIso();
    const dateTo = $("departureDateTo")?.value || addIsoDaysLocal(dateFrom, 45);
    updateDateRangePresetsUi(dateFrom, dateTo);
    syncUrlQueryParams(origin, destination, dateFrom, dateTo);

    state.scheduleError = null;
    state.incompleteVoyagesCount = 0;
    state.lastAutoSwitchedToTransfer = false;
    clearTimeout(state.dateChangeTimer);

    if (!origin || !destination || origin === destination) {
      if (state.scheduleAbortCtrl) {
        try { state.scheduleAbortCtrl.abort(); } catch {}
        state.scheduleAbortCtrl = null;
      }
      state.inFlightScheduleKey = "";
      state.inFlightSchedulePromise = null;
      state.schedulesList = [];
      state.directSchedules = [];
      state.trans1Schedules = [];
      state.trans2Schedules = [];
      state.autoTier = "none";
      state.queryWindow = null;
      state.selectedSchedule = null;
      state.routingRules = null;
      updateQueryWindowBadge();
      setBookingButtonState();
      renderSchedules();
      clearMapRoute();
      renderAllPortMarkers();
      setFloatingCardVisible(false);
      window.dispatchEvent(new CustomEvent("sitc:schedule-selected", { detail: { schedule: null, portsMap: PORTS } }));
      return;
    }

    const reqSig = `${origin}|${destination}|${dateFrom}|${dateTo}`;

    // B1: Reuse in-flight request for identical parameters
    if (state.inFlightScheduleKey === reqSig && state.inFlightSchedulePromise) {
      return state.inFlightSchedulePromise;
    }

    // Cancel any previous superseded request
    if (state.scheduleAbortCtrl) {
      try { state.scheduleAbortCtrl.abort(); } catch {}
    }

    const seq = ++state.scheduleSearchSequence;
    const abortCtrl = new AbortController();
    state.scheduleAbortCtrl = abortCtrl;
    const timeoutId = setTimeout(() => {
      try { abortCtrl.abort(); } catch {}
    }, 60_000);

    state.intent.phase = "SEARCHING";
    updateIntentStateBadge();
    recordRecentQuery({ origin, destination, dateFrom, dateTo, presetKey: state.activeDatePresetKey });

    // C6: Phased loading skeleton (0s -> 8s message upgrade + cancel button)
    if ($("scheduleCount")) $("scheduleCount").textContent = "查询中…";
    if ($("scheduleStatusBanner")) $("scheduleStatusBanner").innerHTML = "";
    if ($("scheduleList")) {
      $("scheduleList").innerHTML = `
        <div class="sx-loading-box" id="sxScheduleLoadingBox">
          <div class="sx-loading-head">
            <span id="sxLoadingPhaseText">正在获取 SITC 官方船期…</span>
            <button type="button" class="sx-mini-copy-btn" id="sxCancelSearchBtn">取消</button>
          </div>
          <div class="sx-skel-card"></div>
          <div class="sx-skel-card"></div>
          <div class="sx-skel-card"></div>
          <div class="sx-skel-card"></div>
        </div>`;
      $("sxCancelSearchBtn")?.addEventListener("click", () => {
        try { abortCtrl.abort(); } catch {}
        state.scheduleSearchSequence += 1;
        state.inFlightScheduleKey = "";
        state.inFlightSchedulePromise = null;
        clearTimeout(state.loadingPhaseTimer);
        state.scheduleError = null;
        if ($("scheduleList")) {
          $("scheduleList").innerHTML = `
            <div class="sx-empty-result-box">
              <div class="sx-empty-result-head">
                <strong>已取消本次船期查询</strong>
                <p>您可以调整起运港、目的港或日期后重新查询。</p>
                <div style="margin-top:10px"><button type="button" class="sx-act-btn primary" id="sxRestartSearchBtn" style="min-height:38px">重新查询</button></div>
              </div>
            </div>`;
          $("sxRestartSearchBtn")?.addEventListener("click", () => searchSchedules());
        }
      });
    }

    state.loadingPhaseTimer = setTimeout(() => {
      if (seq === state.scheduleSearchSequence && $("sxLoadingPhaseText")) {
        $("sxLoadingPhaseText").textContent = "官方数据较多，请稍候…";
      }
    }, 8_000);

    const applyScheduleData = (data, { isFastPreview = false, preserveSelection = false } = {}) => {
      state.syncMeta = data.meta || state.syncMeta;
      state.lastOptimization = data.optimization || null;
      state.routingRules = data.routing_rules || null;
      state.queryWindow = data.query_window || null;
      state.incompleteVoyagesCount = Number(
        data.incomplete_breakdown?.relevant_incomplete_voyages ??
        data.incomplete_voyages_count ??
        data.query_window?.incomplete_voyages_count ??
        0
      );
      state.impreciseDateTransfersSkipped = Number(data.imprecise_date_transfers_skipped || data.query_window?.imprecise_date_transfers_skipped || 0);
      state.carrierFilter = data.carrier_filter || null;
      state.totalFound = data.total_found || null;
      state.directSchedules = Array.isArray(data.direct) ? data.direct : [];
      state.trans1Schedules = Array.isArray(data.transshipment1) ? data.transshipment1 : [];
      state.trans2Schedules = Array.isArray(data.transshipment2) ? data.transshipment2 : [];
      state.autoTier = data.auto_tier || (state.directSchedules.length ? "direct" : (state.trans1Schedules.length ? "transshipment1" : (state.trans2Schedules.length ? "transshipment2" : "none")));

      const prevSelectedId = preserveSelection ? state.selectedSchedule?.id : null;
      const transferTotal = state.trans1Schedules.length + state.trans2Schedules.length;
      if (!preserveSelection) {
        if (state.directSchedules.length > 0) {
          state.activeTierTab = "direct";
          state.lastAutoSwitchedToTransfer = false;
        } else if (transferTotal > 0) {
          state.activeTierTab = "transshipment";
          state.lastAutoSwitchedToTransfer = true;
        } else {
          state.activeTierTab = "direct";
          state.lastAutoSwitchedToTransfer = false;
        }
      } else if (state.directSchedules.length === 0 && transferTotal > 0) {
        state.activeTierTab = "transshipment";
        state.lastAutoSwitchedToTransfer = true;
      }

      state.showAltTiers = true;
      state.scheduleFilter = "all";
      state.expandedDetailIds.clear();
      updateSyncStatusUi();
      updateQueryWindowBadge();

      state.schedulesList = [...state.directSchedules, ...state.trans1Schedules, ...state.trans2Schedules];
      renderAllPortMarkers();
      renderSchedules();

      if (isFastPreview && $("scheduleStatusBanner")) {
        const liveTag = document.createElement("div");
        liveTag.className = "sx-live-sync-pill";
        liveTag.id = "sxLiveSyncPill";
        liveTag.innerHTML = `<span class="sx-mini-dot"></span><span>已秒开快照船期 · 后台核验最新官方班期中…</span>`;
        $("scheduleStatusBanner").prepend(liveTag);
      } else {
        $("sxLiveSyncPill")?.remove();
      }

      state.intent.lastExecutedSignature = reqSig;
      if (state.intent.rawQuery || state.intent.parsed) {
        const uiComp = deriveQueryCompletenessUiState();
        state.intent.phase = uiComp.isGlobalPartial ? "PARTIAL" : "COMPLETE";
        updateIntentStateBadge();
        renderIntentTokens();
      } else {
        state.intent.phase = "EMPTY";
        updateIntentStateBadge();
      }

      const activeList = state.activeTierTab === "transshipment"
        ? [...state.trans1Schedules, ...state.trans2Schedules]
        : state.directSchedules;
      const sortedActive = sortSchedulesList(activeList, state.scheduleSort);
      if (sortedActive.length) {
        const keep = prevSelectedId && sortedActive.find((x) => x.id === prevSelectedId);
        selectSchedule(keep ? keep.id : sortedActive[0].id, false, { fit: !keep });
      } else {
        state.selectedSchedule = null;
        setBookingButtonState();
        if (state.view === "schedule") {
          clearMapRoute();
          setFloatingCardVisible(false);
        }
        window.dispatchEvent(new CustomEvent("sitc:schedule-selected", { detail: { schedule: null, portsMap: PORTS } }));
      }
    };

    const runPromise = (async () => {
      let renderedFastPreview = false;
      try {
        // Stage 1: Instant sub-second snapshot preview (0 upstream calls, < 60ms!) with optimal plan selector & booking cutoff
        const todayNowIso = localTodayIso();
        const fastQs = new URLSearchParams({ origin, destination, date: dateFrom, dateFrom, dateTo, maxTransfers: "2", limit: "20", fast: "1", optimize: "1", today: todayNowIso });
        try {
          const fastResp = await fetch(apiUrl(`api/sitc/schedules?${fastQs.toString()}`), {
            cache: "no-store",
            signal: abortCtrl.signal
          });
          if (seq !== state.scheduleSearchSequence) return;
          if (fastResp.ok) {
            const fastData = await fastResp.json().catch(() => null);
            const fastCount = (fastData?.direct?.length || 0) + (fastData?.transshipment1?.length || 0) + (fastData?.transshipment2?.length || 0);
            if (fastData?.ok && fastCount > 0) {
              renderedFastPreview = true;
              clearTimeout(state.loadingPhaseTimer);
              applyScheduleData(fastData, { isFastPreview: true, preserveSelection: false });
            }
          }
        } catch (fastErr) {
          if (fastErr?.name === "AbortError" || seq !== state.scheduleSearchSequence) return;
        }

        // Stage 2: Authoritative live query + official SITC serviceLineCode / Terminal / optimal TS enrichment
        const qs = new URLSearchParams({ origin, destination, date: dateFrom, dateFrom, dateTo, maxTransfers: "2", limit: "20", optimize: "1", today: todayNowIso });
        const resp = await fetch(apiUrl(`api/sitc/schedules?${qs.toString()}`), {
          cache: "no-store",
          signal: abortCtrl.signal
        });
        if (seq !== state.scheduleSearchSequence) return;
        const data = await resp.json().catch(() => null);
        if (!resp.ok || !data || data.ok === false) {
          if (renderedFastPreview) {
            $("sxLiveSyncPill")?.remove();
            return;
          }
          const errCode = data?.code || `HTTP_${resp.status}`;
          const errMsg = data?.message || "官方船期接口暂时异常";
          state.syncMeta = data?.meta || state.syncMeta;
          state.scheduleError = { code: errCode, message: errMsg, status: resp.status };
          state.schedulesList = [];
          state.directSchedules = [];
          state.trans1Schedules = [];
          state.trans2Schedules = [];
          state.autoTier = "none";
          state.queryWindow = data?.query_window || null;
          state.selectedSchedule = null;
          state.routingRules = null;
          updateSyncStatusUi();
          updateQueryWindowBadge();
          setBookingButtonState();
          renderSchedules();
          clearMapRoute();
          setFloatingCardVisible(false);
          window.dispatchEvent(new CustomEvent("sitc:schedule-selected", { detail: { schedule: null, portsMap: PORTS } }));
          if (state.intent.rawQuery || state.intent.parsed) {
            state.intent.phase = "ERROR";
            updateIntentStateBadge();
            renderIntentTokens();
          }
          return;
        }

        applyScheduleData(data, { isFastPreview: false, preserveSelection: renderedFastPreview });
      } catch (err) {
        if (seq !== state.scheduleSearchSequence || err?.name === "AbortError") return;
        if (renderedFastPreview) {
          $("sxLiveSyncPill")?.remove();
          return;
        }
        console.error("[sitc-live] Schedule query failed:", err);
        state.scheduleError = { code: "NETWORK_OR_TIMEOUT", message: "官方船期响应超时或连接异常", status: 0 };
        state.schedulesList = [];
        state.directSchedules = [];
        state.trans1Schedules = [];
        state.trans2Schedules = [];
        state.selectedSchedule = null;
        updateQueryWindowBadge();
        setBookingButtonState();
        renderSchedules();
        clearMapRoute();
        setFloatingCardVisible(false);
        window.dispatchEvent(new CustomEvent("sitc:schedule-selected", { detail: { schedule: null, portsMap: PORTS } }));
      } finally {
        clearTimeout(timeoutId);
        clearTimeout(state.loadingPhaseTimer);
        if (state.inFlightScheduleKey === reqSig) {
          state.inFlightScheduleKey = "";
          state.inFlightSchedulePromise = null;
        }
      }
    })();

    state.inFlightScheduleKey = reqSig;
    state.inFlightSchedulePromise = runPromise;
    return runPromise;
  }

  // Copy & Excel Exports (clean bilingual schedule summary without prices or hours)
  function quoteText(targetSchedule = state.selectedSchedule) {
    const schedule = targetSchedule || state.selectedSchedule;
    if (!schedule) return "";
    const legLines = (schedule.legs || []).map((leg, i) =>
      `第${i + 1}程 / Leg ${i + 1}: ${leg.vessel} ${leg.voyage} (${portName(leg.from)} ${leg.from} → ${portName(leg.to)} ${leg.to}) | ETD ${formatDateTimeShort(leg.depart)} | ETA ${formatDateTimeShort(leg.arrive)}`
    ).join("\n");
    const hubs = schedule.transshipment_ports || (schedule.via ? [schedule.via] : []);
    const waitDays = schedule.total_wait_hours > 0 ? Math.max(1, Math.round(schedule.total_wait_hours / 24)) : null;
    const transitSummary = schedule.transfers > 0 && hubs.length
      ? `中转 ${schedule.transfers} 次（在 ${hubs.map(portName).join("/")} 换船${waitDays ? `，等待 ${waitDays} 天` : ""}）`
      : "直达 Direct";
    const lines = [
      `SITC 船期方案 · ${portName(schedule.origin)}(${schedule.origin}) → ${portName(schedule.destination)}(${schedule.destination})`,
      `ETD: ${formatDateTimeShort(schedule.etd)} | ETA: ${formatDateTimeShort(schedule.eta)} | 总航程 ${schedule.days ?? "—"} 天 · ${transitSummary}`,
      legLines
    ];
    const draftCntr = state.draftIntake?.draft?.flat_fields?.container_summary;
    if (draftCntr) lines.push(`箱型箱量 / Equipment: ${draftCntr.replace(/\*/g, "×")}`);
    lines.push(`(数据来源：SITC 官方计划船期 · 更新于 ${formatSyncTimestamp(state.syncMeta.fetched_at)})`);
    return lines.join("\n");
  }
  async function copyQuote(targetSchedule = null) {
    const text = quoteText(targetSchedule && targetSchedule.id ? targetSchedule : state.selectedSchedule);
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

  function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  }

  async function exportScheduleExcel() {
    const list = filteredSchedulesList();
    if (!list.length) {
      showToast(state.lang === "zh" ? "当前没有可导出的船期方案，请先选择起运港与目的港" : "No schedule options to export yet");
      return;
    }
    const origin = $("originSelect")?.value || "";
    const destination = $("destinationSelect")?.value || "";
    const dateFrom = $("departureDate")?.value || localTodayIso();
    const dateTo = $("departureDateTo")?.value || addIsoDaysLocal(dateFrom, 45);
    try {
      const resp = await fetch(apiUrl("api/export/schedules-xlsx"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          origin,
          destination,
          originLabel: portName(origin),
          destinationLabel: portName(destination),
          dateFrom,
          dateTo,
          autoTier: state.autoTier,
          schedules: list,
          portsMap: PORTS,
          fetchedAt: state.syncMeta?.fetched_at || ""
        })
      });
      if (!resp.ok) throw new Error(`Export HTTP ${resp.status}`);
      const blob = await resp.blob();
      const today = localTodayIso().replace(/-/g, "");
      triggerBlobDownload(blob, `SITC_Schedule_${origin || "POL"}_${destination || "POD"}_${today}.xlsx`);
      showToast(t("scheduleExcelDownloaded"));
    } catch (err) {
      console.error("[sitc-live] Schedule Excel export error:", err);
      showToast(err.message || "导出失败");
    }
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

  // ============================================================================
  // P5: Official SITC Vessel Movement (ebusiness getSmiRateList + deduced map)
  // ============================================================================
  function closeVesselSuggest() {
    const wrap = $("vesselFieldWrap");
    const listEl = $("vesselSuggestList");
    wrap?.classList.remove("is-open");
    listEl?.classList.add("hidden");
    state.vesselSuggestCtrl.activeIndex = -1;
  }

  function renderVesselSuggestList(items) {
    const wrap = $("vesselFieldWrap");
    const listEl = $("vesselSuggestList");
    if (!wrap || !listEl) return;
    state.vesselSuggestCtrl.items = items;
    state.vesselSuggestCtrl.activeIndex = items.length ? 0 : -1;

    if (!items.length) {
      listEl.innerHTML = `<div class="port-suggest-empty">${escapeHtml(state.lang === "zh" ? "未找到匹配的 SITC 船舶" : "No matching SITC vessel")}</div>`;
    } else {
      listEl.innerHTML = items.map((v, idx) => `
        <button type="button" class="port-suggest-item ${idx === 0 ? "active" : ""}" role="option" data-vessel-idx="${idx}">
          <span class="port-suggest-names">
            <strong>${escapeHtml(v.vesselName || v.vesselCode)}</strong>
            <small>${escapeHtml(v.vesselNameCn || v.source || "SITC Vessel")}</small>
          </span>
          <span class="port-suggest-meta">
            <span class="port-suggest-code">${escapeHtml(v.vesselCode || "—")}</span>
          </span>
        </button>`).join("");
    }
    wrap.classList.add("is-open");
    listEl.classList.remove("hidden");
  }

  async function queryVesselSuggestions(keyword) {
    const q = String(keyword || "").trim();
    const ctrl = state.vesselSuggestCtrl;
    const seq = ++ctrl.seq;
    if (ctrl.abort) { try { ctrl.abort.abort(); } catch (_) {} }

    const cacheKey = q.toUpperCase();
    if (state.vesselSuggestCache.has(cacheKey)) {
      renderVesselSuggestList(state.vesselSuggestCache.get(cacheKey));
      return;
    }

    const abort = new AbortController();
    ctrl.abort = abort;
    try {
      const resp = await fetch(apiUrl(`api/sitc/vessels/search?q=${encodeURIComponent(q)}`), { signal: abort.signal });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      if (seq !== ctrl.seq) return;
      const items = Array.isArray(data.items) ? data.items : [];
      state.vesselSuggestCache.set(cacheKey, items);
      renderVesselSuggestList(items);
    } catch (err) {
      if (err?.name === "AbortError" || seq !== ctrl.seq) return;
      renderVesselSuggestList([]);
    }
  }

  function setupVesselAutocomplete() {
    const input = $("vesselSearchInput");
    const listEl = $("vesselSuggestList");
    if (!input || !listEl) return;

    input.addEventListener("focus", () => {
      if (input.value.trim().length >= 1) queryVesselSuggestions(input.value);
    });
    input.addEventListener("input", () => {
      clearTimeout(state.vesselSuggestCtrl.timer);
      const val = input.value;
      if (!val.trim()) { closeVesselSuggest(); return; }
      state.vesselSuggestCtrl.timer = setTimeout(() => queryVesselSuggestions(val), 200);
    });
    input.addEventListener("keydown", (e) => {
      const items = state.vesselSuggestCtrl.items || [];
      const open = !listEl.classList.contains("hidden");
      if (!open || !items.length) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        state.vesselSuggestCtrl.activeIndex = (state.vesselSuggestCtrl.activeIndex + 1) % items.length;
        updateActiveSuggestItem(listEl, state.vesselSuggestCtrl.activeIndex);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        state.vesselSuggestCtrl.activeIndex = (state.vesselSuggestCtrl.activeIndex - 1 + items.length) % items.length;
        updateActiveSuggestItem(listEl, state.vesselSuggestCtrl.activeIndex);
      } else if (e.key === "Enter") {
        const picked = items[state.vesselSuggestCtrl.activeIndex >= 0 ? state.vesselSuggestCtrl.activeIndex : 0];
        if (picked) {
          e.preventDefault();
          closeVesselSuggest();
          input.value = picked.vesselName || picked.vesselCode;
          searchVesselMovement({ vesselCode: picked.vesselCode, vesselName: picked.vesselName });
        }
      } else if (e.key === "Escape") {
        closeVesselSuggest();
      }
    });
    const pickVesselItem = (btn) => {
      const idx = Number(btn?.dataset?.vesselIdx);
      const picked = state.vesselSuggestCtrl.items[idx];
      if (!picked) return;
      const now = Date.now();
      if (state.vesselSuggestCtrl.lastPickedAt && now - state.vesselSuggestCtrl.lastPickedAt < 250) return;
      state.vesselSuggestCtrl.lastPickedAt = now;
      closeVesselSuggest();
      input.value = picked.vesselName || picked.vesselCode;
      searchVesselMovement({ vesselCode: picked.vesselCode, vesselName: picked.vesselName });
    };
    listEl.addEventListener("mousedown", (e) => {
      const btn = e.target.closest("[data-vessel-idx]");
      if (!btn) return;
      e.preventDefault();
      pickVesselItem(btn);
    });
    listEl.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-vessel-idx]");
      if (btn) pickVesselItem(btn);
    });
  }

  function updateMapModeBanner() {
    const zh = state.lang === "zh";
    let msg = t("simBanner");
    if (state.view === "vessel") {
      msg = zh ? "根据官网船舶动态推算 · 非 GPS/AIS 实时定位" : "Deduced from SITC Official Movement · Not Real-Time GPS/AIS";
    } else if (state.view === "tracking") {
      msg = zh ? "SITC 官网货物跟踪真实节点 · 仅定位至核验港口坐标" : "SITC Official Cargo Tracking Nodes · Verified Port Coordinates Only";
    }
    document.querySelectorAll('[data-i18n="simBanner"]').forEach((el) => {
      el.textContent = msg;
    });
  }

  function vesselStatusLabel(status) {
    const zh = state.lang === "zh";
    switch (status) {
      case "berthed_in_port": return zh ? "当前在港靠泊作业 (已确认 ATB)" : "Berthed in Port (Confirmed ATB)";
      case "arrived_in_port": return zh ? "已抵港锚泊/待靠 (已确认 ATA)" : "Arrived in Port (Confirmed ATA)";
      case "underway_between_ports": return zh ? "航行途中 · 已推算航段方位" : "Underway Between Ports (Deduced)";
      default: return zh ? "当前周期仅含计划挂靠节点" : "Planned Schedule Only in Window";
    }
  }

  async function searchVesselMovement({ vesselCode = "", vesselName = "" } = {}) {
    const raw = (vesselName || $("vesselSearchInput")?.value || "").trim();
    if (!raw && !vesselCode) {
      showToast(state.lang === "zh" ? "请输入船名或船舶代码" : "Enter vessel name or code");
      return;
    }
    closeVesselSuggest();
    const today = new Date().toISOString().slice(0, 10);
    const offset = Number(state.vesselCycleOffset || 0) * 28;
    const dateFrom = addIsoDaysLocal(today, -21 + offset);
    const dateTo = addIsoDaysLocal(today, 35 + offset);

    setStatus(state.lang === "zh" ? `正在查询 ${raw || vesselCode} 官网船舶动态…` : `Querying ${raw || vesselCode} movement…`, "ok");
    const qs = new URLSearchParams({ dateFrom, dateTo });
    if (vesselCode) qs.set("vesselCode", vesselCode);
    if (raw) qs.set("vesselName", raw);

    try {
      const resp = await fetch(apiUrl(`api/sitc/vessel-movement?${qs.toString()}`), { cache: "no-store" });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data?.ok) {
        const isApiErr = resp.status >= 500 || !data;
        state.vesselMovementData = null;
        renderVesselMovement();
        if (state.view === "vessel") clearMapRoute();
        const msg = data?.message || (isApiErr ? `SITC 船舶动态接口错误 (HTTP ${resp.status})` : "未查询到该船舶动态");
        showToast(msg);
        setStatus(msg, isApiErr ? "error" : "warn");
        return;
      }
      state.vesselMovementData = data;
      state.vesselSelectedVoyage = "all";
      state.vesselSelectedCallIdx = data.current_call_index >= 0 ? data.current_call_index : null;
      if ($("vesselSearchInput") && data.vessel?.vesselName) {
        $("vesselSearchInput").value = data.vessel.vesselName;
      }
      renderVesselMovement();
      if (state.view === "vessel" && mapVisible()) {
        drawVesselMovementOnMap(data, null, { fit: true });
      }
    } catch (err) {
      console.error("[sitc-live] Vessel movement failed:", err);
      showToast(err.message);
      setStatus(err.message, "error");
    }
  }

  function visibleVesselCalls(data) {
    const calls = Array.isArray(data?.calls) ? data.calls : [];
    if (state.vesselSelectedVoyage === "all") return calls;
    return calls.filter((c) => c.voyageNo === state.vesselSelectedVoyage);
  }

  function renderVesselMovement() {
    const resultEl = $("vesselMovementResult");
    const summaryEl = $("vesselSummaryCard");
    const pillsEl = $("vesselVoyageFilterPills");
    const timelineEl = $("vesselTimelineList");
    const data = state.vesselMovementData;
    if (!resultEl || !summaryEl || !pillsEl || !timelineEl) return;

    if (!data) {
      resultEl.classList.add("hidden");
      return;
    }
    resultEl.classList.remove("hidden");
    const zh = state.lang === "zh";
    const v = data.vessel || {};
    const ded = data.deduced_position;
    const updText = data.updated_at_official || formatSyncTimestamp(data.fetched_at);

    summaryEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:start;gap:10px;flex-wrap:wrap">
        <div>
          <strong style="font-size:15px">${escapeHtml(v.vesselName || "—")} ${v.vesselCode ? `(${escapeHtml(v.vesselCode)})` : ""}</strong>
          ${v.vesselNameCn ? `<div style="color:var(--muted);margin-top:2px">${escapeHtml(v.vesselNameCn)}</div>` : ""}
        </div>
        <span class="vm-phase-badge ${data.actual_events_available ? "actual" : "planned"}">${escapeHtml(vesselStatusLabel(data.operational_status))}</span>
      </div>
      <div style="margin-top:7px;color:var(--muted);line-height:1.5">
        ${escapeHtml(zh ? "官网查询区间" : "Window")}: <b>${escapeHtml(data.window?.from || "—")} ~ ${escapeHtml(data.window?.to || "—")}</b> ·
        ${escapeHtml(zh ? "最新官网动态更新" : "Official Update")}: <b>${escapeHtml(updText || "—")}</b>
        ${data.stale_on_error ? `<br><span style="color:var(--orange)">${escapeHtml(zh ? "上游暂异常，当前显示缓存动态" : "Showing cached fallback")}</span>` : ""}
        ${ded ? `<br>${escapeHtml(ded.mode === "deduced_underway" ? `下一挂靠港：${ded.nextPortName || ded.toPortName || ded.nextPortCode || ded.toPortCode || "—"} (预计 ${formatDateTimeShort(ded.nextEta)})` : `当前参考港：${ded.portName || ded.portCode || "—"}${(ded.nextPortName || ded.toPortName) ? ` → 下一港 ${ded.nextPortName || ded.toPortName}` : ""}`)}` : ""}
      </div>
      <div class="vm-disclaimer">⚠️ ${escapeHtml(ded?.disclaimer || (zh ? "根据官网船舶动态推算 · 非 GPS/AIS 实时定位" : "Deduced from Official Movement · Not Real-Time GPS/AIS"))}</div>`;

    const voyages = data.voyages || [];
    // Owner requirement: remove "全部航次" pill; default to current active voyage so user sees live calls first
    if (voyages.length && (state.vesselSelectedVoyage === "all" || !voyages.includes(state.vesselSelectedVoyage))) {
      const curCall = (data.calls || []).find((c) => c.index === data.current_call_index);
      const preferredVoy = curCall?.voyageNo && voyages.includes(curCall.voyageNo)
        ? curCall.voyageNo
        : voyages[voyages.length - 1];
      state.vesselSelectedVoyage = preferredVoy;
    }
    pillsEl.innerHTML = voyages.length > 1
      ? voyages.map((voy) => `<button type="button" class="schedule-filter-pill ${state.vesselSelectedVoyage === voy ? "active" : ""}" data-vm-voyage="${escapeHtml(voy)}">${escapeHtml(voy)}</button>`).join("")
      : "";
    pillsEl.classList.toggle("hidden", voyages.length <= 1);

    const calls = visibleVesselCalls(data);
    timelineEl.innerHTML = calls.length ? calls.map((c, idx) => {
      const isActual = Boolean(c.ata || c.atb || c.atd);
      const isCurrent = c.index === state.vesselSelectedCallIdx || c.index === data.current_call_index;
      const phaseBadge = c.callPhase === "departed"
        ? { cls: "actual", txt: zh ? "已离泊 (ATD)" : "Departed (ATD)" }
        : c.callPhase === "berthed"
          ? { cls: "berth", txt: zh ? "当前靠泊 (ATB)" : "Berthed (ATB)" }
          : c.callPhase === "arrived"
            ? { cls: "actual", txt: zh ? "已抵港 (ATA)" : "Arrived (ATA)" }
            : { cls: "planned", txt: zh ? "计划/代理预报" : "Forecast / Planned" };
      const arrClass = c.arrivalResolved?.isActual ? "is-actual-val" : (c.agta || c.cta || c.ccta ? "is-agent-val" : "");
      const berthClass = c.berthResolved?.isActual ? "is-actual-val" : (c.agtb || c.ctb || c.cctb ? "is-agent-val" : "");
      const depClass = c.departureResolved?.isActual ? "is-actual-val" : (c.agtd || c.ctd || c.cctd ? "is-agent-val" : "");
      const arrSrc = c.arrivalResolved?.label || "ETA";
      const berthSrc = c.berthResolved?.label || "ETB";
      const depSrc = c.departureResolved?.label || "ETD";

      return `
        <article class="vm-stop-card ${isActual ? "is-actual" : "is-planned"} ${isCurrent ? "is-current" : ""}" data-vm-call-idx="${c.index}">
          <div class="vm-stop-top">
            <div>
              <strong>#${idx + 1} ${escapeHtml(c.portNameCn || c.portName || c.portCode)} · ${escapeHtml(c.portCode)}</strong>
              <div style="font-size:9px;color:var(--muted);margin-top:2px">航次 <b>${escapeHtml(c.voyageNo || "—")}</b>${c.terminalCode ? ` · 码头 ${escapeHtml(c.terminalCode)}` : ""}</div>
            </div>
            <span class="vm-phase-badge ${phaseBadge.cls}">${escapeHtml(phaseBadge.txt)}</span>
          </div>
          <div class="vm-time-grid">
            <div class="vm-time-box"><small>抵港 ${escapeHtml(arrSrc)}</small><b class="${arrClass}">${escapeHtml(formatDateTimeShort(c.arrivalResolved?.time))}</b></div>
            <div class="vm-time-box"><small>靠泊 ${escapeHtml(berthSrc)}</small><b class="${berthClass}">${escapeHtml(formatDateTimeShort(c.berthResolved?.time))}</b></div>
            <div class="vm-time-box"><small>离港 ${escapeHtml(depSrc)}</small><b class="${depClass}">${escapeHtml(formatDateTimeShort(c.departureResolved?.time))}</b></div>
          </div>
          ${c.remark ? `<div class="vm-remark">备注：${escapeHtml(c.remark)}</div>` : ""}
          ${c.updatedDtmLoc ? `<div style="margin-top:4px;font-size:8px;color:var(--muted)">动态更新：${escapeHtml(c.updatedDtmLoc)}</div>` : ""}
        </article>`;
    }).join("") : `<div class="empty-schedule-card"><strong>${escapeHtml(zh ? "该日期周期内暂无挂靠记录，可点击上一/下一周期" : "No port calls in this cycle")}</strong></div>`;
  }

  function drawVesselMovementOnMap(data, focusIndex = null, { fit = true } = {}) {
    if (!data || !mapVisible()) return;
    clearMapRoute();
    const calls = visibleVesselCalls(data);
    const verified = calls.filter((c) => c.coordinate_verified && Number.isFinite(c.latitude) && Number.isFinite(c.longitude));
    const allPts = [];

    for (let i = 0; i < verified.length - 1; i += 1) {
      const a = verified[i];
      const b = verified[i + 1];
      const segPts = [[a.latitude, a.longitude], [b.latitude, b.longitude]];
      const legIsActual = Boolean(a.atd && b.ata);
      const color = legIsActual ? "#16a34a" : (a.atd ? "#007aff" : "#f59e0b");
      const glow = L.polyline(segPts, { color, weight: 10, opacity: 0.16, lineCap: "round", interactive: false }).addTo(map);
      const line = L.polyline(segPts, {
        color,
        weight: 4,
        opacity: 0.94,
        dashArray: legIsActual ? null : "7 8",
        lineCap: "round",
        interactive: false
      }).addTo(map);
      state.lineLayers.push(glow, line);
      allPts.push(...segPts);
    }

    let focusedMarker = null;
    verified.forEach((c) => {
      const isCurrent = c.index === data.current_call_index;
      const role = c.callPhase === "departed" ? "origin" : isCurrent ? "transfer-hub" : "destination";
      const marker = L.marker([c.latitude, c.longitude], {
        icon: portIcon(c.portCode, role),
        zIndexOffset: isCurrent ? 720 : 520
      }).addTo(map);
      marker.bindPopup(`
        <div class="port-popup-box">
          <div class="port-popup-head"><strong>${escapeHtml(c.portNameCn || c.portName)}</strong><span class="port-popup-code">${escapeHtml(c.voyageNo || "")} · ${escapeHtml(c.portCode)}</span></div>
          <div class="port-popup-meta">
            ${c.terminalCode ? `码头：<b>${escapeHtml(c.terminalCode)}</b><br>` : ""}
            抵港 (${escapeHtml(c.arrivalResolved?.label || "ETA")})：<b>${escapeHtml(formatDateTimeShort(c.arrivalResolved?.time))}</b><br>
            靠泊 (${escapeHtml(c.berthResolved?.label || "ETB")})：<b>${escapeHtml(formatDateTimeShort(c.berthResolved?.time))}</b><br>
            离港 (${escapeHtml(c.departureResolved?.label || "ETD")})：<b>${escapeHtml(formatDateTimeShort(c.departureResolved?.time))}</b>
            ${c.remark ? `<br><span style="color:#d97706">备注：${escapeHtml(c.remark)}</span>` : ""}
          </div>
        </div>`);
      state.markers.push(marker);
      allPts.push([c.latitude, c.longitude]);
      if (focusIndex !== null && c.index === focusIndex) focusedMarker = marker;
    });

    let vesselPopupMarker = null;
    const ded = data.deduced_position;
    if (ded && Number.isFinite(ded.latitude) && Number.isFinite(ded.longitude)) {
      let deg = 90;
      if (ded.mode === "deduced_underway" && ded.fromPortCode && ded.toPortCode) {
        const pFrom = PORTS[ded.fromPortCode];
        const pTo = PORTS[ded.toPortCode];
        if (pFrom && pTo) deg = bearingDegrees(pFrom.latitude, pFrom.longitude, pTo.latitude, pTo.longitude);
      }
      const icon = createSimVesselIcon(data.vessel?.vesselName || "SITC", ded.voyageNo || "", 0, deg, ded.mode !== "deduced_underway");
      const vMarker = L.marker([ded.latitude, ded.longitude], { icon, zIndexOffset: 940 }).addTo(map);
      vMarker.bindPopup(`
        <div class="sim-popup">
          <div class="sim-popup-head"><strong>${escapeHtml(data.vessel?.vesselName || "SITC")}</strong><span>${escapeHtml(ded.voyageNo || "")}</span></div>
          <div class="sim-popup-row"><span>动态状态</span><b>${escapeHtml(vesselStatusLabel(data.operational_status))}</b></div>
          <div class="sim-popup-row"><span>${ded.mode === "deduced_underway" ? "最近离泊" : "当前港口"}</span><b>${escapeHtml(ded.fromPortName || ded.portName || "—")}</b></div>
          ${(ded.nextPortName || ded.toPortName) ? `<div class="sim-popup-row"><span>下一港</span><b>${escapeHtml(ded.nextPortName || ded.toPortName)}</b></div>` : ""}
          ${ded.nextEta ? `<div class="sim-popup-row"><span>预计到港</span><b>${escapeHtml(formatDateTimeShort(ded.nextEta))}</b></div>` : ""}
          <div class="sim-popup-disclaimer">⚠️ ${escapeHtml(ded.disclaimer || "根据官网船舶动态推算 · 非 GPS/AIS 实时定位")}</div>
        </div>`, {
        maxWidth: 320,
        autoPanPaddingTopLeft: L.point(window.innerWidth < 840 ? 20 : 490, 145),
        autoPanPaddingBottomRight: L.point(30, 60)
      });
      state.markers.push(vMarker);
      allPts.push([ded.latitude, ded.longitude]);
      if (focusIndex === null) vesselPopupMarker = vMarker;
    }

    state.routePoints = allPts;
    state.routeSignature = `vessel:${data.vessel?.vesselCode || data.vessel?.vesselName}:${state.vesselSelectedVoyage}`;
    if (focusedMarker) {
      const ll = focusedMarker.getLatLng();
      map.flyTo([ll.lat, ll.lng], Math.max(map.getZoom(), 5.8), { animate: true, duration: 0.45 });
      focusedMarker.openPopup();
    } else if (fit && allPts.length) {
      fitRoute(false, true);
    }
    if (vesselPopupMarker) vesselPopupMarker.openPopup();
    const vmScopeNote = state.lang === "zh" ? "官网挂靠事件连线 · 非 AIS 实测轨迹" : "Official port-call events · Not AIS track";
    setStatus(`${data.vessel?.vesselName || ""} · ${vesselStatusLabel(data.operational_status)} · ${vmScopeNote}`, "ok");
  }

  // ============================================================================
  // P6 & P7: Real Cargo Tracking, Batch B/L Queries & Legacy Excel Exports
  // ============================================================================
  function switchTrackingMode(mode) {
    state.trackingMode = mode === "container" ? "container" : "bl";
    $("trackModeBlBtn")?.classList.toggle("active", state.trackingMode === "bl");
    $("trackModeCntrBtn")?.classList.toggle("active", state.trackingMode === "container");
    const input = $("blInput");
    if (input) {
      input.placeholder = state.trackingMode === "container"
        ? (state.lang === "zh" ? "输入集装箱号" : "Enter Container No.")
        : (state.lang === "zh" ? "输入提单号查询箱子动态" : "Enter B/L No.");
    }
  }

  function computeCargoMilestones(data) {
    const events = Array.isArray(data?.events) ? data.events : [];
    const sailing = Array.isArray(data?.sailing) ? data.sailing : [];
    const codes = new Set(events.map((e) => String(e.movementCode || e.statusCode || "").toUpperCase()));
    const anyAtd = sailing.some((s) => Boolean(s.atd));
    const anyAta = sailing.some((s) => Boolean(s.ata));
    const hasTs = sailing.length > 1 || codes.has("TS");

    const steps = [
      { key: "OP", zh: "提空", en: "Empty Out", done: codes.has("OP") || codes.has("OC") || anyAtd },
      { key: "OC", zh: "进场", en: "Gate In", done: codes.has("OC") || codes.has("VL") || anyAtd },
      { key: "VL", zh: "装船", en: "Loaded", done: codes.has("VL") || anyAtd },
      { key: "ATD", zh: "开船", en: "Departed", done: anyAtd },
      { key: "TS", zh: "在途/中转", en: "Transit", done: anyAtd && (hasTs || anyAta) },
      { key: "ATA", zh: "到港", en: "Arrived", done: anyAta },
      { key: "IC", zh: "卸船/清关", en: "Discharged", done: codes.has("IC") || codes.has("ID") || codes.has("MT") },
      { key: "ID", zh: "提货还空", en: "Delivered", done: codes.has("ID") || codes.has("MT") }
    ];
    let currentIdx = -1;
    steps.forEach((st, idx) => { if (st.done) currentIdx = idx; });
    return steps.map((st, idx) => ({
      ...st,
      stateCls: idx === currentIdx ? "current" : (st.done ? "done" : "")
    }));
  }

  function renderTrackingResult(data) {
    const box = $("trackingResult");
    if (!box) return;
    if (!data || !data.found) {
      box.classList.add("hidden");
      return;
    }
    box.classList.remove("hidden");
    const zh = state.lang === "zh";

    if (data.mode === "container") {
      $("trackUpdated").textContent = `${zh ? "箱动态更新" : "Updated"}：${formatSyncTimestamp(data.fetched_at)}`;
      $("progressRail").innerHTML = "";
      $("trackSummary").innerHTML = `
        <div class="summary-box"><small>箱号 Container No.</small><strong>${escapeHtml(data.containerNo)}</strong></div>
        <div class="summary-box"><small>当前状态</small><strong>${escapeHtml(data.currentStatus || "—")}</strong></div>
        <div class="summary-box"><small>当前地点</small><strong>${escapeHtml(data.currentLocation || "—")}</strong></div>`;
      const evs = data.events || [];
      $("trackRouteList").innerHTML = evs.length ? evs.map((ev) => `
        <div class="track-leg">
          <div class="track-leg-head">
            <strong><span class="track-event-badge actual">实际节点</span>${escapeHtml(ev.movementName || ev.statusName || ev.movementCode || ev.statusCode || "Event")}</strong>
            <span>${escapeHtml(ev.eventDate || ev.eventTime || "—")}</span>
          </div>
          <p>${escapeHtml(ev.eventPort || ev.portName || "—")}${ev.facility ? ` · ${escapeHtml(ev.facility)}` : ""}${ev.vesselName ? ` · ${escapeHtml(ev.vesselName)} ${escapeHtml(ev.voyageNo || "")}` : ""}</p>
        </div>`).join("") : `<div class="track-leg"><strong>暂无集装箱事件记录</strong></div>`;
      $("sailingBody").innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--muted)">单箱号查询模式仅包含集装箱节点；请输入提单号查看完整船期段</td></tr>`;
      $("containerBody").innerHTML = `<tr><td>1</td><td>${escapeHtml(data.containerNo)}</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td><td class="status">${escapeHtml(data.currentStatus || "—")}</td></tr>`;
      return;
    }

    state.singleTrackingData = data;
    const updNote = data.stale_on_error ? "（缓存兜底）" : "";
    $("trackUpdated").textContent = `${zh ? "来源：SITC 官网 Cargo Track" : "SITC Official Cargo Track"} · ${formatSyncTimestamp(data.fetched_at)}${updNote}`;

    const railSteps = computeCargoMilestones(data);
    $("progressRail").innerHTML = railSteps.map((st) => `
      <div class="progress-step ${st.stateCls}">
        <div class="progress-icon"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="5"/></svg></div>
        <small>${escapeHtml(zh ? st.zh : st.en)}</small>
      </div>`).join("");

    const sailing = Array.isArray(data.sailing) ? data.sailing : [];
    const containers = Array.isArray(data.containers) ? data.containers : [];
    const firstLeg = sailing[0] || {};
    $("trackSummary").innerHTML = `
      <div class="summary-box"><small>提单号 B/L No.</small><strong>${escapeHtml(data.blNo)} · ${escapeHtml(data.currentLabel || "—")}</strong></div>
      <div class="summary-box"><small>起运港 POL → 目的港 POD</small><strong>${escapeHtml(data.polNameCn || data.polNameEn || data.pol || "—")} → ${escapeHtml(data.finalNameCn || data.finalNameEn || data.final || "—")}</strong></div>
      <div class="summary-box"><small>箱量与首程船名航次</small><strong>${escapeHtml(data.volUnit || `${containers.length} CNTR`)} · ${escapeHtml(`${firstLeg.vessel || "—"} ${firstLeg.voyage || ""}`)}</strong></div>`;

    const activeCno = state.selectedContainerNo && data.containerEventsByNo?.[state.selectedContainerNo]
      ? state.selectedContainerNo
      : (containers[0]?.no || "");
    state.selectedContainerNo = activeCno;
    const activeEvents = (activeCno && data.containerEventsByNo?.[activeCno]) ? data.containerEventsByNo[activeCno] : (data.events || []);

    const timelineBlocks = [];
    if (activeEvents.length) {
      activeEvents.forEach((ev) => {
        timelineBlocks.push(`
          <div class="track-leg">
            <div class="track-leg-head">
              <strong><span class="track-event-badge actual">实际节点</span>[${escapeHtml(ev.containerNo || activeCno)}] ${escapeHtml(ev.movementName || ev.statusName || ev.movementCode || ev.statusCode || "Event")}</strong>
              <span>${escapeHtml(ev.eventDate || ev.eventTime || "—")}</span>
            </div>
            <p>${escapeHtml(ev.portNameCn || ev.portName || ev.eventPort || "—")}${ev.facility ? ` · ${escapeHtml(ev.facility)}` : ""}${ev.vesselName ? ` · ${escapeHtml(ev.vesselName)} ${escapeHtml(ev.voyageNo || "")}` : ""}</p>
          </div>`);
      });
    }
    sailing.forEach((leg) => {
      timelineBlocks.push(`
        <div class="track-leg">
          <div class="track-leg-head">
            <strong><span class="track-event-badge ${leg.atd || leg.ata ? "actual" : "planned"}">第 ${leg.legIndex} 程</span>${escapeHtml(leg.vessel || "—")} ${escapeHtml(leg.voyage || "")}</strong>
            <span>${escapeHtml(leg.polNameCn || leg.pol)} → ${escapeHtml(leg.podNameCn || leg.pod)}</span>
          </div>
          <p>
            开船：${leg.atd ? `<b style="color:#dc2626">实际 ATD ${escapeHtml(formatDateTimeShort(leg.atd))}</b>` : `计划 ETD ${escapeHtml(formatDateTimeShort(leg.scheduleETD))}`} ·
            抵港：${leg.ata ? `<b style="color:#dc2626">实际 ATA ${escapeHtml(formatDateTimeShort(leg.ata))}</b>` : `计划 ETA ${escapeHtml(formatDateTimeShort(leg.scheduleETA))}`}
            ${leg.remark ? ` · <span style="color:#d97706">备注：${escapeHtml(leg.remark)}</span>` : ""}
          </p>
        </div>`);
    });
    $("trackRouteList").innerHTML = timelineBlocks.length ? timelineBlocks.join("") : `<div class="track-leg"><strong>暂无事件明细</strong></div>`;

    $("sailingBody").innerHTML = sailing.length ? sailing.map((leg) => `
      <tr>
        <td>${escapeHtml(leg.vessel || "—")}</td>
        <td>${escapeHtml(leg.voyage || "—")}</td>
        <td>${escapeHtml(leg.polNameCn || leg.pol || "—")}</td>
        <td>${escapeHtml(formatDateTimeShort(leg.scheduleETD))}</td>
        <td class="${leg.atd ? "actual" : ""}">${escapeHtml(leg.atd ? formatDateTimeShort(leg.atd) : "—")}</td>
        <td>${escapeHtml(leg.podNameCn || leg.pod || "—")}</td>
        <td>${escapeHtml(formatDateTimeShort(leg.scheduleETA))}</td>
        <td class="${leg.ata || leg.atb ? "actual" : ""}">${escapeHtml(leg.ata ? `${formatDateTimeShort(leg.ata)}${leg.atb ? ` (ATB ${formatDateTimeShort(leg.atb)})` : ""}` : "—")}</td>
      </tr>`).join("") : `<tr><td colspan="8">暂无船期明细</td></tr>`;

    $("containerBody").innerHTML = containers.length ? containers.map((c, idx) => `
      <tr data-track-cntr="${escapeHtml(c.no || "")}" style="cursor:pointer;${c.no === activeCno ? "outline:2px solid var(--blue);" : ""}">
        <td>${escapeHtml(c.rowNo ?? idx + 1)}</td>
        <td><b>${escapeHtml(c.no || "—")}</b></td>
        <td>${escapeHtml(c.seal || "—")}</td>
        <td>${escapeHtml(c.voyage || "—")}</td>
        <td>${escapeHtml(c.type || "—")}</td>
        <td>${escapeHtml(c.qty ?? "—")}</td>
        <td>${escapeHtml(c.measurement ?? "—")}</td>
        <td>${escapeHtml(c.gross ?? "—")}</td>
        <td class="status">${escapeHtml(c.status || "—")}</td>
      </tr>`).join("") : `<tr><td colspan="9">暂无集装箱信息</td></tr>`;
  }

  function drawTrackingOnMap(data) {
    if (!data || !data.found || !mapVisible()) return;
    clearMapRoute();
    const allPts = [];

    if (data.mode === "container") {
      const verifiedEvs = (data.events || []).map((ev) => {
        const key = String(ev.portName || ev.eventPort || "").toUpperCase();
        const found = Object.values(PORTS).find((p) =>
          p.coordinate_verified && (
            p.port_code === key ||
            String(p.port_name || "").toUpperCase().includes(key) ||
            String(p.port_name_cn || "").toUpperCase() === key
          )
        );
        return found ? { ev, port: found } : null;
      }).filter(Boolean);
      for (let i = 0; i < verifiedEvs.length - 1; i += 1) {
        const a = verifiedEvs[i].port;
        const b = verifiedEvs[i + 1].port;
        if (a.port_code === b.port_code) continue;
        const pts = [[a.latitude, a.longitude], [b.latitude, b.longitude]];
        const line = L.polyline(pts, { color: "#007aff", weight: 4, opacity: 0.9 }).addTo(map);
        state.lineLayers.push(line);
        allPts.push(...pts);
      }
      verifiedEvs.forEach(({ ev, port }, idx) => {
        const role = idx === 0 ? "origin" : idx === verifiedEvs.length - 1 ? "destination" : "transit";
        const m = L.marker([port.latitude, port.longitude], { icon: portIcon(port.port_code, role), zIndexOffset: 560 }).addTo(map);
        m.bindPopup(`<div class="port-popup-box"><div class="port-popup-head"><strong>${escapeHtml(portBilingual(port.port_code))}</strong></div><div class="port-popup-meta"><b>${escapeHtml(ev.movementName || ev.statusName || ev.movementCode || ev.statusCode)}</b><br>${escapeHtml(ev.eventDate || ev.eventTime || "—")}</div></div>`);
        state.markers.push(m);
        allPts.push([port.latitude, port.longitude]);
      });
      state.routePoints = allPts;
      if (allPts.length) fitRoute(true, true);
      return;
    }

    const sailing = Array.isArray(data.sailing) ? data.sailing : [];
    sailing.forEach((leg, i) => {
      if (leg.polCoord && leg.podCoord) {
        const pts = [[leg.polCoord.lat, leg.polCoord.lng], [leg.podCoord.lat, leg.podCoord.lng]];
        const confirmed = Boolean(leg.atd || leg.ata);
        const color = confirmed ? "#16a34a" : "#f59e0b";
        const glow = L.polyline(pts, { color, weight: 10, opacity: 0.16, lineCap: "round", interactive: false }).addTo(map);
        const line = L.polyline(pts, {
          color,
          weight: 4,
          opacity: 0.94,
          dashArray: confirmed ? null : "7 8",
          lineCap: "round",
          interactive: false
        }).addTo(map);
        state.lineLayers.push(glow, line);
        allPts.push(...pts);
      }

      if (leg.polCoord) {
        const role = i === 0 ? "origin" : "transfer-hub";
        const m = L.marker([leg.polCoord.lat, leg.polCoord.lng], { icon: portIcon(leg.polCoord.code, role), zIndexOffset: 540 }).addTo(map);
        m.bindPopup(`
          <div class="port-popup-box">
            <div class="port-popup-head"><strong>${escapeHtml(leg.polNameCn || leg.polName)}</strong><span class="port-popup-code">${escapeHtml(leg.polCoord.code)}</span></div>
            <div class="port-popup-meta">${escapeHtml(leg.vessel || "")} ${escapeHtml(leg.voyage || "")}<br>${leg.atd ? `<b style="color:#dc2626">实际离港 ATD：${escapeHtml(formatDateTimeShort(leg.atd))}</b>` : `计划开船 ETD：${escapeHtml(formatDateTimeShort(leg.scheduleETD))}`}<br><small>定位至核验港口坐标 · 非集装箱 GPS</small></div>
          </div>`);
        state.markers.push(m);
        allPts.push([leg.polCoord.lat, leg.polCoord.lng]);
      }

      if (leg.podCoord) {
        const role = i === sailing.length - 1 ? "destination" : "transfer-hub";
        const m = L.marker([leg.podCoord.lat, leg.podCoord.lng], { icon: portIcon(leg.podCoord.code, role), zIndexOffset: 580 }).addTo(map);
        m.bindPopup(`
          <div class="port-popup-box">
            <div class="port-popup-head"><strong>${escapeHtml(leg.podNameCn || leg.podName)}</strong><span class="port-popup-code">${escapeHtml(leg.podCoord.code)}</span></div>
            <div class="port-popup-meta">${escapeHtml(leg.vessel || "")} ${escapeHtml(leg.voyage || "")}<br>${leg.ata ? `<b style="color:#dc2626">实际到港 ATA：${escapeHtml(formatDateTimeShort(leg.ata))}</b>` : `计划到港 ETA：${escapeHtml(formatDateTimeShort(leg.scheduleETA))}`}${leg.remark ? `<br><span style="color:#d97706">${escapeHtml(leg.remark)}</span>` : ""}</div>
          </div>`);
        state.markers.push(m);
        allPts.push([leg.podCoord.lat, leg.podCoord.lng]);
      }
    });

    state.routePoints = allPts;
    state.routeSignature = `tracking:${data.blNo}`;
    if (allPts.length) fitRoute(true, true);
    setStatus(`${data.blNo} · ${data.currentLabel || ""}`, "ok");
  }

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

  async function searchBL(overrideQuery = null) {
    const q = String(overrideQuery ?? $("blInput")?.value ?? "").trim().toUpperCase();
    if (!q) {
      showToast(state.lang === "zh" ? "请输入提单号或集装箱号" : "Enter a B/L or Container number");
      return;
    }
    if ($("blInput") && overrideQuery) $("blInput").value = q;
    const isContainer = state.trackingMode === "container" || (/^[A-Z]{4}\d{7}$/.test(q) && !q.startsWith("SITC") && !q.startsWith("SITB"));
    const qs = new URLSearchParams(isContainer ? { containerNo: q } : { blNo: q });

    try {
      const resp = await fetch(apiUrl(`api/sitc/tracking?${qs.toString()}`), { cache: "no-store" });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data?.found) {
        const isApiErr = resp.status >= 500 || !data;
        $("trackingResult")?.classList.add("hidden");
        const msg = data?.message || (isApiErr ? `SITC 提单跟踪接口错误 (HTTP ${resp.status})` : t("notFound"));
        showToast(msg);
        setStatus(msg, isApiErr ? "error" : "warn");
        return;
      }
      state.selectedContainerNo = null;
      renderTrackingResult(data);
      if (state.view === "tracking" && mapVisible()) drawTrackingOnMap(data);
    } catch (err) {
      console.error("[sitc-live] Tracking failed:", err);
      showToast(err.message);
    }
  }

  function renderBatchTrackingResults() {
    const box = $("batchTrackingResults");
    if (!box) return;
    const res = state.batchTrackingResults;
    if (!res || !Array.isArray(res.items) || !res.items.length) {
      box.classList.add("hidden");
      box.innerHTML = "";
      return;
    }
    box.classList.remove("hidden");
    const summaryHtml = `
      <div class="batch-summary-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <strong>批量查询完成：共 ${res.total} 票 · 命中 ${res.found_count} · 未查到 ${res.not_found_count} · 异常 ${res.error_count}</strong>
          ${res.error_count > 0 ? `<button type="button" class="vm-cycle-btn" data-batch-retry-all="1">重试全部失败项</button>` : ""}
        </div>
      </div>`;
    const rowsHtml = res.items.map((it, idx) => {
      const d = it.data;
      const badgeCls = it.status === "found" ? "found" : it.status === "not_found" ? "not_found" : "error";
      const badgeTxt = it.status === "found" ? "已查到" : it.status === "not_found" ? "未查到" : "失败";
      const subText = it.status === "found" && d
        ? `${d.polNameCn || d.pol || "—"} → ${d.finalNameCn || d.final || "—"} · ${d.currentLabel || "—"} (${d.containers?.length || 0} 箱)`
        : (it.error || "无匹配记录");
      const retryBtn = it.status === "error"
        ? `<button type="button" class="vm-cycle-btn" data-batch-retry-idx="${idx}">重试</button>`
        : `<span style="font-size:9px;color:var(--blue)">${it.status === "found" ? "查看明细" : "—"}</span>`;
      return `
        <div class="batch-result-row" data-batch-row-idx="${idx}">
          <span class="batch-status-pill ${badgeCls}">${badgeTxt}</span>
          <div style="min-width:0">
            <strong style="display:block;font-size:11px">${idx + 1}. ${escapeHtml(it.blNo)}</strong>
            <small style="display:block;font-size:9px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(subText)}</small>
          </div>
          ${retryBtn}
        </div>`;
    }).join("");
    box.innerHTML = `${summaryHtml}${rowsHtml}`;
  }

  async function runBatchTracking() {
    const nums = parseBatchBlNumbers($("batchBlInput")?.value);
    if (!nums.length) { showToast(t("batchBlEmpty")); return null; }
    if (nums.length > 50) { showToast(t("batchBlTooMany")); return null; }
    if (state.batchLoading) return null;
    state.batchLoading = true;
    showToast(`正在批量查询 ${nums.length} 票提单…`);

    try {
      const resp = await fetch(apiUrl("api/sitc/tracking/batch"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ blNumbers: nums })
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.message || `Batch HTTP ${resp.status}`);
      state.batchTrackingResults = data;
      renderBatchTrackingResults();
      const firstFound = data.items.find((it) => it.status === "found" && it.data);
      if (firstFound) {
        if ($("blInput")) $("blInput").value = firstFound.blNo;
        renderTrackingResult(firstFound.data);
        if (state.view === "tracking" && mapVisible()) drawTrackingOnMap(firstFound.data);
      }
      return data;
    } catch (err) {
      console.error("[sitc-live] Batch tracking failed:", err);
      showToast(err.message || "批量查询异常");
      return null;
    } finally {
      state.batchLoading = false;
    }
  }

  async function retryBatchBlItem(idx) {
    const res = state.batchTrackingResults;
    const item = res?.items?.[idx];
    if (!item) return;
    try {
      const resp = await fetch(apiUrl(`api/sitc/tracking?blNo=${encodeURIComponent(item.blNo)}`), { cache: "no-store" });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.message || `HTTP ${resp.status}`);
      res.items[idx] = data.found
        ? { blNo: item.blNo, status: "found", data }
        : { blNo: item.blNo, status: "not_found", data, error: data.message || "未查到" };
    } catch (err) {
      res.items[idx] = { blNo: item.blNo, status: "error", data: null, error: err.message };
    }
    res.found_count = res.items.filter((r) => r.status === "found").length;
    res.not_found_count = res.items.filter((r) => r.status === "not_found").length;
    res.error_count = res.items.filter((r) => r.status === "error").length;
    renderBatchTrackingResults();
  }

  async function exportBatchTrackingExcel() {
    const nums = parseBatchBlNumbers($("batchBlInput")?.value);
    if (!nums.length) { showToast(t("batchBlEmpty")); return; }
    if (nums.length > 50) { showToast(t("batchBlTooMany")); return; }

    let items = null;
    const curItems = state.batchTrackingResults?.items;
    if (Array.isArray(curItems) && curItems.length === nums.length && curItems.every((it, idx) => it.blNo === nums[idx])) {
      items = curItems;
    } else {
      const batch = await runBatchTracking();
      items = batch?.items || null;
    }
    if (!items || !items.length) return;

    try {
      const resp = await fetch(apiUrl("api/export/tracking-batch"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items })
      });
      if (!resp.ok) throw new Error(`Export HTTP ${resp.status}`);
      const blob = await resp.blob();
      const today = localTodayIso();
      triggerBlobDownload(blob, `SITC_JIAXIANG_Batch_BL_Tracking_${today}.xls`);
      showToast("批量提单 Excel 已下载");
    } catch (err) {
      console.error("[sitc-live] Batch tracking Excel export failed:", err);
      showToast(err.message || "批量导出失败");
    }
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
    const rate = selectedRate(s.destination, s.etd, s.origin);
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
        <div><small>${state.lang === "zh" ? "运价状态" : "Rate"}</small><strong>${rate.hasRate ? `${rate.isAgreement ? `[协议 ${escapeHtml(rate.code)}] ` : ""}20GP ${rate.rate20 !== null ? `USD ${rate.rate20}` : "未约定"} · 40HC ${rate.rate40 !== null ? `USD ${rate.rate40}` : "未约定"}` : t("noRateYet")}</strong></div>
        <div><small>${state.lang === "zh" ? "包含/免箱条款" : "Terms"}</small><strong>${escapeHtml(rate.hasRate ? ([rate.includes, rate.originDd ? `起运港 ${rate.originDd}` : "", rate.destDd ? `目的港 ${rate.destDd}` : ""].filter(Boolean).join(" · ") || "INCL LSS") : "联系口岸确认")}</strong></div>
      </div>`;
  }
  const BOOKING_CONTAINER_OPTIONS = ["20GP", "40GP", "40HC", "45HC", "20RF", "40RH", "20OT", "40OT", "20FR", "40FR", "20TK"];
  function renderBookingContainers() {
    const s = state.selectedSchedule;
    const rate = s ? selectedRate(s.destination, s.etd, s.origin) : { hasRate: false };
    const unitFor = (tp) => (tp === "20GP" ? rate.rate20 : rate.rate40);
    $("bookingContainerRows").innerHTML = bookingContainers.map((row, idx) => {
      const opts = BOOKING_CONTAINER_OPTIONS.includes(row.type) ? BOOKING_CONTAINER_OPTIONS : [row.type, ...BOOKING_CONTAINER_OPTIONS];
      const u = unitFor(row.type);
      return `
      <div class="booking-container-row" data-container-index="${idx}">
        <select data-container-field="type">${opts.map((tp) => `<option value="${escapeHtml(tp)}" ${row.type === tp ? "selected" : ""}>${escapeHtml(tp)}</option>`).join("")}</select>
        <div class="booking-qty"><button type="button" data-qty-minus="${idx}">−</button><input data-container-field="quantity" type="number" min="1" max="999" value="${Number(row.quantity) || 1}"><button type="button" data-qty-plus="${idx}">＋</button></div>
        <span class="booking-row-price">${rate.hasRate && u !== null && Number.isFinite(Number(u)) ? `USD ${u} × ${row.quantity}` : "未约定 / 联系口岸"}</span>
        <button type="button" class="booking-remove" data-remove-container="${idx}">×</button>
      </div>`;
    }).join("");
    const totalUsd = bookingContainers.reduce((sum, r) => {
      const u = unitFor(r.type);
      return sum + (u !== null && Number.isFinite(Number(u)) ? Number(u) * r.quantity : 0);
    }, 0);
    $("bookingEstimate").innerHTML = `<span>${t("bookingEstimate")}</span><strong>${rate.hasRate && totalUsd > 0 ? "USD " + totalUsd.toLocaleString() : t("noRateYet")}</strong>`;
  }
  function prefillBookingFormFromDraft(draft) {
    if (!draft) return;
    const validCntrs = (draft.containers || []).filter((c) => c.container_type && Number(c.container_quantity) > 0);
    if (validCntrs.length > 0) {
      bookingContainers = validCntrs.map((c) => ({ type: c.container_type, quantity: Number(c.container_quantity) }));
    }
    if (draft.cargo?.shipper?.value && $("bookingShipper")) $("bookingShipper").value = draft.cargo.shipper.value;
    if (draft.cargo?.cargo_description?.value && $("bookingCargoName")) $("bookingCargoName").value = draft.cargo.cargo_description.value;
    if (draft.cargo?.hs_code?.value && $("bookingHsCode")) $("bookingHsCode").value = draft.cargo.hs_code.value;
    if (draft.cargo?.gross_weight?.value && $("bookingGrossWeight")) $("bookingGrossWeight").value = String(draft.cargo.gross_weight.value);
    if (draft.cargo?.gross_weight_unit?.value && $("bookingWeightUnit")) {
      $("bookingWeightUnit").value = draft.cargo.gross_weight_unit.value === "MT" ? "MT" : "KG";
    }
    if ($("bookingRemarks")) {
      const preservedLines = [];
      const f = draft.flat_fields || {};
      if (f.consignee) preservedLines.push(`Consignee: ${f.consignee}`);
      if (f.notify_party) preservedLines.push(`Notify: ${f.notify_party}`);
      if (f.package_count || f.package_type) preservedLines.push(`Packages: ${[f.package_count, f.package_type].filter(Boolean).join(" ")}`);
      if (f.volume_cbm) preservedLines.push(`Volume: ${f.volume_cbm} CBM`);
      if (f.shipping_mark) preservedLines.push(`Mark: ${f.shipping_mark}`);
      if (f.pay_type) preservedLines.push(`Pay Type: ${f.pay_type}`);
      if (f.transport_terms) preservedLines.push(`Terms: ${f.transport_terms}`);
      if (f.cargo_type) preservedLines.push(`Cargo Type: ${f.cargo_type}`);
      if (draft.commercial?.remark?.value) preservedLines.push(`Remark: ${draft.commercial.remark.value}`);
      if (preservedLines.length) $("bookingRemarks").value = preservedLines.join("\n");
    }
  }
  async function openBookingDrawer(prefillContainers = null) {
    if (!state.selectedSchedule) { showToast(t("noScheduleBooking")); return; }
    renderBookingSummary();
    if (Array.isArray(prefillContainers) && prefillContainers.length) {
      bookingContainers = prefillContainers.map((c) => ({ type: String(c.type || "20GP"), quantity: Math.max(1, Number(c.quantity) || 1) }));
    } else {
      bookingContainers = [{ type: "20GP", quantity: 1 }];
    }
    if (state.draftIntake?.draft) {
      prefillBookingFormFromDraft(state.draftIntake.draft);
    }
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
    state.view = ["vessel", "tracking"].includes(view) ? view : "schedule";
    document.body.dataset.activeView = state.view;
    const workspaceEl = document.querySelector(".workspace");
    if (workspaceEl) workspaceEl.dataset.activeView = state.view;
    document.querySelectorAll(".nav-tab").forEach((b) => b.classList.toggle("active", b.dataset.view === state.view));
    $("scheduleView")?.classList.toggle("active", state.view === "schedule");
    $("vesselView")?.classList.toggle("active", state.view === "vessel");
    $("trackingView")?.classList.toggle("active", state.view === "tracking");
    if (state.view !== "tracking" && mapVisible()) {
      setTimeout(() => map.invalidateSize(), 60);
    }
    if ($("workspaceTitle")) {
      $("workspaceTitle").textContent = state.view === "schedule"
        ? t("scheduleTitle")
        : state.view === "vessel"
          ? t("vesselTitle")
          : t("trackingTitle");
    }
    if ($("workspaceIntro")) {
      $("workspaceIntro").textContent = state.view === "schedule"
        ? t("scheduleIntro")
        : state.view === "vessel"
          ? t("vesselIntro")
          : t("trackingIntro");
    }
    setFloatingCardVisible(state.view === "schedule" && desktopMapEnabled() && Boolean(state.selectedSchedule));
    setBookingButtonState();
    updateMapModeBanner();

    if (state.view === "schedule") {
      if (state.selectedSchedule && mapVisible()) {
        drawScheduleRoute(state.selectedSchedule, { fit: true, force: true });
      } else {
        clearMapRoute();
        updateSimDockUi();
      }
    } else {
      stopSimulation({ clearMarker: true });
      updateSimDockUi();
      if (state.view === "vessel") {
        if (state.vesselMovementData && mapVisible()) {
          drawVesselMovementOnMap(state.vesselMovementData, state.vesselSelectedCallIdx, { fit: true });
        } else {
          clearMapRoute();
        }
      } else if (state.view === "tracking") {
        if (state.singleTrackingData && mapVisible()) {
          drawTrackingOnMap(state.singleTrackingData);
        } else {
          clearMapRoute();
        }
      }
    }
  }

  function applyLanguage() {
    document.documentElement.lang = state.lang === "zh" ? "zh-CN" : "en";
    const langBtn = $("languageButton")?.querySelector("b");
    if (langBtn) langBtn.textContent = state.lang === "zh" ? "EN" : "中";
    document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => { el.placeholder = t(el.dataset.i18nPlaceholder); });
    if ($("workspaceTitle")) {
      $("workspaceTitle").textContent = state.view === "schedule" ? t("scheduleTitle") : state.view === "vessel" ? t("vesselTitle") : t("trackingTitle");
    }
    if ($("workspaceIntro")) {
      $("workspaceIntro").textContent = state.view === "schedule" ? t("scheduleIntro") : state.view === "vessel" ? t("vesselIntro") : t("trackingIntro");
    }
    updateSyncStatusUi();
    updateQueryWindowBadge();
    updateMapModeBanner();
    populatePortSelects();
    renderAllPortMarkers();
    renderSchedules();
    if (state.vesselMovementData) renderVesselMovement();
    if (state.singleTrackingData) renderTrackingResult(state.singleTrackingData);
    if (state.selectedSchedule && state.view === "schedule") renderFloatingSchedule(state.selectedSchedule);
    updateSimDockUi();
    setBookingButtonState();
    updateCustomerAccountUi();
    renderShipmentDraftCard();
  }

  // Event Bindings
  setupPortAutocomplete("origin");
  setupPortAutocomplete("destination");
  setupVesselAutocomplete();
  $("sitcRefreshButton")?.addEventListener("click", triggerManualSync);
  $("scheduleSegmented")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".sx-seg-btn[data-tier]");
    if (!btn) return;
    const tier = btn.dataset.tier === "transshipment" ? "transshipment" : "direct";
    if (state.activeTierTab === tier) return;
    state.activeTierTab = tier;
    state.lastAutoSwitchedToTransfer = false;
    renderSchedules();
    const pool = tier === "transshipment"
      ? [...state.trans1Schedules, ...state.trans2Schedules]
      : state.directSchedules;
    const sorted = sortSchedulesList(pool, state.scheduleSort);
    if (sorted.length) selectSchedule(sorted[0].id, false, { fit: true });
    else {
      state.selectedSchedule = null;
      clearMapRoute();
      window.dispatchEvent(new CustomEvent("sitc:schedule-selected", { detail: { schedule: null, portsMap: PORTS } }));
    }
  });

  $("scheduleFilterBar")?.addEventListener("click", (e) => {
    const toggleBtn = e.target.closest("[data-toggle-alt-tiers]");
    if (toggleBtn) {
      state.showAltTiers = toggleBtn.dataset.toggleAltTiers === "1";
      state.scheduleFilter = "all";
      if (state.intent?.rawQuery) {
        if (!state.intent.confirmedOverrides) state.intent.confirmedOverrides = {};
        state.intent.confirmedOverrides.routePreference = null;
        state.activeRoutePreference = null;
        renderIntentTokens();
      }
      state.schedulesList = activeTierSchedules();
      renderSchedules();
      const visible = filteredSchedulesList();
      if (visible.length) selectSchedule(visible[0].id, state.view === "schedule" && desktopMapEnabled(), { fit: true });
      return;
    }
    const btn = e.target.closest("[data-schedule-filter]");
    if (!btn) return;
    state.scheduleFilter = btn.dataset.scheduleFilter || "all";
    if (state.intent?.rawQuery) {
      if (!state.intent.confirmedOverrides) state.intent.confirmedOverrides = {};
      state.intent.confirmedOverrides.routePreference = state.scheduleFilter === "0" ? "direct_only" : null;
      state.activeRoutePreference = state.intent.confirmedOverrides.routePreference;
      renderIntentTokens();
    }
    renderSchedules();
    const visible = filteredSchedulesList();
    if (visible.length && (!state.selectedSchedule || !visible.some((s) => s.id === state.selectedSchedule.id))) {
      selectSchedule(visible[0].id, state.view === "schedule" && desktopMapEnabled(), { fit: true });
    }
  });
  $("originSelect")?.addEventListener("change", () => {
    syncPortInputDisplay("origin");
  });
  $("destinationSelect")?.addEventListener("change", () => {
    syncPortInputDisplay("destination");
  });
  $("swapPortsButton")?.addEventListener("click", (e) => {
    e.preventDefault();
    swapPortsAtomic();
  });
  $("laneTabRecent")?.addEventListener("click", () => {
    state.quickLaneTab = "recent";
    renderQuickLaneStrip();
  });
  $("laneTabFav")?.addEventListener("click", () => {
    state.quickLaneTab = "favorites";
    renderQuickLaneStrip();
  });
  $("toggleFavoriteRouteBtn")?.addEventListener("click", () => toggleFavoriteRoute());
  $("clearHistoryBtn")?.addEventListener("click", () => clearRecentQueries());
  $("quickLaneChips")?.addEventListener("click", (e) => {
    const delBtn = e.target.closest("[data-del-lane]");
    if (delBtn) {
      e.stopPropagation();
      const idx = Number(delBtn.dataset.delLane);
      if (state.quickLaneTab === "favorites") removeFavoriteRoute(idx);
      else removeRecentQuery(idx);
      return;
    }
    const goBtn = e.target.closest("[data-apply-lane]");
    if (goBtn) {
      applyQuickLaneItem(Number(goBtn.dataset.applyLane));
    }
  });
  $("sortSchedulesSelect")?.addEventListener("change", (e) => {
    state.scheduleSort = e.target.value || "etd_asc";
    if (state.intent?.rawQuery) {
      if (!state.intent.confirmedOverrides) state.intent.confirmedOverrides = {};
      state.intent.confirmedOverrides.sortPreference = state.scheduleSort === "etd_asc" ? null : state.scheduleSort;
      renderIntentTokens();
    }
    renderSchedules();
    const visible = filteredSchedulesList();
    if (visible.length && (!state.selectedSchedule || !visible.some((s) => s.id === state.selectedSchedule.id))) {
      selectSchedule(visible[0].id, state.view === "schedule" && desktopMapEnabled(), { fit: false });
    }
  });
  $("toggleCustomDateBtn")?.addEventListener("click", () => {
    const panel = $("customDatePanel");
    if (!panel) return;
    const opening = !panel.classList.contains("show");
    if (opening) {
      try { map?.closePopup?.(); } catch {}
      panel.classList.add("show");
      panel.setAttribute("aria-hidden", "false");
      $("toggleCustomDateBtn")?.classList.add("active");
      $("toggleCustomDateBtn")?.setAttribute("aria-expanded", "true");
    } else {
      closeCustomDatePanel({ applyIfDirty: true });
    }
  });
  $("resetStartDateTodayBtn")?.addEventListener("click", () => {
    const todayIso = localTodayIso();
    const weeks = Number(state.activeWeekSpan || 2);
    const toIso = addIsoDaysLocal(todayIso, weeks * 7);
    if ($("departureDate")) $("departureDate").value = todayIso;
    if ($("departureDateTo")) $("departureDateTo").value = toIso;
    state.activeDatePresetKey = `${weeks}w`;
    state.customDateDirty = false;
    closeCustomDatePanel({ applyIfDirty: false });
    updateDateRangePresetsUi(todayIso, toIso);
    state.selectedSchedule = null;
    searchSchedules();
  });
  $("applyCustomDatesBtn")?.addEventListener("click", () => {
    const startIso = $("departureDate")?.value || localTodayIso();
    const weeks = Number(state.activeWeekSpan || 2);
    const toIso = addIsoDaysLocal(startIso, weeks * 7);
    if ($("departureDateTo")) $("departureDateTo").value = toIso;
    state.customDateDirty = true;
    if (state.intent?.rawQuery) {
      if (!state.intent.confirmedOverrides) state.intent.confirmedOverrides = {};
      state.intent.confirmedOverrides.dateFrom = startIso;
      state.intent.confirmedOverrides.dateTo = toIso;
      state.intent.confirmedOverrides.dateLabel = `${startIso.slice(5)}~${toIso.slice(5)}`;
      state.intent.lastExecutedRawQuery = "";
      renderIntentTokens();
    }
    closeCustomDatePanel({ applyIfDirty: true });
  });
  $("toggleAdvancedQueryBtn")?.addEventListener("click", () => {
    const panel = $("advancedQueryPanel");
    const btn = $("toggleAdvancedQueryBtn");
    if (!panel) return;
    const open = !panel.classList.contains("show");
    panel.classList.toggle("show", open);
    panel.setAttribute("aria-hidden", open ? "false" : "true");
    btn?.classList.toggle("active", open);
    btn?.setAttribute("aria-expanded", open ? "true" : "false");
  });
  const handleDateInputEdit = () => {
    const panelOpen = $("customDatePanel")?.classList.contains("show");
    const startIso = $("departureDate")?.value || localTodayIso();
    const weeks = Number(state.activeWeekSpan || 2);
    if ($("departureDateTo")) $("departureDateTo").value = addIsoDaysLocal(startIso, weeks * 7);
    if (panelOpen) {
      state.customDateDirty = true;
      return;
    }
    clearTimeout(state.dateChangeTimer);
    state.dateChangeTimer = setTimeout(() => {
      updateDateRangePresetsUi(startIso, $("departureDateTo")?.value || "");
      state.selectedSchedule = null;
      searchSchedules();
    }, 260);
  };
  $("departureDate")?.addEventListener("change", handleDateInputEdit);
  $("departureDateTo")?.addEventListener("change", handleDateInputEdit);
  $("dateRangePresets")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-preset-key], [data-range-days]");
    if (!btn) return;
    const key = btn.dataset.presetKey || (btn.dataset.rangeDays ? `${Math.max(1, Math.round(Number(btn.dataset.rangeDays) / 7))}w` : "2w");
    const baseStart = $("departureDate")?.value || localTodayIso();
    const { from, to, weeks } = computePresetDates(key, baseStart);
    state.activeDatePresetKey = key;
    if (weeks) state.activeWeekSpan = weeks;
    state.customDateDirty = false;
    if ($("departureDate")) $("departureDate").value = from;
    if ($("departureDateTo")) $("departureDateTo").value = to;
    if (state.intent?.rawQuery) {
      if (!state.intent.confirmedOverrides) state.intent.confirmedOverrides = {};
      state.intent.confirmedOverrides.dateFrom = from;
      state.intent.confirmedOverrides.dateTo = to;
      state.intent.confirmedOverrides.dateLabel = `${from.slice(5)}~${to.slice(5)}`;
      state.intent.lastExecutedRawQuery = "";
      if (["COMPLETE", "PARTIAL", "ERROR"].includes(state.intent.phase)) state.intent.phase = "PARSING";
      renderIntentTokens();
    }
    closeCustomDatePanel({ applyIfDirty: false });
    updateDateRangePresetsUi(from, to);
    state.selectedSchedule = null;
    searchSchedules();
  });

  async function jumpToVesselMovement(vesselName) {
    const cleanName = String(vesselName || "").trim();
    if (!cleanName) return;
    switchView("vessel");
    if ($("vesselSearchInput")) $("vesselSearchInput").value = cleanName;
    closeVesselSuggest();
    await searchVesselMovement({ vesselName: cleanName });
  }

  document.addEventListener("click", (e) => {
    const vBtn = e.target.closest("[data-jump-vessel]");
    if (!vBtn) return;
    e.preventDefault();
    e.stopPropagation();
    const name = vBtn.dataset.jumpVessel || "";
    if (name) jumpToVesselMovement(name);
  });
  $("scheduleForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    state.customDateDirty = false;
    const focusedIntent = document.activeElement === $("intentSearchInput");
    const eff = state.intent?.rawQuery ? getEffectiveIntentState() : null;
    if (focusedIntent || (eff && ["PARSING", "NEEDS_CONFIRMATION", "READY"].includes(eff.phase))) {
      await submitCurrentIntent();
      return;
    }
    await searchSchedules();
  });

  $("intentSearchInput")?.addEventListener("focus", () => {
    evaluateIntentInput({ openSuggest: true });
  });
  $("intentSearchInput")?.addEventListener("input", () => {
    evaluateIntentInput({ openSuggest: true, resetOverrides: true });
  });
  $("intentSearchInput")?.addEventListener("keydown", async (e) => {
    const list = $("intentSuggestList");
    const isOpen = list && !list.classList.contains("hidden");
    const eff = getEffectiveIntentState();
    const items = eff.suggestions || [];
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!isOpen) evaluateIntentInput({ openSuggest: true });
      const curItems = getEffectiveIntentState().suggestions || [];
      if (curItems.length) {
        state.intent.activeSuggestIdx = (state.intent.activeSuggestIdx + 1) % curItems.length;
        updateActiveIntentSuggestItem();
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (isOpen && items.length) {
        state.intent.activeSuggestIdx = (state.intent.activeSuggestIdx - 1 + items.length) % items.length;
        updateActiveIntentSuggestItem();
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (isOpen && state.intent.activeSuggestIdx >= 0 && items[state.intent.activeSuggestIdx]) {
        await applyIntentSuggestion(items[state.intent.activeSuggestIdx]);
      } else {
        await submitCurrentIntent();
      }
    } else if (e.key === "Escape") {
      closeIntentSuggest();
    }
  });

  $("intentClearBtn")?.addEventListener("click", () => {
    if ($("intentSearchInput")) $("intentSearchInput").value = "";
    state.intent.rawQuery = "";
    state.intent.parsed = null;
    state.intent.phase = "EMPTY";
    state.intent.activeSuggestIdx = -1;
    state.intent.lastExecutedRawQuery = "";
    state.intent.confirmedOverrides = {
      originPortCode: null, destinationPortCode: null, dateFrom: null, dateTo: null, dateLabel: null,
      routePreference: undefined, sortPreference: undefined
    };
    state.activeRoutePreference = null;
    updateIntentStateBadge();
    renderIntentTokens();
    renderIntentConfirmCard();
    closeIntentSuggest();
    $("intentSearchInput")?.focus();
  });

  $("intentSuggestList")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-intent-suggest-idx]");
    if (!btn) return;
    const idx = Number(btn.dataset.intentSuggestIdx);
    const items = getEffectiveIntentState().suggestions || [];
    if (items[idx]) await applyIntentSuggestion(items[idx]);
  });

  // P10-R3 Unified Document Intake & Shipment Draft Event Bindings
  $("intakeUploadBtn")?.addEventListener("click", () => {
    $("intakeFileInput")?.click();
  });
  $("intakeCameraBtn")?.addEventListener("click", () => {
    $("intakeCameraInput")?.click();
  });
  $("intakeFileInput")?.addEventListener("change", async (e) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      await submitIntakePayload({ files });
    }
  });
  $("intakeCameraInput")?.addEventListener("change", async (e) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      await submitIntakePayload({ files });
    }
  });
  $("intakePasteToggleBtn")?.addEventListener("click", () => {
    const panel = $("intakePastePanel");
    if (!panel) return;
    const opening = panel.classList.contains("hidden");
    panel.classList.toggle("hidden", !opening);
    $("intakePasteToggleBtn")?.setAttribute("aria-expanded", opening ? "true" : "false");
    if (opening) {
      setTimeout(() => $("intakePasteTextarea")?.focus(), 20);
    }
  });
  $("intakePasteCancelBtn")?.addEventListener("click", () => {
    $("intakePastePanel")?.classList.add("hidden");
    $("intakePasteToggleBtn")?.setAttribute("aria-expanded", "false");
  });
  $("intakePasteSubmitBtn")?.addEventListener("click", async () => {
    const txt = $("intakePasteTextarea")?.value || "";
    await submitIntakePayload({ pastedText: txt });
  });
  $("intakePasteTextarea")?.addEventListener("paste", async (e) => {
    const cbFiles = e.clipboardData?.files;
    if (cbFiles && cbFiles.length > 0) {
      e.preventDefault();
      await submitIntakePayload({ files: cbFiles, pastedText: $("intakePasteTextarea")?.value || "" });
    }
  });

  // Auto-route multi-line booking pastes or image screenshots directly from #intentSearchInput
  $("intentSearchInput")?.addEventListener("paste", async (e) => {
    const cbFiles = e.clipboardData?.files;
    if (cbFiles && cbFiles.length > 0) {
      e.preventDefault();
      await submitIntakePayload({ files: cbFiles });
      return;
    }
    const pasted = e.clipboardData?.getData("text/plain") || "";
    const isBookingDoc = draftEngine?.isStructuredBookingInput
      ? draftEngine.isStructuredBookingInput(pasted)
      : (pasted.includes("\n") && pasted.trim().length > 24);
    if (isBookingDoc) {
      e.preventDefault();
      if ($("intakePasteTextarea")) $("intakePasteTextarea").value = pasted;
      await submitIntakePayload({ pastedText: pasted });
    }
  });

  // Drag & Drop support across the entire query card
  let dragDepth = 0;
  const queryCardEl = $("scheduleQueryCard") || document.querySelector(".schedule-query-card");
  queryCardEl?.addEventListener("dragenter", (e) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    dragDepth += 1;
    queryCardEl.classList.add("is-dragover");
  });
  queryCardEl?.addEventListener("dragover", (e) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  });
  queryCardEl?.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) queryCardEl.classList.remove("is-dragover");
  });
  queryCardEl?.addEventListener("drop", async (e) => {
    dragDepth = 0;
    queryCardEl.classList.remove("is-dragover");
    const files = e.dataTransfer?.files;
    if (files && files.length > 0) {
      e.preventDefault();
      await submitIntakePayload({ files });
    }
  });

  // Shipment Draft Card Actions, Targeted Disambiguation & Inline Single-Field Editing
  $("shipmentDraftCard")?.addEventListener("click", async (e) => {
    const confirmBtn = e.target.closest("[data-draft-confirm]");
    if (confirmBtn) {
      const kind = confirmBtn.dataset.draftConfirm;
      if (kind === "port") {
        await updateCurrentDraftWithAction({
          type: "confirm_port",
          role: confirmBtn.dataset.draftRole,
          portCode: confirmBtn.dataset.draftCode
        });
      } else if (kind === "date") {
        await updateCurrentDraftWithAction({
          type: "confirm_date",
          from: confirmBtn.dataset.draftFrom,
          to: confirmBtn.dataset.draftTo,
          iso_date: confirmBtn.dataset.draftIso
        });
      } else if (kind === "unit") {
        await updateCurrentDraftWithAction({
          type: "confirm_weight_unit",
          unit: confirmBtn.dataset.draftUnit
        });
      }
      return;
    }

    const editBtn = e.target.closest("[data-draft-edit]");
    if (editBtn) {
      const field = editBtn.dataset.draftEdit;
      state.draftIntake.editingField = state.draftIntake.editingField === field ? null : field;
      renderShipmentDraftCard();
      if (state.draftIntake.editingField) {
        setTimeout(() => {
          const inp = $("draftInlineEditInput");
          inp?.focus();
          inp?.select();
        }, 20);
      }
      return;
    }

    const actBtn = e.target.closest("[data-draft-action]");
    if (actBtn) {
      const act = actBtn.dataset.draftAction;
      if (act === "clear") {
        state.draftIntake.draft = null;
        state.draftIntake.error = null;
        state.draftIntake.editingField = null;
        state.draftIntake.detailsOpen = false;
        state.draftIntake.lastAutoSearchedSig = "";
        renderShipmentDraftCard();
        renderSchedules();
      } else if (act === "toggle-details") {
        state.draftIntake.detailsOpen = !state.draftIntake.detailsOpen;
        renderShipmentDraftCard();
      } else if (act === "cancel-edit") {
        state.draftIntake.editingField = null;
        renderShipmentDraftCard();
      } else if (act === "save-edit") {
        const val = $("draftInlineEditInput")?.value ?? "";
        if (state.draftIntake.editingField) {
          await updateCurrentDraftWithAction({
            type: "edit_field",
            field: state.draftIntake.editingField,
            value: val
          });
        }
      } else if (act === "open-booking") {
        await openBookingDrawer();
      }
    }
  });

  $("shipmentDraftCard")?.addEventListener("keydown", async (e) => {
    if (e.target?.id === "draftInlineEditInput") {
      if (e.key === "Enter") {
        e.preventDefault();
        const val = e.target.value ?? "";
        if (state.draftIntake.editingField) {
          await updateCurrentDraftWithAction({
            type: "edit_field",
            field: state.draftIntake.editingField,
            value: val
          });
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        state.draftIntake.editingField = null;
        renderShipmentDraftCard();
      }
    }
  });

  $("intentConfirmCard")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-confirm-type]");
    if (!btn) return;
    const type = btn.dataset.confirmType;
    if (type === "port") {
      await applyIntentConfirm("port", { role: btn.dataset.confirmRole, portCode: btn.dataset.confirmCode });
    } else if (type === "date") {
      await applyIntentConfirm("date", {
        from: btn.dataset.confirmFrom,
        to: btn.dataset.confirmTo,
        label: btn.dataset.confirmLabel
      });
    } else if (type === "custom_date") {
      await applyIntentConfirm("custom_date");
    } else if (type === "pick_port") {
      await applyIntentConfirm("pick_port", { role: btn.dataset.confirmRole });
    }
  });

  $("intentTokenBar")?.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-intent-token]");
    if (!btn) return;
    const tok = btn.dataset.intentToken;
    if (tok === "origin") {
      await applyIntentConfirm("pick_port", { role: "origin" });
    } else if (tok === "destination") {
      await applyIntentConfirm("pick_port", { role: "destination" });
    } else if (tok === "date") {
      await applyIntentConfirm("custom_date");
    } else if (tok === "routePref") {
      if (!state.intent.confirmedOverrides) state.intent.confirmedOverrides = {};
      state.intent.confirmedOverrides.routePreference = null;
      state.activeRoutePreference = null;
      state.showAltTiers = false;
      state.scheduleFilter = "all";
      renderIntentTokens();
      renderSchedules();
    } else if (tok === "sortPref") {
      if (!state.intent.confirmedOverrides) state.intent.confirmedOverrides = {};
      state.intent.confirmedOverrides.sortPreference = null;
      state.scheduleSort = "etd_asc";
      if ($("sortSchedulesSelect")) $("sortSchedulesSelect").value = "etd_asc";
      renderIntentTokens();
      renderSchedules();
    } else if (tok === "run") {
      await submitCurrentIntent();
    }
  });

  $("vesselForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    state.vesselCycleOffset = 0;
    await searchVesselMovement();
  });
  $("vmPrevCycleBtn")?.addEventListener("click", async () => {
    state.vesselCycleOffset -= 1;
    await searchVesselMovement();
  });
  $("vmResetCycleBtn")?.addEventListener("click", async () => {
    state.vesselCycleOffset = 0;
    await searchVesselMovement();
  });
  $("vmNextCycleBtn")?.addEventListener("click", async () => {
    state.vesselCycleOffset += 1;
    await searchVesselMovement();
  });
  $("vesselVoyageFilterPills")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-vm-voyage]");
    if (!btn || !state.vesselMovementData) return;
    state.vesselSelectedVoyage = btn.dataset.vmVoyage || "all";
    renderVesselMovement();
    if (state.view === "vessel" && mapVisible()) {
      drawVesselMovementOnMap(state.vesselMovementData, null, { fit: true });
    }
  });
  $("vesselTimelineList")?.addEventListener("click", (e) => {
    const card = e.target.closest("[data-vm-call-idx]");
    if (!card || !state.vesselMovementData) return;
    const idx = Number(card.dataset.vmCallIdx);
    state.vesselSelectedCallIdx = idx;
    renderVesselMovement();
    if (state.view === "vessel" && mapVisible()) {
      drawVesselMovementOnMap(state.vesselMovementData, idx, { fit: false });
    }
  });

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
        if (state.view === "schedule" && state.selectedSchedule) {
          drawScheduleRoute(state.selectedSchedule, { fit: true, force: true });
        } else if (state.view === "vessel" && state.vesselMovementData) {
          drawVesselMovementOnMap(state.vesselMovementData, state.vesselSelectedCallIdx, { fit: true });
        } else if (state.view === "tracking" && state.singleTrackingData) {
          drawTrackingOnMap(state.singleTrackingData);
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
    if (!e.target.closest("#intentSearchWrap")) closeIntentSuggest();
    if (!e.target.closest("#originField")) closePortSuggest("origin");
    if (!e.target.closest("#destinationField")) closePortSuggest("destination");
    if (!e.target.closest("#vesselFieldWrap")) closeVesselSuggest();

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
  $("closeFloatButton")?.addEventListener("click", () => setFloatingCardVisible(false));
  $("floatingSheetBackdrop")?.addEventListener("click", () => setFloatingCardVisible(false));
  $("copyQuoteButton")?.addEventListener("click", () => copyQuote());
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (state.view !== "schedule") switchView("schedule");
      const inp = $("intentSearchInput") || $("originSearchInput");
      inp?.focus();
    } else if (e.altKey && e.key.toLowerCase() === "s" && state.view === "schedule") {
      e.preventDefault();
      swapPortsAtomic();
    } else if (e.key === "Escape") {
      closeIntentSuggest();
      closePortSuggest("origin");
      closePortSuggest("destination");
      closeVesselSuggest();
      if ($("customDatePanel")?.classList.contains("show")) closeCustomDatePanel({ applyIfDirty: false });
      if ($("floatingCard")?.classList.contains("show") && !desktopMapEnabled()) setFloatingCardVisible(false);
    }
  });
  $("exportScheduleExcelButton")?.addEventListener("click", exportScheduleExcel);
  $("exportAgreementExcelButton")?.addEventListener("click", exportCustomerAgreementExcel);
  $("trackModeBlBtn")?.addEventListener("click", () => switchTrackingMode("bl"));
  $("trackModeCntrBtn")?.addEventListener("click", () => switchTrackingMode("container"));
  $("trackingForm")?.addEventListener("submit", (e) => { e.preventDefault(); searchBL(); });
  $("batchBlInput")?.addEventListener("input", updateBatchBlCount);
  $("batchTrackQueryButton")?.addEventListener("click", runBatchTracking);
  $("batchTrackingResults")?.addEventListener("click", async (e) => {
    const retryAllBtn = e.target.closest("[data-batch-retry-all]");
    if (retryAllBtn && state.batchTrackingResults?.items) {
      const idxs = state.batchTrackingResults.items
        .map((it, idx) => (it.status === "error" ? idx : -1))
        .filter((i) => i >= 0);
      for (const idx of idxs) await retryBatchBlItem(idx);
      return;
    }
    const retryBtn = e.target.closest("[data-batch-retry-idx]");
    if (retryBtn) {
      e.stopPropagation();
      await retryBatchBlItem(Number(retryBtn.dataset.batchRetryIdx));
      return;
    }
    const row = e.target.closest("[data-batch-row-idx]");
    if (!row) return;
    const picked = state.batchTrackingResults?.items?.[Number(row.dataset.batchRowIdx)];
    if (picked?.status === "found" && picked.data) {
      state.selectedContainerNo = null;
      if ($("blInput")) $("blInput").value = picked.blNo;
      renderTrackingResult(picked.data);
      if (state.view === "tracking" && mapVisible()) drawTrackingOnMap(picked.data);
    }
  });
  $("containerBody")?.addEventListener("click", (e) => {
    const tr = e.target.closest("tr[data-track-cntr]");
    if (!tr || !state.singleTrackingData) return;
    state.selectedContainerNo = tr.dataset.trackCntr || null;
    renderTrackingResult(state.singleTrackingData);
  });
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
  $("adminButton")?.addEventListener("click", () => {
    window.dispatchEvent(new CustomEvent("sitc:open-rate-admin"));
  });

  window.addEventListener("resize", () => {
    if (mapVisible()) {
      setTimeout(() => {
        map.invalidateSize();
        renderAllPortMarkers();
        if (state.selectedSchedule && state.sim.timeline) renderSimulationFrame(state.selectedSchedule);
      }, 120);
    }
  });

  // Boot: restore last query window if still current/future, else default [today, today + 2w (14d)]
  const bootTodayIso = localTodayIso();
  const lastBootPref = loadLastQueryPref();
  const useSavedRange = Boolean(
    lastBootPref?.dateFrom &&
    lastBootPref?.dateTo &&
    lastBootPref.dateFrom >= bootTodayIso &&
    lastBootPref.dateTo >= lastBootPref.dateFrom
  );
  const bootFromIso = useSavedRange ? lastBootPref.dateFrom : bootTodayIso;
  const bootToIso = useSavedRange ? lastBootPref.dateTo : addIsoDaysLocal(bootTodayIso, 14);
  const bootSpanDays = diffIsoDaysLocal(bootFromIso, bootToIso);
  state.activeWeekSpan = [7, 14, 21, 28, 35].includes(bootSpanDays) ? (bootSpanDays / 7) : 2;
  state.activeDatePresetKey = [7, 14, 21, 28, 35].includes(bootSpanDays) ? `${bootSpanDays / 7}w` : "2w";
  if ($("departureDate")) $("departureDate").value = bootFromIso;
  if ($("departureDateTo")) $("departureDateTo").value = bootToIso;
  updateDateRangePresetsUi(bootFromIso, bootToIso);
  updateQueryWindowBadge();
  updateBatchBlCount();
  await loadCloudRatesIfConfigured();
  await initializeCustomerAuth();
  applyLanguage();
  renderQuickLaneStrip();
  // Expose clean bridge for P10-R3.1 Showcase UI module (timeline, positionAt, contact port, tracking 2.0)
  window.__SITC_APP_BRIDGE__ = {
    apiUrl,
    getState: () => ({
      view: state.view,
      origin: $("originSelect")?.value || "",
      destination: $("destinationSelect")?.value || "",
      dateFrom: $("departureDate")?.value || "",
      dateTo: $("departureDateTo")?.value || "",
      selectedSchedule: state.selectedSchedule,
      directSchedules: state.directSchedules,
      trans1Schedules: state.trans1Schedules,
      trans2Schedules: state.trans2Schedules,
      portsMap: PORTS,
      syncMeta: state.syncMeta,
      draft: state.draftIntake?.draft || null,
      draftPhase: state.draftIntake?.phase || "IDLE",
      recentQueries: state.recentQueries || []
    }),
    portName,
    selectPort: (role, code, opts = {}) => setSelectedPortCode(role, PORTS[code] || code, opts),
    applyLane: (origin, destination) => {
      if (origin) setSelectedPortCode("origin", PORTS[origin] || origin, { triggerSearch: false });
      if (destination) setSelectedPortCode("destination", PORTS[destination] || destination, { triggerSearch: false });
      state.selectedSchedule = null;
      searchSchedules();
    },
    searchSchedules: (immediate = false) => scheduleDebouncedSearch({ immediate }),
    selectSchedule: (id, showCard = false, opts = { fit: true }) => selectSchedule(id, showCard, opts),
    flyToPort: (portCode) => {
      const p = PORTS[String(portCode || "").toUpperCase()];
      if (p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude) && mapVisible()) {
        map.flyTo([p.latitude, p.longitude], Math.max(map.getZoom(), 6), { duration: 0.4 });
      }
    },
    fitRoute: () => fitRoute(true, true),
    getQuoteText: (sched) => quoteText(sched || state.selectedSchedule),
    getRatesStore: () => SERVER_RATES_STORE,
    lookupRouteRate: (pol, pod) => lookupMaintainedRate(pol, pod),
    lookupAgreementCode: (code, pol, pod) => lookupAgreementOnServer(code, pol, pod),
    getActiveAgreement: () => SERVER_ACTIVE_AGREEMENT,
    clearActiveAgreement: () => {
      SERVER_ACTIVE_AGREEMENT = null;
      if (state.selectedSchedule) renderFloatingSchedule(state.selectedSchedule);
    },
    reloadServerRates: () => loadServerRates(),
    applyServerRatesPayload: (payload) => {
      rebuildServerRatesIndex(payload);
      if (state.selectedSchedule) renderFloatingSchedule(state.selectedSchedule);
    },
    openBookingDrawer: (containers) => openBookingDrawer(containers),
    showToast,
    switchView,
    jumpToVesselMovement,
    clearDraft: () => {
      state.draftIntake.phase = "IDLE";
      state.draftIntake.draft = null;
      state.draftIntake.detailsOpen = false;
      state.draftIntake.editingField = null;
      renderShipmentDraftCard();
      window.dispatchEvent(new CustomEvent("sitc:draft-updated", { detail: { draft: null, phase: "IDLE" } }));
      renderSchedules();
    },
    drawMaritimeLegOnMap: async (polCode, podCode) => {
      if (!polCode || !podCode || !mapVisible()) return;
      try {
        const resp = await fetch(apiUrl(`api/sitc/maritime-route?origin=${encodeURIComponent(polCode)}&destination=${encodeURIComponent(podCode)}`));
        const data = await resp.json();
        if (data?.ok && Array.isArray(data.sea_points) && data.sea_points.length >= 2) {
          switchView("schedule");
          clearMapRoute();
          drawMultiLegPaths([{ points: data.sea_points }]);
          addRouteStopMarker({ portCode: polCode, itemNo: 1 }, "origin");
          addRouteStopMarker({ portCode: podCode, itemNo: 2 }, "destination");
          fitRoute(true, true);
        }
      } catch {}
    },
    getMap: () => map,
    isDesktopMap: desktopMapEnabled
  };

  const loaded = await loadLiveNetwork();
  window.dispatchEvent(new CustomEvent("sitc:network-loaded", { detail: { loaded, portsMap: PORTS, syncMeta: state.syncMeta } }));
  if (loaded && $("originSelect")?.value && $("destinationSelect")?.value) {
    await searchSchedules();
  } else {
    renderSchedules();
  }
  setTimeout(() => map.invalidateSize(), 180);
})();
