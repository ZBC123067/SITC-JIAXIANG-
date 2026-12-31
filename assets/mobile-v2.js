/* SITC JIAXIANG Booking · shared mobile shell · SITC_MOBILE_BUILD_V18.2.0 */
(() => {
  "use strict";

  const BUILD = "V18.2.0";
  window.SITC_MOBILE_BUILD = BUILD;
  document.documentElement.dataset.sitcBuild = BUILD;

  const $ = (id) => document.getElementById(id);
  const publicSite = Boolean(document.querySelector('meta[name="sitc-public"]'));
  // A few mobile browsers briefly expose a desktop-sized layout viewport.
  // Coarse-pointer devices below tablet width still receive the mobile shell.
  const mobileQuery = window.matchMedia("(max-width: 840px), (pointer: coarse) and (hover: none) and (max-width: 1180px)");
  let deferredInstallPrompt = null;
  let lastMobileScreen = "search";

  const I18N = {
    zh: {
      routeLabel: "当前查询航线",
      services: "功能切换",
      search: "查询",
      map: "地图",
      tracking: "跟踪",
      booking: "订舱",
      account: "我的",
      more: "更多功能",
      rateExport: "导出运价表",
      scheduleExport: "导出船期表",
      scheduleExportHint: "全部目的港，含中转",
      ebooking: "网上订舱",
      ebookingHint: "e-booking 账号与我的订舱",
      ilog: "iLog 回写",
      ilogHint: "补料预检并写入 iLog",
      admin: "系统设置",
      adminHint: "管理 iLog 连接及站点数据",
      install: "安装 SITC JIAXIANG 订舱",
      installHint: "添加到手机主屏幕",
      installBanner: "像 App 一样全屏使用",
      installAction: "安装",
      installIOS: "请点击 Safari 底部“分享”，再选择“添加到主屏幕”。",
      selectSchedule: "请先在“查询”页面选择一个船期，再进入订舱。",
      offlineReady: "SITC JIAXIANG 订舱已支持离线启动。",
      close: "关闭"
    },
    en: {
      routeLabel: "Current route",
      services: "Services",
      search: "Search",
      map: "Map",
      tracking: "Track",
      booking: "Booking",
      account: "Me",
      more: "More",
      rateExport: "Export rates",
      scheduleExport: "Export schedules",
      scheduleExportHint: "All destinations",
      ebooking: "e-booking",
      ebookingHint: "Accounts and my bookings",
      ilog: "iLog writeback",
      ilogHint: "Check details and write to iLog",
      admin: "Settings",
      adminHint: "Manage iLog connections and site data",
      install: "Install SITC JIAXIANG Booking",
      installHint: "Add to your home screen",
      installBanner: "Use it full screen like an app",
      installAction: "Install",
      installIOS: "Tap Share in Safari, then choose Add to Home Screen.",
      selectSchedule: "Choose a sailing on the Search screen before opening Booking.",
      offlineReady: "SITC JIAXIANG Booking is ready for offline launch.",
      close: "Close"
    }
  };

  // Keep the core services explicit in the mobile tab bar. The underlying
  // page views stay shared with desktop, so no separate mobile data path exists.
  I18N.zh.search = "\u8239\u671f\u4e0e\u8fd0\u4ef7";
  I18N.zh.tracking = "\u63d0\u5355\u8ddf\u8e2a";
  I18N.en.search = "Schedules";
  I18N.en.tracking = "B/L Tracking";
  I18N.zh.vessel = "船舶动态";
  I18N.en.vessel = "Vessels";

  function langKey() {
    return document.documentElement.lang.toLowerCase().startsWith("zh") ? "zh" : "en";
  }

  function tr(key) {
    return I18N[langKey()][key] || key;
  }

  function icon(name) {
    const icons = {
      search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"></circle><path d="m16 16 4 4"></path></svg>',
      map: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3.5 6 5-2.5 7 3 5-2.5v14l-5 2.5-7-3-5 2.5Z"></path><path d="M8.5 3.5v14M15.5 6.5v14"></path></svg>',
      tracking: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h10v12H4zM14 9h3l3 3v5h-6z"></path><circle cx="8" cy="18" r="2"></circle><circle cx="17" cy="18" r="2"></circle></svg>',
      booking: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14v16H5zM8 8h8M8 12h8M8 16h5"></path><path d="M16 3v4"></path></svg>',
      account: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.5"></circle><path d="M5 20c.8-4 3.2-6 7-6s6.2 2 7 6"></path></svg>',
      more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1"></circle><circle cx="12" cy="12" r="1"></circle><circle cx="19" cy="12" r="1"></circle></svg>',
      excel: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h10l4 4v14H5zM15 3v5h5M8 11h8M8 15h8"></path></svg>',
      ilog: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M9 15l.5-3.5 9-9 3 3-9 9L9 15Z"/></svg>',
      admin: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M19 12a7 7 0 0 0-.1-1l2-1.5-2-3.4-2.4 1a7 7 0 0 0-1.7-1L14.5 3h-5L9 6.1a7 7 0 0 0-1.7 1l-2.4-1-2 3.4 2 1.5a7 7 0 0 0 0 2l-2 1.5 2 3.4 2.4-1a7 7 0 0 0 1.7 1l.5 3.1h5l.5-3.1a7 7 0 0 0 1.7-1l2.4 1 2-3.4-2-1.5a7 7 0 0 0 .1-1Z"></path></svg>',
      install: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M8 11l4 4 4-4M5 20h14"></path></svg>'
    };
    return icons[name] || "";
  }

  function buildShell() {
    if ($("mobileAppHeader")) return;

    const adminHref = new URL(publicSite ? "./index.html?signin=ilog-settings" : `./admin.html?build=${BUILD}#settings`, document.baseURI).href;

    const header = document.createElement("header");
    header.id = "mobileAppHeader";
    header.className = "mobile-app-header";
    header.innerHTML = `
      <div class="mobile-header-row">
        <div class="mobile-brand sitc-brand">
          <span class="mobile-brand-mark sitc-brand-mark" aria-hidden="true"></span>
          <div class="mobile-brand-copy"><strong aria-label="SITC JIAXIANG">SITC<span> JIAXIANG</span></strong></div>
        </div>
        <div class="mobile-header-actions">
          <div class="mobile-office">
            <button class="mobile-header-button" id="mobileIlogButton" type="button" aria-haspopup="dialog">${icon("ilog")}<span>iLog</span></button>
            <a class="mobile-header-button mobile-admin-link" id="mobileAdminLink" href="${adminHref}" aria-label="Admin">${icon("admin")}<span data-mobile-label="admin"></span></a>
          </div>
          <div class="preference-controls" id="mobilePreferences"></div>
          <button class="mobile-header-button" id="mobileMoreButton" type="button" aria-haspopup="dialog" aria-controls="mobileMoreBackdrop" aria-expanded="false" aria-label="More">${icon("more")}</button>
        </div>
      </div>
      <nav class="mobile-primary-nav" id="mobilePrimaryNav" data-needs="service" aria-label="Primary services">
        <button class="mobile-primary-tab active" type="button" data-mobile-action="search">${icon("search")}<span data-mobile-label="search"></span></button>
        <button class="mobile-primary-tab" type="button" data-mobile-action="vessel">${icon("map")}<span data-mobile-label="vessel"></span></button>
        <button class="mobile-primary-tab" type="button" data-mobile-action="tracking">${icon("tracking")}<span data-mobile-label="tracking"></span></button>
      </nav>`;

    const preferences = header.querySelector("#mobilePreferences");
    for (const [sourceId, mobileId] of [["languageButton", "mobileLanguageButton"], ["themeButton", "mobileThemeButton"]]) {
      const source = $(sourceId);
      if (!source) continue;
      const button = source.cloneNode(true);
      button.id = mobileId;
      button.addEventListener("click", () => source.click());
      preferences.append(button);
    }

    const context = document.createElement("button");
    context.id = "mobileMapContext";
    context.className = "mobile-map-context";
    context.type = "button";
    context.innerHTML = `
      <span class="mobile-map-context-copy"><small id="mobileRouteLabel"></small><strong id="mobileRouteText">—</strong></span>`;

    const tabbar = document.createElement("nav");
    tabbar.id = "mobileTabbar";
    tabbar.className = "mobile-tabbar";
    tabbar.setAttribute("aria-label", "Mobile navigation");
    tabbar.innerHTML = [
      ["search", "search"],
      ["tracking", "tracking"],
      ["booking", "booking"],
      ["account", "account"]
    ].map(([action, glyph]) => `
      <button class="mobile-tab${action === "search" ? " active" : ""}" type="button" data-mobile-action="${action}"
        ${{ tracking: 'data-needs="service"', booking: 'data-needs="booking"' }[action] || ""}>
        ${icon(glyph)}<span data-mobile-label="${action}"></span>${action === "account" ? '<i class="mobile-tab-badge" id="mobileAccountBadge">1</i>' : ""}
      </button>`).join("");

    const more = document.createElement("div");
    more.id = "mobileMoreBackdrop";
    more.className = "mobile-more-backdrop";
    more.inert = true;
    more.innerHTML = `
      <section class="mobile-more-sheet" role="dialog" aria-modal="true" aria-labelledby="mobileMoreTitle">
        <div class="mobile-more-head"><strong id="mobileMoreTitle"></strong><button class="mobile-sheet-close" id="mobileMoreClose" type="button" aria-label="Close">×</button></div>
        <div class="mobile-more-grid">
          <button class="mobile-more-action" type="button" data-action="rate-export">${icon("excel")}<strong data-more-title="rateExport"></strong><small id="mobileRateExportHint"></small></button>
          <button class="mobile-more-action" type="button" data-action="schedule-export">${icon("excel")}<strong data-more-title="scheduleExport"></strong><small data-more-hint="scheduleExport"></small></button>
          <button class="mobile-more-action" type="button" data-needs="booking" data-action="ebooking">${icon("booking")}<strong data-more-title="ebooking"></strong><small data-more-hint="ebooking"></small></button>
          <button class="mobile-more-action" type="button" data-action="ilog">${icon("ilog")}<strong data-more-title="ilog"></strong><small data-more-hint="ilog"></small></button>
          <button class="mobile-more-action" type="button" data-action="admin">${icon("admin")}<strong data-more-title="admin"></strong><small data-more-hint="admin"></small></button>
          <button class="mobile-more-action" type="button" data-action="install">${icon("install")}<strong data-more-title="install"></strong><small data-more-hint="install"></small></button>
        </div>
      </section>`;

    const install = document.createElement("div");
    install.id = "mobileInstallBanner";
    install.className = "mobile-install-banner";
    install.innerHTML = `
      <span class="sitc-brand-mark" aria-hidden="true"></span>
      <div class="mobile-install-copy"><strong>SITC JIAXIANG 订舱</strong><small id="mobileInstallCopy"></small></div>
      <button class="mobile-install-action" id="mobileInstallAction" type="button"></button>
      <button class="mobile-install-dismiss" id="mobileInstallDismiss" type="button" aria-label="Close">×</button>`;

    // Keep the route context in the DOM even though mobile CSS intentionally
    // hides it. The shared update routine also powers the desktop shell and
    // must never abort mobile event binding because this optional UI is absent.
    document.body.append(header, context, tabbar, more, install);
    document.body.dataset.mobileScreen = "search";
  }

  function updateTranslations() {
    if (!$("mobileAppHeader")) return;
    const setText = (id, value) => {
      const element = $(id);
      if (element) element.textContent = value;
    };
    setText("mobileRouteLabel", tr("routeLabel"));
    setText("mobileMoreTitle", tr("more"));
    setText("mobileInstallCopy", tr("installBanner"));
    setText("mobileInstallAction", tr("installAction"));
    $("mobileInstallDismiss")?.setAttribute("aria-label", tr("close"));
    $("mobileMoreButton")?.setAttribute("aria-label", tr("more"));
    $("mobileMoreClose")?.setAttribute("aria-label", tr("close"));
    $("mobilePrimaryNav")?.setAttribute("aria-label", tr("services"));
    $("mobileTabbar")?.setAttribute("aria-label", tr("services"));
    $("mobileIlogButton")?.setAttribute("aria-label", tr("ilog"));
    $("mobileIlogButton")?.setAttribute("title", tr("ilog"));
    $("mobileAdminLink")?.setAttribute("aria-label", tr("admin"));
    $("mobileAdminLink")?.setAttribute("title", tr("admin"));

    document.querySelectorAll("[data-mobile-label]").forEach((node) => {
      node.textContent = tr(node.dataset.mobileLabel);
    });
    document.querySelectorAll("[data-more-title]").forEach((node) => {
      node.textContent = tr(node.dataset.moreTitle);
    });
    document.querySelectorAll("[data-more-hint]").forEach((node) => {
      node.textContent = tr(`${node.dataset.moreHint}Hint`);
    });
    updateRouteContext();
  }

  function selectedText(select) {
    if (!select || select.selectedIndex < 0) return "—";
    return select.options[select.selectedIndex].textContent
      .replace(/\s*·\s*[A-Z]{5,6}.*$/i, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function updateRouteContext() {
    const origin = selectedText($("originSelect")) || "—";
    const destination = selectedText($("destinationSelect")) || "—";
    const title = $("floatTitle")?.textContent?.trim();
    const routeText = $("mobileRouteText");
    if (routeText) {
      routeText.textContent = title && $("floatingCard")?.classList.contains("show")
        ? title
        : `${origin} → ${destination}`;
    }
  }

  function setActiveTab(action) {
    document.querySelectorAll(".mobile-tab, .mobile-primary-tab").forEach((button) => {
      button.classList.toggle("active", button.dataset.mobileAction === action);
      button.setAttribute("aria-current", button.dataset.mobileAction === action ? "page" : "false");
    });
  }

  function switchLegacyView(view) {
    const target = document.querySelector(`.nav-tab[data-view="${view}"]`);
    if (target) target.click();
  }

  function setMobileScreen(screen) {
    lastMobileScreen = screen;
    document.body.dataset.mobileScreen = screen;

    if (screen === "tracking" || screen === "vessel") {
      switchLegacyView(screen);
      setActiveTab(screen);
    } else {
      switchLegacyView("schedule");
      setActiveTab(screen === "booking" ? "booking" : "search");
    }
    setTimeout(() => window.dispatchEvent(new Event("resize")), 180);
  }

  function mobileToast(message) {
    let toast = $("v2MobileToast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "v2MobileToast";
      Object.assign(toast.style, {
        position: "fixed",
        zIndex: "4200",
        left: "50%",
        bottom: "calc(92px + env(safe-area-inset-bottom))",
        maxWidth: "calc(100% - 36px)",
        padding: "10px 14px",
        borderRadius: "14px",
        color: "#fff",
        background: "rgba(28,28,30,.9)",
        boxShadow: "0 12px 36px rgba(0,0,0,.22)",
        backdropFilter: "blur(18px)",
        WebkitBackdropFilter: "blur(18px)",
        fontSize: "var(--text-note)",
        fontWeight: "var(--weight-medium)",
        lineHeight: "var(--leading-tight)",
        textAlign: "center",
        transform: "translate(-50%,18px)",
        opacity: "0",
        pointerEvents: "none",
        transition: "opacity .22s ease, transform .25s ease"
      });
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    clearTimeout(toast._timer);
    requestAnimationFrame(() => {
      toast.style.opacity = "1";
      toast.style.transform = "translate(-50%,0)";
    });
    toast._timer = setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transform = "translate(-50%,18px)";
    }, 2500);
  }

  function openMore() {
    const panel = $("mobileMoreBackdrop");
    if (!panel) return;
    $("mobileMoreButton")?.setAttribute("aria-expanded", "true");
    panel.inert = false;
    panel.classList.add("show");
    $("mobileMoreClose")?.focus({ preventScroll: true });
  }

  function closeMore() {
    const panel = $("mobileMoreBackdrop");
    if (!panel?.classList.contains("show")) return;
    $("mobileMoreButton")?.setAttribute("aria-expanded", "false");
    panel.classList.remove("show");
    if (panel.contains(document.activeElement)) $("mobileMoreButton")?.focus({ preventScroll: true });
    panel.inert = true;
  }

  function isStandalone() {
    return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  }

  function isIOS() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent);
  }

  function showInstallBanner() {
    if (!mobileQuery.matches || isStandalone() || sessionStorage.getItem("sitc-install-dismissed")) return;
    $("mobileInstallBanner")?.classList.add("show");
  }

  async function requestInstall() {
    closeMore();
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      try {
        await deferredInstallPrompt.userChoice;
      } finally {
        deferredInstallPrompt = null;
        $("mobileInstallBanner")?.classList.remove("show");
      }
      return;
    }
    if (isIOS()) {
      mobileToast(tr("installIOS"));
    } else {
      mobileToast(tr("installHint"));
    }
  }

  function handleTabAction(action) {
    switch (action) {
      case "search":
        setMobileScreen("search");
        document.querySelector(".workspace-body")?.scrollTo({ top: 0, behavior: "smooth" });
        break;
      case "tracking":
      case "vessel":
        setMobileScreen(action);
        break;
      case "booking": {
        // The legacy booking action needs a selected sailing in the schedule view.
        setMobileScreen("search");
        setTimeout(() => {
          const bookingButton = $("bookingButton");
          if (bookingButton && !bookingButton.disabled) {
            setMobileScreen("booking");
            bookingButton.click();
          } else {
            document.querySelector(".section-title")?.scrollIntoView({ behavior: "smooth", block: "start" });
            mobileToast(tr("selectSchedule"));
          }
        }, 60);
        break;
      }
      case "account":
        $("customerAccountButton")?.click();
        setActiveTab("account");
        break;
      default:
        break;
    }
  }

  function handleMoreAction(action) {
    switch (action) {
      case "ebooking":
        closeMore();
        $("ebookingButton")?.click();
        break;
      case "ilog":
        closeMore();
        $("ilogWritebackButton")?.click();
        break;
      case "rate-export":
        $("exportAgreementExcelButton")?.click();
        closeMore();
        break;
      case "schedule-export":
        $("exportScheduleExcelButton")?.click();
        closeMore();
        break;
      case "admin":
        closeMore();
        $("adminButton")?.click();
        break;
      case "install":
        requestInstall();
        break;
      default:
        break;
    }
  }

  function bindEvents() {
    $("mobileIlogButton")?.addEventListener("click", () => $("ilogWritebackButton")?.click());
    if (publicSite) $("mobileAdminLink")?.addEventListener("click", event => {
      event.preventDefault();
      $("adminButton")?.click();
    });
    $("mobileMoreButton")?.addEventListener("click", openMore);
    $("mobileMoreClose")?.addEventListener("click", closeMore);
    $("mobileMoreBackdrop")?.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMore();
        return;
      }
      if (event.key !== "Tab") return;
      const buttons = [...event.currentTarget.querySelectorAll("button:enabled")]
        .filter(button => button.getClientRects().length);
      const first = buttons[0], last = buttons.at(-1);
      if (event.target === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    });
    $("mobileMoreBackdrop")?.addEventListener("click", (event) => {
      if (event.target === $("mobileMoreBackdrop")) closeMore();
    });
    $("mobileTabbar")?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-mobile-action]");
      if (button) handleTabAction(button.dataset.mobileAction);
    });
    $("mobilePrimaryNav")?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-mobile-action]");
      if (button) handleTabAction(button.dataset.mobileAction);
    });
    $("mobileMoreBackdrop")?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-action]");
      if (button) handleMoreAction(button.dataset.action);
    });
    $("mobileInstallAction")?.addEventListener("click", requestInstall);
    $("mobileInstallDismiss")?.addEventListener("click", () => {
      $("mobileInstallBanner")?.classList.remove("show");
      sessionStorage.setItem("sitc-install-dismissed", "1");
    });

    $("originSelect")?.addEventListener("change", updateRouteContext);
    $("destinationSelect")?.addEventListener("change", updateRouteContext);
    document.querySelectorAll(".nav-tab").forEach((button) => {
      button.addEventListener("click", () => {
        if (!mobileQuery.matches) return;
        const view = button.dataset.view;
        lastMobileScreen = view === "schedule" ? "search" : view;
        document.body.dataset.mobileScreen = lastMobileScreen;
        setActiveTab(lastMobileScreen);
      });
    });

    window.addEventListener("beforeinstallprompt", (event) => {
      event.preventDefault();
      deferredInstallPrompt = event;
      setTimeout(showInstallBanner, 900);
    });

    window.addEventListener("appinstalled", () => {
      deferredInstallPrompt = null;
      $("mobileInstallBanner")?.classList.remove("show");
    });


    window.addEventListener("hashchange", () => {
      if (!mobileQuery.matches) return;
      setMobileScreen(location.hash.toLowerCase() === "#tracking" ? "tracking" : "search");
    });

    mobileQuery.addEventListener?.("change", (event) => {
      if (event.matches) {
        document.body.dataset.mobileScreen = lastMobileScreen;
        updateRouteContext();
      } else {
        delete document.body.dataset.mobileScreen;
        closeMore();
      }
      window.dispatchEvent(new Event("resize"));
    });
  }

  function observeLegacyUI() {
    const rates = $("exportAgreementExcelButton");
    const shortcut = document.querySelector('[data-action="rate-export"]');
    if (rates && shortcut) {
      const syncRateShortcut = () => {
        shortcut.disabled = rates.disabled;
        $("mobileRateExportHint").textContent = $("rateExportHint").textContent;
      };
      syncRateShortcut();
      new MutationObserver(syncRateShortcut).observe(rates, { childList: true, subtree: true, attributeFilter: ["disabled"] });
    }

    const htmlObserver = new MutationObserver(updateTranslations);
    htmlObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });

    const floatCard = $("floatingCard");
    if (floatCard) {
      const cardObserver = new MutationObserver(updateRouteContext);
      cardObserver.observe(floatCard, { attributes: true, childList: true, subtree: true, characterData: true });
    }

    const accountBackdrop = $("customerAccountBackdrop");
    if (accountBackdrop) {
      const accountObserver = new MutationObserver(() => {
        if (!accountBackdrop.classList.contains("show") && mobileQuery.matches) {
          const legacyActive = document.querySelector(".nav-tab.active")?.dataset.view;
          setActiveTab(legacyActive === "schedule" ? "search" : legacyActive);
        }
      });
      accountObserver.observe(accountBackdrop, { attributes: true, attributeFilter: ["class"] });
    }

    const bookingBackdrop = $("bookingBackdrop");
    if (bookingBackdrop) {
      const bookingObserver = new MutationObserver(() => {
        if (!bookingBackdrop.classList.contains("show") && mobileQuery.matches) {
          document.body.dataset.mobileScreen = "search";
          setActiveTab("search");
          setTimeout(() => window.dispatchEvent(new Event("resize")), 160);
        }
      });
      bookingObserver.observe(bookingBackdrop, { attributes: true, attributeFilter: ["class"] });
    }
  }

  function registerServiceWorker() {
    if (publicSite || !("serviceWorker" in navigator) || location.protocol === "file:") return;
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./service-worker.js?v=18.8", { updateViaCache: "none" }).catch((error) => {
        console.warn("SITC JIAXIANG Booking service worker registration failed", error);
      });
    });
  }

  function init() {
    buildShell();
    updateTranslations();
    updateRouteContext();
    bindEvents();
    observeLegacyUI();
    registerServiceWorker();
    document.documentElement.classList.add("sitc-v2-ready");

    if (mobileQuery.matches) {
      const requestedScreen = location.hash.toLowerCase() === "#tracking" ? "tracking" : "search";
      setMobileScreen(requestedScreen);
      setTimeout(() => window.dispatchEvent(new Event("resize")), 350);
      if (isIOS() && !isStandalone()) setTimeout(showInstallBanner, 4500);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
