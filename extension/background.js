/* Pochitushki — Chrome extension background service worker.
 *
 * Click the toolbar icon → the CURRENT page is saved immediately. Feedback: badge on
 * the icon (✓ green / ! red / 🔑) + system notification. If there is no valid session,
 * a small popup window offers to log in and closes itself once the auth cookie lands.
 *
 * Auth model (mirrors the web app): the app authenticates via an `auth_token` cookie
 * (HttpOnly, Secure, SameSite=Lax) JWT guarded by JwtAuthInterceptor. The extension
 * reads that cookie via the `cookies` API and sends it BOTH as a `Cookie` header and
 * as `X-Auth-Token`: Chromium service-worker cross-origin fetch does not guarantee
 * delivery of a hand-set Cookie header, and the server (v0.5.2+) accepts the header
 * fallback. The extension has no login of its own — it reuses the web session on the
 * app origin (1-day JWT).
 *
 * Profile settings (GET /api/v1/profile/settings, v0.5.3+) are fetched after saves and
 * after login; `languageCode` (ru/en) drives the extension UI and notifications.
 *
 * The server's CsrfOriginFilter trusts extension-scheme origins like same-origin
 * (v0.5.1+). Extension service-worker requests to hosts covered by host_permissions
 * are exempt from CORS in Chromium.
 */

importScripts("i18n.js");

const DEFAULT_BASE_URL = "https://pochitushki.proshik.com";
const COOKIE_NAME = "auth_token";
const API_PATH = "/api/v1/posts";

function normalizeBaseUrl(raw) { return ((raw || "").trim().replace(/\/+$/, "")) || DEFAULT_BASE_URL; }

function log(msg, detail) {
  try { console.log("[pochitushki] " + msg + (detail != null ? " " + String(detail) : "")); } catch (e) {}
}

async function getBaseUrl() {
  try {
    const stored = await chrome.storage.sync.get("baseUrl").catch(() => ({ baseUrl: DEFAULT_BASE_URL }));
    return (stored.baseUrl || "").trim() || DEFAULT_BASE_URL;
  } catch (e) {
    log("storage read failed: " + e.message);
    return DEFAULT_BASE_URL;
  }
}

async function readAuthToken(baseUrl) {
  const origin = normalizeBaseUrl(baseUrl);
  try {
    if (!chrome.cookies || !chrome.cookies.get) { log("cookies API unavailable"); return null; }
    if (!(await hasOriginPermission(baseUrl))) return null;
    const cookie = await chrome.cookies.get({ url: origin, name: COOKIE_NAME });
    log(cookie ? "cookie found for " + origin : "cookie missing on " + origin);
    return cookie ? cookie.value : null;
  } catch (e) {
    log("cookie read failed: " + (e && e.message ? e.message : e));
    return null;
  }
}

/** Разрешён ли доступ к origin'у приложения (optional_host_permissions). */
async function hasOriginPermission(baseUrl) {
  const origin = normalizeBaseUrl(baseUrl);
  let pattern;
  try { pattern = new URL(origin).origin + "/*"; } catch (e) { return false; }
  try {
    if (!chrome.permissions || !chrome.permissions.contains) return false;
    return await chrome.permissions.contains({ origins: [pattern] });
  } catch (e) {
    log("permissions.contains failed: " + (e && e.message ? e.message : e));
    return false;
  }
}

/* Запрос доступа (permissions.request) из фона не работает — нужен жест
   пользователя в видимом UI: попап и настройки зовут API напрямую. */

/** Save a url. Returns {ok, status, detail, origin} — never throws. */
async function saveUrl(url, baseUrl) {
  const origin = normalizeBaseUrl(baseUrl);
  if (!(await hasOriginPermission(baseUrl))) {
    log("no host permission for " + origin + " → no_permission");
    return { ok: false, status: 0, detail: "no_permission", origin };
  }
  const token = await readAuthToken(baseUrl);
  if (!token) {
    log("no cookie for " + origin + " → not_logged_in");
    return { ok: false, status: 0, detail: "not_logged_in", origin };
  }
  log("cookie len=" + token.length + " for " + origin);
  const endpoint = origin + API_PATH;
  log("POST " + endpoint);
  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: COOKIE_NAME + "=" + token,
        "X-Auth-Token": token,
      },
      body: "url=" + encodeURIComponent(url) + "&view=list",
      credentials: "omit",
    });
    log("POST response status=" + response.status);
  } catch (e) {
    log("network error: " + (e && e.message ? e.message : e));
    return { ok: false, status: 0, detail: "network:" + (e && e.message ? e.message : String(e)), origin };
  }
  if (response.ok) {
    const alreadySaved = response.headers.get("X-Already-Saved") === "1";
    return { ok: true, status: response.status, detail: alreadySaved ? "already_saved" : "saved", origin };
  }
  if (response.status === 401 || response.status === 403) return { ok: false, status: response.status, detail: "unauthorized", origin };
  if (response.status === 429) return { ok: false, status: response.status, detail: "rate_limited", origin };
  return { ok: false, status: response.status, detail: "http:" + response.status, origin };
}

async function describe(result) {
  const lang = await uiLang();
  if (result.ok) return { title: t(lang, "savedTitle"), message: t(lang, "savedMsg") };
  const base = normalizeBaseUrl(await getBaseUrl());
  const key = result.detail && STATUS_TEXT[result.detail] ? result.detail : "network_error";
  if (key === "not_logged_in" || key === "unauthorized")
    return { title: t(lang, "noSessionTitle"), message: t(lang, "noSessionMsg") + " (" + base + ")" };
  if (key === "rate_limited") return { title: t(lang, "rateLimited"), message: t(lang, "rateLimited") };
  return { title: t(lang, "failed").replace(/: $/, "") + " (HTTP " + result.status + ")", message: t(lang, "networkError") };
}

const STATUS_TEXT = {
  not_logged_in: "not_logged_in",
  unauthorized: "unauthorized",
  rate_limited: "rate_limited",
  network_error: "network_error",
};

function notify(d) {
  try {
    if (chrome.notifications && chrome.notifications.create)
      chrome.notifications.create("pochitushki-save-" + Date.now(), { type: "basic", iconUrl: "icons/icon-128.png", title: d.title, message: d.message }, () => {});
  } catch (e) { log("notification failed: " + (e && e.message ? e.message : e)); }
}

/* ── Feedback badge on the toolbar icon ── */
let badgeTimer = null;
function badge(text, color, seconds, title) {
  try {
    chrome.action.setBadgeText({ text });
    chrome.action.setBadgeBackgroundColor({ color });
    chrome.action.setTitle({ title: title || "Pochitushki" });
    if (badgeTimer) clearTimeout(badgeTimer);
    badgeTimer = setTimeout(() => { try { chrome.action.setBadgeText({ text: "" }); } catch (e) {} }, seconds * 1000);
  } catch (e) { log("badge failed: " + (e && e.message ? e.message : e)); }
}

/* ── Profile settings: languageCode (ru/en) for the UI ── */
async function fetchProfileSettings() {
  const baseUrl = await getBaseUrl();
  const token = await readAuthToken(baseUrl);
  if (!token) return null;
  try {
    const resp = await fetch(normalizeBaseUrl(baseUrl) + "/api/v1/profile/settings", {
      headers: { Cookie: COOKIE_NAME + "=" + token, "X-Auth-Token": token },
      credentials: "omit",
    });
    log("GET profile/settings status=" + resp.status);
    if (!resp.ok) return null;
    const data = await resp.json();
    const lang = data.languageCode === "en" ? "en" : (data.languageCode === "ru" ? "ru" : null);
    if (lang) await chrome.storage.local.set({ lang });
    await chrome.storage.local.set({ profile: data, profileAt: Date.now() });
    log("profile settings cached: " + JSON.stringify(data));
    return data;
  } catch (e) {
    log("profile settings failed: " + (e && e.message ? e.message : e));
    return null;
  }
}

/* ── Login-offer tab (opened when a save hits «no session») ── */
let offerTabId = null;

async function openLoginOffer() {
  try {
    if (offerTabId != null) {
      const tab = await chrome.tabs.get(offerTabId).catch(() => null);
      if (tab) {
        await chrome.tabs.update(offerTabId, { active: true });
        if (tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
        return;
      }
      offerTabId = null;
    }
    const tab = await chrome.tabs.create({ url: chrome.runtime.getURL("popup.html") });
    offerTabId = tab ? tab.id : null;
  } catch (e) {
    log("openLoginOffer failed: " + (e && e.message ? e.message : e));
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === offerTabId) offerTabId = null;
});

/* Закрыть вкладку входа, как только в хранилище легла свежая auth_token для origin'а. */
chrome.cookies.onChanged.addListener((change) => {
  if (!change.cookie || change.cookie.name !== COOKIE_NAME) return;
  if (change.removed || !change.cookie.value) return;
  getBaseUrl().then((baseUrl) => {
    const host = new URL(normalizeBaseUrl(baseUrl)).hostname;
    const d = (change.cookie.domain || "").replace(/^\./, "");
    if (d === host || d.endsWith("." + host)) {
      log("fresh auth_token detected → closing login tab");
      if (offerTabId != null) chrome.tabs.remove(offerTabId).catch(() => {}).finally(() => { offerTabId = null; });
      fetchProfileSettings();
    }
  }).catch(() => {});
});

/* Единый сценарий сохранения для иконки/контекстного меню/шортката/попапа.
   opts.notify=false — попап сам показывает результат; opts.offer=false — не
   открывать вкладку входа (попап показывает кнопку «Сбросить сессию и войти…»). */
async function saveAndReport(url, source, opts) {
  const o = opts || { notify: true, offer: true };
  const baseUrl = await getBaseUrl();
  const lang = await uiLang();
  if (!url || !/^https?:\/\//i.test(url)) {
    badge("!", "#c0392b", 6, t(lang, "cannotSave"));
    if (o.notify) notify({ title: "Pochitushki", message: t(lang, "cannotSave") });
    return { ok: false, status: 0, detail: "cannot_save" };
  }
  const result = await saveUrl(url, baseUrl);
  log(source + " save -> " + JSON.stringify(result));
  const needLogin = !result.ok && (result.detail === "not_logged_in" || result.detail === "unauthorized");
  if (needLogin) {
    badge("🔑", "#c0392b", 8, await describe({ ok: false, status: 401, detail: "not_logged_in" }).then((d) => d.title));
    if (o.offer) await openLoginOffer(); // «сразу попап, предлагающий залогиниться»
    return result;
  }
  const d = await describe(result);
  if (result.ok) {
    badge("✓", "#1d8a4e", 4, d.title);
    fetchProfileSettings(); // фоном подтянуть язык/настройки профиля
  } else {
    badge("!", "#c0392b", 6, d.title);
  }
  if (o.notify) notify(d);
  return result;
}

/* Клик по иконке теперь открывает попап (default_popup в манифесте) — автосохранение
   делает сам попап через сообщение saveActiveTab. Слушатель ниже сработал бы только
   без default_popup; оставлен как «тихий» резерв на будущее. */
chrome.action.onClicked.addListener((tab) => {
  saveAndReport(tab && tab.url ? tab.url : null, "action");
});

/* ── Context menus ── */
chrome.runtime.onInstalled.addListener(() => {
  try {
    chrome.contextMenus.create({ id: "save-page", title: "Сохранить страницу в Pochitushki", contexts: ["page"] });
    chrome.contextMenus.create({ id: "save-link", title: "Сохранить ссылку в Pochitushki", contexts: ["link"] });
  } catch (e) { log("contextMenus.create failed: " + (e && e.message ? e.message : e)); }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const url = info.menuItemId === "save-link" ? info.linkUrl : info.pageUrl;
  saveAndReport(url, "context");
});

/* ── Keyboard shortcut ── */
chrome.commands.onCommand.addListener((command) => {
  if (command !== "save-page") return;
  chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([tab]) => {
    saveAndReport(tab && tab.url ? tab.url : null, "command");
  });
});

/* ── Messages from offer window / options page / action popup ── */
function sendSafe(sendResponse, value) {
  try { sendResponse(value); } catch (e) { log("sendResponse failed: " + (e && e.message ? e.message : e)); }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "saveActiveTab") { // попап: сохранить активную вкладку, без уведомлений
    chrome.tabs.query({ active: true, lastFocusedWindow: true })
      .then(([tab]) => saveAndReport(tab && tab.url ? tab.url : null, "popup", { notify: false, offer: false }))
      .then((r) => sendSafe(sendResponse, r))
      .catch((e) => sendSafe(sendResponse, { ok: false, status: 0, detail: "internal_error:" + (e && e.message ? e.message : e) }));
    return true;
  }
  if (message.type === "save") { // на случай внешних вызовов; UI больше не шлёт
    getBaseUrl()
      .then((baseUrl) => saveUrl(message.url, baseUrl))
      .then((r) => sendSafe(sendResponse, r))
      .catch((e) => sendSafe(sendResponse, { ok: false, status: 0, detail: "internal_error:" + (e && e.message ? e.message : e) }));
    return true;
  }
  if (message.type === "checkAuth") {
    getBaseUrl()
      .then(async (baseUrl) => {
        const token = await readAuthToken(baseUrl);
        sendSafe(sendResponse, {
          loggedIn: !!token,
          baseUrl: normalizeBaseUrl(baseUrl),
          lang: await uiLang(),
          permission: await hasOriginPermission(baseUrl),
        });
      })
      .catch(() => sendSafe(sendResponse, { loggedIn: false, baseUrl: DEFAULT_BASE_URL, lang: "ru", permission: false }));
    return true;
  }
  /* requestOriginPermission через фон НЕ работает: permissions.request требует
     жест пользователя в видимом UI-контексте — попап и настройки зовут
     chrome.permissions.request напрямую. */
  if (message.type === "refreshProfile") {
    fetchProfileSettings()
      .then((data) => sendSafe(sendResponse, { ok: !!data, lang: data && data.languageCode }))
      .catch(() => sendSafe(sendResponse, { ok: false }));
    return true;
  }
  if (message.type === "resetLogin") {
    getBaseUrl().then(async (baseUrl) => {
      if (!(await hasOriginPermission(baseUrl))) {
        sendSafe(sendResponse, { ok: false, detail: "no_permission", origin: normalizeBaseUrl(baseUrl) });
        return;
      }
      const origin = normalizeBaseUrl(baseUrl);
      let hostname;
      try { hostname = new URL(origin).hostname.replace(/^www\./, ""); } catch (e) { hostname = origin; }
      let removed = 0;
      try {
        const list = await chrome.cookies.getAll({ name: COOKIE_NAME });
        for (const c of list) {
          const d = (c.domain || "").replace(/^\./, "").replace(/^www\./, "");
          if (d !== hostname && !d.endsWith("." + hostname)) continue;
          const u = (c.secure ? "https://" : "http://") + d + (c.path || "/");
          try { await chrome.cookies.remove({ url: u, name: COOKIE_NAME }); removed++; } catch (e) { log("remove failed: " + e.message); }
        }
      } catch (e) { log("cookie cleanup failed: " + (e && e.message ? e.message : e)); }
      log("resetLogin: removed " + removed + " auth_token cookie(s) for " + hostname);
      sendSafe(sendResponse, { ok: true, removed });
    }).catch((e) => sendSafe(sendResponse, { ok: false, detail: "reset:" + (e && e.message ? e.message : e) }));
    return true;
  }
  if (message.type === "openLogin") {
    getBaseUrl().then((baseUrl) => {
      const url = normalizeBaseUrl(baseUrl) + "/login";
      log("open login (user action): " + url);
      try { if (chrome.tabs && chrome.tabs.create) chrome.tabs.create({ url }); } catch (e) { log("tabs.create failed: " + (e && e.message ? e.message : e)); }
    });
    sendSafe(sendResponse, { ok: true });
    return false;
  }
  if (message.type === "getBaseUrl") {
    getBaseUrl().then((baseUrl) => sendSafe(sendResponse, { baseUrl })).catch(() => sendSafe(sendResponse, { baseUrl: DEFAULT_BASE_URL }));
    return true;
  }
  return false;
});

chrome.runtime.onStartup.addListener(() => {});