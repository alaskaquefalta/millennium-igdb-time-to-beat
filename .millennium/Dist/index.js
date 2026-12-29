const MILLENNIUM_IS_CLIENT_MODULE = true;
const pluginName = "igdb-time-to-beat";

function InitializePlugins() {
  window.PLUGIN_LIST = window.PLUGIN_LIST || {};
  window.PLUGIN_LIST[pluginName] = window.PLUGIN_LIST[pluginName] || {};
  window.MILLENNIUM_PLUGIN_SETTINGS_STORE = window.MILLENNIUM_PLUGIN_SETTINGS_STORE || {};
  window.MILLENNIUM_PLUGIN_SETTINGS_STORE[pluginName] = window.MILLENNIUM_PLUGIN_SETTINGS_STORE[pluginName] || {};
  window.MILLENNIUM_SIDEBAR_NAVIGATION_PANELS = window.MILLENNIUM_SIDEBAR_NAVIGATION_PANELS || {};

  const store = window.MILLENNIUM_PLUGIN_SETTINGS_STORE[pluginName];
  store.ignoreProxyFlag = false;
  store.DefinePluginSetting = (obj) => new Proxy(obj, {
    get: (target, prop) => (prop === "__raw_get_internals__" ? target : target[prop]?.value),
    set: (target, prop, value) => {
      if (prop in target) target[prop].value = value;
      return true;
    },
  });
  store.settingsStore = store.DefinePluginSetting({});
}

InitializePlugins();

async function callBackend(method, data) {
  const raw = await Millennium.callServerMethod(pluginName, method, {
    payload: JSON.stringify(data || {}),
  });
  return typeof raw === "string" && raw.length > 0 ? JSON.parse(raw) : null;
}

const PluginEntryPointMain = function () {
  return (function (exports, jsx, React, api) {
    "use strict";

    const BADGE_ID = "igdb-ttb-badge";
    const STYLE_ID = "igdb-ttb-styles";
    const CORNER_STORAGE_KEY = "millennium.igdbTtb.corner";
    const HERO_FALLBACK_SELECTOR = ".NZMJ6g2iVnFsOOp-lDmIP";

    let heroClasses = null;
    let activeDoc = null;
    let currentAppId = null;
    let cachedState = null; // { appId, found, data }
    const sessionCache = new Map();
    let navSeq = 0;
    let unlistenHistory = null;
    let heartbeatTimer = null;
    let pendingTimers = [];

    function resolveHeroClasses() {
      if (!heroClasses && typeof api.findClassModule === "function") {
        try {
          heroClasses = api.findClassModule((m) => m && m.TopCapsule && m.HeaderBackgroundImage) || null;
        } catch {
          heroClasses = null;
        }
      }
    }

    function getCorner() {
      try {
        return window.localStorage?.getItem(CORNER_STORAGE_KEY) || "bottom-right";
      } catch {
        return "bottom-right";
      }
    }

    function setCorner(val) {
      try {
        window.localStorage?.setItem(CORNER_STORAGE_KEY, val);
      } catch {
        // ignore storage errors
      }
    }

    function formatDuration(seconds) {
      if (!seconds || seconds <= 0) return "--";
      const totalMinutes = Math.round(seconds / 60);
      if (totalMinutes < 60) return `${totalMinutes}m`;
      const hours = seconds / 3600;
      return hours >= 10 ? `${Math.round(hours)}h` : `${hours.toFixed(1).replace(/\.0$/, "")}h`;
    }

    function ensureStyles(doc) {
      if (doc.getElementById(STYLE_ID)) return;
      const style = doc.createElement("style");
      style.id = STYLE_ID;
      style.textContent = `
        #${BADGE_ID} {
          position: absolute;
          margin: 16px 24px 12px;
          z-index: 6;
          width: fit-content;
          pointer-events: auto;
        }
        #${BADGE_ID}[data-corner="bottom-right"] {
          right: 0;
          bottom: 0;
          top: auto;
          left: auto;
        }
        #${BADGE_ID}[data-corner="top-right"] {
          right: 0;
          top: 0;
          bottom: auto;
          left: auto;
        }
        #${BADGE_ID}[data-corner="top-left"] {
          left: 0;
          top: 0;
          bottom: auto;
          right: auto;
        }
        #${BADGE_ID} .igdb-ttb-card {
          display: flex;
          align-items: center;
          padding: 7px 6px;
          border: 1px solid var(--gr-border, #504945);
          border-radius: var(--gr-radius-12, 12px);
          background: color-mix(in srgb, var(--gr-surface-2, #32302f) 92%, transparent);
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
        }
        #${BADGE_ID} .igdb-ttb-col {
          display: flex;
          flex-direction: column;
          padding: 0 12px;
          text-align: start;
        }
        #${BADGE_ID} .igdb-ttb-col + .igdb-ttb-col {
          border-left: 1px solid color-mix(in srgb, var(--gr-border, #504945) 65%, transparent);
        }
        #${BADGE_ID} .igdb-ttb-lbl {
          color: var(--gr-text-3, #a89984);
          font-size: 11px;
          font-weight: 500;
          line-height: 16px;
          letter-spacing: 0.02em;
          white-space: nowrap;
        }
        #${BADGE_ID} .igdb-ttb-val {
          color: var(--gr-text, #ebdbb2);
          font-size: 13px;
          font-weight: 500;
          line-height: 18px;
          font-variant-numeric: tabular-nums;
          white-space: nowrap;
        }
        #${BADGE_ID} .igdb-ttb-val.has-value {
          color: var(--gr-accent, #d79921);
        }
      `;
      (doc.head || doc.documentElement).appendChild(style);
    }

    function removeBadge(doc) {
      doc?.getElementById(BADGE_ID)?.remove();
    }

    function mountBadge(doc, appId, data) {
      if (!doc || !data) return false;
      resolveHeroClasses();
      ensureStyles(doc);

      const heroSel = heroClasses?.TopCapsule ? `.${heroClasses.TopCapsule}` : HERO_FALLBACK_SELECTOR;
      const container = doc.querySelector(heroSel) || doc.querySelector(HERO_FALLBACK_SELECTOR);
      if (!container) return false;

      const corner = getCorner();
      const existing = doc.getElementById(BADGE_ID);
      if (existing && existing.dataset.ttbApp === String(appId) && existing.dataset.corner === corner) {
        return true;
      }
      existing?.remove();

      const hastilySec = data.hastily ?? data.hastly;
      const mainStr = formatDuration(hastilySec);
      const normStr = formatDuration(data.normally);
      const compStr = formatDuration(data.completely);

      const badge = doc.createElement("div");
      badge.id = BADGE_ID;
      badge.dataset.ttbApp = String(appId);
      badge.dataset.corner = corner;
      badge.title = data.count > 0
        ? `IGDB Time to Beat • ${data.count} user submission${data.count === 1 ? "" : "s"}`
        : "IGDB Time to Beat";

      badge.innerHTML = `
        <div class="igdb-ttb-card">
          <div class="igdb-ttb-col">
            <span class="igdb-ttb-lbl">Main Story</span>
            <span class="igdb-ttb-val ${hastilySec > 0 ? "has-value" : ""}">${mainStr}</span>
          </div>
          <div class="igdb-ttb-col">
            <span class="igdb-ttb-lbl">Main + Sides</span>
            <span class="igdb-ttb-val ${data.normally > 0 ? "has-value" : ""}">${normStr}</span>
          </div>
          <div class="igdb-ttb-col">
            <span class="igdb-ttb-lbl">Completionist</span>
            <span class="igdb-ttb-val ${data.completely > 0 ? "has-value" : ""}">${compStr}</span>
          </div>
        </div>
      `;

      if (getComputedStyle(container).position === "static") {
        container.style.position = "relative";
      }
      container.appendChild(badge);
      return true;
    }

    function getMainHistory() {
      return window.SteamUIStore?.WindowStore?.MainWindowInstance?.m_history || null;
    }

    function detectAppIdFromRoute() {
      const pathname =
        getMainHistory()?.location?.pathname ||
        window.MainWindowBrowserManager?.m_lastLocation?.pathname ||
        "";
      const m = pathname.match(/\/app\/(\d+)/);
      return m ? parseInt(m[1], 10) : null;
    }

    function clearPendingTimers() {
      while (pendingTimers.length > 0) {
        clearTimeout(pendingTimers.pop());
      }
    }

    function scheduleRemountChecks(doc, seq) {
      clearPendingTimers();
      for (const delay of [60, 220, 600]) {
        pendingTimers.push(setTimeout(() => {
          if (seq !== navSeq || !cachedState?.found) return;
          if (detectAppIdFromRoute() !== cachedState.appId) return;
          mountBadge(doc, cachedState.appId, cachedState.data);
        }, delay));
      }
    }

    async function onRouteOrHeartbeat(doc, forceFetch = false) {
      if (!doc?.body) return;
      const appId = detectAppIdFromRoute();
      if (!appId) {
        if (currentAppId !== null) {
          currentAppId = null;
          cachedState = null;
          clearPendingTimers();
          removeBadge(doc);
        }
        return;
      }

      if (!forceFetch && appId === currentAppId && cachedState?.appId === appId) {
        if (cachedState.found && !doc.getElementById(BADGE_ID)) {
          mountBadge(doc, appId, cachedState.data);
        }
        return;
      }

      const seq = ++navSeq;
      currentAppId = appId;
      cachedState = null;
      clearPendingTimers();
      removeBadge(doc);

      if (!forceFetch && sessionCache.has(appId)) {
        const mem = sessionCache.get(appId);
        cachedState = mem;
        if (mem.found && mem.data) {
          mountBadge(doc, appId, mem.data);
          scheduleRemountChecks(doc, seq);
        }
        return;
      }

      try {
        const res = await callBackend("GetTimeToBeat", {
          app_id: String(appId),
          force_refresh: forceFetch,
        });
        if (seq !== navSeq) return;

        if (res?.success && res?.found && res?.data) {
          cachedState = { appId, found: true, data: res.data };
          sessionCache.set(appId, cachedState);
          mountBadge(doc, appId, res.data);
          scheduleRemountChecks(doc, seq);
        } else {
          cachedState = { appId, found: false, data: null };
          sessionCache.set(appId, cachedState);
        }
      } catch (err) {
        console.error("[IGDB Time to Beat]", err);
      }
    }

    function attachRouterAndHeartbeat(doc) {
      activeDoc = doc;
      if (unlistenHistory) {
        try { unlistenHistory(); } catch {}
        unlistenHistory = null;
      }
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      clearPendingTimers();

      const tryBindHistory = () => {
        if (unlistenHistory) return true;
        const hist = getMainHistory();
        if (hist && typeof hist.listen === "function") {
          unlistenHistory = hist.listen(() => {
            onRouteOrHeartbeat(doc, false);
          });
          return true;
        }
        return false;
      };

      tryBindHistory();
      heartbeatTimer = setInterval(() => {
        tryBindHistory();
        onRouteOrHeartbeat(doc, false);
      }, 1500);

      onRouteOrHeartbeat(doc, false);
    }

    const SettingsPanel = () => {
      const [clientId, setClientId] = React.useState("");
      const [clientSecret, setClientSecret] = React.useState("");
      const [corner, setCornerState] = React.useState(getCorner());
      const [status, setStatus] = React.useState("");

      const refreshStatus = React.useCallback(() => {
        callBackend("GetConfigStatus").then((res) => {
          if (res?.success) {
            const idInfo = res.maskedClientId ? ` [Client ID: ${res.maskedClientId}]` : "";
            setStatus(res.configured
              ? `Configured${idInfo} • ${res.cachedCount} game(s) cached.`
              : "Not configured yet. Enter your Twitch/IGDB credentials below.");
          }
        }).catch(() => {});
      }, []);

      React.useEffect(() => {
        refreshStatus();
      }, [refreshStatus]);

      const inputStyle = {
        width: "100%",
        maxWidth: "360px",
        minWidth: 0,
        boxSizing: "border-box",
        padding: "6px 8px",
        borderRadius: "4px",
        border: "1px solid var(--gr-border, #504945)",
        background: "var(--gr-bg, #1d2021)",
        color: "var(--gr-text, #ebdbb2)",
        fontSize: "12px",
      };

      const selectStyle = {
        padding: "5px 8px",
        borderRadius: "4px",
        border: "1px solid var(--gr-border, #504945)",
        background: "var(--gr-bg, #1d2021)",
        color: "var(--gr-text, #ebdbb2)",
        fontSize: "12px",
      };

      return jsx.jsxs("div", {
        style: { width: "100%", maxWidth: "100%", boxSizing: "border-box", overflow: "hidden" },
        children: [
          jsx.jsx("div", {
            style: { fontSize: "16px", fontWeight: "bold", textTransform: "uppercase", letterSpacing: "1px" },
            children: "Time to Beat (IGDB)",
          }),
          jsx.jsx("div", {
            style: { fontSize: "12px", color: "var(--gr-text-3, #a89984)", padding: "6px 0 12px", lineHeight: "1.4", overflowWrap: "anywhere" },
            children: "Credentials are stored locally in secrets.json and only sent to Twitch/IGDB over HTTPS. Leave inputs blank and click Verify to test already-saved credentials.",
          }),
          jsx.jsx(api.Field, {
            label: "Hero Badge Position",
            bottomSeparator: "standard",
            children: jsx.jsx("select", {
              value: corner,
              style: selectStyle,
              onChange: (e) => {
                const next = e.target.value;
                setCornerState(next);
                setCorner(next);
                if (activeDoc && cachedState?.found) {
                  removeBadge(activeDoc);
                  mountBadge(activeDoc, cachedState.appId, cachedState.data);
                }
              },
              children: [
                jsx.jsx("option", { value: "bottom-right", children: "Bottom Right" }, "bottom-right"),
                jsx.jsx("option", { value: "top-right", children: "Top Right" }, "top-right"),
                jsx.jsx("option", { value: "top-left", children: "Top Left" }, "top-left"),
              ],
            }),
          }),
          jsx.jsx(api.Field, {
            label: "Twitch Client ID",
            childrenLayout: "below",
            bottomSeparator: "standard",
            children: jsx.jsx("input", {
              type: "text",
              value: clientId,
              placeholder: "Paste Client ID (or leave blank to keep saved)",
              onChange: (e) => setClientId(e.target.value),
              style: inputStyle,
            }),
          }),
          jsx.jsx(api.Field, {
            label: "Twitch Client Secret",
            childrenLayout: "below",
            bottomSeparator: "standard",
            children: jsx.jsx("input", {
              type: "password",
              value: clientSecret,
              placeholder: "Paste Client Secret (or leave blank to keep saved)",
              onChange: (e) => setClientSecret(e.target.value),
              style: inputStyle,
            }),
          }),
          jsx.jsx(api.Field, {
            label: "Save & Verify",
            bottomSeparator: "standard",
            children: jsx.jsx(api.DialogButton, {
              onClick: async () => {
                setStatus("Verifying credentials with Twitch OAuth...");
                try {
                  const res = await callBackend("SaveCredentials", {
                    client_id: clientId,
                    client_secret: clientSecret,
                  });
                  if (res?.success) {
                    setClientId("");
                    setClientSecret("");
                    sessionCache.clear();
                    setStatus("Credentials verified with Twitch/IGDB.");
                    if (activeDoc) {
                      onRouteOrHeartbeat(activeDoc, true);
                    }
                  } else {
                    setStatus(res?.error || "Failed to verify credentials.");
                  }
                } catch {
                  setStatus("Error communicating with plugin backend.");
                }
              },
              style: { padding: "4px 12px", whiteSpace: "nowrap" },
              children: "Save / Verify",
            }),
          }),
          jsx.jsx(api.Field, {
            label: "Cache",
            bottomSeparator: "standard",
            children: jsx.jsx(api.DialogButton, {
              onClick: async () => {
                try {
                  await callBackend("ClearCache");
                  sessionCache.clear();
                  cachedState = null;
                  setStatus("IGDB cache cleared.");
                  if (activeDoc) {
                    onRouteOrHeartbeat(activeDoc, true);
                  }
                } catch {
                  setStatus("Failed to clear cache.");
                }
              },
              style: { padding: "4px 12px", whiteSpace: "nowrap" },
              children: "Clear Cache",
            }),
          }),
          status && jsx.jsx("div", {
            style: { fontSize: "12px", color: "var(--gr-text-2, #d5c4a1)", paddingTop: "8px", lineHeight: "1.4", overflowWrap: "anywhere" },
            children: status,
          }),
        ],
      });
    };

    const plugin = api.definePlugin(() => {
      api.Millennium.AddWindowCreateHook?.((ctx) => {
        if (!ctx.m_strName?.startsWith("SP Desktop_uid")) return;
        const doc = ctx.m_popup?.document;
        if (!doc?.body) return;
        attachRouterAndHeartbeat(doc);
      });

      return {
        title: "Time to Beat (IGDB)",
        icon: jsx.jsx(api.IconsModule.Settings, {}),
        content: jsx.jsx(SettingsPanel, {}),
      };
    });

    exports.default = plugin;
    Object.defineProperty(exports, "__esModule", { value: true });
    return exports;
  })({}, SP_JSX_FACTORY, window.SP_REACT, window.MILLENNIUM_API);
};

function ExecutePluginModule() {
  const store = window.MILLENNIUM_PLUGIN_SETTINGS_STORE[pluginName];
  MILLENNIUM_BACKEND_IPC.postMessage(0, {
    pluginName,
    methodName: "__builtins__.__millennium_plugin_settings_parser__",
  }).then(async (res) => {
    if (typeof res?.returnValue === "string") {
      store.ignoreProxyFlag = true;
      store.settingsStore = store.DefinePluginSetting(
        Object.fromEntries(JSON.parse(atob(res.returnValue)).map((e) => [e.functionName, e]))
      );
      store.ignoreProxyFlag = false;
    }
    const mod = PluginEntryPointMain();
    Object.assign(window.PLUGIN_LIST[pluginName], {
      ...mod,
      __millennium_internal_plugin_name_do_not_use_or_change__: pluginName,
    });
    const panel = await mod.default();
    if (panel && panel.title !== undefined && panel.icon !== undefined && panel.content !== undefined) {
      window.MILLENNIUM_SIDEBAR_NAVIGATION_PANELS[pluginName] = panel;
      MILLENNIUM_BACKEND_IPC.postMessage(1, { pluginName });
    }
  });
}

ExecutePluginModule();
