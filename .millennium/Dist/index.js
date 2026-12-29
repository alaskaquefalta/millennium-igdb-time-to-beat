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

const __call_server_method__ = (method, args) => Millennium.callServerMethod(pluginName, method, args);
function __wrapped_callable__(name) {
  return MILLENNIUM_API.callable(__call_server_method__, name);
}

const PluginEntryPointMain = function () {
  return (function (exports, jsx, React, api) {
    "use strict";

    const SaveCredentials = __wrapped_callable__("SaveCredentials");
    const GetConfigStatus = __wrapped_callable__("GetConfigStatus");
    const GetTimeToBeat = __wrapped_callable__("GetTimeToBeat");
    const ClearCache = __wrapped_callable__("ClearCache");

    const BADGE_ID = "igdb-ttb-badge";
    const STYLE_ID = "igdb-ttb-styles";
    const CONTAINER_SELECTOR = ".NZMJ6g2iVnFsOOp-lDmIP";

    let currentAppId = null;
    let inFlightAppId = null;
    let lastResult = null;
    let pollTimer = null;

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
          right: 16px;
          bottom: 14px;
          z-index: 95;
          display: inline-flex;
          align-items: center;
          gap: 14px;
          padding: 7px 14px;
          border-radius: 6px;
          background: var(--gr-surface-2, rgba(29, 32, 33, 0.88));
          border: 1px solid var(--gr-border, #504945);
          color: var(--gr-text, #ebdbb2);
          backdrop-filter: blur(6px);
        }
        #${BADGE_ID} .ttb-item {
          display: flex;
          flex-direction: column;
          align-items: center;
          line-height: 1.15;
        }
        #${BADGE_ID} .ttb-val {
          font-size: 14px;
          font-weight: 700;
          color: var(--gr-accent, #d79921);
          font-variant-numeric: tabular-nums;
        }
        #${BADGE_ID} .ttb-lbl {
          font-size: 9px;
          text-transform: uppercase;
          letter-spacing: 0.05em;
          color: var(--gr-text-3, #a89984);
          margin-top: 2px;
        }
      `;
      doc.head.appendChild(style);
    }

    function removeBadge(doc) {
      doc.getElementById(BADGE_ID)?.remove();
    }

    function renderBadge(doc, container, data) {
      removeBadge(doc);
      if (!container || !data) return;

      const badge = doc.createElement("div");
      badge.id = BADGE_ID;
      badge.title = data.count ? `IGDB Time to Beat (${data.count} submissions)` : "IGDB Time to Beat";
      badge.innerHTML = `
        <div class="ttb-item"><span class="ttb-val">${formatDuration(data.hastly)}</span><span class="ttb-lbl">Main</span></div>
        <div class="ttb-item"><span class="ttb-val">${formatDuration(data.normally)}</span><span class="ttb-lbl">Normal</span></div>
        <div class="ttb-item"><span class="ttb-val">${formatDuration(data.completely)}</span><span class="ttb-lbl">100%</span></div>
      `;

      if (getComputedStyle(container).position === "static") {
        container.style.position = "relative";
      }
      container.appendChild(badge);
    }

    function getActiveApp(doc) {
      const path = window.MainWindowBrowserManager?.m_lastLocation?.pathname;
      if (!path) return null;
      const match = path.match(/\/app\/(\d+)/);
      if (!match) return null;
      const appId = parseInt(match[1], 10);
      const container = doc.querySelector(CONTAINER_SELECTOR);
      if (!container) return null;
      return { appId, container };
    }

    async function updateForDocument(doc) {
      const active = getActiveApp(doc);
      if (!active) {
        currentAppId = null;
        lastResult = null;
        return;
      }

      const { appId, container } = active;
      if (appId === currentAppId) {
        if (lastResult && !doc.getElementById(BADGE_ID)) {
          renderBadge(doc, container, lastResult);
        }
        return;
      }
      if (inFlightAppId === appId) {
        return;
      }

      inFlightAppId = appId;
      currentAppId = appId;
      lastResult = null;
      removeBadge(doc);

      try {
        const raw = await GetTimeToBeat({ app_id: String(appId) });
        const res = raw ? JSON.parse(raw) : null;
        if (currentAppId !== appId) return;

        if (res?.success && res?.found && res?.data) {
          lastResult = res.data;
          renderBadge(doc, container, res.data);
        }
      } catch (err) {
        console.error("[IGDB Time to Beat]", err);
      } finally {
        if (inFlightAppId === appId) inFlightAppId = null;
      }
    }

    const SettingsPanel = () => {
      const [clientId, setClientId] = React.useState("");
      const [clientSecret, setClientSecret] = React.useState("");
      const [status, setStatus] = React.useState("");

      React.useEffect(() => {
        GetConfigStatus().then((raw) => {
          const res = raw ? JSON.parse(raw) : null;
          if (res?.success) {
            setStatus(res.configured
              ? `Configured (${res.cachedCount} game(s) cached).`
              : "Not configured yet. Enter your Twitch/IGDB credentials below.");
          }
        }).catch(() => {});
      }, []);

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

      return jsx.jsxs("div", {
        style: { width: "100%", maxWidth: "100%", boxSizing: "border-box", overflow: "hidden" },
        children: [
          jsx.jsx("div", {
            style: { fontSize: "16px", fontWeight: "bold", textTransform: "uppercase", letterSpacing: "1px" },
            children: "Time to Beat (IGDB)",
          }),
          jsx.jsx("div", {
            style: { fontSize: "12px", color: "var(--gr-text-3, #a89984)", padding: "6px 0 12px", lineHeight: "1.4", overflowWrap: "anywhere" },
            children: "Credentials are stored locally in backend/secrets.json and only sent to Twitch/IGDB for authentication.",
          }),
          jsx.jsx(api.Field, {
            label: "Twitch Client ID",
            childrenLayout: "below",
            bottomSeparator: "standard",
            children: jsx.jsx("input", {
              type: "text",
              value: clientId,
              placeholder: "Paste Client ID",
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
              placeholder: "Paste Client Secret",
              onChange: (e) => setClientSecret(e.target.value),
              style: inputStyle,
            }),
          }),
          jsx.jsx(api.Field, {
            label: "Save & Verify",
            bottomSeparator: "standard",
            children: jsx.jsx(api.DialogButton, {
              onClick: async () => {
                setStatus("Verifying credentials...");
                try {
                  const raw = await SaveCredentials({ client_id: clientId, client_secret: clientSecret });
                  const res = raw ? JSON.parse(raw) : null;
                  if (res?.success) {
                    setClientSecret("");
                    setStatus("Credentials saved and verified with Twitch/IGDB.");
                  } else {
                    setStatus(res?.error || "Failed to save credentials.");
                  }
                } catch {
                  setStatus("Error communicating with plugin backend.");
                }
              },
              style: { padding: "4px 12px", whiteSpace: "nowrap" },
              children: "Save",
            }),
          }),
          jsx.jsx(api.Field, {
            label: "Cache",
            bottomSeparator: "standard",
            children: jsx.jsx(api.DialogButton, {
              onClick: async () => {
                try {
                  await ClearCache();
                  setStatus("IGDB cache cleared.");
                } catch {
                  setStatus("Failed to clear cache.");
                }
              },
              style: { padding: "4px 12px", whiteSpace: "nowrap" },
              children: "Clear Cache",
            }),
          }),
          status && jsx.jsx("div", { style: { fontSize: "12px", color: "var(--gr-text-2, #d5c4a1)", paddingTop: "8px", lineHeight: "1.4", overflowWrap: "anywhere" }, children: status }),
        ],
      });
    };

    const plugin = api.definePlugin(() => {
      api.Millennium.AddWindowCreateHook?.((ctx) => {
        if (!ctx.m_strName?.startsWith("SP ")) return;
        const doc = ctx.m_popup?.document;
        if (!doc?.body) return;

        ensureStyles(doc);
        if (pollTimer) clearInterval(pollTimer);
        pollTimer = setInterval(() => updateForDocument(doc), 500);
        updateForDocument(doc);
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
